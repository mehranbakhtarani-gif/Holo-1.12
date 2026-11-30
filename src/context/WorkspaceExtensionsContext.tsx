import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useAccounting } from './AccountingContext';
import {
  BankLoan,
  BomFormula,
  DEFAULT_RECURRING_TEMPLATES,
  DEFAULT_VOLUME_DISCOUNT_RULES,
  DevicePresenceRecord,
  FiscalYearArchive,
  InstallmentPlan,
  MoadianInvoiceMeta,
  PettyCashItem,
  RecurringVoucherTemplate,
  VolumeDiscountRule,
  WarehouseSlip,
  YarnDyeLot,
} from '../lib/apexExtensions';
import {
  DEFAULT_FAVORITE_KEYS,
  loadFavoriteMenus,
  loadProductApexMetaMap,
  loadReservedInvoices,
  ProductApexMeta,
  ReservedInvoice,
  saveFavoriteMenus,
  saveProductApexMeta,
  saveReservedInvoices,
} from '../lib/smartIntelligence';
import { ActiveModule } from '../types/accounting';
import {
  fetchSupabaseDevicePresence,
  publishSupabaseDevicePresence,
  removeSupabaseDevicePresence,
} from '../lib/supabasePresence';
import {
  loadSupabaseWorkspaceExtensions,
  saveSupabaseWorkspaceExtensions,
} from '../lib/dualCloudSync';
import {
  loadWorkspaceExtensionsIdb,
  saveWorkspaceExtensionsIdb,
} from '../lib/operationalDb';

export const LOCAL_EXT_STORAGE_KEY = 'holoo_apex96_workspace_extensions_v2';
export const WORKSPACE_EXT_UPDATED_EVENT = 'holoo:workspace-extensions-updated';
export const WORKSPACE_EXT_IMPORTED_EVENT = 'holoo:workspace-extensions-imported';
const LOCAL_PRESENCE_KEY = 'holoo_apex96_tab_presence_v1';

export interface WorkspaceExtensionsState {
  reservedInvoices: ReservedInvoice[];
  productMetaMap: Record<string, ProductApexMeta>;
  favoriteMenus: string[];
  pettyCashCeilingIrr: number;
  pettyCashItems: PettyCashItem[];
  recurringTemplates: RecurringVoucherTemplate[];
  bankLoans: BankLoan[];
  dyeLots: YarnDyeLot[];
  warehouseSlips: WarehouseSlip[];
  bomFormulas: BomFormula[];
  installmentPlans: InstallmentPlan[];
  volumeDiscountRules: VolumeDiscountRule[];
  moadianLinks: Record<string, MoadianInvoiceMeta>;
  fiscalArchives: FiscalYearArchive[];
}

export function loadSavedWorkspaceExtensions(): WorkspaceExtensionsState {
  let saved: Partial<WorkspaceExtensionsState> = {};
  try {
    const raw = localStorage.getItem(LOCAL_EXT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        saved = parsed as Partial<WorkspaceExtensionsState>;
      }
    }
  } catch {
    // ignore corrupted local storage
  }

  return {
    reservedInvoices: Array.isArray(saved.reservedInvoices)
      ? saved.reservedInvoices
      : loadReservedInvoices(),
    productMetaMap:
      saved.productMetaMap && typeof saved.productMetaMap === 'object'
        ? saved.productMetaMap
        : loadProductApexMetaMap(),
    favoriteMenus:
      Array.isArray(saved.favoriteMenus) && saved.favoriteMenus.length > 0
        ? saved.favoriteMenus
        : loadFavoriteMenus() || DEFAULT_FAVORITE_KEYS,
    pettyCashCeilingIrr:
      typeof saved.pettyCashCeilingIrr === 'number' && saved.pettyCashCeilingIrr >= 0
        ? saved.pettyCashCeilingIrr
        : 200_000_000,
    pettyCashItems: Array.isArray(saved.pettyCashItems) ? saved.pettyCashItems : [],
    recurringTemplates:
      Array.isArray(saved.recurringTemplates) && saved.recurringTemplates.length > 0
        ? saved.recurringTemplates
        : DEFAULT_RECURRING_TEMPLATES,
    bankLoans: Array.isArray(saved.bankLoans) ? saved.bankLoans : [],
    dyeLots: Array.isArray(saved.dyeLots) ? saved.dyeLots : [],
    warehouseSlips: Array.isArray(saved.warehouseSlips) ? saved.warehouseSlips : [],
    bomFormulas: Array.isArray(saved.bomFormulas) ? saved.bomFormulas : [],
    installmentPlans: Array.isArray(saved.installmentPlans) ? saved.installmentPlans : [],
    volumeDiscountRules:
      Array.isArray(saved.volumeDiscountRules) && saved.volumeDiscountRules.length > 0
        ? saved.volumeDiscountRules
        : DEFAULT_VOLUME_DISCOUNT_RULES,
    moadianLinks:
      saved.moadianLinks && typeof saved.moadianLinks === 'object' ? saved.moadianLinks : {},
    fiscalArchives: Array.isArray(saved.fiscalArchives) ? saved.fiscalArchives : [],
  };
}

