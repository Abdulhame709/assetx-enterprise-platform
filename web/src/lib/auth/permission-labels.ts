/**
 * Human labels for permission keys (`asset.create` → "Assets — Create").
 * Modules and actions are translated once, so new keys stay readable without
 * adding a full sentence per key. A few keys get a dedicated label.
 */

export interface PermissionLabel {
  /** Dedicated translation key, when the composed label would read badly. */
  special?: string;
  moduleKey?: string;
  actionKey?: string;
}

const SPECIAL_LABELS: Record<string, string> = {
  'export.assets': 'perm.special.exportAssets',
  'export.movements': 'perm.special.exportMovements',
  'export.inventory': 'perm.special.exportInventory',
  'export.audit': 'perm.special.exportAudit',
  'export.dashboard': 'perm.special.exportDashboard',
};

const MODULE_KEYS: Record<string, string> = {
  asset: 'perm.module.asset',
  movement: 'perm.module.movement',
  inventory: 'perm.module.inventory',
  dashboard: 'perm.module.dashboard',
  maintenance: 'perm.module.maintenance',
  report: 'perm.module.report',
  export: 'perm.module.export',
  ai: 'perm.module.ai',
  analytics: 'perm.module.analytics',
  search: 'perm.module.search',
  audit: 'perm.module.audit',
  compliance: 'perm.module.compliance',
  notification: 'perm.module.notification',
  location: 'perm.module.location',
  location_type: 'perm.module.locationType',
  category: 'perm.module.category',
  model: 'perm.module.model',
  employee: 'perm.module.employee',
  status: 'perm.module.status',
  settings: 'perm.module.settings',
  admin: 'perm.module.admin',
  import: 'perm.module.import',
};

const ACTION_KEYS: Record<string, string> = {
  view: 'perm.action.view',
  create: 'perm.action.create',
  update: 'perm.action.update',
  delete: 'perm.action.delete',
  transfer: 'perm.action.transfer',
  approve: 'perm.action.approve',
  reject: 'perm.action.reject',
  execute: 'perm.action.execute',
  verify: 'perm.action.verify',
  close: 'perm.action.close',
  export: 'perm.action.export',
  save: 'perm.action.save',
  use: 'perm.action.use',
  manage: 'perm.action.manage',
  user: 'perm.action.user',
  role: 'perm.action.role',
  global: 'perm.action.global',
  assets: 'perm.action.assets',
  movements: 'perm.action.movements',
  inventory: 'perm.action.inventory',
  dashboard: 'perm.action.dashboard',
};

/** Module precedence in the matrix; anything unknown is appended alphabetically. */
const MODULE_ORDER = [
  'asset', 'movement', 'inventory', 'maintenance', 'report', 'export', 'analytics', 'ai',
  'search', 'audit', 'compliance', 'notification', 'location', 'location_type', 'category',
  'model', 'employee', 'status', 'dashboard', 'import', 'settings', 'admin',
];

export function splitPermissionKey(key: string): { module: string; action: string } {
  const index = key.lastIndexOf('.');
  if (index <= 0) return { module: key, action: '' };
  return { module: key.slice(0, index), action: key.slice(index + 1) };
}

export function permissionLabel(key: string): PermissionLabel {
  const special = SPECIAL_LABELS[key];
  if (special) return { special };
  const { module, action } = splitPermissionKey(key);
  return {
    moduleKey: MODULE_KEYS[module] ?? 'perm.module.other',
    actionKey: ACTION_KEYS[action] ?? 'perm.action.other',
  };
}

/** Translation key for a module prefix (used as a group heading). */
export function permissionModuleLabelKey(module: string): string {
  return MODULE_KEYS[module] ?? 'perm.module.other';
}

export interface PermissionGroup {
  module: string;
  keys: string[];
}

/** Group the catalog by module, in a stable order the UI can render directly. */
export function groupPermissionKeys(keys: string[]): PermissionGroup[] {
  const groups = new Map<string, string[]>();
  for (const key of keys) {
    const { module } = splitPermissionKey(key);
    const list = groups.get(module) ?? [];
    list.push(key);
    groups.set(module, list);
  }
  const rank = (module: string) => {
    const index = MODULE_ORDER.indexOf(module);
    return index === -1 ? MODULE_ORDER.length : index;
  };
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([module, list]) => ({ module, keys: [...list].sort((a, b) => a.localeCompare(b)) }));
}
