import type { ComponentType } from 'react';
import type { ActiveModule } from '../types/accounting';

type LazyComponentModule<T extends ComponentType<any> = ComponentType<any>> = Promise<{
  default: T;
}>;

const inflightCache = new Map<string, Promise<unknown>>();
const loadedKeys = new Set<string>();

function cachedImport<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const existing = inflightCache.get(key) as Promise<T> | undefined;
  if (existing) {
    return existing;
  }

  const promise = loader()
    .then((mod) => {
      loadedKeys.add(key);
      return mod;
    })
    .catch((err) => {
      // Evict failed promises (e.g. transient offline error) so a subsequent click can retry cleanly
      inflightCache.delete(key);
      throw err;
    });

  inflightCache.set(key, promise);
  return promise;
}

// Unified module loaders shared between React.lazy() and background/hover prefetcher
export const loadInvoicesView = (): LazyComponentModule =>
  cachedImport('module:invoices', () =>
    import('../components/InvoicesView').then((m) => ({ default: m.InvoicesView }))
  );

export const loadVouchersView = (): LazyComponentModule =>
  cachedImport('module:vouchers', () =>
    import('../components/VouchersView').then((m) => ({ default: m.VouchersView }))
  );

export const loadAuditView = (): LazyComponentModule =>
  cachedImport('module:audit', () =>
    import('../components/AuditView').then((m) => ({ default: m.AuditView }))
  );

export const loadAccountsView = (): LazyComponentModule =>
  cachedImport('module:accounts', () =>
    import('../components/AccountsView').then((m) => ({ default: m.AccountsView }))
  );

export const loadPartiesView = (): LazyComponentModule =>
  cachedImport('module:parties', () =>
    import('../components/PartiesView').then((m) => ({ default: m.PartiesView }))
  );

export const loadInventoryView = (): LazyComponentModule =>
  cachedImport('module:inventory', () =>
    import('../components/InventoryView').then((m) => ({ default: m.InventoryView }))
  );

export const loadTreasuryView = (): LazyComponentModule =>
  cachedImport('module:treasury', () =>
    import('../components/TreasuryView').then((m) => ({ default: m.TreasuryView }))
  );

export const loadCorporateView = (): LazyComponentModule =>
  cachedImport('module:corporate', () =>
    import('../components/CorporateView').then((m) => ({ default: m.CorporateView }))
  );

export const loadReportsView = (): LazyComponentModule =>
  cachedImport('module:reports', () =>
    import('../components/ReportsView').then((m) => ({ default: m.ReportsView }))
  );

export const loadBrandStudioView = (): LazyComponentModule =>
  cachedImport('module:studio', () =>
    import('../components/BrandStudioView').then((m) => ({ default: m.BrandStudioView }))
  );

export const loadSettingsView = (): LazyComponentModule =>
  cachedImport('module:settings', () =>
    import('../components/SettingsView').then((m) => ({ default: m.SettingsView }))
  );

export const loadCurrenciesView = (): LazyComponentModule =>
  cachedImport('module:currencies', () =>
    import('../components/CurrenciesView').then((m) => ({ default: m.CurrenciesView }))
  );

export const loadImportAndSubcontractView = (): LazyComponentModule =>
  cachedImport('module:commercial', () =>
    import('../components/ImportAndSubcontractView').then((m) => ({
      default: m.ImportAndSubcontractView,
    }))
  );

export const loadFinanceOpsView = (): LazyComponentModule =>
  cachedImport('module:finance-ops', () =>
    import('../components/FinanceOpsView').then((m) => ({ default: m.FinanceOpsView }))
  );

export const loadWarehouseCrmOpsView = (): LazyComponentModule =>
  cachedImport('module:warehouse-crm', () =>
    import('../components/WarehouseCrmOpsView').then((m) => ({
      default: m.WarehouseCrmOpsView,
    }))
  );

// Heavy on-demand drawers & print preview modal
export const loadSmartCopilotDrawer = (): LazyComponentModule =>
  cachedImport('drawer:copilot', () =>
    import('../components/SmartCopilotDrawer').then((m) => ({
      default: m.SmartCopilotDrawer,
    }))
  );

export const loadSystemHealthDrawer = (): LazyComponentModule =>
  cachedImport('drawer:health', () =>
    import('../components/SystemHealthDrawer').then((m) => ({
      default: m.SystemHealthDrawer,
    }))
  );

export const loadOfflineQueueMonitorDrawer = (): LazyComponentModule =>
  cachedImport('drawer:queue', () =>
    import('../components/OfflineQueueMonitorDrawer').then((m) => ({
      default: m.OfflineQueueMonitorDrawer,
    }))
  );

