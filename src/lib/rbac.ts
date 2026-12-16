import type {
  ActionPermissions,
  RbacAction,
  RbacPageId,
  RolePermissionMatrix,
  RolePreset,
} from '../types/logistics.ts';

export interface RbacTabDefinition {
  id: string;
  label: string;
}

export interface RbacPageDefinition {
  id: RbacPageId;
  label: string;
  tabs: RbacTabDefinition[];
}

export const RBAC_ACTIONS: RbacAction[] = ['read', 'write', 'update', 'import', 'export'];

export const RBAC_PAGES: RbacPageDefinition[] = [
  {
    id: 'map',
    label: 'Live Fleet Map',
    tabs: [
      { id: 'live_tracking', label: 'Live Telemetry & Dispatch' },
      { id: 'telemetry_sim', label: 'GPS Ingest & Simulation' },
    ],
  },
  {
    id: 'customers',
    label: 'Customers & Loads',
    tabs: [
      { id: 'submissions', label: 'Load Submissions & Review' },
      { id: 'customer_view', label: 'Customer Portal View' },
      { id: 'directory', label: 'Customer Directory' },
    ],
  },
  {
    id: 'fleet',
    label: 'Fleet & Vehicles',
    tabs: [
      { id: 'load_board', label: 'Published Load Board' },
      { id: 'registry', label: 'Trucks & Trailers Registry' },
    ],
  },
  {
    id: 'epod',
    label: 'Driver ePOD',
    tabs: [
      { id: 'capture', label: 'Signature & Delivery Capture' },
      { id: 'receipts', label: 'Verified Receipts' },
    ],
  },
  {
    id: 'inventory',
    label: 'Warehouse & Inventory',
    tabs: [
      { id: 'stock', label: 'Hub Stock Ledger' },
      { id: 'webhooks', label: 'WMS Webhook Sync' },
    ],
  },
  {
    id: 'analytics',
    label: 'Analytics & Reports',
    tabs: [
      { id: 'kpis', label: 'Executive KPIs & Scorecards' },
      { id: 'ledger', label: 'Shipment Ledger & Exports' },
    ],
  },
  {
    id: 'notifications',
    label: 'Notifications Engine',
    tabs: [
      { id: 'inbox', label: 'Alerts Inbox' },
      { id: 'rules', label: 'Automated Alert Rules' },
    ],
  },
  {
    id: 'management',
    label: 'System Management',
    tabs: [
      { id: 'users', label: 'System Users' },
      { id: 'roles', label: 'Roles & Powers' },
      { id: 'history', label: 'History Actions' },
      { id: 'audit', label: 'Security Audit' },
    ],
  },
  {
    id: 'settings',
    label: 'System Settings',
    tabs: [
      { id: 'general', label: 'Company & Workflow' },
      { id: 'security', label: 'Profile & Passkeys' },
      { id: 'backups', label: 'Backups & Recovery' },
    ],
  },
];

function makeActions(vals: Partial<ActionPermissions> | boolean): ActionPermissions {
  if (typeof vals === 'boolean') {
    return { read: vals, write: vals, update: vals, import: vals, export: vals };
  }
  return {
    read: Boolean(vals.read),
    write: Boolean(vals.write),
    update: Boolean(vals.update),
    import: Boolean(vals.import),
    export: Boolean(vals.export),
  };
}

export function createEmptyMatrix(defaultVal = false): RolePermissionMatrix {
  const matrix = {} as RolePermissionMatrix;
  for (const page of RBAC_PAGES) {
    matrix[page.id] = {};
    for (const tab of page.tabs) {
      matrix[page.id][tab.id] = makeActions(defaultVal);
    }
  }
  return matrix;
}

function buildMatrix(
  overrides: Partial<Record<RbacPageId, Record<string, Partial<ActionPermissions> | boolean>>>
): RolePermissionMatrix {
  const base = createEmptyMatrix(false);
  for (const page of RBAC_PAGES) {
    const pageOverride = overrides[page.id];
    if (!pageOverride) continue;
    for (const tab of page.tabs) {
      if (tab.id in pageOverride) {
        base[page.id][tab.id] = makeActions(pageOverride[tab.id]);
      }
    }
  }
  return base;
}

