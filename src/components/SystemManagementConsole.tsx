import React, { useEffect, useMemo, useState } from 'react';
import {
  AtSign,
  Ban,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileSearch,
  History,
  KeyRound,
  LayoutGrid,
  List,
  Lock,
  Mail,
  MapPin,
  Minus,
  Pencil,
  Phone,
  Plus,
  Search,
  Shield,
  ShieldAlert,
  Trash2,
  Truck,
  Unlock,
  Upload,
  User,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AuditActionType,
  AuditLogEntry,
  AuditStatus,
  FleetVehicle,
  HistoryActionEntry,
  PublicSystemUser,
  RbacAction,
  RbacPageId,
  RolePermissionMatrix,
  RolePreset,
} from '../types/logistics.ts';
import { apiRequest } from '../lib/api.ts';
import { downloadSafeCsv } from '../lib/exports.ts';
import {
  createEmptyMatrix,
  getRolePermissionStats,
  getTotalApplicablePowers,
  hasPermission,
  isActionApplicable,
  normalizePermissionMatrix,
  RBAC_ACTIONS,
  RBAC_PAGES,
} from '../lib/rbac.ts';
import { FormModal } from './FormModal.tsx';
import { BANNER_GLASS_PRIMARY_BTN, FilterTabGroup, PageTabBar } from './PageTabBar.tsx';
import { PageToolbar, ToolbarSearch, ToolbarSelect } from './PageToolbar.tsx';
import { ToolbarDataMenu } from './ToolbarDataMenu.tsx';
import { useTranslation } from '../context/LocaleContext.tsx';

interface SystemManagementConsoleProps {
  users: PublicSystemUser[];
  roles: RolePreset[];
  vehicles: FleetVehicle[];
  historyActions: HistoryActionEntry[];
  auditLogs: AuditLogEntry[];
  permissions: RolePermissionMatrix;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onDataChanged: () => void;
}

const AUDIT_ACTIONS: Array<'All' | AuditActionType> = [
  'All',
  'CREATE',
  'UPDATE',
  'DELETE',
  'LOGIN',
  'PERMISSION_CHANGE',
  'ACCOUNT_LOCK',
  'EXPORT',
  'SYSTEM',
];

const AUDIT_STATUSES: Array<'All' | AuditStatus> = ['All', 'Success', 'Warning', 'Failed', 'Flagged'];

