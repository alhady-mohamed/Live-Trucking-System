# Sahan Xamuul — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: Every unmatched path under `/databases/{database}/documents` is unconditionally denied.
2. **Verified Identity**: All authenticated writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **PII Isolation (Split Collection)**: Operator email and phone numbers live exclusively under `/users/{userId}/private/{docId}` and are readable/writable ONLY by `isOwner(userId) || isAdmin()`. Public-safe profiles live at `/users/{userId}` with zero PII fields.
4. **No Self-Assigned Admin Escalation**: A non-admin user creating `/users/{userId}` can ONLY set `role == 'operator'`, and can never mutate `role` on update or write to `/admins/{uid}`.
5. **Relational & Global Consistency**: An ePOD receipt in `/epods/{epodId}` cannot be created unless its referenced parent shipment `/shipments/{shipmentId}` exists (`exists(...)`) and its `ownerId` matches `request.auth.uid`.
6. **Temporal Integrity & Immutability**: `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on create and update; `id`, `ownerId`, and `trackingCode` are immutable after create.
7. **Terminal State Locking**: Shipments reaching `status == 'Delivered'` and Load Requests reaching `status == 'Fulfilled'` or `'Rejected'` cannot be mutated by non-admin users.
8. **Scoped List Queries**: Every `allow list` rule enforces `isAdmin() || resource.data.ownerId == request.auth.uid` (never blanket `isSignedIn()`).
9. **Path & Volumetric Bounds**: All single-document operations validate path IDs with `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars) and every string has explicit `.size()` bounds.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow Field Injection (Shipment Create)**: Valid shipment payload + ghost field `isVerified: true` -> rejected by `keys().hasOnly(...)`.
2. **Owner Spoofing (Shipment Create)**: Authenticated user `uid_a` attempts to create a shipment with `ownerId: "uid_b"` -> rejected by `data.ownerId == request.auth.uid`.
3. **Unverified Email Admin Spoof**: Token with `email: "meta.mainacount@gmail.com"` and `email_verified: false` attempts to read `/organizations/default` or write `/admins/evil` -> rejected by `request.auth.token.email_verified == true`.
4. **Privilege Escalation (User Profile Create)**: Regular user creates `/users/uid_a` with `role: "admin"` -> rejected by `incoming().role == 'operator'`.
5. **Role Tampering (User Profile Update)**: Regular user updates `/users/uid_a` changing `role` from `"operator"` to `"admin"` -> rejected by `affectedKeys().hasOnly(['displayName', 'terminal', 'region', 'updatedAt'])`.
6. **Cross-User PII Access**: Authenticated user `uid_b` attempts `get` on `/users/uid_a/private/info` -> rejected by `isOwner(userId) || isAdmin()`.
7. **Blanket List Scraping**: Non-admin user executes unfiltered `list` on `/shipments` without `where('ownerId', '==', uid)` -> rejected by `resource.data.ownerId == request.auth.uid`.
8. **Orphaned ePOD Creation**: User creates `/epods/epod-1` referencing non-existent `shipmentId: "ship-missing"` -> rejected by `exists(/databases/$(database)/documents/shipments/$(incoming().shipmentId))`.
9. **Terminal State Violation**: Non-admin user attempts to update a `'Delivered'` shipment back to `'In-Transit'` -> rejected by `existing().status != 'Delivered'`.
10. **Client Timestamp Forgery**: User creates a shipment with `createdAt: "2020-01-01T00:00:00Z"` instead of `serverTimestamp()` -> rejected by `incoming().createdAt == request.time`.
11. **Value Poisoning on Allowed Update Field**: Owner updates `status` on a shipment with `status: 99999` (number) or a 200KB string -> rejected by `isValidShipment(incoming())`.
12. **ID Poisoning / Resource Exhaustion**: User attempts to create `/shipments/../../evil$id` or a 200-char ID -> rejected by `isValidId(shipmentId)`.