export function createDefaultRolePresets(nowIso: string): RolePreset[] {
  return [
    {
      id: 'role-super-admin',
      name: 'Super Admin',
      description: 'Full unrestricted command over all Somalia trade corridors, RBAC governance, backups, and security audits.',
      locked: true,
      permissions: createEmptyMatrix(true),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'role-ops-director',
      name: 'Operations Director',
      description: 'Executive oversight across live dispatch, load approvals, fleet allocation, inventory, analytics, and audit logs.',
      locked: true,
      permissions: buildMatrix({
        map: { live_tracking: true, telemetry_sim: true },
        customers: { submissions: true, customer_view: true, directory: true },
        fleet: { load_board: true, registry: true },
        epod: { capture: { read: true, update: true, export: true }, receipts: true },
        inventory: { stock: true, webhooks: { read: true, update: true } },
        analytics: { kpis: true, ledger: true },
        notifications: { inbox: true, rules: true },
        management: {
          users: { read: true, write: true, update: true },
          roles: { read: true },
          history: { read: true, export: true },
          audit: { read: true, export: true },
        },
        settings: {
          general: { read: true, update: true },
          security: { read: true, write: true, update: true },
          backups: { read: true, write: true, export: true },
        },
      }),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'role-lead-dispatcher',
      name: 'Lead Dispatcher',
      description: 'Manages corridor dispatch, reviews customer load requests, accepts carrier bids, and updates live shipment milestones.',
      locked: false,
      permissions: buildMatrix({
        map: { live_tracking: true, telemetry_sim: true },
        customers: {
          submissions: { read: true, write: true, update: true, export: true },
          customer_view: { read: true, write: true },
          directory: { read: true, write: true, update: true },
        },
        fleet: {
          load_board: { read: true, write: true, update: true },
          registry: { read: true, update: true },
        },
        epod: { capture: { read: true }, receipts: { read: true, export: true } },
        inventory: { stock: { read: true, update: true }, webhooks: { read: true } },
        analytics: { kpis: { read: true }, ledger: { read: true, export: true } },
        notifications: { inbox: { read: true, update: true }, rules: { read: true, write: true, update: true } },
        settings: { general: { read: true }, security: { read: true, write: true, update: true } },
      }),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'role-fleet-manager',
      name: 'Fleet & Maintenance Manager',
      description: 'Oversees truck and trailer availability, carrier maintenance schedules, and bidding on published loads.',
      locked: false,
      permissions: buildMatrix({
        map: { live_tracking: { read: true, update: true }, telemetry_sim: { read: true } },
        fleet: { load_board: { read: true, write: true }, registry: true },
        epod: { capture: { read: true }, receipts: { read: true, export: true } },
        analytics: { kpis: { read: true }, ledger: { read: true, export: true } },
        notifications: { inbox: { read: true, update: true }, rules: { read: true } },
        settings: { general: { read: true }, security: { read: true, write: true, update: true } },
      }),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'role-driver',
      name: 'Driver',
      description: 'Views assigned shipments, applies with idle trucks on published loads, and submits offline-ready ePOD deliveries.',
      locked: false,
      permissions: buildMatrix({
        map: { live_tracking: { read: true, update: true }, telemetry_sim: { write: true } },
        fleet: { load_board: { read: true, write: true }, registry: { read: true } },
        epod: { capture: { read: true, write: true, update: true }, receipts: { read: true, export: true } },
        notifications: { inbox: { read: true, update: true } },
        settings: { security: { read: true, write: true, update: true } },
      }),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'role-billing-officer',
      name: 'Settlement & Billing Officer',
      description: 'Audits freight rates, carrier settlements, ePOD verification proofs, and exports financial shipment ledgers.',
      locked: false,
      permissions: buildMatrix({
        customers: { submissions: { read: true, export: true }, directory: { read: true, export: true } },
        fleet: { load_board: { read: true }, registry: { read: true } },
        epod: { receipts: { read: true, export: true } },
        analytics: { kpis: { read: true, export: true }, ledger: { read: true, export: true } },
        notifications: { inbox: { read: true, update: true } },
        settings: { general: { read: true }, security: { read: true, write: true, update: true } },
      }),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'role-safety-auditor',
      name: 'Safety & Compliance Auditor',
      description: 'Read-only and export governance over security audits, operational history, delay reports, and corridor compliance.',
      locked: false,
      permissions: buildMatrix({
        map: { live_tracking: { read: true } },
        fleet: { registry: { read: true, export: true } },
        epod: { receipts: { read: true, export: true } },
        inventory: { stock: { read: true, export: true } },
        analytics: { kpis: { read: true, export: true }, ledger: { read: true, export: true } },
        notifications: { inbox: { read: true, update: true }, rules: { read: true } },
        management: {
          users: { read: true },
          roles: { read: true },
          history: { read: true, export: true },
          audit: { read: true, export: true },
        },
        settings: { general: { read: true }, security: { read: true, write: true, update: true } },
      }),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'role-customer',
      name: 'Customer / Shipper',
      description: 'Submits new freight cargo requests across Somali corridors and tracks approved shipments and ePOD receipts.',
      locked: false,
      permissions: buildMatrix({
        map: { live_tracking: { read: true } },
        customers: {
          submissions: { read: true },
          customer_view: { read: true, write: true },
        },
        epod: { receipts: { read: true, export: true } },
        notifications: { inbox: { read: true, update: true } },
        settings: { security: { read: true, write: true, update: true } },
      }),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}

export function hasPermission(
  matrix: RolePermissionMatrix | null | undefined,
  pageId: RbacPageId,
  tabId: string,
  action: RbacAction
): boolean {
  if (!matrix) return false;
  return Boolean(matrix[pageId]?.[tabId]?.[action]);
}

export function canAccessPage(
  matrix: RolePermissionMatrix | null | undefined,
  pageId: RbacPageId
): boolean {
  if (!matrix || !matrix[pageId]) return false;
  return Object.values(matrix[pageId]).some((tabPerms) => Boolean(tabPerms?.read));
}