export const SystemManagementConsole: React.FC<SystemManagementConsoleProps> = ({
  users,
  roles,
  vehicles,
  historyActions,
  auditLogs,
  permissions,
  searchQuery: controlledSearch,
  onSearchChange,
  onDataChanged,
}) => {
  const { locale, tr, tVal } = useTranslation();
  const [localSearch, setLocalSearch] = useState('');
  const activeQuery = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setActiveQuery = onSearchChange ?? setLocalSearch;
  const [activeTab, setActiveTab] = useState<'users' | 'roles' | 'history' | 'audit'>('users');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // User CRUD & Dossier state
  const [editingUser, setEditingUser] = useState<PublicSystemUser | null>(null);
  const [dossierUser, setDossierUser] = useState<PublicSystemUser | null>(null);
  const [showUserForm, setShowUserForm] = useState(false);
  const [uUsername, setUUsername] = useState('');
  const [uFullName, setUFullName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPhone, setUPhone] = useState('');
  const [uRoleId, setURoleId] = useState(roles[2]?.id || roles[0]?.id || '');
  const [uTerminal, setUTerminal] = useState('Muqdisho Port HQ');
  const [uRegion, setURegion] = useState('Banaadir');
  const [uLinkedDriver, setULinkedDriver] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uStatus, setUStatus] = useState<PublicSystemUser['status']>('Active');
  const [uAvatarUrl, setUAvatarUrl] = useState('');
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [showUPassword, setShowUPassword] = useState(false);
  const [userFormError, setUserFormError] = useState<string | null>(null);

  // Roles & Matrix Editor state
  const [selectedRoleId, setSelectedRoleId] = useState<string>(roles[2]?.id || roles[0]?.id || '');
  const [draftRoleName, setDraftRoleName] = useState('');
  const [draftRoleDesc, setDraftRoleDesc] = useState('');
  const [draftMatrix, setDraftMatrix] = useState<RolePermissionMatrix | null>(null);
  const [creatingNewRole, setCreatingNewRole] = useState(false);
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [matrixSearch, setMatrixSearch] = useState('');
  const [collapsedMatrixModules, setCollapsedMatrixModules] = useState<Record<string, boolean>>({});

  // User & Role filter state
  const userQuery = activeQuery;
  const setUserQuery = setActiveQuery;
  const [userStatusFilter, setUserStatusFilter] = useState<'All' | 'Active' | 'Locked'>('All');
  const roleQuery = activeQuery;
  const setRoleQuery = setActiveQuery;
  const [roleTypeFilter, setRoleTypeFilter] = useState<'All' | 'Locked' | 'Custom'>('All');
  const [rolesViewMode, setRolesViewMode] = useState<'cards' | 'table'>('cards');

  // History filter
  const historyQuery = activeQuery;
  const setHistoryQuery = setActiveQuery;
  const [historyModule, setHistoryModule] = useState('All');

  // Security Audit filter & modal
  const auditQuery = activeQuery;
  const setAuditQuery = setActiveQuery;
  const [auditActionFilter, setAuditActionFilter] = useState<'All' | AuditActionType>('All');
  const [auditStatusFilter, setAuditStatusFilter] = useState<'All' | AuditStatus>('All');
  const [selectedAudit, setSelectedAudit] = useState<AuditLogEntry | null>(null);

  const canReadUsers = hasPermission(permissions, 'management', 'users', 'read');
  const canReadRoles = hasPermission(permissions, 'management', 'roles', 'read');
  const canReadHistory = hasPermission(permissions, 'management', 'history', 'read');
  const canReadAudit = hasPermission(permissions, 'management', 'audit', 'read');
  const canUsersWrite = hasPermission(permissions, 'management', 'users', 'write');
  const canUsersUpdate = hasPermission(permissions, 'management', 'users', 'update');
  const canUsersExport = hasPermission(permissions, 'management', 'users', 'export');
  const canRolesWrite = hasPermission(permissions, 'management', 'roles', 'write');
  const canRolesUpdate = hasPermission(permissions, 'management', 'roles', 'update');
  const canRolesExport = hasPermission(permissions, 'management', 'roles', 'export');
  const canHistoryExport = hasPermission(permissions, 'management', 'history', 'export');
  const canAuditExport = hasPermission(permissions, 'management', 'audit', 'export');
  const [matrixStateFilter, setMatrixStateFilter] = useState<'all' | 'granted' | 'locked'>('all');

  useEffect(() => {
    const allowed: Array<'users' | 'roles' | 'history' | 'audit'> = [];
    if (canReadUsers) allowed.push('users');
    if (canReadRoles) allowed.push('roles');
    if (canReadHistory) allowed.push('history');
    if (canReadAudit) allowed.push('audit');
    if (allowed.length > 0 && !allowed.includes(activeTab)) {
      setActiveTab(allowed[0]);
    }
  }, [canReadUsers, canReadRoles, canReadHistory, canReadAudit, activeTab]);

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (userStatusFilter !== 'All' && u.status !== userStatusFilter) return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.roleName.toLowerCase().includes(q) ||
        (u.terminal || '').toLowerCase().includes(q)
      );
    });
  }, [users, userQuery, userStatusFilter]);

  const filteredRoles = useMemo(() => {
    const q = roleQuery.trim().toLowerCase();
    return roles.filter((r) => {
      const isSuperLocked = r.id === 'role-super-admin';
      if (roleTypeFilter === 'Locked' && !isSuperLocked) return false;
      if (roleTypeFilter === 'Custom' && isSuperLocked) return false;
      if (!q) return true;
      return r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q);
    });
  }, [roles, roleQuery, roleTypeFilter]);

  const selectedRole = roles.find((r) => r.id === selectedRoleId) ?? roles[0];

  const liveDossierUser = useMemo(
    () => (dossierUser ? users.find((u) => u.id === dossierUser.id) ?? dossierUser : null),
    [dossierUser, users]
  );

  const dossierRole = useMemo(
    () => (liveDossierUser ? roles.find((r) => r.id === liveDossierUser.roleId) : undefined),
    [liveDossierUser, roles]
  );

  const dossierVehicle = useMemo(
    () =>
      liveDossierUser?.linkedDriverId
        ? vehicles.find((v) => v.id === liveDossierUser.linkedDriverId)
        : undefined,
    [liveDossierUser, vehicles]
  );

  const dossierAudits = useMemo(() => {
    if (!liveDossierUser) return [];
    return auditLogs
      .filter((a) => a.actorId === liveDossierUser.id || a.actorName === liveDossierUser.fullName)
      .slice(0, 5);
  }, [liveDossierUser, auditLogs]);

  const dossierAuditCount = useMemo(() => {
    if (!liveDossierUser) return 0;
    return auditLogs.filter(
      (a) => a.actorId === liveDossierUser.id || a.actorName === liveDossierUser.fullName
    ).length;
  }, [liveDossierUser, auditLogs]);

  const dossierHistoryCount = useMemo(() => {
    if (!liveDossierUser) return 0;
    return historyActions.filter((h) => h.actorName === liveDossierUser.fullName).length;
  }, [liveDossierUser, historyActions]);

  const activeMatrix: RolePermissionMatrix = useMemo(() => {
    if (draftMatrix) return draftMatrix;
    return selectedRole ? selectedRole.permissions : createEmptyMatrix(false);
  }, [draftMatrix, selectedRole]);

  const startSelectRole = (role: RolePreset) => {
    setCreatingNewRole(false);
    setSelectedRoleId(role.id);
    setDraftRoleName(role.name);
    setDraftRoleDesc(role.description);
    setDraftMatrix(normalizePermissionMatrix(role.permissions, role.id));
    setMatrixSearch('');
    setMatrixStateFilter('all');
    setCollapsedMatrixModules({});
    setShowRoleModal(true);
  };

  const startCreateRole = () => {
    setCreatingNewRole(true);
    setDraftRoleName('');
    setDraftRoleDesc('');
    setDraftMatrix(createEmptyMatrix(false));
    setMatrixSearch('');
    setMatrixStateFilter('all');
    setCollapsedMatrixModules({});
    setShowRoleModal(true);
  };

  const startCloneRole = (role: RolePreset) => {
    setCreatingNewRole(true);
    setDraftRoleName(`${tVal(role.name)} (${tr('Copy')})`);
    setDraftRoleDesc(tVal(role.description));
    setDraftMatrix(normalizePermissionMatrix(role.permissions));
    setMatrixSearch('');
    setMatrixStateFilter('all');
    setCollapsedMatrixModules({});
    setShowRoleModal(true);
  };

  const totalMatrixPowers = useMemo(() => getTotalApplicablePowers(), []);

  const countGrantedPermissions = (matrix: RolePermissionMatrix) =>
    getRolePermissionStats(matrix).grantedCount;

  const getRoleCoverage = (matrix: RolePermissionMatrix) => {
    const stats = getRolePermissionStats(matrix);
    return {
      grantedCount: stats.grantedCount,
      accessiblePages: stats.accessiblePages.map((p) => tVal(p.label)),
      accessibleTabCountByPage: stats.accessibleTabCountByPage,
      percent: stats.percent,
    };
  };

  const isSelectedRoleSuperAdmin = !creatingNewRole && selectedRole?.id === 'role-super-admin';
  const isMatrixEditable = (creatingNewRole || (Boolean(selectedRole) && !isSelectedRoleSuperAdmin)) && canRolesUpdate;

  const toggleMatrixCell = (pageId: RbacPageId, tabId: string, action: RbacAction) => {
    if (!isMatrixEditable) return;
    const pageDef = RBAC_PAGES.find((p) => p.id === pageId);
    const tabDef = pageDef?.tabs.find((t) => t.id === tabId);
    if (!tabDef || !isActionApplicable(tabDef, action)) return;

    const clone = normalizePermissionMatrix(activeMatrix);
    const nextVal = !clone[pageId][tabId][action];
    clone[pageId][tabId][action] = nextVal;

    // Smart access cascade:
    // Disabling 'read' locks all actions on that tab so no orphan permissions remain.
    // Enabling any mutating/export action automatically enables 'read' so the tab is reachable.
    if (action === 'read' && !nextVal) {
      for (const act of RBAC_ACTIONS) {
        clone[pageId][tabId][act] = false;
      }
    } else if (action !== 'read' && nextVal && isActionApplicable(tabDef, 'read')) {
      clone[pageId][tabId].read = true;
    }
    setDraftMatrix(clone);
  };

  const setAllMatrixPermissions = (enabled: boolean) => {
    if (!isMatrixEditable) return;
    setDraftMatrix(createEmptyMatrix(enabled));
  };

  const applyReadOnlyMatrix = () => {
    if (!isMatrixEditable) return;
    const next = createEmptyMatrix(false);
    for (const page of RBAC_PAGES) {
      for (const tab of page.tabs) {
        if (isActionApplicable(tab, 'read')) {
          next[page.id][tab.id].read = true;
        }
      }
    }
    setDraftMatrix(next);
  };

  const applyFieldOpsMatrix = () => {
    if (!isMatrixEditable) return;
    const next = createEmptyMatrix(false);
    for (const page of RBAC_PAGES) {
      for (const tab of page.tabs) {
        if (page.id === 'management') continue;
        if (page.id === 'settings' && !['appearance', 'security'].includes(tab.id)) continue;
        if (page.id === 'map' && tab.id === 'active_drivers') continue;
        if (isActionApplicable(tab, 'read')) next[page.id][tab.id].read = true;
        if (
          ['map', 'customers', 'fleet', 'epod', 'inventory', 'notifications'].includes(page.id) &&
          isActionApplicable(tab, 'write')
        ) {
          next[page.id][tab.id].write = true;
        }
        if (
          ['map', 'epod', 'notifications', 'settings'].includes(page.id) &&
          isActionApplicable(tab, 'update')
        ) {
          next[page.id][tab.id].update = true;
        }
      }
    }
    setDraftMatrix(next);
  };

  const toggleModulePermissions = (pageId: RbacPageId) => {
    if (!isMatrixEditable) return;
    const page = RBAC_PAGES.find((p) => p.id === pageId);
    if (!page) return;
    const allChecked = page.tabs.every((t) =>
      RBAC_ACTIONS.every(
        (action) => !isActionApplicable(t, action) || Boolean(activeMatrix[pageId]?.[t.id]?.[action])
      )
    );
    const clone = normalizePermissionMatrix(activeMatrix);
    for (const tab of page.tabs) {
      for (const action of RBAC_ACTIONS) {
        clone[pageId][tab.id][action] = isActionApplicable(tab, action) ? !allChecked : false;
      }
    }
    setDraftMatrix(clone);
  };

  const toggleActionColumnPermissions = (action: RbacAction) => {
    if (!isMatrixEditable) return;
    const allChecked = RBAC_PAGES.every((page) =>
      page.tabs.every(
        (t) => !isActionApplicable(t, action) || Boolean(activeMatrix[page.id]?.[t.id]?.[action])
      )
    );
    const clone = normalizePermissionMatrix(activeMatrix);
    for (const page of RBAC_PAGES) {
      for (const tab of page.tabs) {
        if (!isActionApplicable(tab, action)) continue;
        clone[page.id][tab.id][action] = !allChecked;
        if (action === 'read' && allChecked) {
          for (const act of RBAC_ACTIONS) clone[page.id][tab.id][act] = false;
        } else if (action !== 'read' && !allChecked && isActionApplicable(tab, 'read')) {
          clone[page.id][tab.id].read = true;
        }
      }
    }
    setDraftMatrix(clone);
  };

  const toggleTabRowPermissions = (pageId: RbacPageId, tabId: string) => {
    if (!isMatrixEditable) return;
    const pageDef = RBAC_PAGES.find((p) => p.id === pageId);
    const tabDef = pageDef?.tabs.find((t) => t.id === tabId);
    if (!tabDef) return;
    const allChecked = RBAC_ACTIONS.every(
      (action) => !isActionApplicable(tabDef, action) || Boolean(activeMatrix[pageId]?.[tabId]?.[action])
    );
    const clone = normalizePermissionMatrix(activeMatrix);
    for (const action of RBAC_ACTIONS) {
      clone[pageId][tabId][action] = isActionApplicable(tabDef, action) ? !allChecked : false;
    }
    setDraftMatrix(clone);
  };

  const filteredMatrixPages = useMemo(() => {
    const q = matrixSearch.trim().toLowerCase();
    return RBAC_PAGES.map((page) => {
      const pageMatches =
        !q ||
        tVal(page.label).toLowerCase().includes(q) ||
        page.label.toLowerCase().includes(q) ||
        page.description.toLowerCase().includes(q);
      const matchingTabs = page.tabs.filter((t) => {
        const textOk =
          pageMatches ||
          tVal(t.label).toLowerCase().includes(q) ||
          t.label.toLowerCase().includes(q) ||
          t.controls.toLowerCase().includes(q);
        if (!textOk) return false;
        const hasRead = Boolean(activeMatrix[page.id]?.[t.id]?.read);
        if (matrixStateFilter === 'granted' && !hasRead) return false;
        if (matrixStateFilter === 'locked' && hasRead) return false;
        return true;
      });
      if (matchingTabs.length === 0) return null;
      return { ...page, tabs: matchingTabs };
    }).filter((p): p is (typeof RBAC_PAGES)[number] => p !== null);
  }, [matrixSearch, matrixStateFilter, activeMatrix, tVal]);

  const areAllMatrixModulesCollapsed =
    RBAC_PAGES.length > 0 && RBAC_PAGES.every((p) => Boolean(collapsedMatrixModules[p.id]));

  const toggleAllMatrixModules = () => {
    if (areAllMatrixModulesCollapsed) {
      setCollapsedMatrixModules({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const p of RBAC_PAGES) next[p.id] = true;
    setCollapsedMatrixModules(next);
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      if (creatingNewRole) {
        const res = await apiRequest<{ role: RolePreset }>('/api/management/roles', {
          method: 'POST',
          body: JSON.stringify({
            name: draftRoleName,
            description: draftRoleDesc,
            permissions: activeMatrix,
          }),
        });
        setCreatingNewRole(false);
        setSelectedRoleId(res.role.id);
        setDraftMatrix(null);
        setShowRoleModal(false);
        setFeedback(tr('Created custom role preset "{0}".', res.role.name));
      } else if (selectedRole && selectedRole.id !== 'role-super-admin') {
        await apiRequest(`/api/management/roles/${selectedRole.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: draftRoleName || selectedRole.name,
            description: draftRoleDesc || selectedRole.description,
            permissions: activeMatrix,
          }),
        });
        setDraftMatrix(null);
        setShowRoleModal(false);
        setFeedback(
          tr('Saved RBAC permission matrix for "{0}".', draftRoleName || selectedRole.name)
        );
      }
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr('Unable to save role.'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRole = async (role: RolePreset) => {
    if (role.id === 'role-super-admin') return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/management/roles/${role.id}`, { method: 'DELETE' });
      setDraftMatrix(null);
      setShowRoleModal(false);
      setSelectedRoleId(roles[0]?.id || '');
      setFeedback(tr('Deleted role preset "{0}".', role.name));
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr('Unable to delete role.'));
    } finally {
      setBusy(false);
    }
  };

  const openCreateUser = () => {
    setEditingUser(null);
    setUUsername('');
    setUFullName('');
    setUEmail('');
    setUPhone('+252 63 ');
    setURoleId(roles[2]?.id || roles[0]?.id || '');
    setUTerminal('Muqdisho Port HQ');
    setURegion('Banaadir');
    setULinkedDriver('');
    setUPassword('');
    setUStatus('Active');
    setUAvatarUrl('');
    setShowUPassword(false);
    setUserFormError(null);
    setShowUserForm(true);
  };

  const openEditUser = (u: PublicSystemUser) => {
    setEditingUser(u);
    setUUsername(u.username);
    setUFullName(u.fullName);
    setUEmail(u.email);
    setUPhone(u.phone);
    setURoleId(u.roleId);
    setUTerminal(u.terminal || '');
    setURegion(u.region || '');
    setULinkedDriver(u.linkedDriverId || '');
    setUPassword('');
    setUStatus(u.status);
    setUAvatarUrl(u.avatarUrl || '');
    setShowUPassword(false);
    setUserFormError(null);
    setShowUserForm(true);
  };

  const processAvatarFile = async (file: File) => {
    setUserFormError(null);
    if (!file.type.startsWith('image/')) {
      setUserFormError(tr('Please upload a valid image file (PNG, JPG, or WebP).'));
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setUserFormError(tr('Profile image must be smaller than 8 MB.'));
      return;
    }

    setAvatarBusy(true);
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error(tr('Could not decode selected image.')));
        el.src = objectUrl;
      });

      const targetSize = 256;
      const minSide = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
      const sx = Math.max(0, ((img.naturalWidth || img.width) - minSide) / 2);
      const sy = Math.max(0, ((img.naturalHeight || img.height) - minSide) / 2);

      const canvas = document.createElement('canvas');
      canvas.width = targetSize;
      canvas.height = targetSize;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error(tr('Image processing is not available in this browser.'));

      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, targetSize, targetSize);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
      setUAvatarUrl(dataUrl);
    } catch (err) {
      setUserFormError(err instanceof Error ? err.message : tr('Unable to process uploaded photo.'));
    } finally {
      URL.revokeObjectURL(objectUrl);
      setAvatarBusy(false);
    }
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    setUserFormError(null);
    try {
      if (editingUser) {
        await apiRequest(`/api/management/users/${editingUser.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName: uFullName.trim(),
            email: uEmail.trim(),
            phone: uPhone.trim(),
            roleId: uRoleId,
            terminal: uTerminal.trim(),
            region: uRegion.trim(),
            status: uStatus,
            avatarUrl: uAvatarUrl,
            linkedDriverId: uLinkedDriver || undefined,
            password: uPassword || undefined,
          }),
        });
        setFeedback(tr('Updated account @{0}.', editingUser.username));
      } else {
        await apiRequest('/api/management/users', {
          method: 'POST',
          body: JSON.stringify({
            username: uUsername.trim(),
            fullName: uFullName.trim(),
            email: uEmail.trim(),
            phone: uPhone.trim(),
            roleId: uRoleId,
            terminal: uTerminal.trim(),
            region: uRegion.trim(),
            status: uStatus,
            avatarUrl: uAvatarUrl || undefined,
            linkedDriverId: uLinkedDriver || undefined,
            password: uPassword || undefined,
          }),
        });
        setFeedback(tr('Provisioned new user @{0}.', uUsername.trim().replace(/^@/, '')));
      }
      setShowUserForm(false);
      onDataChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : tr('Unable to save user.');
      setUserFormError(msg);
      setFeedback(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleSetUserStatus = async (u: PublicSystemUser, status: PublicSystemUser['status']) => {
    setBusy(true);
    try {
      await apiRequest(`/api/management/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setFeedback(tr('Account @{0} set to {1}.', u.username, tVal(status)));
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr('Unable to change account status.'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteUser = async (u: PublicSystemUser) => {
    setBusy(true);
    try {
      await apiRequest(`/api/management/users/${u.id}`, { method: 'DELETE' });
      setFeedback(tr('Deleted user @{0}.', u.username));
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr('Unable to delete user.'));
    } finally {
      setBusy(false);
    }
  };

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    return historyActions.filter((h) => {
      if (historyModule !== 'All' && h.module !== historyModule) return false;
      if (!q) return true;
      return (
        h.summary.toLowerCase().includes(q) ||
        h.actorName.toLowerCase().includes(q) ||
        (h.entityCode || '').toLowerCase().includes(q) ||
        h.action.toLowerCase().includes(q)
      );
    });
  }, [historyActions, historyQuery, historyModule]);

  const filteredAudits = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    return auditLogs.filter((a) => {
      if (auditActionFilter !== 'All' && a.actionType !== auditActionFilter) return false;
      if (auditStatusFilter !== 'All' && a.status !== auditStatusFilter) return false;
      if (!q) return true;
      return (
        a.summary.toLowerCase().includes(q) ||
        a.actorName.toLowerCase().includes(q) ||
        a.resource.toLowerCase().includes(q) ||
        a.ipAddress.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditQuery, auditActionFilter, auditStatusFilter]);

  const handleExportAuditCsv = async () => {
    downloadSafeCsv(
      `sahan-xamuul-security-audit-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Timestamp', 'Action Type', 'Status', 'Actor', 'Role', 'Resource', 'Summary', 'IP Address', 'Device'],
      filteredAudits.map((a) => [
        a.timestamp,
        a.actionType,
        a.status,
        a.actorName,
        a.actorRole,
        a.resource,
        a.summary,
        a.ipAddress,
        a.deviceInfo,
      ])
    );
    try {
      await apiRequest('/api/management/audit/export-event', {
        method: 'POST',
        body: JSON.stringify({ resource: 'security-audit/csv', rowCount: filteredAudits.length }),
      });
      onDataChanged();
    } catch {
      // ignore audit callback error
    }
  };

  const groupedHistory = useMemo(() => {
    const groups: Array<{ dateKey: string; label: string; items: HistoryActionEntry[] }> = [];
    const byKey = new Map<string, { dateKey: string; label: string; items: HistoryActionEntry[] }>();
    const now = new Date();
    const toLocalDateKey = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const todayKey = toLocalDateKey(now);
    const yesterdayDate = new Date(now);
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterdayKey = toLocalDateKey(yesterdayDate);

    for (const item of filteredHistory) {
      const dt = new Date(item.timestamp);
      const valid = !Number.isNaN(dt.getTime());
      const dateKey = valid ? toLocalDateKey(dt) : 'unknown';
      let bucket = byKey.get(dateKey);
      if (!bucket) {
        const label =
          dateKey === todayKey
            ? tr('Today')
            : dateKey === yesterdayKey
            ? tr('Yesterday')
            : valid
            ? dt.toLocaleDateString(locale, {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })
            : item.timestamp;
        bucket = { dateKey, label, items: [] };
        byKey.set(dateKey, bucket);
        groups.push(bucket);
      }
      bucket.items.push(item);
    }
    return groups;
  }, [filteredHistory, locale, tr]);

  const getHistoryModuleIcon = (moduleName: string) => {
    switch (moduleName) {
      case 'Dispatch':
      case 'Fleet':
        return <Truck className="h-4 w-4" />;
      case 'Telemetry':
        return <MapPin className="h-4 w-4" />;
      case 'Customers':
        return <Users className="h-4 w-4" />;
      case 'ePOD':
        return <CheckCircle2 className="h-4 w-4" />;
      case 'Management':
        return <Shield className="h-4 w-4" />;
      default:
        return <History className="h-4 w-4" />;
    }
  };

  return (
    <div className="space-y-5">
      <PageTabBar
        icon={Shield}
        title={tr('System Management & Access Control')}
        subtitle={tr('Provision operator accounts, configure granular RBAC permission presets, and inspect audit logs.')}
        tabs={[
          ...(canReadUsers
            ? [{ id: 'users' as const, label: tr('System Users'), icon: Users, count: users.length }]
            : []),
          ...(canReadRoles
            ? [{ id: 'roles' as const, label: tr('Roles & Powers'), icon: Shield, count: roles.length }]
            : []),
          ...(canReadHistory
            ? [{ id: 'history' as const, label: tr('History Actions'), icon: History, count: historyActions.length }]
            : []),
          ...(canReadAudit
            ? [{ id: 'audit' as const, label: tr('Security Audit'), icon: FileSearch, count: auditLogs.length }]
            : []),
        ]}
        activeTab={activeTab}
        onChange={setActiveTab}
        actions={
          <>
            {activeTab === 'users' && canUsersWrite && (
              <button
                type="button"
                onClick={openCreateUser}
                className={BANNER_GLASS_PRIMARY_BTN}
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>{tr('Add System User')}</span>
              </button>
            )}
            {activeTab === 'roles' && canRolesWrite && (
              <button
                type="button"
                onClick={startCreateRole}
                className={BANNER_GLASS_PRIMARY_BTN}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{tr('New Role Preset')}</span>
              </button>
            )}
          </>
        }
        toolbarActions={
          <ToolbarDataMenu
            exportConfig={
              activeTab === 'users'
                ? canUsersExport
                  ? {
                      fileNameBase: 'sahan-xamuul-users',
                      pdfTitle: 'System Users Directory',
                      headers: ['Full Name', 'Username', 'Email', 'Phone', 'Role', 'Terminal', 'Region', 'Status'],
                      rows: filteredUsers.map((u) => [
                        u.fullName,
                        `@${u.username}`,
                        u.email,
                        u.phone || '-',
                        u.roleName,
                        u.terminal || '-',
                        u.region || '-',
                        u.status,
                      ]),
                    }
                  : undefined
                : activeTab === 'roles'
                ? canRolesExport
                  ? {
                      fileNameBase: 'sahan-xamuul-roles',
                      pdfTitle: 'RBAC Roles & Permission Presets',
                      headers: ['Role Name', 'Type', 'Granted Powers', 'Total Controls', 'Coverage %', 'Assigned Users', 'Updated At'],
                      rows: filteredRoles.map((r) => {
                        const stats = getRolePermissionStats(r.permissions);
                        return [
                          r.name,
                          r.id === 'role-super-admin' ? 'Protected Super Admin' : 'Editable',
                          stats.grantedCount,
                          stats.totalPowers,
                          `${stats.percent}%`,
                          users.filter((u) => u.roleId === r.id).length,
                          new Date(r.updatedAt).toLocaleString(locale),
                        ];
                      }),
                    }
                  : undefined
                : activeTab === 'history'
                ? canHistoryExport
                  ? {
                      fileNameBase: 'sahan-xamuul-history',
                      pdfTitle: 'Operational History Actions',
                      headers: ['Timestamp', 'Module', 'Action', 'Entity Code', 'Actor', 'Role', 'Summary'],
                      rows: filteredHistory.map((h) => [
                        new Date(h.timestamp).toLocaleString(locale),
                        h.module,
                        h.action,
                        h.entityCode || '-',
                        h.actorName,
                        h.actorRole,
                        h.summary,
                      ]),
                    }
                  : undefined
                : canAuditExport
                ? {
                    fileNameBase: 'sahan-xamuul-security-audit',
                    pdfTitle: 'Security Audit Trail',
                    headers: ['Timestamp', 'Action Type', 'Status', 'Actor', 'Role', 'Resource', 'Summary', 'IP Address'],
                    rows: filteredAudits.map((a) => [
                      a.timestamp,
                      a.actionType,
                      a.status,
                      a.actorName,
                      a.actorRole,
                      a.resource,
                      a.summary,
                      a.ipAddress,
                    ]),
                    onAfterExport: (format) => {
                      void apiRequest('/api/management/audit/export-event', {
                        method: 'POST',
                        body: JSON.stringify({
                          resource: `security-audit/${format}`,
                          rowCount: filteredAudits.length,
                        }),
                      })
                        .then(() => onDataChanged())
                        .catch(() => {});
                    },
                  }
                : undefined
            }
            importConfig={
              activeTab === 'users' &&
              (canUsersWrite || hasPermission(permissions, 'management', 'users', 'import'))
                ? {
                    entityLabel: tr('System Users'),
                    templateFileName: 'sahan-system-users-template.csv',
                    templateHeaders: [
                      'fullName',
                      'username',
                      'email',
                      'phone',
                      'roleName',
                      'terminal',
                      'region',
                      'tempPassword',
                    ],
                    templateSampleRows: [
                      [
                        'Axmed Nuur Xasan',
                        'axmed.dispatcher',
                        'axmed.nuur@sahanxamuul.so',
                        '+252 63 400 2211',
                        'Lead Dispatcher',
                        'Hargeysa Hub',
                        'Maroodi Jeex',
                        'Sahan2026!',
                      ],
                    ],
                    onImportRows: async (records) => {
                      const res = await apiRequest<{ imported: number; skipped: number }>(
                        '/api/bulk-import/users',
                        { method: 'POST', body: JSON.stringify({ rows: records }) }
                      );
                      onDataChanged();
                      return res;
                    },
                  }
                : undefined
            }
          />
        }
      />

      {/* Unified Summary Strip */}
      <section
        aria-label={tr('System management summary')}
        className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden grid grid-cols-2 lg:grid-cols-4"
      >
        <div className="px-4 sm:px-5 py-3.5 border-e border-b lg:border-b-0 border-slate-200/80 dark:border-slate-800/80">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {tr('System Users')}
          </p>
          <p dir="ltr" className="mt-1 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 text-start">
            {users.length}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {tr(
              '{0} active, {1} locked',
              users.filter((u) => u.status === 'Active').length,
              users.filter((u) => u.status === 'Locked').length
            )}
          </p>
        </div>
        <div className="px-4 sm:px-5 py-3.5 border-b lg:border-b-0 lg:border-e border-slate-200/80 dark:border-slate-800/80">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {tr('Role Presets')}
          </p>
          <p dir="ltr" className="mt-1 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#0F4C81] dark:text-sky-400 text-start">
            {roles.length}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {tr('Granular permission matrix')}
          </p>
        </div>
        <div className="px-4 sm:px-5 py-3.5 border-e border-slate-200/80 dark:border-slate-800/80">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {tr('History Actions')}
          </p>
          <p dir="ltr" className="mt-1 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 text-start">
            {historyActions.length}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {tr('Audited operational events')}
          </p>
        </div>
        <div className="px-4 sm:px-5 py-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {tr('Security Audit Logs')}
          </p>
          <p dir="ltr" className="mt-1 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400 text-start">
            {auditLogs.length}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {tr('100% Secure integrity check')}
          </p>
        </div>
      </section>

      {feedback && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] px-4 py-3 text-xs text-slate-800 dark:text-slate-200 shadow-2xs"
        >
          <span className="font-medium">{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label={tr('Dismiss message')}
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: SYSTEM USERS */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <PageToolbar meta={tr('{0} of {1} account(s)', filteredUsers.length, users.length)}>
            <ToolbarSearch
              value={userQuery}
              onChange={setUserQuery}
              placeholder={tr('Search name, @username, role, or terminal...')}
            />
            <FilterTabGroup
              value={userStatusFilter}
              onChange={setUserStatusFilter}
              options={[
                { id: 'All', label: tr('All') },
                { id: 'Active', label: tr('Active') },
                { id: 'Locked', label: tr('Locked') },
              ]}
            />
          </PageToolbar>

          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/80 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">{tr('User & Handle')}</th>
                  <th className="px-4 py-3 font-semibold">{tr('Role')}</th>
                  <th className="px-4 py-3 font-semibold">{tr('Terminal & Region')}</th>
                  <th className="px-4 py-3 font-semibold">{tr('Status')}</th>
                  <th className="px-4 py-3 font-semibold text-end">{tr('Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                      {tr('No user accounts match the current search or status filter.')}
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const rowInitials = u.fullName
                      .split(' ')
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((part) => part[0]?.toUpperCase() || '')
                      .join('');
                    return (
                    <tr key={u.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-900/45 transition-colors">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="h-9 w-9 rounded-lg bg-[#EFF6FC] dark:bg-[#0F4C81]/30 border border-[#0F4C81]/15 dark:border-sky-500/20 text-[#0F4C81] dark:text-sky-300 font-display text-xs font-bold flex items-center justify-center shrink-0 overflow-hidden">
                            {u.avatarUrl ? (
                              <img
                                src={u.avatarUrl}
                                alt={u.fullName}
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              rowInitials || 'SX'
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">{u.fullName}</p>
                            <p dir="ltr" className="font-mono text-[11px] text-slate-500 truncate text-start">
                              @{u.username} · {u.email}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-200">{u.roleName}</td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                        {u.terminal || '—'} · {u.region || tr('Somalia')}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-semibold ${
                            u.status === 'Active'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : u.status === 'Locked'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {tVal(u.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-end">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDossierUser(u)}
                            title={tr('View user dossier & credentials')}
                            aria-label={tr('View dossier for {0}', u.fullName)}
                            className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 hover:border-[#0F4C81]/30 transition-all cursor-pointer shadow-2xs"
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                          {canUsersUpdate && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditUser(u)}
                                title={tr('Edit user account & permissions')}
                                aria-label={tr('Edit {0}', u.fullName)}
                                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 hover:border-[#0F4C81]/30 transition-all cursor-pointer shadow-2xs"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleSetUserStatus(u, u.status === 'Active' ? 'Locked' : 'Active')
                                }
                                className={`h-8 w-8 inline-flex items-center justify-center rounded-lg border transition-all cursor-pointer shadow-2xs disabled:opacity-50 ${
                                  u.status === 'Active'
                                    ? 'border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 hover:border-amber-300 dark:hover:border-amber-800'
                                    : 'border-amber-300/80 dark:border-amber-700/80 bg-amber-50/80 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 hover:border-emerald-300 dark:hover:border-emerald-800'
                                }`}
                                title={u.status === 'Active' ? tr('Lock user account') : tr('Unlock user account')}
                                aria-label={u.status === 'Active' ? tr('Lock user account') : tr('Unlock user account')}
                              >
                                {u.status === 'Active' ? (
                                  <Lock className="h-4 w-4" />
                                ) : (
                                  <Unlock className="h-4 w-4" />
                                )}
                              </button>
                              {u.roleId !== 'role-super-admin' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDeleteUser(u)}
                                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:border-rose-300 dark:hover:border-rose-800 transition-all cursor-pointer shadow-2xs disabled:opacity-50"
                                  title={tr('Delete user account')}
                                  aria-label={tr('Delete {0}', u.fullName)}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: ROLES & POWERS PRESETS */}
      {activeTab === 'roles' && (
        <div className="space-y-4">
          {/* Governance Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x rtl:divide-x-reverse divide-slate-200/80 dark:divide-slate-800/80 rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
            <div className="px-4 py-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {tr('Total Roles')}
              </p>
              <p dir="ltr" className="mt-0.5 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                {roles.length}
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {tr('Editable Roles')}
              </p>
              <p dir="ltr" className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]">
                {roles.filter((r) => r.id !== 'role-super-admin').length}
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {tr('System Modules')}
              </p>
              <p dir="ltr" className="mt-0.5 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                {RBAC_PAGES.length}
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {tr('Controllable Powers')}
              </p>
              <p dir="ltr" className="mt-0.5 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                {totalMatrixPowers}
              </p>
            </div>
          </div>

          <PageToolbar meta={tr('{0} of {1} preset(s)', filteredRoles.length, roles.length)}>
            <ToolbarSearch
              value={roleQuery}
              onChange={setRoleQuery}
              placeholder={tr('Search role name or scope...')}
            />
            <div className="flex flex-wrap items-center gap-2">
              <FilterTabGroup
                value={roleTypeFilter}
                onChange={setRoleTypeFilter}
                options={[
                  { id: 'All', label: tr('All Presets') },
                  { id: 'Locked', label: tr('Protected') },
                  { id: 'Custom', label: tr('Editable') },
                ]}
              />

              {/* Cards / Module Matrix View Switcher */}
              <div
                role="group"
                aria-label={tr('View mode')}
                className="inline-flex h-9 items-center rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-slate-50/90 dark:bg-slate-900/90 p-0.5 shrink-0"
              >
                <button
                  type="button"
                  onClick={() => setRolesViewMode('cards')}
                  title={tr('Card View')}
                  aria-label={tr('Card View')}
                  aria-pressed={rolesViewMode === 'cards'}
                  className={`h-7.5 w-8 inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                    rolesViewMode === 'cards'
                      ? 'bg-white dark:bg-slate-800 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shadow-2xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setRolesViewMode('table')}
                  title={tr('Module Matrix')}
                  aria-label={tr('Module Matrix')}
                  aria-pressed={rolesViewMode === 'table'}
                  className={`h-7.5 w-8 inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                    rolesViewMode === 'table'
                      ? 'bg-white dark:bg-slate-800 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shadow-2xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </PageToolbar>

          {filteredRoles.length === 0 ? (
            <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] px-6 py-12 text-center shadow-2xs">
              <Shield className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
              <p className="mt-2.5 text-sm font-semibold text-slate-800 dark:text-slate-200">
                {tr('No role presets match the current search or filter.')}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {(roleQuery || roleTypeFilter !== 'All') && (
                  <button
                    type="button"
                    onClick={() => {
                      setRoleQuery('');
                      setRoleTypeFilter('All');
                    }}
                    className="h-9 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {tr('Reset Filters')}
                  </button>
                )}
                {canRolesWrite && (
                  <button
                    type="button"
                    onClick={startCreateRole}
                    className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)] px-3.5 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{tr('New Role Preset')}</span>
                  </button>
                )}
              </div>
            </div>
          ) : rolesViewMode === 'cards' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredRoles.map((r) => {
                const { grantedCount, accessiblePages, percent } = getRoleCoverage(r.permissions);
                const assignedUsers = users.filter((u) => u.roleId === r.id);
                const isSuperAdminRole = r.id === 'role-super-admin';
                const canEdit = !isSuperAdminRole && canRolesUpdate;
                const hasAssignedUsers = assignedUsers.length > 0;
                const modulePreview =
                  accessiblePages.length > 0
                    ? accessiblePages.slice(0, 3).join(' · ') +
                      (accessiblePages.length > 3 ? ` +${accessiblePages.length - 3}` : '')
                    : tr('No modules granted');

                return (
                  <article
                    key={r.id}
                    className="group flex flex-col rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs hover:border-[var(--brand-primary)]/40 dark:hover:border-[var(--brand-dark-accent)]/40 transition-colors duration-200 overflow-hidden"
                  >
                    <div className="p-4 sm:p-5 flex-1 flex flex-col gap-3.5">
                      {/* Header: Role Icon, Title & Protection State */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 border ${
                              isSuperAdminRole
                                ? 'bg-slate-100/90 dark:bg-slate-800/70 border-slate-200/80 dark:border-slate-700/80 text-slate-600 dark:text-slate-300'
                                : 'bg-[var(--brand-soft)] dark:bg-sky-500/10 border-[var(--brand-primary)]/20 dark:border-[var(--brand-dark-accent)]/25 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]'
                            }`}
                          >
                            <Shield className="h-4.5 w-4.5" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                              {tVal(r.name)}
                            </h3>
                            <p className="mt-0.5 flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              {isSuperAdminRole ? (
                                <>
                                  <Lock className="h-3 w-3 shrink-0" />
                                  <span>{tr('Protected Core')}</span>
                                </>
                              ) : (
                                <>
                                  <Unlock className="h-3 w-3 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shrink-0" />
                                  <span className="text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]">
                                    {tr('Editable')}
                                  </span>
                                </>
                              )}
                            </p>
                          </div>
                        </div>

                        <span
                          dir="ltr"
                          className="font-mono text-xs font-semibold tabular-nums text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shrink-0"
                        >
                          {percent}%
                        </span>
                      </div>

                      {/* Scope Description */}
                      <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300 line-clamp-2 min-h-[2.4rem]">
                        {tVal(r.description)}
                      </p>

                      {/* Permission Coverage Bar */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-medium text-slate-500 dark:text-slate-400">
                            {tr('Permission Coverage')}
                          </span>
                          <span
                            dir="ltr"
                            className="font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200"
                          >
                            {grantedCount} / {totalMatrixPowers}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[var(--brand-primary)] transition-all duration-300"
                            style={{ width: `${Math.max(percent, grantedCount > 0 ? 4 : 0)}%` }}
                          />
                        </div>
                      </div>

                      {/* Structured Stats Strip */}
                      <div className="grid grid-cols-3 divide-x rtl:divide-x-reverse divide-slate-200/80 dark:divide-slate-800/80 rounded-xl border border-slate-200/75 dark:border-slate-800/85 bg-slate-50/70 dark:bg-slate-900/50 py-2">
                        <div className="px-2.5 text-center">
                          <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 truncate">
                            {tr('Modules')}
                          </p>
                          <p
                            dir="ltr"
                            className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100"
                          >
                            {accessiblePages.length}/{RBAC_PAGES.length}
                          </p>
                        </div>
                        <div className="px-2.5 text-center">
                          <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 truncate">
                            {tr('Granted Powers')}
                          </p>
                          <p
                            dir="ltr"
                            className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100"
                          >
                            {grantedCount}
                          </p>
                        </div>
                        <div className="px-2.5 text-center">
                          <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 truncate">
                            {tr('Assigned Users')}
                          </p>
                          <p
                            dir="ltr"
                            className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100"
                          >
                            {assignedUsers.length}
                          </p>
                        </div>
                      </div>

                      {/* Accessible Modules Summary (Unboxed Typographic Line) */}
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {modulePreview}
                      </p>
                    </div>

                    {/* Card Action Bar */}
                    <div className="px-4 py-3 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-950/35 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => startSelectRole(r)}
                        className={`flex-1 h-9 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                          canEdit
                            ? 'bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)] text-white shadow-2xs'
                            : 'border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-[var(--brand-primary)]/40 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)]'
                        }`}
                      >
                        {canEdit ? <Pencil className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        <span>{canEdit ? tr('Configure') : tr('Inspect')}</span>
                      </button>

                      {canRolesWrite && (
                        <button
                          type="button"
                          onClick={() => startCloneRole(r)}
                          title={tr('Duplicate as custom role')}
                          aria-label={tr('Duplicate {0}', tVal(r.name))}
                          className="h-9 w-9 inline-flex items-center justify-center rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] hover:border-[var(--brand-primary)]/40 transition-colors cursor-pointer shrink-0"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      )}

                      {canEdit && (
                        <button
                          type="button"
                          disabled={busy || hasAssignedUsers}
                          onClick={() => void handleDeleteRole(r)}
                          title={
                            hasAssignedUsers
                              ? tr('Reassign {0} user(s) before deleting this role', assignedUsers.length)
                              : tr('Delete role preset')
                          }
                          aria-label={tr('Delete {0}', tVal(r.name))}
                          className="h-9 w-9 inline-flex items-center justify-center rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:border-rose-300 dark:hover:border-rose-800 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-slate-400 disabled:hover:bg-white disabled:dark:hover:bg-slate-900 disabled:hover:border-slate-200/90 disabled:dark:hover:border-slate-700/80 shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            /* Global Role × 9-Module Access Comparison Matrix */
            <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-x-auto">
              <table className="w-full text-start text-xs border-collapse">
                <thead className="border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/90 dark:bg-slate-950/70 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="sticky start-0 z-10 bg-slate-50/95 dark:bg-slate-950/95 px-4 py-3 text-start font-semibold whitespace-nowrap border-e border-slate-200/70 dark:border-slate-800/70">
                      {tr('Role Preset')}
                    </th>
                    <th className="px-3 py-3 text-center font-semibold whitespace-nowrap">
                      {tr('Users')}
                    </th>
                    <th className="px-3 py-3 text-end font-semibold whitespace-nowrap border-e border-slate-200/70 dark:border-slate-800/70">
                      {tr('Coverage')}
                    </th>
                    {RBAC_PAGES.map((page) => (
                      <th
                        key={page.id}
                        title={page.description}
                        className="px-2 py-3 text-center font-semibold whitespace-nowrap max-w-[96px]"
                      >
                        <span className="block truncate text-[11px]">{tVal(page.label)}</span>
                      </th>
                    ))}
                    <th className="px-4 py-3 text-end font-semibold whitespace-nowrap border-s border-slate-200/70 dark:border-slate-800/70">
                      {tr('Actions')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                  {filteredRoles.map((r) => {
                    const { grantedCount, accessibleTabCountByPage, percent } = getRoleCoverage(r.permissions);
                    const assignedCount = users.filter((u) => u.roleId === r.id).length;
                    const isSuperAdminRole = r.id === 'role-super-admin';
                    const canEdit = !isSuperAdminRole && canRolesUpdate;
                    const hasAssignedUsers = assignedCount > 0;
                    return (
                      <tr
                        key={r.id}
                        className="group hover:bg-slate-50/80 dark:hover:bg-slate-900/45 transition-colors"
                      >
                        <td className="sticky start-0 z-10 bg-white dark:bg-[#0D1526] group-hover:bg-slate-50 dark:group-hover:bg-slate-900/85 px-4 py-3 text-start whitespace-nowrap border-e border-slate-200/70 dark:border-slate-800/70 transition-colors">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 border ${
                                isSuperAdminRole
                                  ? 'bg-slate-100/90 dark:bg-slate-800/70 border-slate-200/80 dark:border-slate-700/80 text-slate-600 dark:text-slate-300'
                                  : 'bg-[var(--brand-soft)] dark:bg-sky-500/10 border-[var(--brand-primary)]/20 dark:border-[var(--brand-dark-accent)]/25 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]'
                              }`}
                            >
                              <Shield className="h-3.5 w-3.5" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-display text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                                {tVal(r.name)}
                              </p>
                              <p className="mt-0.5 flex items-center gap-1 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                {isSuperAdminRole ? (
                                  <>
                                    <Lock className="h-2.5 w-2.5 shrink-0" />
                                    <span>{tr('Protected Core')}</span>
                                  </>
                                ) : (
                                  <>
                                    <Unlock className="h-2.5 w-2.5 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shrink-0" />
                                    <span>{tr('Editable')}</span>
                                  </>
                                )}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-center whitespace-nowrap">
                          <span dir="ltr" className="font-mono text-xs tabular-nums font-semibold text-slate-700 dark:text-slate-300">
                            {assignedCount}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-end whitespace-nowrap border-e border-slate-200/70 dark:border-slate-800/70">
                          <div className="inline-flex flex-col items-end gap-1 min-w-[84px]">
                            <span dir="ltr" className="font-mono text-[11px] tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                              {percent}%
                            </span>
                            <div className="h-1 w-20 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[var(--brand-primary)]"
                                style={{ width: `${Math.max(percent, grantedCount > 0 ? 4 : 0)}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        {RBAC_PAGES.map((page) => {
                          const openTabs = accessibleTabCountByPage[page.id] ?? 0;
                          const totalTabs = page.tabs.length;
                          const isFull = openTabs === totalTabs && totalTabs > 0;
                          const isPartial = openTabs > 0 && openTabs < totalTabs;
                          return (
                            <td key={page.id} className="px-1.5 py-2.5 text-center whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => startSelectRole(r)}
                                title={`${tVal(r.name)} · ${tVal(page.label)}: ${openTabs}/${totalTabs}`}
                                aria-label={`${tVal(r.name)} ${tVal(page.label)} ${openTabs} of ${totalTabs}`}
                                className={`mx-auto inline-flex h-7 min-w-[44px] items-center justify-center gap-1 rounded-md px-1.5 font-mono text-[11px] tabular-nums transition-colors cursor-pointer ${
                                  isFull
                                    ? 'bg-[var(--brand-soft)] dark:bg-sky-500/15 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] font-semibold hover:opacity-85'
                                    : isPartial
                                    ? 'bg-slate-100/90 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-200/80 dark:hover:bg-slate-700/80'
                                    : 'text-slate-300 dark:text-slate-600 hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
                                }`}
                              >
                                {isFull ? (
                                  <>
                                    <Check className="h-3 w-3 shrink-0 stroke-[2.5]" />
                                    <span dir="ltr">{openTabs}/{totalTabs}</span>
                                  </>
                                ) : isPartial ? (
                                  <span dir="ltr">{openTabs}/{totalTabs}</span>
                                ) : (
                                  <Minus className="h-3.5 w-3.5 shrink-0" />
                                )}
                              </button>
                            </td>
                          );
                        })}
                        <td className="px-4 py-3 text-end whitespace-nowrap border-s border-slate-200/70 dark:border-slate-800/70">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => startSelectRole(r)}
                              className={`h-8 inline-flex items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                canEdit
                                  ? 'bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)] text-white shadow-2xs'
                                  : 'border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] hover:border-[var(--brand-primary)]/40'
                              }`}
                              title={
                                canEdit
                                  ? tr('Configure Permission Matrix')
                                  : tr('Inspect Permission Matrix')
                              }
                            >
                              {canEdit ? <Pencil className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              <span>{canEdit ? tr('Configure') : tr('Inspect')}</span>
                            </button>
                            {canRolesWrite && (
                              <button
                                type="button"
                                onClick={() => startCloneRole(r)}
                                title={tr('Duplicate as custom role')}
                                aria-label={tr('Duplicate {0}', tVal(r.name))}
                                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-300 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] hover:border-[var(--brand-primary)]/40 transition-colors cursor-pointer"
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                disabled={busy || hasAssignedUsers}
                                onClick={() => void handleDeleteRole(r)}
                                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:border-rose-300 dark:hover:border-rose-800 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-slate-400 disabled:hover:bg-white disabled:dark:hover:bg-slate-900 disabled:hover:border-slate-200/90 disabled:dark:hover:border-slate-700/80"
                                title={
                                  hasAssignedUsers
                                    ? tr('Reassign {0} user(s) before deleting this role', assignedCount)
                                    : tr('Delete role preset')
                                }
                                aria-label={tr('Delete {0}', tVal(r.name))}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: HISTORY ACTIONS */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          <PageToolbar
            meta={tr('{0} of {1} event(s)', filteredHistory.length, historyActions.length)}
            actions={
              historyQuery || historyModule !== 'All' ? (
                <button
                  type="button"
                  onClick={() => {
                    setHistoryQuery('');
                    setHistoryModule('All');
                  }}
                  className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-[var(--brand-primary)]/40 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>{tr('Reset Filters')}</span>
                </button>
              ) : undefined
            }
          >
            <ToolbarSearch
              value={historyQuery}
              onChange={setHistoryQuery}
              placeholder={tr('Search operational timeline...')}
            />
            <ToolbarSelect
              ariaLabel={tr('Filter by module')}
              value={historyModule}
              onChange={setHistoryModule}
            >
              <option value="All">{tr('All Modules')}</option>
              <option value="Dispatch">{tVal('Dispatch')}</option>
              <option value="Telemetry">{tVal('Telemetry')}</option>
              <option value="Customers">{tVal('Customers')}</option>
              <option value="Fleet">{tVal('Fleet')}</option>
              <option value="ePOD">{tVal('ePOD')}</option>
              <option value="Inventory">{tVal('Inventory')}</option>
              <option value="Management">{tVal('Management')}</option>
            </ToolbarSelect>
          </PageToolbar>

          <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
            {groupedHistory.length === 0 ? (
              <div className="px-4 py-12 text-center">
                <History className="h-8 w-8 mx-auto text-slate-300 dark:text-slate-600 mb-2.5" />
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {tr('No operational history events match the current filter.')}
                </p>
                {(historyQuery || historyModule !== 'All') && (
                  <button
                    type="button"
                    onClick={() => {
                      setHistoryQuery('');
                      setHistoryModule('All');
                    }}
                    className="mt-3 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] hover:border-[var(--brand-primary)]/40 cursor-pointer"
                  >
                    {tr('Reset Filters')}
                  </button>
                )}
              </div>
            ) : (
              groupedHistory.map((group, idx) => (
                <section key={group.dateKey}>
                  <div
                    className={`px-4 sm:px-5 py-2.5 bg-slate-50/85 dark:bg-slate-950/60 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-2 ${
                      idx > 0 ? 'border-t' : ''
                    }`}
                  >
                    <h3 className="font-display text-xs font-bold text-slate-800 dark:text-slate-200">
                      {group.label}
                    </h3>
                    <span
                      dir="ltr"
                      className="font-mono text-[11px] font-medium tabular-nums text-slate-500 dark:text-slate-400"
                    >
                      {tr('{0} event(s)', group.items.length)}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-200/75 dark:divide-slate-800/75">
                    {group.items.map((h) => {
                      const eventDate = new Date(h.timestamp);
                      const timeLabel = !Number.isNaN(eventDate.getTime())
                        ? eventDate.toLocaleTimeString(locale, {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : h.timestamp;

                      return (
                        <div
                          key={h.id}
                          className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 hover:bg-slate-50/80 dark:hover:bg-slate-900/45 transition-colors"
                        >
                          <div className="flex items-start gap-3.5 min-w-0 flex-1">
                            <div className="h-9 w-9 rounded-xl border border-[var(--brand-primary)]/15 dark:border-[var(--brand-dark-accent)]/25 bg-[var(--brand-soft)] dark:bg-sky-500/10 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] flex items-center justify-center shrink-0 mt-0.5">
                              {getHistoryModuleIcon(h.module)}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                                <span className="font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]">
                                  {tVal(h.module)}
                                </span>
                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                  ·
                                </span>
                                <span dir="ltr" className="font-mono font-medium text-slate-600 dark:text-slate-300">
                                  {h.action}
                                </span>
                                {h.entityCode && (
                                  <>
                                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                      ·
                                    </span>
                                    <span
                                      dir="ltr"
                                      className="font-mono font-semibold text-slate-900 dark:text-slate-100"
                                    >
                                      {h.entityCode}
                                    </span>
                                  </>
                                )}
                              </div>
                              <p className="mt-1 text-xs sm:text-[13px] font-medium text-slate-900 dark:text-slate-100 leading-relaxed">
                                {h.summary}
                              </p>
                            </div>
                          </div>

                          <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 sm:gap-0.5 shrink-0 ps-12.5 sm:ps-0 text-xs">
                            <p className="font-semibold text-slate-700 dark:text-slate-200 truncate max-w-[220px] sm:max-w-none">
                              {h.actorName}{' '}
                              <span className="font-normal text-slate-500 dark:text-slate-400">
                                · {h.actorRole}
                              </span>
                            </p>
                            <p
                              dir="ltr"
                              title={eventDate.toLocaleString(locale)}
                              className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400"
                            >
                              <Clock className="h-3 w-3 text-slate-400 shrink-0" />
                              <span>{timeLabel}</span>
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 4: SECURITY AUDIT */}
      {activeTab === 'audit' && (
        <div className="space-y-4">
          <PageToolbar
            meta={tr('{0} of {1} log(s)', filteredAudits.length, auditLogs.length)}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {(auditQuery || auditActionFilter !== 'All' || auditStatusFilter !== 'All') && (
                  <button
                    type="button"
                    onClick={() => {
                      setAuditQuery('');
                      setAuditActionFilter('All');
                      setAuditStatusFilter('All');
                    }}
                    className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-[var(--brand-primary)]/40 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>{tr('Reset Filters')}</span>
                  </button>
                )}
                {canAuditExport && (
                  <button
                    type="button"
                    onClick={() => void handleExportAuditCsv()}
                    className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[var(--brand-primary)]/40 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-2xs"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{tr('Export Audit CSV')}</span>
                  </button>
                )}
              </div>
            }
          >
            <ToolbarSearch
              value={auditQuery}
              onChange={setAuditQuery}
              placeholder={tr('Search actor, resource, or IP...')}
            />
            <div className="flex flex-wrap items-center gap-2">
              <FilterTabGroup
                value={auditStatusFilter}
                onChange={setAuditStatusFilter}
                options={AUDIT_STATUSES.map((s) => ({
                  id: s,
                  label: tVal(s),
                }))}
              />
              <ToolbarSelect
                ariaLabel={tr('Filter by audit action')}
                value={auditActionFilter}
                onChange={(v) => setAuditActionFilter(v as 'All' | AuditActionType)}
              >
                {AUDIT_ACTIONS.map((a) => (
                  <option key={a} value={a}>
                    {tr('Action: {0}', tVal(a))}
                  </option>
                ))}
              </ToolbarSelect>
            </div>
          </PageToolbar>

          {/* Desktop Audit Table (md+) */}
          <div className="hidden md:block rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/85 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 text-start font-semibold whitespace-nowrap">{tr('Timestamp')}</th>
                  <th className="px-4 py-3 text-start font-semibold whitespace-nowrap">{tr('Type & Status')}</th>
                  <th className="px-4 py-3 text-start font-semibold whitespace-nowrap">{tr('Actor')}</th>
                  <th className="px-4 py-3 text-start font-semibold">{tr('Summary')}</th>
                  <th className="px-4 py-3 text-start font-semibold whitespace-nowrap">{tr('IP / Client')}</th>
                  <th className="px-4 py-3 text-end font-semibold whitespace-nowrap">{tr('Inspect')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {filteredAudits.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center">
                      <FileSearch className="h-8 w-8 mx-auto text-slate-300 dark:text-slate-600 mb-2.5" />
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {tr('No security audit logs match the selected criteria.')}
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredAudits.map((a) => (
                    <tr
                      key={a.id}
                      className="hover:bg-slate-50/85 dark:hover:bg-slate-900/45 transition-colors"
                    >
                      <td
                        dir="ltr"
                        className="px-4 py-3.5 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap text-start"
                      >
                        {new Date(a.timestamp).toLocaleString(locale)}
                      </td>
                      <td className="px-4 py-3.5 text-start whitespace-nowrap">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {tVal(a.actionType)}
                        </span>
                        <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                        <span
                          className={`font-semibold ${
                            a.status === 'Success'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : a.status === 'Warning'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {tVal(a.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-start whitespace-nowrap">
                        <p className="font-semibold text-slate-900 dark:text-slate-100">{a.actorName}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">{a.actorRole}</p>
                      </td>
                      <td className="px-4 py-3.5 text-start max-w-md">
                        <p className="font-medium text-slate-800 dark:text-slate-200 truncate" title={a.summary}>
                          {a.summary}
                        </p>
                        <p dir="ltr" className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate text-start">
                          {a.resource}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-start">
                        <p dir="ltr" className="font-mono text-[11px] tabular-nums font-medium text-slate-700 dark:text-slate-300 text-start">
                          {a.ipAddress}
                        </p>
                        <p dir="ltr" className="mt-0.5 font-mono text-[11px] text-slate-400 truncate max-w-[150px] text-start">
                          {a.deviceInfo}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-end whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedAudit(a)}
                          className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] hover:border-[var(--brand-primary)]/40 transition-all cursor-pointer shadow-2xs"
                          title={tr('View audit event details')}
                          aria-label={tr('Inspect audit entry for {0}', a.actorName)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>{tr('Details')}</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Responsive Audit Cards (< md) */}
          <div className="md:hidden space-y-2.5">
            {filteredAudits.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] px-4 py-10 text-center">
                <FileSearch className="h-8 w-8 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {tr('No security audit logs match the selected criteria.')}
                </p>
              </div>
            ) : (
              filteredAudits.map((a) => (
                <article
                  key={a.id}
                  className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {tVal(a.actionType)}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span
                        className={`font-semibold shrink-0 ${
                          a.status === 'Success'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : a.status === 'Warning'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {tVal(a.status)}
                      </span>
                    </div>
                    <span dir="ltr" className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {new Date(a.timestamp).toLocaleDateString(locale)}
                    </span>
                  </div>

                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-relaxed">
                      {a.summary}
                    </p>
                    <p dir="ltr" className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate text-start">
                      {a.resource}
                    </p>
                  </div>

                  <div className="pt-2.5 border-t border-slate-200/75 dark:border-slate-800/75 flex items-center justify-between gap-2 text-[11px]">
                    <div className="min-w-0 text-slate-600 dark:text-slate-300 truncate">
                      <span className="font-semibold">{a.actorName}</span>
                      <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                      <span dir="ltr" className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {a.ipAddress}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedAudit(a)}
                      className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors cursor-pointer shrink-0"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>{tr('Details')}</span>
                    </button>
                  </div>
                </article>
              ))
            )}
          </div>
        </div>
      )}

      {/* Role Preset & Permission Matrix Popup Modal */}
      <FormModal
        open={showRoleModal}
        onClose={() => setShowRoleModal(false)}
        title={
          creatingNewRole
            ? tr('Create Custom Role Preset')
            : tr('{0} Permission Matrix', tVal(selectedRole?.name || tr('Role')))
        }
        subtitle={
          isSelectedRoleSuperAdmin
            ? tr('Protected core preset (read-only safety lock).')
            : !isMatrixEditable
            ? tr('Read-only permission view.')
            : tr('Lock or grant access across every page, tab, section, and button in real time.')
        }
        icon={<Shield className="h-4 w-4" />}
        size="2xl"
        bodyClassName="flex-1 min-h-0 flex flex-col overflow-hidden"
      >
        {(() => {
          const matrixCoverage = getRoleCoverage(activeMatrix);
          const assignedUsersCount =
            !creatingNewRole && selectedRole
              ? users.filter((u) => u.roleId === selectedRole.id).length
              : 0;
          const isFilteringMatrix = Boolean(matrixSearch.trim()) || matrixStateFilter !== 'all';

          return (
            <form onSubmit={handleSaveRole} className="flex-1 min-h-0 flex flex-col">
              {/* Top Role Identity, Coverage & Controls (Pinned) */}
              <div className="px-4 sm:px-6 pt-4 pb-3.5 border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-950/35 space-y-3 shrink-0">
                {isMatrixEditable ? (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          {tr('Role Name')}
                        </label>
                        <input
                          type="text"
                          required
                          value={draftRoleName}
                          onChange={(e) => setDraftRoleName(e.target.value)}
                          placeholder={tr('e.g. Regional Port Coordinator')}
                          className="w-full h-9 rounded-xl border border-slate-300/90 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:border-[var(--brand-primary)] focus:outline-none transition-colors"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          {tr('Operational Scope')}
                        </label>
                        <input
                          type="text"
                          value={draftRoleDesc}
                          onChange={(e) => setDraftRoleDesc(e.target.value)}
                          placeholder={tr('Describe corridor responsibilities...')}
                          className="w-full h-9 rounded-xl border border-slate-300/90 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:border-[var(--brand-primary)] focus:outline-none transition-colors"
                        />
                      </div>
                    </div>
                    {!creatingNewRole && assignedUsersCount > 0 && (
                      <div className="flex items-center gap-2 rounded-lg border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25 px-3 py-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-200">
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {tr(
                            'Saving changes updates access immediately for {0} assigned user(s).',
                            assignedUsersCount
                          )}
                        </span>
                      </div>
                    )}
                  </div>
                ) : selectedRole ? (
                  <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/75 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-2xs">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold">
                        <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                          <Lock className="h-3 w-3 text-slate-400" />
                          <span>
                            {isSelectedRoleSuperAdmin ? tr('Protected Core') : tr('Read-Only View')}
                          </span>
                        </span>
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                          <Users className="h-3 w-3 text-slate-400" />
                          <span dir="ltr" className="font-mono tabular-nums">
                            {assignedUsersCount}
                          </span>
                          <span>{tr('Assigned Users')}</span>
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {tVal(selectedRole.description)}
                      </p>
                    </div>
                    {canRolesWrite && (
                      <button
                        type="button"
                        onClick={() => startCloneRole(selectedRole)}
                        className="h-8 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/80 px-3 text-xs font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] hover:border-[var(--brand-primary)]/45 hover:bg-[var(--brand-soft)] dark:hover:bg-sky-500/15 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        <span>{tr('Duplicate as custom role')}</span>
                      </button>
                    )}
                  </div>
                ) : null}

                {/* Coverage Summary Row */}
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/75 px-3 py-2 shadow-2xs">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-medium text-slate-500 dark:text-slate-400">
                      {tr('Permission Coverage')}
                    </span>
                    <span
                      dir="ltr"
                      className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100"
                    >
                      {matrixCoverage.grantedCount} / {totalMatrixPowers}
                    </span>
                    <span
                      dir="ltr"
                      className="font-mono text-[11px] font-bold tabular-nums text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]"
                    >
                      ({matrixCoverage.percent}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-24 sm:w-36 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden shrink-0">
                    <div
                      className="h-full rounded-full bg-[var(--brand-primary)] transition-all duration-300"
                      style={{
                        width: `${Math.max(
                          matrixCoverage.percent,
                          matrixCoverage.grantedCount > 0 ? 4 : 0
                        )}%`,
                      }}
                    />
                  </div>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 ms-auto whitespace-nowrap">
                    <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300">
                      {matrixCoverage.accessiblePages.length}/{RBAC_PAGES.length}
                    </span>{' '}
                    {tr('Modules')}
                  </span>
                </div>

                {/* Search + State Filter + Collapse + Quick Presets */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-[220px]">
                    <div className="relative flex-1 min-w-[180px] max-w-xs">
                      <Search className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        value={matrixSearch}
                        onChange={(e) => setMatrixSearch(e.target.value)}
                        placeholder={tr('Search module, tab, or button...')}
                        className="w-full h-8 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 ps-8 pe-7 text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:border-[var(--brand-primary)] focus:outline-none transition-colors"
                      />
                      {matrixSearch && (
                        <button
                          type="button"
                          onClick={() => setMatrixSearch('')}
                          aria-label={tr('Clear search')}
                          className="absolute end-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>

                    {/* All / Granted / Locked Segmented Filter */}
                    <div
                      role="group"
                      aria-label={tr('Filter by access state')}
                      className="inline-flex h-8 items-center rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 shrink-0"
                    >
                      {(
                        [
                          { id: 'all', label: tr('All') },
                          { id: 'granted', label: tr('Granted') },
                          { id: 'locked', label: tr('Locked') },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setMatrixStateFilter(opt.id)}
                          aria-pressed={matrixStateFilter === opt.id}
                          className={`h-7 rounded-md px-2 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            matrixStateFilter === opt.id
                              ? 'bg-[var(--brand-soft)] dark:bg-sky-500/15 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]'
                              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {!isFilteringMatrix && (
                      <button
                        type="button"
                        onClick={toggleAllMatrixModules}
                        className="h-8 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:border-[var(--brand-primary)]/40 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {areAllMatrixModulesCollapsed ? tr('Expand All') : tr('Collapse All')}
                      </button>
                    )}
                  </div>

                  {isMatrixEditable && (
                    <div className="inline-flex flex-wrap items-center rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setAllMatrixPermissions(true)}
                        className="h-7 rounded-md px-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-[var(--brand-soft)] dark:hover:bg-sky-500/15 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {tr('Grant All')}
                      </button>
                      <button
                        type="button"
                        onClick={applyFieldOpsMatrix}
                        className="h-7 rounded-md px-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-[var(--brand-soft)] dark:hover:bg-sky-500/15 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {tr('Field Ops')}
                      </button>
                      <button
                        type="button"
                        onClick={applyReadOnlyMatrix}
                        className="h-7 rounded-md px-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-[var(--brand-soft)] dark:hover:bg-sky-500/15 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {tr('Read Only')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAllMatrixPermissions(false)}
                        className="h-7 rounded-md px-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-950/35 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {tr('Clear All')}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Scrollable Matrix Region */}
              <div className="flex-1 min-h-0 flex flex-col px-4 sm:px-6 py-3.5 overflow-hidden">
                {filteredMatrixPages.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300/80 dark:border-slate-700/80 py-10 px-4 text-center">
                    <Search className="h-7 w-7 text-slate-300 dark:text-slate-600 mb-2" />
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {tr('No permissions match the current search or filter.')}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setMatrixSearch('');
                        setMatrixStateFilter('all');
                      }}
                      className="mt-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] hover:border-[var(--brand-primary)]/40 cursor-pointer whitespace-nowrap"
                    >
                      {tr('Reset Filters')}
                    </button>
                  </div>
                ) : (
                  <>
                    {/* Desktop Matrix Table (md+) */}
                    <div className="hidden md:block flex-1 min-h-0 overflow-auto rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs">
                      <table className="w-full text-start text-xs border-collapse">
                        <thead className="sticky top-0 z-10 bg-slate-50/95 dark:bg-slate-950/95 backdrop-blur-xs border-b border-slate-200/90 dark:border-slate-800/90 text-slate-600 dark:text-slate-300">
                          <tr>
                            <th className="px-4 py-3 text-start font-semibold whitespace-nowrap">
                              {tr('Module / Sub-Tab & Controlled Actions')}
                            </th>
                            {RBAC_ACTIONS.map((a) => (
                              <th
                                key={a}
                                className="w-24 px-2.5 py-3 text-center font-semibold capitalize whitespace-nowrap"
                              >
                                {isMatrixEditable ? (
                                  <button
                                    type="button"
                                    onClick={() => toggleActionColumnPermissions(a)}
                                    title={tr('Toggle all {0}', tVal(a))}
                                    className="inline-flex items-center justify-center rounded-md px-2 py-1 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors cursor-pointer"
                                  >
                                    {tVal(a)}
                                  </button>
                                ) : (
                                  tVal(a)
                                )}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/75 dark:divide-slate-800/75">
                          {filteredMatrixPages.map((page) => {
                            const pageTotalPowers = page.tabs.reduce(
                              (sum, t) =>
                                sum +
                                RBAC_ACTIONS.filter((action) => isActionApplicable(t, action)).length,
                              0
                            );
                            const pageGrantedPowers = page.tabs.reduce(
                              (sum, t) =>
                                sum +
                                RBAC_ACTIONS.filter(
                                  (action) =>
                                    isActionApplicable(t, action) &&
                                    Boolean(activeMatrix[page.id]?.[t.id]?.[action])
                                ).length,
                              0
                            );
                            const fullPageDef = RBAC_PAGES.find((p) => p.id === page.id) ?? page;
                            const fullPageAllChecked = fullPageDef.tabs.every((t) =>
                              RBAC_ACTIONS.every(
                                (action) =>
                                  !isActionApplicable(t, action) ||
                                  Boolean(activeMatrix[page.id]?.[t.id]?.[action])
                              )
                            );
                            const isCollapsed =
                              !isFilteringMatrix && Boolean(collapsedMatrixModules[page.id]);

                            return (
                              <React.Fragment key={page.id}>
                                <tr className="bg-slate-100/75 dark:bg-slate-900/80">
                                  <td colSpan={6} className="px-3.5 py-2">
                                    <div className="flex items-center justify-between gap-3">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setCollapsedMatrixModules((prev) => ({
                                            ...prev,
                                            [page.id]: !prev[page.id],
                                          }))
                                        }
                                        className="inline-flex items-center gap-2 text-start font-display text-xs font-bold text-slate-900 dark:text-slate-100 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors cursor-pointer min-w-0"
                                      >
                                        <ChevronDown
                                          className={`h-3.5 w-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
                                            isCollapsed ? '-rotate-90 rtl:rotate-90' : ''
                                          }`}
                                        />
                                        <span className="truncate">{tVal(page.label)}</span>
                                        <span
                                          dir="ltr"
                                          className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                                            pageGrantedPowers > 0
                                              ? 'text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]'
                                              : 'text-slate-400 dark:text-slate-500'
                                          }`}
                                        >
                                          ({pageGrantedPowers}/{pageTotalPowers})
                                        </span>
                                        <span className="hidden lg:inline text-[11px] font-normal text-slate-500 dark:text-slate-400 truncate">
                                          — {page.description}
                                        </span>
                                      </button>

                                      {isMatrixEditable && (
                                        <button
                                          type="button"
                                          onClick={() => toggleModulePermissions(page.id)}
                                          className="text-[11px] font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] hover:underline cursor-pointer shrink-0 whitespace-nowrap"
                                        >
                                          {fullPageAllChecked ? tr('Clear Module') : tr('Grant Module')}
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>

                                {!isCollapsed &&
                                  page.tabs.map((tab) => {
                                    const rowAllChecked = RBAC_ACTIONS.every(
                                      (action) =>
                                        !isActionApplicable(tab, action) ||
                                        Boolean(activeMatrix[page.id]?.[tab.id]?.[action])
                                    );
                                    return (
                                      <tr
                                        key={`${page.id}-${tab.id}`}
                                        className="hover:bg-slate-50/90 dark:hover:bg-slate-900/45 transition-colors"
                                      >
                                        <td className="px-4 py-2.5 ps-9 text-start">
                                          <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0">
                                              <p className="font-medium text-slate-800 dark:text-slate-200">
                                                {tVal(tab.label)}
                                              </p>
                                              <p className="mt-0.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                                                {tab.controls}
                                              </p>
                                            </div>
                                            {isMatrixEditable && (
                                              <button
                                                type="button"
                                                onClick={() => toggleTabRowPermissions(page.id, tab.id)}
                                                title={tr('Toggle all {0}', tVal(tab.label))}
                                                className="text-[10px] font-semibold text-slate-400 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors cursor-pointer whitespace-nowrap shrink-0 mt-0.5"
                                              >
                                                {rowAllChecked ? tr('Clear Row') : tr('Grant Row')}
                                              </button>
                                            )}
                                          </div>
                                        </td>
                                        {RBAC_ACTIONS.map((action) => {
                                          const applicable = isActionApplicable(tab, action);
                                          if (!applicable) {
                                            return (
                                              <td
                                                key={action}
                                                className="px-2.5 py-2 text-center"
                                                title={tr('Not applicable for this tab')}
                                              >
                                                <span
                                                  aria-label={tr('Not applicable')}
                                                  className="mx-auto inline-flex h-6 w-6 items-center justify-center text-slate-300 dark:text-slate-700 font-mono text-xs select-none"
                                                >
                                                  —
                                                </span>
                                              </td>
                                            );
                                          }
                                          const checked = Boolean(activeMatrix[page.id]?.[tab.id]?.[action]);
                                          return (
                                            <td key={action} className="px-2.5 py-2 text-center">
                                              <button
                                                type="button"
                                                role="switch"
                                                aria-checked={checked}
                                                disabled={!isMatrixEditable}
                                                onClick={() => toggleMatrixCell(page.id, tab.id, action)}
                                                aria-label={`${tVal(page.label)} · ${tVal(tab.label)} · ${tVal(action)}`}
                                                className={`mx-auto h-6 w-6 rounded-lg border inline-flex items-center justify-center transition-colors ${
                                                  checked
                                                    ? 'bg-[var(--brand-primary)] border-[var(--brand-primary)] text-white shadow-2xs'
                                                    : isMatrixEditable
                                                    ? 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-transparent hover:border-[var(--brand-primary)]'
                                                    : 'bg-slate-100/80 dark:bg-slate-900/70 border-slate-200/90 dark:border-slate-800 text-slate-300 dark:text-slate-700'
                                                } ${isMatrixEditable ? 'cursor-pointer' : 'cursor-default'}`}
                                              >
                                                {checked ? (
                                                  <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                                                ) : !isMatrixEditable ? (
                                                  <Minus className="h-3 w-3" />
                                                ) : null}
                                              </button>
                                            </td>
                                          );
                                        })}
                                      </tr>
                                    );
                                  })}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile Responsive Matrix Cards (< md) */}
                    <div className="md:hidden flex-1 min-h-0 overflow-y-auto space-y-2.5 pe-0.5">
                      {filteredMatrixPages.map((page) => {
                        const pageTotalPowers = page.tabs.reduce(
                          (sum, t) =>
                            sum +
                            RBAC_ACTIONS.filter((action) => isActionApplicable(t, action)).length,
                          0
                        );
                        const pageGrantedPowers = page.tabs.reduce(
                          (sum, t) =>
                            sum +
                            RBAC_ACTIONS.filter(
                              (action) =>
                                isActionApplicable(t, action) &&
                                Boolean(activeMatrix[page.id]?.[t.id]?.[action])
                            ).length,
                          0
                        );
                        const fullPageDef = RBAC_PAGES.find((p) => p.id === page.id) ?? page;
                        const fullPageAllChecked = fullPageDef.tabs.every((t) =>
                          RBAC_ACTIONS.every(
                            (action) =>
                              !isActionApplicable(t, action) ||
                              Boolean(activeMatrix[page.id]?.[t.id]?.[action])
                          )
                        );
                        const isCollapsed =
                          !isFilteringMatrix && Boolean(collapsedMatrixModules[page.id]);

                        return (
                          <div
                            key={page.id}
                            className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-slate-900/60 overflow-hidden shadow-2xs"
                          >
                            <div className="px-3.5 py-2.5 bg-slate-50/90 dark:bg-slate-950/70 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setCollapsedMatrixModules((prev) => ({
                                    ...prev,
                                    [page.id]: !prev[page.id],
                                  }))
                                }
                                className="inline-flex items-center gap-2 font-display text-xs font-bold text-slate-900 dark:text-slate-100 cursor-pointer min-w-0"
                              >
                                <ChevronDown
                                  className={`h-3.5 w-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
                                    isCollapsed ? '-rotate-90 rtl:rotate-90' : ''
                                  }`}
                                />
                                <span className="truncate">{tVal(page.label)}</span>
                                <span
                                  dir="ltr"
                                  className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                                    pageGrantedPowers > 0
                                      ? 'text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  {pageGrantedPowers}/{pageTotalPowers}
                                </span>
                              </button>
                              {isMatrixEditable && (
                                <button
                                  type="button"
                                  onClick={() => toggleModulePermissions(page.id)}
                                  className="text-[11px] font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] cursor-pointer shrink-0 whitespace-nowrap"
                                >
                                  {fullPageAllChecked ? tr('Clear Module') : tr('Grant Module')}
                                </button>
                              )}
                            </div>

                            {!isCollapsed && (
                              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                                {page.tabs.map((tab) => {
                                  const rowAllChecked = RBAC_ACTIONS.every(
                                    (action) =>
                                      !isActionApplicable(tab, action) ||
                                      Boolean(activeMatrix[page.id]?.[tab.id]?.[action])
                                  );
                                  return (
                                    <div key={`${page.id}-${tab.id}`} className="p-3 space-y-2">
                                      <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0">
                                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                            {tVal(tab.label)}
                                          </p>
                                          <p className="mt-0.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                                            {tab.controls}
                                          </p>
                                        </div>
                                        {isMatrixEditable && (
                                          <button
                                            type="button"
                                            onClick={() => toggleTabRowPermissions(page.id, tab.id)}
                                            className="text-[10px] font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] cursor-pointer whitespace-nowrap shrink-0"
                                          >
                                            {rowAllChecked ? tr('Clear Row') : tr('Grant Row')}
                                          </button>
                                        )}
                                      </div>
                                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                                        {RBAC_ACTIONS.filter((action) =>
                                          isActionApplicable(tab, action)
                                        ).map((action) => {
                                          const checked = Boolean(activeMatrix[page.id]?.[tab.id]?.[action]);
                                          return (
                                            <button
                                              key={action}
                                              type="button"
                                              role="switch"
                                              aria-checked={checked}
                                              disabled={!isMatrixEditable}
                                              onClick={() => toggleMatrixCell(page.id, tab.id, action)}
                                              className={`h-9 rounded-lg border px-2.5 flex items-center justify-between gap-1.5 text-[11px] font-semibold transition-colors ${
                                                checked
                                                  ? 'bg-[var(--brand-soft)] dark:bg-sky-500/15 border-[var(--brand-primary)]/40 dark:border-[var(--brand-dark-accent)]/40 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]'
                                                  : 'bg-slate-50/70 dark:bg-slate-900 border-slate-200/90 dark:border-slate-700/80 text-slate-500 dark:text-slate-400'
                                              } ${isMatrixEditable ? 'cursor-pointer' : 'cursor-default'}`}
                                            >
                                              <span className="capitalize truncate">{tVal(action)}</span>
                                              {checked ? (
                                                <Check className="h-3.5 w-3.5 shrink-0 stroke-[2.5]" />
                                              ) : (
                                                <Minus className="h-3 w-3 shrink-0 opacity-40" />
                                              )}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              {/* Pinned Footer Actions */}
              <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div>
                  {!creatingNewRole && selectedRole && !isSelectedRoleSuperAdmin && canRolesUpdate && (
                    <button
                      type="button"
                      disabled={busy || assignedUsersCount > 0}
                      title={
                        assignedUsersCount > 0
                          ? tr('Reassign {0} user(s) before deleting this role', assignedUsersCount)
                          : tr('Delete role preset')
                      }
                      onClick={() => void handleDeleteRole(selectedRole)}
                      className="h-9 rounded-xl border border-rose-300 dark:border-rose-800/80 px-3.5 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      {tr('Delete Role')}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 ms-auto">
                  <button
                    type="button"
                    onClick={() => setShowRoleModal(false)}
                    className="h-9 rounded-xl border border-slate-300/90 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {tr('Close')}
                  </button>
                  {isMatrixEditable && (
                    <button
                      type="submit"
                      disabled={busy}
                      className="h-9 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)] px-5 text-xs font-semibold text-white shadow-2xs disabled:opacity-50 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      {busy ? tr('Saving...') : tr('Save Permission Matrix')}
                    </button>
                  )}
                </div>
              </div>
            </form>
          );
        })()}
      </FormModal>

      {/* User Create / Edit Modal */}
      <FormModal
        open={showUserForm}
        onClose={() => setShowUserForm(false)}
        title={
          editingUser
            ? tr('Modify Personnel Record')
            : tr('Provision New System User')
        }
        size="xl"
      >
        {(() => {
          const selectedPreset = roles.find((r) => r.id === uRoleId);
          const cleanPreviewHandle = (uUsername || 'username').trim().replace(/^@/, '');
          const statusColorClass =
            uStatus === 'Active'
              ? 'text-emerald-600 dark:text-emerald-400'
              : uStatus === 'Locked'
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-rose-600 dark:text-rose-400';

          return (
            <form onSubmit={handleSaveUser} className="space-y-6 text-xs">
              {userFormError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/80 dark:bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200"
                >
                  <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                  <span className="font-medium leading-relaxed">{userFormError}</span>
                </div>
              )}

              {/* Top Profile Identity & Photo Header Strip */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file) void processAvatarFile(file);
                }}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800/80"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="relative h-14 w-14 rounded-2xl bg-[#EFF6FC] dark:bg-[#0F4C81]/30 border border-slate-200/80 dark:border-slate-700/80 text-[#0F4C81] dark:text-sky-300 font-display text-base font-bold flex items-center justify-center shrink-0 overflow-hidden shadow-2xs">
                    {uAvatarUrl ? (
                      <img
                        src={uAvatarUrl}
                        alt={uFullName || tr('User profile preview')}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      (uFullName
                        .split(' ')
                        .filter(Boolean)
                        .slice(0, 2)
                        .map((p) => p[0]?.toUpperCase() || '')
                        .join('') || <Camera className="h-5 w-5 opacity-70" />)
                    )}
                  </div>

                  <div className="min-w-0">
                    <p className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                      {uFullName.trim() || tr('New Operator')}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                      <span dir="ltr">@{cleanPreviewHandle}</span>
                      <span aria-hidden="true">·</span>
                      <span>{selectedPreset?.name || tr('Role')}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-semibold ${statusColorClass}`}>
                        {tVal(uStatus)}
                      </span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
                      {tr('JPG, PNG or WEBP · Auto-optimized')}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <label className="h-9 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors cursor-pointer whitespace-nowrap">
                    <Upload className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                    <span>
                      {avatarBusy
                        ? tr('Processing...')
                        : uAvatarUrl
                        ? tr('Change Photo')
                        : tr('Upload Photo')}
                    </span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      disabled={avatarBusy}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void processAvatarFile(file);
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>

                  {uAvatarUrl && (
                    <button
                      type="button"
                      onClick={() => setUAvatarUrl('')}
                      title={tr('Delete Photo')}
                      aria-label={tr('Delete Photo')}
                      className="h-9 inline-flex items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/75 dark:bg-rose-950/35 px-3.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-100/75 dark:hover:bg-rose-950/55 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{tr('Delete Photo')}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Section 01: Identity & Contact Information */}
              <div className="space-y-4">
                <h4 className="font-display text-xs font-bold text-slate-900 dark:text-slate-100">
                  {tr('01. Identity & Contact Information')}
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="user-form-fullname"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {tr('Full Name')} <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <User className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        id="user-form-fullname"
                        type="text"
                        required
                        value={uFullName}
                        onChange={(e) => setUFullName(e.target.value)}
                        placeholder={tr('e.g. Farah Hassan Ali')}
                        className="w-full h-11 rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-900/90 ps-10 pe-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-[#0F4C81] dark:focus:border-sky-500 focus:ring-2 focus:ring-[#0F4C81]/10 dark:focus:ring-sky-500/15 focus:outline-none transition-all"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="user-form-username"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {tr('System Username')} <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <AtSign className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        id="user-form-username"
                        dir="ltr"
                        type="text"
                        required
                        disabled={Boolean(editingUser)}
                        value={uUsername}
                        onChange={(e) => setUUsername(e.target.value)}
                        placeholder="farah.ops"
                        className="w-full h-11 rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-900/90 ps-10 pe-3.5 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-[#0F4C81] dark:focus:border-sky-500 focus:ring-2 focus:ring-[#0F4C81]/10 dark:focus:ring-sky-500/15 focus:outline-none transition-all disabled:bg-slate-50/70 dark:disabled:bg-slate-900/50 disabled:opacity-75 disabled:cursor-not-allowed"
                      />
                    </div>
                  </div>

                  <div className="sm:col-span-2">
                    <label
                      htmlFor="user-form-email"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {tr('Work Email')} <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        id="user-form-email"
                        dir="ltr"
                        type="email"
                        required
                        value={uEmail}
                        onChange={(e) => setUEmail(e.target.value)}
                        placeholder="operator@sahanxamuul.so"
                        className="w-full h-11 rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-900/90 ps-10 pe-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-[#0F4C81] dark:focus:border-sky-500 focus:ring-2 focus:ring-[#0F4C81]/10 dark:focus:ring-sky-500/15 focus:outline-none transition-all"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 02: Credentials, Role & Access Status */}
              <div className="space-y-4 pt-5 border-t border-slate-100 dark:border-slate-800/80">
                <h4 className="font-display text-xs font-bold text-slate-900 dark:text-slate-100">
                  {tr('02. Credentials, Role & Access Status')}
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="user-form-password"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {editingUser ? tr('Reset Password (optional)') : tr('Initial Account Password')}
                      {!editingUser && <span className="text-rose-500"> *</span>}
                    </label>
                    <div className="relative">
                      <KeyRound className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        id="user-form-password"
                        dir="ltr"
                        type={showUPassword ? 'text' : 'password'}
                        minLength={6}
                        value={uPassword}
                        onChange={(e) => setUPassword(e.target.value)}
                        placeholder={
                          editingUser
                            ? tr('Leave blank to keep existing password')
                            : tr('Enter at least 6 characters')
                        }
                        className="w-full h-11 rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-900/90 ps-10 pe-11 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-[#0F4C81] dark:focus:border-sky-500 focus:ring-2 focus:ring-[#0F4C81]/10 dark:focus:ring-sky-500/15 focus:outline-none transition-all"
                      />
                      <button
                        type="button"
                        onClick={() => setShowUPassword((prev) => !prev)}
                        aria-label={showUPassword ? tr('Hide password') : tr('Show password')}
                        className="absolute end-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showUPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="user-form-role"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {tr('Role Assignment')}
                    </label>
                    <div className="relative">
                      <Shield className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <select
                        id="user-form-role"
                        value={uRoleId}
                        onChange={(e) => setURoleId(e.target.value)}
                        className="w-full h-11 appearance-none rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-900/90 ps-10 pe-9 text-sm font-medium text-slate-900 dark:text-slate-100 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-[#0F4C81] dark:focus:border-sky-500 focus:ring-2 focus:ring-[#0F4C81]/10 dark:focus:ring-sky-500/15 focus:outline-none transition-all cursor-pointer"
                      >
                        {roles.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute end-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    </div>
                  </div>
                </div>

                {/* Account Registry Status Segmented Selector */}
                <div>
                  <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {tr('Account Registry Status')}
                  </span>
                  <div className="grid grid-cols-3 gap-1 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/75 dark:bg-slate-900/60 p-1">
                    {(
                      [
                        {
                          value: 'Active',
                          label: tVal('Active'),
                          icon: UserCheck,
                          activeClass:
                            'bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 shadow-2xs',
                        },
                        {
                          value: 'Locked',
                          label: tVal('Locked'),
                          icon: Lock,
                          activeClass:
                            'bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 shadow-2xs',
                        },
                        {
                          value: 'Disabled',
                          label: tVal('Disabled'),
                          icon: Ban,
                          activeClass:
                            'bg-white dark:bg-slate-800 border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300 shadow-2xs',
                        },
                      ] as const
                    ).map((opt) => {
                      const StatusIcon = opt.icon;
                      const isSelected = uStatus === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setUStatus(opt.value)}
                          className={`h-10 rounded-lg inline-flex items-center justify-center gap-2 text-xs font-semibold transition-all cursor-pointer ${
                            isSelected
                              ? opt.activeClass
                              : 'border border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          <StatusIcon className="h-3.5 w-3.5 shrink-0" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Section 03: Station, Contact & Fleet Link */}
              <div className="space-y-4 pt-5 border-t border-slate-100 dark:border-slate-800/80">
                <h4 className="font-display text-xs font-bold text-slate-900 dark:text-slate-100">
                  {tr('03. Corridor Station, Phone & Fleet Assignment')}
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="user-form-phone"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {tr('Phone Number')}
                    </label>
                    <div className="relative">
                      <Phone className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        id="user-form-phone"
                        dir="ltr"
                        type="tel"
                        value={uPhone}
                        onChange={(e) => setUPhone(e.target.value)}
                        placeholder="+252 63 500 0000"
                        className="w-full h-11 rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-900/90 ps-10 pe-3.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 placeholder:text-slate-400 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-[#0F4C81] dark:focus:border-sky-500 focus:ring-2 focus:ring-[#0F4C81]/10 dark:focus:ring-sky-500/15 focus:outline-none transition-all"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="user-form-vehicle"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {tr('Linked Vehicle / Driver Unit')}
                    </label>
                    <div className="relative">
                      <Truck className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <select
                        id="user-form-vehicle"
                        value={uLinkedDriver}
                        onChange={(e) => setULinkedDriver(e.target.value)}
                        className="w-full h-11 appearance-none rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-900/90 ps-10 pe-9 text-sm text-slate-900 dark:text-slate-100 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-[#0F4C81] dark:focus:border-sky-500 focus:ring-2 focus:ring-[#0F4C81]/10 dark:focus:ring-sky-500/15 focus:outline-none transition-all cursor-pointer"
                      >
                        <option value="">{tr('None (Office / Hub Staff)')}</option>
                        {vehicles.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.plateNumber} — {v.driverName}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute end-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="user-form-terminal"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {tr('Terminal Hub')}
                    </label>
                    <div className="relative">
                      <MapPin className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        id="user-form-terminal"
                        type="text"
                        list="sahan-terminal-options"
                        value={uTerminal}
                        onChange={(e) => setUTerminal(e.target.value)}
                        placeholder="Muqdisho Port HQ"
                        className="w-full h-11 rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-900/90 ps-10 pe-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-[#0F4C81] dark:focus:border-sky-500 focus:ring-2 focus:ring-[#0F4C81]/10 dark:focus:ring-sky-500/15 focus:outline-none transition-all"
                      />
                    </div>
                    <datalist id="sahan-terminal-options">
                      <option value="Muqdisho Port HQ" />
                      <option value="Berbera Port Hub" />
                      <option value="Bosaso Terminal" />
                      <option value="Hargeisa Inland Depot" />
                      <option value="Kismayo Port" />
                      <option value="Garowe Hub" />
                      <option value="Beledweyne Transit" />
                    </datalist>
                  </div>

                  <div>
                    <label
                      htmlFor="user-form-region"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {tr('Operational Region')}
                    </label>
                    <input
                      id="user-form-region"
                      type="text"
                      list="sahan-region-options"
                      value={uRegion}
                      onChange={(e) => setURegion(e.target.value)}
                      placeholder="Banaadir"
                      className="w-full h-11 rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-900/90 px-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-[#0F4C81] dark:focus:border-sky-500 focus:ring-2 focus:ring-[#0F4C81]/10 dark:focus:ring-sky-500/15 focus:outline-none transition-all"
                    />
                    <datalist id="sahan-region-options">
                      <option value="Banaadir" />
                      <option value="Woqooyi Galbeed" />
                      <option value="Bari" />
                      <option value="Nugaal" />
                      <option value="Jubbada Hoose" />
                      <option value="Hiiraan" />
                      <option value="Bay" />
                    </datalist>
                  </div>
                </div>
              </div>

              {/* Footer Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800/80">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {tr('Fields marked with * are required.')}
                </p>
                <div className="flex items-center gap-2 ms-auto">
                  <button
                    type="button"
                    onClick={() => setShowUserForm(false)}
                    className="h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    {tr('Cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="h-9 inline-flex items-center gap-1.5 rounded-xl bg-[#0F4C81] hover:bg-[#0C3D68] px-5 text-xs font-semibold text-white shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {editingUser ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <UserPlus className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {busy
                        ? tr('Saving...')
                        : editingUser
                        ? tr('Save Changes')
                        : tr('Provision Account')}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          );
        })()}
      </FormModal>

      {/* User Dossier View Modal */}
      {liveDossierUser && (() => {
        const totalPossiblePerms = RBAC_PAGES.reduce(
          (acc, page) => acc + page.tabs.length * RBAC_ACTIONS.length,
          0
        );
        const grantedPerms = dossierRole ? countGrantedPermissions(dossierRole.permissions) : 0;
        const initials = liveDossierUser.fullName
          .split(' ')
          .filter(Boolean)
          .slice(0, 2)
          .map((part) => part[0]?.toUpperCase() || '')
          .join('');

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-3 sm:p-4"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setDossierUser(null);
            }}
            role="dialog"
            aria-modal="true"
            aria-label={tr('User dossier for {0}', liveDossierUser.fullName)}
          >
            <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xl overflow-hidden">
              {/* Header */}
              <div className="px-5 sm:px-6 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex items-start justify-between gap-4 shrink-0">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="h-12 w-12 rounded-xl bg-[#EFF6FC] dark:bg-[#0F4C81]/30 border border-[#0F4C81]/15 dark:border-sky-500/20 text-[#0F4C81] dark:text-sky-300 font-display text-sm font-bold flex items-center justify-center shrink-0 overflow-hidden">
                    {liveDossierUser.avatarUrl ? (
                      <img
                        src={liveDossierUser.avatarUrl}
                        alt={liveDossierUser.fullName}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      initials || 'UX'
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                        {liveDossierUser.fullName}
                      </h3>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold ${
                          liveDossierUser.status === 'Active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : liveDossierUser.status === 'Locked'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {liveDossierUser.status === 'Active' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{tVal(liveDossierUser.status)}</span>
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span dir="ltr" className="font-mono text-slate-700 dark:text-slate-300">
                        @{liveDossierUser.username}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[#0F4C81] dark:text-sky-400">
                        {liveDossierUser.roleName}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="font-mono text-[11px] tabular-nums">
                        ID: {liveDossierUser.id}
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDossierUser(null)}
                  aria-label={tr('Close user dossier')}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer shrink-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800/80 text-xs">
                {/* 1. Executive Summary Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-3 bg-slate-50/50 dark:bg-slate-950/35">
                  <div className="px-5 py-3.5 border-b sm:border-b-0 sm:border-e border-slate-200/80 dark:border-slate-800/80">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {tr('Granted Powers')}
                    </p>
                    <p dir="ltr" className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#0F4C81] dark:text-sky-400 text-start">
                      {grantedPerms}
                      <span className="text-xs font-normal text-slate-400">/{totalPossiblePerms}</span>
                    </p>
                  </div>
                  <div className="px-5 py-3.5 border-b sm:border-b-0 sm:border-e border-slate-200/80 dark:border-slate-800/80">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {tr('Audit Events')}
                    </p>
                    <p dir="ltr" className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 text-start">
                      {dossierAuditCount}
                    </p>
                  </div>
                  <div className="px-5 py-3.5">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {tr('Ops Actions')}
                    </p>
                    <p dir="ltr" className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 text-start">
                      {dossierHistoryCount}
                    </p>
                  </div>
                </div>

                {/* 2. Contact & Security Details Grid */}
                <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-3">
                    <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {tr('Contact & Assignment')}
                    </h4>
                    <dl className="space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Mail className="h-3.5 w-3.5" />
                          <span>{tr('Work Email')}</span>
                        </dt>
                        <dd dir="ltr" className="font-mono text-slate-900 dark:text-slate-100 text-end break-all">
                          {liveDossierUser.email}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Phone className="h-3.5 w-3.5" />
                          <span>{tr('Phone')}</span>
                        </dt>
                        <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 text-end">
                          {liveDossierUser.phone ? (
                            <span dir="ltr">{liveDossierUser.phone}</span>
                          ) : (
                            tr('Not provided')
                          )}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <MapPin className="h-3.5 w-3.5" />
                          <span>{tr('Terminal & Region')}</span>
                        </dt>
                        <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                          {liveDossierUser.terminal || tr('Unassigned')} · {liveDossierUser.region || tr('Somalia')}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Truck className="h-3.5 w-3.5" />
                          <span>{tr('Linked Fleet Unit')}</span>
                        </dt>
                        <dd className="text-end text-slate-900 dark:text-slate-100">
                          {dossierVehicle ? (
                            <span className="font-medium">
                              <span dir="ltr" className="font-mono font-semibold text-[#0F4C81] dark:text-sky-400">
                                {dossierVehicle.plateNumber}
                              </span>{' '}
                              · {tVal(dossierVehicle.vehicleType)} ({tVal(dossierVehicle.availability)})
                            </span>
                          ) : (
                            <span className="text-slate-400">{tr('No vehicle linked')}</span>
                          )}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="space-y-3">
                    <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {tr('Security & Account Lifecycle')}
                    </h4>
                    <dl className="space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Shield className="h-3.5 w-3.5" />
                          <span>{tr('Role Scope')}</span>
                        </dt>
                        <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                          {liveDossierUser.roleName}
                          {dossierRole?.locked ? tr(' (System Preset)') : tr(' (Custom)')}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Clock className="h-3.5 w-3.5" />
                          <span>{tr('Last Sign-In')}</span>
                        </dt>
                        <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 text-end">
                          {liveDossierUser.lastLoginAt ? (
                            <span dir="ltr">
                              {new Date(liveDossierUser.lastLoginAt).toLocaleString(locale)}
                            </span>
                          ) : (
                            tr('Never logged in')
                          )}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Clock className="h-3.5 w-3.5" />
                          <span>{tr('Account Created')}</span>
                        </dt>
                        <dd dir="ltr" className="font-mono tabular-nums text-slate-700 dark:text-slate-300 text-end">
                          {new Date(liveDossierUser.createdAt).toLocaleString(locale)}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Clock className="h-3.5 w-3.5" />
                          <span>{tr('Last Modified')}</span>
                        </dt>
                        <dd dir="ltr" className="font-mono tabular-nums text-slate-700 dark:text-slate-300 text-end">
                          {new Date(liveDossierUser.updatedAt).toLocaleString(locale)}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>

                {/* 3. Module Permission Coverage */}
                {dossierRole && (
                  <div className="p-5 sm:p-6 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {tr('Module Access Coverage')}
                        </h4>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {dossierRole.description}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDossierUser(null);
                          startSelectRole(dossierRole);
                        }}
                        className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 transition-colors cursor-pointer shrink-0"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        <span>{tr('Inspect Role Matrix')}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2.5 pt-1">
                      {RBAC_PAGES.map((page) => {
                        const total = page.tabs.length * RBAC_ACTIONS.length;
                        let granted = 0;
                        for (const tab of page.tabs) {
                          for (const action of RBAC_ACTIONS) {
                            if (dossierRole.permissions[page.id]?.[tab.id]?.[action]) {
                              granted += 1;
                            }
                          }
                        }
                        const pct = total > 0 ? Math.round((granted / total) * 100) : 0;

                        return (
                          <div key={page.id} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-medium text-slate-700 dark:text-slate-300 truncate">
                                {tVal(page.label)}
                              </span>
                              <span dir="ltr" className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                {granted}/{total}
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  granted === 0
                                    ? 'bg-transparent'
                                    : granted === total
                                    ? 'bg-emerald-600 dark:bg-emerald-500'
                                    : 'bg-[#0F4C81] dark:bg-sky-500'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 4. Recent Activity */}
                <div className="p-5 sm:p-6">
                  <div className="space-y-2.5">
                    <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                      <History className="h-3.5 w-3.5 text-[#0F4C81] dark:text-sky-400" />
                      <span>{tr('Recent Security Activity')}</span>
                    </h4>
                    {dossierAudits.length > 0 ? (
                      <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 border-t border-slate-200/70 dark:border-slate-800/70">
                        {dossierAudits.map((entry) => (
                          <div key={entry.id} className="py-2 space-y-0.5">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                                {tVal(entry.actionType)} ·{' '}
                                <span
                                  className={
                                    entry.status === 'Success'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : entry.status === 'Warning'
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-rose-700 dark:text-rose-400'
                                  }
                                >
                                  {tVal(entry.status)}
                                </span>
                              </span>
                              <span dir="ltr" className="font-mono tabular-nums text-slate-400 shrink-0">
                                {new Date(entry.timestamp).toLocaleDateString(locale)}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                              {entry.summary}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {tr('No recent security audit events recorded for this user.')}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Footer Quick Actions */}
              <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  {canUsersUpdate && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const target = liveDossierUser;
                          setDossierUser(null);
                          openEditUser(target);
                        }}
                        className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] hover:bg-[#0C3D68] px-3.5 text-xs font-semibold text-white transition-colors cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span>{tr('Edit Account')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleSetUserStatus(
                            liveDossierUser,
                            liveDossierUser.status === 'Active' ? 'Locked' : 'Active'
                          )
                        }
                        className={`h-9 inline-flex items-center gap-1.5 rounded-lg border px-3.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                          liveDossierUser.status === 'Active'
                            ? 'border-amber-300/80 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-amber-950/50'
                            : 'border-emerald-300/80 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50'
                        }`}
                      >
                        {liveDossierUser.status === 'Active' ? (
                          <>
                            <Lock className="h-3.5 w-3.5" />
                            <span>{tr('Lock Account')}</span>
                          </>
                        ) : (
                          <>
                            <Unlock className="h-3.5 w-3.5" />
                            <span>{tr('Unlock Account')}</span>
                          </>
                        )}
                      </button>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setDossierUser(null)}
                  className="h-9 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  {tr('Close')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Security Audit Detail Modal */}
      <FormModal
        open={Boolean(selectedAudit)}
        onClose={() => setSelectedAudit(null)}
        title={
          selectedAudit
            ? tr('Security Audit Entry — {0}', tVal(selectedAudit.actionType))
            : tr('Inspect audit log')
        }
        subtitle={
          selectedAudit
            ? new Date(selectedAudit.timestamp).toLocaleString(locale)
            : undefined
        }
        icon={<FileSearch className="h-4 w-4" />}
        size="lg"
      >
        {selectedAudit && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 flex flex-wrap items-start justify-between gap-2">
              <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 leading-relaxed flex-1">
                {selectedAudit.summary}
              </p>
              <span
                className={`inline-flex items-center gap-1 font-semibold shrink-0 ${
                  selectedAudit.status === 'Success'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : selectedAudit.status === 'Warning'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {selectedAudit.status === 'Success' ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5" />
                )}
                <span>{tVal(selectedAudit.status)}</span>
              </span>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/35 p-4">
              <div>
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {tr('Actor')}
                </dt>
                <dd className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                  {selectedAudit.actorName}{' '}
                  <span className="font-normal text-slate-500 dark:text-slate-400">
                    ({selectedAudit.actorRole})
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {tr('Action Type')}
                </dt>
                <dd dir="ltr" className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100 text-start">
                  {tVal(selectedAudit.actionType)}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {tr('Resource')}
                </dt>
                <dd dir="ltr" className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 text-start break-all">
                  {selectedAudit.resource}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {tr('IP Address')}
                </dt>
                <dd dir="ltr" className="mt-0.5 font-mono tabular-nums text-slate-800 dark:text-slate-200 text-start">
                  {selectedAudit.ipAddress}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {tr('Device / User Agent')}
                </dt>
                <dd dir="ltr" className="mt-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 break-all text-start">
                  {selectedAudit.deviceInfo}
                </dd>
              </div>
            </dl>

            {Object.keys(selectedAudit.details || {}).length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  {tr('Event Metadata')}
                </p>
                <pre
                  dir="ltr"
                  className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 font-mono text-[11px] text-slate-800 dark:text-slate-200 overflow-x-auto text-start"
                >
                  {JSON.stringify(selectedAudit.details, null, 2)}
                </pre>
              </div>
            )}

            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedAudit(null)}
                className="h-9 rounded-xl border border-slate-300/90 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {tr('Close')}
              </button>
            </div>
          </div>
        )}
      </FormModal>
    </div>
  );
};