export const loadOfflineSmartGuideDrawer = (): LazyComponentModule =>
  cachedImport('drawer:guide', () =>
    import('../components/OfflineSmartGuideDrawer').then((m) => ({
      default: m.OfflineSmartGuideDrawer,
    }))
  );

export const loadUniversalExcelImportModal = (): LazyComponentModule =>
  cachedImport('drawer:excel', () =>
    import('../components/UniversalExcelImportModal').then((m) => ({
      default: m.UniversalExcelImportModal,
    }))
  );

export const loadPrintPreviewModal = (): LazyComponentModule =>
  cachedImport('drawer:print-preview', () =>
    import('../components/PrintPreviewModal').then((m) => ({
      default: m.PrintPreviewModal,
    }))
  );

const MODULE_LOADERS: Partial<Record<ActiveModule, () => LazyComponentModule>> = {
  invoices: loadInvoicesView,
  vouchers: loadVouchersView,
  audit: loadAuditView,
  accounts: loadAccountsView,
  parties: loadPartiesView,
  inventory: loadInventoryView,
  treasury: loadTreasuryView,
  corporate: loadCorporateView,
  reports: loadReportsView,
  studio: loadBrandStudioView,
  settings: loadSettingsView,
  currencies: loadCurrenciesView,
  commercial: loadImportAndSubcontractView,
  'finance-ops': loadFinanceOpsView,
  'warehouse-crm': loadWarehouseCrmOpsView,
};

export type PrefetchableDrawer =
  | 'copilot'
  | 'health'
  | 'queue'
  | 'guide'
  | 'excel'
  | 'print-preview';

const DRAWER_LOADERS: Record<PrefetchableDrawer, () => LazyComponentModule> = {
  copilot: loadSmartCopilotDrawer,
  health: loadSystemHealthDrawer,
  queue: loadOfflineQueueMonitorDrawer,
  guide: loadOfflineSmartGuideDrawer,
  excel: loadUniversalExcelImportModal,
  'print-preview': loadPrintPreviewModal,
};

export function isModuleLoaded(mod: ActiveModule): boolean {
  if (mod === 'dashboard') return true;
  return loadedKeys.has(`module:${mod}`);
}

export function prefetchModule(mod: ActiveModule): void {
  const loader = MODULE_LOADERS[mod];
  if (!loader || loadedKeys.has(`module:${mod}`)) return;
  void loader().catch(() => {
    // Silent swallow for background prefetch; actual navigation will retry
  });
}

export function prefetchModuleGroup(mods: ActiveModule[]): void {
  const seen = new Set<ActiveModule>();
  for (const mod of mods) {
    if (seen.has(mod)) continue;
    seen.add(mod);
    prefetchModule(mod);
  }
}

export function prefetchDrawer(drawer: PrefetchableDrawer): void {
  if (loadedKeys.has(`drawer:${drawer}`)) return;
  void DRAWER_LOADERS[drawer]().catch(() => {
    // Silent swallow for background hover prefetch
  });
}

// Priority tiers: most-visited daily accounting modules warm up first right after initial paint
const IDLE_PREFETCH_BATCHES: ActiveModule[][] = [
  ['invoices', 'vouchers'],
  ['treasury', 'parties'],
  ['reports', 'inventory'],
  ['accounts', 'corporate'],
  ['audit', 'settings'],
  ['currencies', 'finance-ops'],
  ['warehouse-crm', 'commercial', 'studio'],
];

export interface IdlePrefetchCapabilities {
  saveData?: boolean;
  effectiveType?: string;
  deviceMemory?: number;
  hardwareConcurrency?: number;
}

export interface IdlePrefetchPolicy {
  enabled: boolean;
  batchSize: number;
  delayMs: number;
}

/**
 * Selects a conservative background-loading budget without changing which
 * modules exist or how explicit navigation loads them.
 */
export function getIdlePrefetchPolicy(
  capabilities: IdlePrefetchCapabilities
): IdlePrefetchPolicy {
  if (
    capabilities.saveData ||
    capabilities.effectiveType === 'slow-2g' ||
    capabilities.effectiveType === '2g'
  ) {
    return { enabled: false, batchSize: 0, delayMs: 0 };
  }

  const lowResourceDevice =
    (typeof capabilities.deviceMemory === 'number' && capabilities.deviceMemory <= 4) ||
    (typeof capabilities.hardwareConcurrency === 'number' &&
      capabilities.hardwareConcurrency <= 4);

  if (lowResourceDevice) {
    return { enabled: true, batchSize: 1, delayMs: 360 };
  }

  const highResourceDevice =
    typeof capabilities.deviceMemory === 'number' &&
    capabilities.deviceMemory >= 8 &&
    typeof capabilities.hardwareConcurrency === 'number' &&
    capabilities.hardwareConcurrency >= 8;

  return highResourceDevice
    ? { enabled: true, batchSize: 3, delayMs: 110 }
    : { enabled: true, batchSize: 2, delayMs: 190 };
}