interface WorkspaceExtensionsContextValue extends WorkspaceExtensionsState {
  isCloudSynced: boolean;
  updateExtensions: (
    updater: (prev: WorkspaceExtensionsState) => WorkspaceExtensionsState
  ) => void;
  setReservedInvoicesSynced: (items: ReservedInvoice[]) => void;
  upsertProductMetaSynced: (productKey: string, meta: ProductApexMeta) => void;
  setFavoriteMenusSynced: (keys: string[]) => void;
  upsertMoadianMeta: (invoiceId: string, meta: MoadianInvoiceMeta) => void;
  deductDyeLotStock: (lotCode: string, productId: string, kgToDeduct: number) => void;
  // Live multi-device & multi-tab presence + concurrent edit locking
  onlineDevices: DevicePresenceRecord[];
  otherOnlineDevices: DevicePresenceRecord[];
  setPresenceModule: (mod: ActiveModule) => void;
  setEditingLock: (recordKey: string, recordLabel?: string) => void;
  getConflictingDevices: (recordKey: string) => DevicePresenceRecord[];
}

const WorkspaceExtensionsContext = createContext<WorkspaceExtensionsContextValue | null>(null);

export const WorkspaceExtensionsProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { deviceId, deviceLabel, activeOperator, products } = useAccounting();

  const [state, setState] = useState<WorkspaceExtensionsState>(() => loadSavedWorkspaceExtensions());
  const [onlineDevices, setOnlineDevices] = useState<DevicePresenceRecord[]>([]);
  const [activePresenceModule, setActivePresenceModule] = useState<string>('dashboard');
  const [editingLock, setEditingLockState] = useState<{ key: string; label: string }>({
    key: '',
    label: '',
  });
  const [cloudExtRevision, setCloudExtRevision] = useState<number>(0);
  const [extCloudHaltedOnConflict, setExtCloudHaltedOnConflict] = useState<boolean>(false);
  const [remoteCurrentDeviceId, setRemoteCurrentDeviceId] = useState<string | null>(null);

  const tabInstanceIdRef = useRef<string>(
    `${deviceId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'dev'}_${Math.random().toString(36).slice(2, 8)}`
  );
  const stateRef = useRef(state);
  stateRef.current = state;
  const cloudExtRevisionRef = useRef(cloudExtRevision);
  cloudExtRevisionRef.current = cloudExtRevision;
  const extCloudHaltedRef = useRef(extCloudHaltedOnConflict);
  extCloudHaltedRef.current = extCloudHaltedOnConflict;
  const suppressCloudExtPushRef = useRef(false);

  // Seed default dye-lots once from existing products if user has none yet
  useEffect(() => {
    if (stateRef.current.dyeLots.length === 0 && products.length > 0) {
      const seededLots: YarnDyeLot[] = products
        .filter((p) => p.lotNumber && p.stock > 0)
        .slice(0, 12)
        .map((p, idx) => ({
          id: `lot-seed-${p.id}`,
          productId: p.id,
          productSku: p.sku,
          productName: p.name,
          lotCode: p.lotNumber || `LOT-1405-${idx + 1}`,
          shadeCode: p.category.includes('پنبه') ? 'RAW-COTTON' : 'RAW-WHITE',
          originCountry: p.originCountry || 'چین',
          warehouse: p.warehouse,
          arrivalDate: '1405/01/15',
          initialWeightKg: p.stock,
          remainingWeightKg: p.stock,
          cartonCount:
            p.kgPerCarton && p.kgPerCarton > 0 ? Math.round(p.stock / p.kgPerCarton) : 0,
        }));
      if (seededLots.length > 0) {
        setState((prev) => (prev.dyeLots.length === 0 ? { ...prev, dyeLots: seededLots } : prev));
      }
    }
  }, [products]);

  // Persist local mirror whenever state changes and push optimistically to Supabase extensions
  const persistLocalMirror = useCallback((next: WorkspaceExtensionsState, emitUpdate = true) => {
    try {
      localStorage.setItem(LOCAL_EXT_STORAGE_KEY, JSON.stringify(next));
      saveReservedInvoices(next.reservedInvoices);
      saveFavoriteMenus(next.favoriteMenus);
      for (const [k, v] of Object.entries(next.productMetaMap)) {
        saveProductApexMeta(k, v);
      }
      if (emitUpdate && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(WORKSPACE_EXT_UPDATED_EVENT));
      }
    } catch {
      // ignore quota errors
    }
    // Issue #16: Primary durable persistence inside Operational IndexedDB
    void saveWorkspaceExtensionsIdb(next as unknown as Record<string, unknown>);
    if (
      emitUpdate &&
      !suppressCloudExtPushRef.current &&
      !extCloudHaltedRef.current &&
      typeof navigator !== 'undefined' &&
      navigator.onLine
    ) {
      void saveSupabaseWorkspaceExtensions(
        next as unknown as Record<string, unknown>,
        cloudExtRevisionRef.current
      ).then((res) => {
        if (res.ok && typeof res.revision === 'number') {
          cloudExtRevisionRef.current = res.revision;
          setCloudExtRevision(res.revision);
        } else if (res.code === 'REVISION_CONFLICT') {
          // Stop further blind writes so concurrent device changes are NEVER silently overwritten
          extCloudHaltedRef.current = true;
          setExtCloudHaltedOnConflict(true);
        }
      });
    }
  }, []);

  // Hydrate workspace extensions from Operational IndexedDB first on mount (Issue #16)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let cancelled = false;
    void loadWorkspaceExtensionsIdb().then((idbPayload) => {
      if (cancelled || !idbPayload) return;
      suppressCloudExtPushRef.current = true;
      try {
        const merged: WorkspaceExtensionsState = {
          ...loadSavedWorkspaceExtensions(),
          ...(idbPayload as Partial<WorkspaceExtensionsState>),
        };
        setState(merged);
        try {
          localStorage.setItem(LOCAL_EXT_STORAGE_KEY, JSON.stringify(merged));
        } catch {
          // ignore quota errors
        }
      } finally {
        suppressCloudExtPushRef.current = false;
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Hydrate workspace extensions from Supabase on mount and after signed device login
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hydrateFromSupabase = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const res = await loadSupabaseWorkspaceExtensions();
      if (!res.ok) return;
      if (typeof res.revision === 'number') {
        cloudExtRevisionRef.current = res.revision;
        setCloudExtRevision(res.revision);
        extCloudHaltedRef.current = false;
        setExtCloudHaltedOnConflict(false);
      }
      if (res.exists && res.payload && typeof res.payload === 'object') {
        suppressCloudExtPushRef.current = true;
        try {
          const merged: WorkspaceExtensionsState = {
            ...loadSavedWorkspaceExtensions(),
            ...(res.payload as Partial<WorkspaceExtensionsState>),
          };
          setState(merged);
          persistLocalMirror(merged, false);
        } finally {
          suppressCloudExtPushRef.current = false;
        }
      }
    };

    void hydrateFromSupabase();
    const onDeviceSession = () => {
      void hydrateFromSupabase();
    };
    window.addEventListener('holoo:supabase-device-session', onDeviceSession);
    return () => window.removeEventListener('holoo:supabase-device-session', onDeviceSession);
  }, [persistLocalMirror]);

  // Re-hydrate extensions whenever a Supabase cloud pull or backup restore imports a snapshot
  useEffect(() => {
    const handleImported = () => {
      const hydrated = loadSavedWorkspaceExtensions();
      setState(hydrated);
      persistLocalMirror(hydrated, false);
    };
    window.addEventListener(WORKSPACE_EXT_IMPORTED_EVENT, handleImported);
    return () => window.removeEventListener(WORKSPACE_EXT_IMPORTED_EVENT, handleImported);
  }, [persistLocalMirror]);

  // Live 3-device Supabase presence + local multi-tab presence (90_000ms TTL, 25_000ms cadence)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const myTabId = tabInstanceIdRef.current;

    const readPresenceMap = (): Record<string, DevicePresenceRecord> => {
      try {
        const raw = localStorage.getItem(LOCAL_PRESENCE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as Record<string, DevicePresenceRecord>;
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    };

    const syncPresence = async () => {
      const now = Date.now();
      const map = readPresenceMap();
      const merged: Record<string, DevicePresenceRecord> = {};
      for (const [k, rec] of Object.entries(map)) {
        if (rec && typeof rec.lastSeenMs === 'number' && now - rec.lastSeenMs <= 90_000) {
          merged[k] = rec;
        }
      }
      merged[myTabId] = {
        id: myTabId,
        ownerId: 'supabase_workspace',
        deviceId: myTabId,
        deviceLabel: (deviceLabel || 'دستگاه وب').slice(0, 115),
        operatorName: (activeOperator.fullName || 'مدیر مالی').slice(0, 115),
        activeModule: activePresenceModule.slice(0, 44),
        editingRecordKey: editingLock.key.slice(0, 120),
        editingRecordLabel: editingLock.label.slice(0, 175),
        lastSeenMs: now,
      };
      try {
        localStorage.setItem(LOCAL_PRESENCE_KEY, JSON.stringify(merged));
      } catch {
        // ignore storage quota errors
      }

      if (typeof navigator !== 'undefined' && navigator.onLine) {
        const published = await publishSupabaseDevicePresence({
          activeModule: activePresenceModule,
          editingRecordKey: editingLock.key || undefined,
          editingRecordLabel: editingLock.label || undefined,
        });
        if (published) {
          const remote = await fetchSupabaseDevicePresence();
          if (remote.currentDeviceId) {
            setRemoteCurrentDeviceId(remote.currentDeviceId);
          }
          for (const rd of remote.devices) {
            if (now - rd.lastSeenMs <= 90_000) {
              merged[`remote:${rd.deviceId}`] = rd;
            }
          }
        }
      }

      setOnlineDevices(Object.values(merged).sort((a, b) => b.lastSeenMs - a.lastSeenMs));
    };

    void syncPresence();
    const interval = window.setInterval(() => {
      void syncPresence();
    }, 25_000);
    const onDeviceSession = () => {
      void syncPresence();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key !== LOCAL_PRESENCE_KEY) return;
      const now = Date.now();
      const rows = Object.values(readPresenceMap()).filter(
        (r) => r && typeof r.lastSeenMs === 'number' && now - r.lastSeenMs <= 90_000
      );
      setOnlineDevices(rows.sort((a, b) => b.lastSeenMs - a.lastSeenMs));
    };
    const handleBeforeUnload = () => {
      try {
        const map = readPresenceMap();
        delete map[myTabId];
        localStorage.setItem(LOCAL_PRESENCE_KEY, JSON.stringify(map));
      } catch {
        // ignore
      }
      void removeSupabaseDevicePresence();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('holoo:supabase-device-session', onDeviceSession);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('holoo:supabase-device-session', onDeviceSession);
    };
  }, [
    deviceLabel,
    activeOperator.fullName,
    activePresenceModule,
    editingLock.key,
    editingLock.label,
  ]);

  const updateExtensions = useCallback(
    (updater: (prev: WorkspaceExtensionsState) => WorkspaceExtensionsState) => {
      setState((prev) => {
        const next = updater(prev);
        persistLocalMirror(next, true);
        return next;
      });
    },
    [persistLocalMirror]
  );

  const setReservedInvoicesSynced = useCallback(
    (items: ReservedInvoice[]) => {
      updateExtensions((prev) => ({ ...prev, reservedInvoices: items.slice(0, 50) }));
    },
    [updateExtensions]
  );

  const upsertProductMetaSynced = useCallback(
    (productKey: string, meta: ProductApexMeta) => {
      updateExtensions((prev) => ({
        ...prev,
        productMetaMap: {
          ...prev.productMetaMap,
          [productKey]: {
            ...prev.productMetaMap[productKey],
            ...meta,
          },
        },
      }));
    },
    [updateExtensions]
  );

  const setFavoriteMenusSynced = useCallback(
    (keys: string[]) => {
      updateExtensions((prev) => ({ ...prev, favoriteMenus: keys.slice(0, 30) }));
    },
    [updateExtensions]
  );

  const upsertMoadianMeta = useCallback(
    (invoiceId: string, meta: MoadianInvoiceMeta) => {
      updateExtensions((prev) => ({
        ...prev,
        moadianLinks: {
          ...prev.moadianLinks,
          [invoiceId]: meta,
        },
      }));
    },
    [updateExtensions]
  );

  const deductDyeLotStock = useCallback(
    (lotCode: string, productId: string, kgToDeduct: number) => {
      if (!lotCode || kgToDeduct <= 0) return;
      updateExtensions((prev) => ({
        ...prev,
        dyeLots: prev.dyeLots.map((lot) =>
          lot.productId === productId && lot.lotCode === lotCode
            ? {
                ...lot,
                remainingWeightKg: Math.max(
                  0,
                  Math.round((lot.remainingWeightKg - kgToDeduct) * 100) / 100
                ),
              }
            : lot
        ),
      }));
    },
    [updateExtensions]
  );

  const setPresenceModule = useCallback((mod: ActiveModule) => {
    setActivePresenceModule(mod);
  }, []);

  const setEditingLock = useCallback((recordKey: string, recordLabel = '') => {
    setEditingLockState((prev) =>
      prev.key === recordKey && prev.label === recordLabel
        ? prev
        : { key: recordKey, label: recordLabel }
    );
  }, []);

  const myTabId = tabInstanceIdRef.current;

  const otherOnlineDevices = useMemo(
    () =>
      onlineDevices.filter(
        (d) => d.deviceId !== myTabId && (!remoteCurrentDeviceId || d.deviceId !== remoteCurrentDeviceId)
      ),
    [onlineDevices, myTabId, remoteCurrentDeviceId]
  );

  const getConflictingDevices = useCallback(
    (recordKey: string) => {
      if (!recordKey) return [];
      return otherOnlineDevices.filter((d) => d.editingRecordKey === recordKey);
    },
    [otherOnlineDevices]
  );

  const value = useMemo<WorkspaceExtensionsContextValue>(
    () => ({
      ...state,
      isCloudSynced: true,
      updateExtensions,
      setReservedInvoicesSynced,
      upsertProductMetaSynced,
      setFavoriteMenusSynced,
      upsertMoadianMeta,
      deductDyeLotStock,
      onlineDevices,
      otherOnlineDevices,
      setPresenceModule,
      setEditingLock,
      getConflictingDevices,
    }),
    [
      state,
      updateExtensions,
      setReservedInvoicesSynced,
      upsertProductMetaSynced,
      setFavoriteMenusSynced,
      upsertMoadianMeta,
      deductDyeLotStock,
      onlineDevices,
      otherOnlineDevices,
      setPresenceModule,
      setEditingLock,
      getConflictingDevices,
    ]
  );

  return (
    <WorkspaceExtensionsContext.Provider value={value}>
      {children}
    </WorkspaceExtensionsContext.Provider>
  );
};

export function useWorkspaceExtensions() {
  const ctx = useContext(WorkspaceExtensionsContext);
  if (!ctx) {
    throw new Error('useWorkspaceExtensions must be used inside WorkspaceExtensionsProvider');
  }
  return ctx;
}
