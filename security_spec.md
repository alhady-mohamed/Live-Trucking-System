# Sahan Xamuul — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants Across All Application Pages
1. **Default Deny**: Every unmatched path under `/databases/{database}/documents` is unconditionally denied (`allow read, write: if false`).
2. **Verified Identity**: All authenticated writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **PII Isolation (Split Collection & Owner Scoping)**:
   - Operator email and phone numbers live exclusively under `/users/{userId}/private/{docId}` and are readable/writable ONLY by `isOwner(userId) || isAdmin()`. Public-safe profiles live at `/users/{userId}` with zero PII fields.
   - Customer company contacts (`/customers/{customerId}`) contain business contact PII (`contactEmail`, `contactPhone`) and are strictly readable/listable ONLY by `ownerId == request.auth.uid || isAdmin()` — never blanket `isSignedIn()`.
4. **No Self-Assigned Admin Escalation or Verification Bypass**:
   - A non-admin user creating `/users/{userId}` can ONLY set `role == 'operator'`, and can never mutate `role` on update or write to `/admins/{uid}`.
   - A non-admin owner updating `/customers/{customerId}` cannot toggle `verified` from `false` to `true`.
   - Governance collections (`/roles`, `/auditLogs`, `/backups`, `/organizations`) restrict writes (and reads for `/auditLogs` and `/backups`) to verified admins.
5. **Relational & Global Consistency**: An ePOD receipt in `/epods/{epodId}` cannot be created unless its referenced parent shipment `/shipments/{shipmentId}` exists (`exists(...)`) and its `ownerId` matches `request.auth.uid`.
6. **Temporal Integrity & Immutability**:
   - `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on create and update.
   - `id`, `ownerId`, `trackingCode`, `registrationCode`, `sku`, and `referenceCode` are immutable after create.
   - Append-only logs (`/epods`, `/historyActions`, `/auditLogs`, `/backups`) forbid all updates (`allow update: if false`); `/auditLogs` also forbids deletes (`allow delete: if false`).
7. **Terminal State Locking**: Shipments reaching `status == 'Delivered'` and Load Requests reaching `status == 'Fulfilled'` or `'Rejected'` cannot be mutated by non-admin users. Locked system roles (`locked == true`) cannot be deleted.
8. **Scoped List Queries & Bounded Arrays**:
   - Every `allow list` rule enforces `isAdmin()` or `resource.data.ownerId == request.auth.uid` (never blanket `isSignedIn()`).
   - Array fields (such as `alertRules.channels`) are strictly size-bounded (`1..3`), type-checked on index 0, and allowlisted via `.hasOnly(['email', 'sms', 'webhook'])`.
9. **Path & Volumetric Bounds**: All single-document operations validate path IDs with `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars) and every string has explicit `.size()` bounds.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow Field Injection (Shipment Create)**: Valid shipment payload + ghost field `isVerified: true` -> rejected by `keys().hasOnly(...)`.
2. **Owner Spoofing (Customer Create)**: Authenticated user `uid_a` attempts to create `/customers/cust-spoof-1` with `ownerId: "uid_b"` -> rejected by `incoming().ownerId == request.auth.uid`.
3. **Unverified Email Admin Spoof**: Token with `email: "meta.mainacount@gmail.com"` and `email_verified: false` attempts to write `/admins/evil` or read `/auditLogs` -> rejected by `request.auth.token.email_verified == true`.
4. **Privilege Escalation (User Profile Create)**: Regular user creates `/users/uid_a` with `role: "admin"` -> rejected by `incoming().role == 'operator'`.
5. **Role Tampering & Governance Write (Non-Admin Role Update)**: Regular user attempts to update `/roles/role-super-admin` or escalate `/users/uid_a` role -> rejected by `isAdmin()` / `affectedKeys().hasOnly(...)`.
6. **Cross-User PII Access (Private Info & Customers)**: Authenticated user `uid_b` attempts `get` on `/users/uid_a/private/info` or `/customers/cust-owned-by-a` -> rejected by `isOwner` / `existing().ownerId == request.auth.uid || isAdmin()`.
7. **Blanket List Scraping (Notifications / Shipments / Customers)**: Non-admin user executes unfiltered `list` without `where('ownerId', '==', uid)` -> rejected by `resource.data.ownerId == request.auth.uid`.
8. **Orphaned ePOD Creation**: User creates `/epods/epod-1` referencing non-existent `shipmentId: "ship-missing"` -> rejected by `exists(/databases/$(database)/documents/shipments/$(incoming().shipmentId))`.
9. **Terminal State & Audit Immutability Violation**: Non-admin updates a `'Delivered'` shipment back to `'In-Transit'`, or any actor attempts to update/delete `/auditLogs/{logId}` -> rejected by `existing().status != 'Delivered'` and `allow update, delete: if false`.
10. **Client Timestamp Forgery**: User creates `/vehicles/veh-forge-1` or `/historyActions/hist-forge-1` with client string timestamp instead of `serverTimestamp()` -> rejected by `incoming().createdAt == request.time`.
11. **Value & Array Poisoning on Allowed Fields**: Owner updates `alertRules.channels` with `['email', 'sms', 'webhook', 'extra']` or invalid type `99999` on `status` -> rejected by `isValidAlertRule(incoming())` / `isValidShipment(incoming())`.
12. **ID Poisoning / Resource Exhaustion**: User attempts to create `/customers/../../evil$id` or a 200-char ID -> rejected by `isValidId(customerId)`.
13. **WorkspaceBucket Non-Admin & Array Overflow**: Non-admin or unverified user attempts to read/write `/workspaceBuckets/users`, or an actor sends `items.size() > 500` or stringified JSON payload -> rejected by `isAdmin()`, `isVerified()`, and `isValidWorkspaceBucket(incoming())`.