/**
 * Warms every lazy accounting module in priority order, but only during idle
 * time. The amount of parallel work adapts to the device and connection.
 * Explicit navigation continues to use the same loaders regardless of policy.
 */
export function startIdleModulePrefetch(): () => void {
  if (typeof window === 'undefined') return () => {};

  type NetworkInformationLike = {
    saveData?: boolean;
    effectiveType?: string;
    addEventListener?: (type: 'change', listener: () => void) => void;
    removeEventListener?: (type: 'change', listener: () => void) => void;
  };

  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike;
    deviceMemory?: number;
  };
  const connection = nav.connection;
  let policy = getIdlePrefetchPolicy({
    saveData: connection?.saveData,
    effectiveType: connection?.effectiveType,
    deviceMemory: nav.deviceMemory,
    hardwareConcurrency: nav.hardwareConcurrency,
  });

  // Keep listeners active even when prefetch starts disabled so a later
  // connection improvement can resume background warming safely.
  const moduleQueue = IDLE_PREFETCH_BATCHES.flat();
  let cancelled = false;
  let queueIndex = 0;
  let timerId: number | null = null;
  let idleId: number | null = null;
  let batchRunning = false;

  const cancelScheduledWork = () => {
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
    const cancelIdle = (window as Window & {
      cancelIdleCallback?: (id: number) => void;
    }).cancelIdleCallback;
    if (idleId !== null && typeof cancelIdle === 'function') {
      cancelIdle(idleId);
      idleId = null;
    }
  };

  const canPrefetch = () =>
    !cancelled &&
    !document.hidden &&
    navigator.onLine &&
    getIdlePrefetchPolicy({
      saveData: connection?.saveData,
      effectiveType: connection?.effectiveType,
      deviceMemory: nav.deviceMemory,
      hardwareConcurrency: nav.hardwareConcurrency,
    }).enabled;

  const runNextBatch = () => {
    if (!canPrefetch() || batchRunning || queueIndex >= moduleQueue.length) return;

    batchRunning = true;
    const batch = moduleQueue.slice(queueIndex, queueIndex + policy.batchSize);
    queueIndex += batch.length;

    const tasks = batch.flatMap((mod) => {
      if (loadedKeys.has(`module:${mod}`)) return [];
      const loader = MODULE_LOADERS[mod];
      return loader ? [loader().catch(() => undefined)] : [];
    });

    void Promise.all(tasks).finally(() => {
      batchRunning = false;
      if (canPrefetch() && queueIndex < moduleQueue.length) {
        scheduleNext(policy.delayMs);
      }
    });
  };

  const scheduleNext = (delayMs: number) => {
    if (!canPrefetch() || batchRunning || timerId !== null || idleId !== null) return;
    if (queueIndex >= moduleQueue.length) return;

    timerId = window.setTimeout(() => {
      timerId = null;
      if (!canPrefetch()) return;

      const requestIdle = (window as Window & {
        requestIdleCallback?: (
          callback: () => void,
          options?: { timeout: number }
        ) => number;
      }).requestIdleCallback;

      if (typeof requestIdle === 'function') {
        idleId = requestIdle(() => {
          idleId = null;
          runNextBatch();
        }, { timeout: 1200 });
      } else {
        runNextBatch();
      }
    }, delayMs);
  };

  const resumeWhenReady = () => {
    if (canPrefetch()) scheduleNext(80);
    else cancelScheduledWork();
  };

  const handleConnectionChange = () => {
    const updatedPolicy = getIdlePrefetchPolicy({
      saveData: connection?.saveData,
      effectiveType: connection?.effectiveType,
      deviceMemory: nav.deviceMemory,
      hardwareConcurrency: nav.hardwareConcurrency,
    });
    policy = updatedPolicy;
    if (!updatedPolicy.enabled) {
      cancelScheduledWork();
      return;
    }
    resumeWhenReady();
  };

  document.addEventListener('visibilitychange', resumeWhenReady);
  window.addEventListener('online', resumeWhenReady);
  window.addEventListener('offline', cancelScheduledWork);
  connection?.addEventListener?.('change', handleConnectionChange);

  // Begin only after the first render has settled.
  scheduleNext(320);

  return () => {
    cancelled = true;
    cancelScheduledWork();
    document.removeEventListener('visibilitychange', resumeWhenReady);
    window.removeEventListener('online', resumeWhenReady);
    window.removeEventListener('offline', cancelScheduledWork);
    connection?.removeEventListener?.('change', handleConnectionChange);
  };
}
