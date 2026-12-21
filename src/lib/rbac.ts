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
  /** Short plain-language summary of the real sections and buttons governed by this row. */
  controls: string;
  /** Actions that actually exist on this tab/section (defaults to all 5). */
  supportedActions?: RbacAction[];
  /** Whether this entry renders its own visible tab on the page (defaults to true). */
  isPageTab?: boolean;
}

export interface RbacPageDefinition {
  id: RbacPageId;
  label: string;
  description: string;
  tabs: RbacTabDefinition[];
}

export const RBAC_ACTIONS: RbacAction[] = ['read', 'write', 'update', 'import', 'export'];

export const RBAC_PAGES: RbacPageDefinition[] = [
  {
    id: 'map',
    label: 'Live Fleet Map',
    description: 'Real-time corridor map, shipment dispatch, milestones, and active driver GPS tracking.',
    tabs: [
      {
        id: 'live_tracking',
        label: 'Live Telemetry & Dispatch',
        controls: 'Map & queue, Dispatch New Load, Update Milestone Status, Import & Export shipments',
        supportedActions: ['read', 'write', 'update', 'import', 'export'],
      },
      {
        id: 'active_drivers',
        label: 'Active Drivers & Exact GPS',
        controls: 'Active Drivers tab and live exact driver location pins on the map',
        supportedActions: ['read', 'export'],
      },
      {
        id: 'telemetry_sim',
        label: 'GPS Ingest & Simulation',
        controls: 'Ingest GPS Telemetry Ping and Simulate GPS Tick buttons',
        supportedActions: ['read', 'write', 'update'],
        isPageTab: false,
      },
    ],
  },
  {
    id: 'customers',
    label: 'Customers & Loads',
    description: 'Customer cargo requests, dispatcher approvals, portal catalog, and shipper accounts.',
    tabs: [
      {
        id: 'submissions',
        label: 'Load Requests & Review',
        controls: 'Requests table, Submit Load, Approve / Reject review, Import & Export CSV/PDF',
        supportedActions: ['read', 'write', 'update', 'import', 'export'],
      },
      {
        id: 'customer_view',
        label: 'Customer Portal View',
        controls: 'Customer card catalog view, Submit Load Request, Export catalog',
        supportedActions: ['read', 'write', 'export'],
      },
      {
        id: 'directory',
        label: 'Shipper Directory',
        controls: 'Add Shipper, Edit / Verify / Delete company, Import & Export directory',
        supportedActions: ['read', 'write', 'update', 'import', 'export'],
      },
    ],
  },
  {
    id: 'fleet',
    label: 'Fleet & Vehicles',
    description: 'Published corridor load board, driver bidding, and truck & trailer registry.',
    tabs: [
      {
        id: 'load_board',
        label: 'Published Load Board',
        controls: 'Open load cards, Submit Vehicle Bid, Accept Bid & Dispatch, Import & Export',
        supportedActions: ['read', 'write', 'update', 'import', 'export'],
      },
      {
        id: 'registry',
        label: 'Trucks & Trailers Registry',
        controls: 'Add Vehicle, Edit / Change Availability / Delete vehicle, Import & Export',
        supportedActions: ['read', 'write', 'update', 'import', 'export'],
      },
    ],
  },
  {
    id: 'epod',
    label: 'Driver ePOD',
    description: 'Electronic proof of delivery capture, offline sync queue, and verified receipts.',
    tabs: [
      {
        id: 'capture',
        label: 'Signature & Delivery Capture',
        controls: 'Capture signature & GPS proof, Sync Offline Queue',
        supportedActions: ['read', 'write', 'update'],
      },
      {
        id: 'receipts',
        label: 'Verified ePOD Receipts',
        controls: 'Browse verified delivery receipts and download / print PDF & CSV',
        supportedActions: ['read', 'export'],
      },
    ],
  },
  {
    id: 'inventory',
    label: 'Warehouse & Inventory',
    description: 'Corridor hub stock ledger, SKU management, and low-stock replenishment alerts.',
    tabs: [
      {
        id: 'stock',
        label: 'All Warehouse Stock',
        controls: 'Hub inventory table, Add SKU, Edit / Adjust / Delete stock, Import & Export',
        supportedActions: ['read', 'write', 'update', 'import', 'export'],
      },
      {
        id: 'low_stock',
        label: 'Low Stock Alerts',
        controls: 'Low Stock Alerts tab, restock / threshold updates, Export alert list',
        supportedActions: ['read', 'update', 'export'],
      },
    ],
  },
  {
    id: 'analytics',
    label: 'Analytics & Reports',
    description: 'Executive freight KPIs, carrier scorecards, and financial shipment ledger exports.',
    tabs: [
      {
        id: 'kpis',
        label: 'Executive Overview',
        controls: 'Revenue, corridor charts, KPI summary cards, and overview report export',
        supportedActions: ['read', 'export'],
      },
      {
        id: 'scorecard',
        label: 'Carrier Scorecard',
        controls: 'Carrier performance rankings, on-time charts, and scorecard export',
        supportedActions: ['read', 'export'],
      },
      {
        id: 'ledger',
        label: 'Shipment Ledger',
        controls: 'Complete shipment financial ledger table and CSV / PDF export',
        supportedActions: ['read', 'export'],
      },
    ],
  },
  {
    id: 'notifications',
    label: 'Notifications Engine',
    description: 'Live operational alerts inbox and automated trigger notification rules.',
    tabs: [
      {
        id: 'inbox',
        label: 'Alerts Inbox',
        controls: 'Read alerts, Mark Read / Mark All Read, and export inbox log',
        supportedActions: ['read', 'update', 'export'],
      },
      {
        id: 'rules',
        label: 'Automated Alert Rules',
        controls: 'Create Rule, Toggle / Edit / Delete rule, Import & Export rules',
        supportedActions: ['read', 'write', 'update', 'import', 'export'],
      },
    ],
  },
  {
    id: 'management',
    label: 'System Management',
    description: 'User accounts, RBAC roles & powers matrix, operational history, and security audit trail.',
    tabs: [
      {
        id: 'users',
        label: 'System Users',
        controls: 'Add User, Edit / Lock / Unlock / Delete account, Import & Export users',
        supportedActions: ['read', 'write', 'update', 'import', 'export'],
      },
      {
        id: 'roles',
        label: 'Roles & Powers',
        controls: 'Create / Clone Role, Configure Matrix, Delete custom role, Export presets',
        supportedActions: ['read', 'write', 'update', 'export'],
      },
      {
        id: 'history',
        label: 'History Actions',
        controls: 'Operational timeline filters and Export History CSV / PDF',
        supportedActions: ['read', 'export'],
      },
      {
        id: 'audit',
        label: 'Security Audit',
        controls: 'Security audit trail inspector and Export Audit CSV / PDF',
        supportedActions: ['read', 'export'],
      },
    ],
  },
  {
    id: 'settings',
    label: 'System Settings',
    description: 'Company profile, operating hubs, appearance, profile security, and cloud backups.',
    tabs: [
      {
        id: 'general',
        label: 'Company & Workflow',
        controls: 'Company profile, logo, currency, workflow rules, Import & Export config',
        supportedActions: ['read', 'update', 'import', 'export'],
      },
      {
        id: 'regions_cities',
        label: 'Regions & Cities',
        controls: 'Add Region / City Hub, Edit / Toggle Active / Delete hubs, Export hubs',
        supportedActions: ['read', 'write', 'update', 'export'],
      },
      {
        id: 'appearance',
        label: 'Appearance & Branding',
        controls: 'Light / Dark mode and system accent color preferences',
        supportedActions: ['read', 'update'],
      },
      {
        id: 'backups',
        label: 'Backups & Recovery',
        controls: 'View snapshots, Create Backup, Restore Snapshot, Download Backup JSON',
        supportedActions: ['read', 'write', 'update', 'export'],
      },
      {
        id: 'security',
        label: 'My Profile',
        controls: 'Header profile drawer, upload avatar photo, update name / password',
        supportedActions: ['read', 'write', 'update'],
        isPageTab: false,
      },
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

export function isActionApplicable(tab: RbacTabDefinition, action: RbacAction): boolean {
  if (!tab.supportedActions) return true;
  return tab.supportedActions.includes(action);
}

export function getTotalApplicablePowers(): number {
  let total = 0;
  for (const page of RBAC_PAGES) {
    for (const tab of page.tabs) {
      for (const action of RBAC_ACTIONS) {
        if (isActionApplicable(tab, action)) total += 1;
      }
    }
  }
  return total;
}

export function createEmptyMatrix(defaultVal = false): RolePermissionMatrix {
  const matrix = {} as RolePermissionMatrix;
  for (const page of RBAC_PAGES) {
    matrix[page.id] = {};
    for (const tab of page.tabs) {
      const actions = makeActions(false);
      if (defaultVal) {
        for (const action of RBAC_ACTIONS) {
          if (isActionApplicable(tab, action)) actions[action] = true;
        }
      }
      matrix[page.id][tab.id] = actions;
    }
  }
  return matrix;
}

/**
 * Ensures any legacy role matrix loaded from Firestore has all current pages and tabs
 * populated with safe inherited defaults so newly added tabs never break existing roles.
 */
export function normalizePermissionMatrix(
  raw: RolePermissionMatrix | null | undefined,
  roleId?: string
): RolePermissionMatrix {
  if (roleId === 'role-super-admin') {
    return createEmptyMatrix(true);
  }
  const source = raw || ({} as RolePermissionMatrix);
  const out = createEmptyMatrix(false);

  const pickLegacy = (pageId: RbacPageId, tabId: string): Partial<ActionPermissions> | undefined => {
    const existing = source[pageId]?.[tabId];
    if (existing) return existing;
    if (pageId === 'map' && tabId === 'active_drivers') {
      const isExecutive =
        roleId === 'role-ops-director' ||
        (Boolean(source.management?.roles?.read) && Boolean(source.management?.users?.write));
      return isExecutive ? { read: true, export: true } : { read: false, export: false };
    }
    if (pageId === 'inventory' && tabId === 'low_stock') {
      return source.inventory?.stock;
    }
    if (pageId === 'analytics' && tabId === 'scorecard') {
      return source.analytics?.kpis ?? source.analytics?.ledger;
    }
    if (pageId === 'settings' && (tabId === 'regions_cities' || tabId === 'appearance')) {
      return source.settings?.general;
    }
    return undefined;
  };

  for (const page of RBAC_PAGES) {
    for (const tab of page.tabs) {
      const inherited = pickLegacy(page.id, tab.id);
      for (const action of RBAC_ACTIONS) {
        if (!isActionApplicable(tab, action)) {
          out[page.id][tab.id][action] = false;
        } else {
          out[page.id][tab.id][action] = Boolean(inherited?.[action]);
        }
      }
    }
  }

  return out;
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
        const raw = makeActions(pageOverride[tab.id]);
        for (const action of RBAC_ACTIONS) {
          base[page.id][tab.id][action] = isActionApplicable(tab, action) ? raw[action] : false;
        }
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
      description: 'Executive oversight across live dispatch, exact driver GPS, load approvals, fleet allocation, inventory, analytics, and audit logs.',
      locked: false,
      permissions: buildMatrix({
        map: {
          live_tracking: true,
          active_drivers: { read: true, export: true },
          telemetry_sim: { read: true, write: true, update: true },
        },
        customers: {
          submissions: true,
          customer_view: { read: true, write: true, export: true },
          directory: true,
        },
        fleet: { load_board: true, registry: true },
        epod: {
          capture: { read: true, update: true },
          receipts: { read: true, export: true },
        },
        inventory: {
          stock: true,
          low_stock: { read: true, update: true, export: true },
        },
        analytics: {
          kpis: { read: true, export: true },
          scorecard: { read: true, export: true },
          ledger: { read: true, export: true },
        },
        notifications: {
          inbox: { read: true, update: true, export: true },
          rules: true,
        },
        management: {
          users: { read: true, write: true, update: true, export: true },
          roles: { read: true, export: true },
          history: { read: true, export: true },
          audit: { read: true, export: true },
        },
        settings: {
          general: { read: true, update: true, export: true },
          regions_cities: { read: true, write: true, update: true, export: true },
          appearance: { read: true, update: true },
          backups: { read: true, write: true, export: true },
          security: { read: true, write: true, update: true },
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
        map: {
          live_tracking: true,
          active_drivers: { read: false, export: false },
          telemetry_sim: { read: true, write: true, update: true },
        },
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
        inventory: {
          stock: { read: true, update: true },
          low_stock: { read: true, update: true },
        },
        analytics: {
          kpis: { read: true },
          scorecard: { read: true },
          ledger: { read: true, export: true },
        },
        notifications: {
          inbox: { read: true, update: true },
          rules: { read: true, write: true, update: true },
        },
        settings: {
          general: { read: true },
          regions_cities: { read: true },
          appearance: { read: true, update: true },
          security: { read: true, write: true, update: true },
        },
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
        map: {
          live_tracking: { read: true, update: true },
          telemetry_sim: { read: true },
        },
        fleet: { load_board: { read: true, write: true }, registry: true },
        epod: { capture: { read: true }, receipts: { read: true, export: true } },
        analytics: {
          kpis: { read: true },
          scorecard: { read: true, export: true },
          ledger: { read: true, export: true },
        },
        notifications: { inbox: { read: true, update: true }, rules: { read: true } },
        settings: {
          general: { read: true },
          regions_cities: { read: true },
          appearance: { read: true, update: true },
          security: { read: true, write: true, update: true },
        },
      }),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'role-driver',
      name: 'Driver',
      description: 'Views assigned shipments, applies with own idle truck on published loads, and submits offline-ready ePOD deliveries.',
      locked: false,
      permissions: buildMatrix({
        map: { live_tracking: { read: true, update: true }, telemetry_sim: { write: true } },
        fleet: { load_board: { read: true, write: true }, registry: { read: true } },
        epod: {
          capture: { read: true, write: true, update: true },
          receipts: { read: true, export: true },
        },
        notifications: { inbox: { read: true, update: true } },
        settings: {
          appearance: { read: true, update: true },
          security: { read: true, write: true, update: true },
        },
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
        customers: {
          submissions: { read: true, export: true },
          directory: { read: true, export: true },
        },
        fleet: { load_board: { read: true }, registry: { read: true } },
        epod: { receipts: { read: true, export: true } },
        analytics: {
          kpis: { read: true, export: true },
          scorecard: { read: true, export: true },
          ledger: { read: true, export: true },
        },
        notifications: { inbox: { read: true, update: true } },
        settings: {
          general: { read: true },
          appearance: { read: true, update: true },
          security: { read: true, write: true, update: true },
        },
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
        inventory: {
          stock: { read: true, export: true },
          low_stock: { read: true, export: true },
        },
        analytics: {
          kpis: { read: true, export: true },
          scorecard: { read: true, export: true },
          ledger: { read: true, export: true },
        },
        notifications: { inbox: { read: true, update: true }, rules: { read: true } },
        management: {
          users: { read: true, export: true },
          roles: { read: true, export: true },
          history: { read: true, export: true },
          audit: { read: true, export: true },
        },
        settings: {
          general: { read: true },
          regions_cities: { read: true },
          appearance: { read: true, update: true },
          security: { read: true, write: true, update: true },
        },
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
        settings: {
          appearance: { read: true, update: true },
          security: { read: true, write: true, update: true },
        },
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
  const pageDef = RBAC_PAGES.find((p) => p.id === pageId);
  if (!pageDef || !matrix) return false;
  return pageDef.tabs.some(
    (tab) => tab.isPageTab !== false && hasPermission(matrix, pageId, tab.id, 'read')
  );
}

export function getAccessibleTabs(
  matrix: RolePermissionMatrix | null | undefined,
  pageId: RbacPageId
): string[] {
  const pageDef = RBAC_PAGES.find((p) => p.id === pageId);
  if (!pageDef || !matrix) return [];
  return pageDef.tabs
    .filter((tab) => tab.isPageTab !== false && hasPermission(matrix, pageId, tab.id, 'read'))
    .map((tab) => tab.id);
}

export function getRolePermissionStats(matrix: RolePermissionMatrix | null | undefined) {
  const totalPowers = getTotalApplicablePowers();
  let grantedCount = 0;
  const accessiblePages: RbacPageDefinition[] = [];
  const accessibleTabCountByPage: Partial<Record<RbacPageId, number>> = {};

  for (const page of RBAC_PAGES) {
    let pageHasRead = false;
    let tabReadCount = 0;
    for (const tab of page.tabs) {
      if (hasPermission(matrix, page.id, tab.id, 'read')) {
        if (tab.isPageTab !== false) {
          pageHasRead = true;
        }
        tabReadCount += 1;
      }
      for (const action of RBAC_ACTIONS) {
        if (isActionApplicable(tab, action) && hasPermission(matrix, page.id, tab.id, action)) {
          grantedCount += 1;
        }
      }
    }
    accessibleTabCountByPage[page.id] = tabReadCount;
    if (pageHasRead) accessiblePages.push(page);
  }

  const percent = totalPowers > 0 ? Math.round((grantedCount / totalPowers) * 100) : 0;
  return {
    grantedCount,
    totalPowers,
    percent,
    accessiblePages,
    accessibleTabCountByPage,
  };
}
