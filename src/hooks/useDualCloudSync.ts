import { useCallback, useEffect, useRef, useState } from 'react';
import { useAccounting } from '../context/AccountingContext';
import {
  applySupabaseAccountingTransaction,
  checkSupabaseWorkspaceState,
  clearOfflineOutbox,
  CloudBackupMeta,
  ConflictResolutionPolicy,
  deleteSupabaseBackup,
  enqueueOfflineOutboxItem,
  fetchServerDiagnostics,
  fetchSupabaseAccountingChanges,
  fetchSupabaseBackups,
  fetchSupabaseServerStatus,
  fetchSupabaseSessionMe,
  formatShamsiFromIso,
  LiveServerTestResult,
  loadConflictPolicy,
  loadLastSupabaseRevision,
  loadLastSupabaseSyncAt,
  loadOfflineOutbox,
  loadSavedSupabaseWorkspaceId,
  loadSupabaseAutoBackupEnabled,
  loginSupabaseWorkspaceAuth,
  logoutSupabaseWorkspaceAuth,
  MAX_CLOUD_BACKUPS,
  normalizeSupabaseBackups,
  OfflineOutboxItem,
  pullSnapshotFromSupabase,
  pushSnapshotToSupabase,
  resetSupabaseCloudStorage,
  runLiveServerAndSupabaseTest,
  saveConflictPolicy,
  saveLastSupabaseRevision,
  saveLastSupabaseSyncAt,
  saveSupabaseAutoBackupEnabled,
  saveSupabaseWorkspaceId,
  ServerDiagnosticsResponse,
  setupSupabaseWorkspaceAuth,
  SupabaseAccountingCollectionName,
  SupabaseAccountingMutationInput,
  SupabaseStatusInfo,
} from '../lib/dualCloudSync';
import { HolooDeviceLabel, loginWithHolooDevice } from '../lib/deviceAuth';
import { WORKSPACE_EXT_UPDATED_EVENT } from '../context/WorkspaceExtensionsContext';
import {
  clearPendingSyncOutboxOperations,
  enqueueSyncOutboxOperation,
  isInboxOperationProcessed,
  markSyncOutboxOperationStatus,
  recordInboxOperation,
} from '../lib/operationalDb';
import { getTodayShamsi, toPersianDigits } from '../lib/format';
import { playSuccessChime, playWarningTone } from '../lib/audioFeedback';
import {
  analyzeAccountingSnapshotConflict,
  getConflictDefaultModeLabel,
  loadSyncConflictDefaultMode,
  resolveConflictDecision,
  saveSyncConflictDefaultMode,
  syncConflictModeToCloudPolicy,
  type PendingSyncConflict,
  type SyncConflictDefaultMode,
  type SyncConflictResolutionChoice,
} from '../lib/syncConflictResolver';
import { useOnlineStatus } from './usePWAInstall';
import {
  computeSnapshotDigest256Sync,
  loadOperatingMode,
  resolveEffectiveOperatingMode,
  type OperatingMode,
} from '../lib/offlineFirstCore';

/** Collision-resistant 256-bit snapshot digest ignoring volatile exportedAt timestamp */
function fingerprintWorkspacePayload(rawJson: string): string {
  return computeSnapshotDigest256Sync(rawJson);
}

const REMOTE_IMPORT_SYNC_EVENT = 'holoo:remote-import-applied';

function notifyRemoteImportApplied(source: 'dual_cloud' | 'p2p_mesh', fingerprint: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(REMOTE_IMPORT_SYNC_EVENT, { detail: { source, fingerprint } })
  );
}

// ==================== NORMALIZED RECORD-LEVEL 3-DEVICE SYNC STATE ====================

const NORMALIZED_COLLECTIONS: readonly SupabaseAccountingCollectionName[] = [
  'accounts',
  'parties',
  'products',
  'vouchers',
  'invoices',
  'cheques',
  'employees',
  'assets',
  'costCenters',
  'currencies',
  'exchangeRates',
  'importDossiers',
  'salesOrders',
  'subcontractJobs',
  'rbacOperators',
  'auditLogs',
];

interface NormalizedRecordVersionMeta {
  version: number;
  hash: string;
}

export interface NormalizedAccountingSyncState {
  schemaVersion: 1;
  lastEventId: string;
  baselineCaptured?: boolean;
  baselineCapturedAt?: string;
  known: Record<string, NormalizedRecordVersionMeta>;
  ignoredIds: Record<string, true>;
  pending: {
    operationId: string;
    mutations: SupabaseAccountingMutationInput[];
  } | null;
}

function normalizedSyncStorageKey(workspaceId: string): string {
  return `holoo_apex_normalized_sync_v1:${workspaceId || 'atlasris_main'}`;
}

export function createInitialAccountingSyncState(): NormalizedAccountingSyncState {
  return {
    schemaVersion: 1,
    lastEventId: '0',
    baselineCaptured: false,
    known: {},
    ignoredIds: {},
    pending: null,
  };
}

/**
 * Records all pre-existing local entity IDs in `state.ignoredIds` when connecting to a fresh/empty
 * Supabase workspace so legacy/demo local records are never automatically uploaded with expectedVersion=0.
 */
export function capturePreexistingLocalBaseline(
  state: NormalizedAccountingSyncState,
  localSnapshot: Record<string, unknown>
): number {
  let added = 0;
  for (const collectionName of NORMALIZED_COLLECTIONS) {
    const rows = Array.isArray(localSnapshot[collectionName])
      ? (localSnapshot[collectionName] as Array<Record<string, unknown>>)
      : [];
    for (const row of rows) {
      const recordId = String(row?.id || '').trim();
      if (!recordId || !/^[A-Za-z0-9_:.@-]{1,160}$/.test(recordId)) continue;
      const key = `${collectionName}:${recordId}`;
      if (!state.known[key] && !state.ignoredIds[key]) {
        state.ignoredIds[key] = true;
        added += 1;
      }
    }
  }
  state.baselineCaptured = true;
  state.baselineCapturedAt = new Date().toISOString();
  return added;
}

function getOrCreateAccountingSyncState(workspaceId: string): NormalizedAccountingSyncState {
  try {
    const raw = localStorage.getItem(normalizedSyncStorageKey(workspaceId));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<NormalizedAccountingSyncState>;
      if (parsed && parsed.schemaVersion === 1 && parsed.known && typeof parsed.known === 'object') {
        return {
          schemaVersion: 1,
          lastEventId: String(parsed.lastEventId || '0'),
          baselineCaptured: Boolean(parsed.baselineCaptured),
          baselineCapturedAt:
            typeof parsed.baselineCapturedAt === 'string' ? parsed.baselineCapturedAt : undefined,
          known: parsed.known,
          ignoredIds: parsed.ignoredIds && typeof parsed.ignoredIds === 'object' ? parsed.ignoredIds : {},
          pending: parsed.pending ?? null,
        };
      }
    }
  } catch {
    // ignore corrupted sync cursor and start clean
  }
  return createInitialAccountingSyncState();
}

function saveAccountingSyncState(workspaceId: string, state: NormalizedAccountingSyncState): void {
  try {
    localStorage.setItem(normalizedSyncStorageKey(workspaceId), JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

function generateOperationUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function useDualCloudSync() {
  const {
    profile,
    accounts,
    vouchers,
    invoices,
    products,
    parties,
    cheques,
    employees,
    assets,
    costCenters,
    currencies,
    exchangeRates,
    importDossiers,
    salesOrders,
    subcontractJobs,
    rbacOperators,
    deviceId,
    deviceLabel,
    setDeviceLabel,
    exportBackupJson,
    importBackupJson,
    logActivity,
    showToast,
  } = useAccounting();

  const rawIsOnline = useOnlineStatus();
  const [operatingMode, setOperatingMode] = useState<OperatingMode>(() => loadOperatingMode());
  useEffect(() => {
    const handleModeChanged = (event: Event) => {
      const custom = event as CustomEvent<OperatingMode>;
      setOperatingMode(custom.detail || loadOperatingMode());
    };
    window.addEventListener('holoo:operating-mode-changed', handleModeChanged);
    return () => window.removeEventListener('holoo:operating-mode-changed', handleModeChanged);
  }, []);
  const effectiveModeCaps = resolveEffectiveOperatingMode(operatingMode, rawIsOnline);
  const isOnline = effectiveModeCaps.allowCloudPush;

  // ---- Independent Supabase Session State (100% Decoupled from Firebase!) ----
  // Persists across page reloads & PWA launches via server-issued HttpOnly; Secure; SameSite=None; Partitioned cookie.
  const [supabaseWorkspaceId, setSupabaseWorkspaceIdState] = useState<string>(() =>
    loadSavedSupabaseWorkspaceId()
  );
  const [supabaseSessionToken, setSupabaseSessionToken] = useState<string | null>(null);
  const [supabaseCookieAuthenticated, setSupabaseCookieAuthenticated] = useState<boolean>(false);
  const [supabaseAuthSource, setSupabaseAuthSource] = useState<
    'supabase_workspace' | 'supabase_device' | null
  >(null);
  const [supabaseDeviceLabel, setSupabaseDeviceLabel] = useState<string | null>(null);
  const [supabaseWorkspaceInitialized, setSupabaseWorkspaceInitialized] = useState<boolean | null>(
    null
  );
  const [isSupabaseAuthLoading, setIsSupabaseAuthLoading] = useState(false);
  const [supabaseAutoBackupEnabled, setSupabaseAutoBackupEnabledState] = useState<boolean>(() =>
    loadSupabaseAutoBackupEnabled()
  );
  const [lastSupabaseError, setLastSupabaseError] = useState<string | null>(null);
  const [lastActivationErrorCode, setLastActivationErrorCode] = useState<string | null>(null);
  const [lastActivationFailedAt, setLastActivationFailedAt] = useState<string | null>(null);
  const [autoDiagnosticRunCount, setAutoDiagnosticRunCount] = useState<number>(0);

  // Live Server Diagnostics & Interactive Server Test State
  const [serverDiagnostics, setServerDiagnostics] = useState<ServerDiagnosticsResponse | null>(null);
  const [isTestingServer, setIsTestingServer] = useState(false);
  const [serverTestResult, setServerTestResult] = useState<LiveServerTestResult | null>(null);
  const runServerTestRef = useRef<(silent?: boolean) => Promise<LiveServerTestResult>>(async () => ({
    ok: false,
    testedAt: new Date().toISOString(),
    totalLatencyMs: 0,
    projectRef: null,
    serverRevision: 0,
    backupCount: 0,
    authSource: 'disconnected',
    checks: [],
  }));

  // Strictly independent Supabase auth key — ZERO dependency on Firebase/Google Login!
  const isSupabaseAuthenticated = Boolean(supabaseSessionToken || supabaseCookieAuthenticated);
  const supabaseActorKey = isSupabaseAuthenticated ? `sbw_${supabaseWorkspaceId}` : null;
  const supabaseAuthMode: 'independent' | 'disconnected' = isSupabaseAuthenticated
    ? 'independent'
    : 'disconnected';

  const setSupabaseAutoBackupEnabled = useCallback(
    (enabled: boolean) => {
      setSupabaseAutoBackupEnabledState(enabled);
      saveSupabaseAutoBackupEnabled(enabled);
      logActivity(
        'همگام‌سازی Supabase',
        enabled ? 'فعال‌سازی پشتیبان‌گیری خودکار مستقل' : 'توقف پشتیبان‌گیری خودکار مستقل',
        enabled
          ? 'پشتیبان‌گیری خودکار روی Supabase PostgreSQL فعال شد.'
          : 'پشتیبان‌گیری خودکار Supabase غیرفعال شد؛ همچنان می‌توانید به‌صورت دستی ارسال کنید.'
      );
      showToast(
        enabled
          ? 'پشتیبان‌گیری خودکار Supabase فعال شد.'
          : 'پشتیبان‌گیری خودکار Supabase موقتاً متوقف شد.'
      );
    },
    [logActivity, showToast]
  );

  // ---- Supabase State ----
  const [supabaseStatus, setSupabaseStatus] = useState<SupabaseStatusInfo>({
    configured: false,
    connected: false,
    tableReady: false,
    projectRef: null,
    tableName: 'holoo_apex_workspaces',
    latencyMs: null,
    errorCode: 'NOT_CONFIGURED',
    checkedAt: null,
  });

  const [conflictDefaultMode, setConflictDefaultModeState] = useState<SyncConflictDefaultMode>(() =>
    loadSyncConflictDefaultMode()
  );
  const conflictDefaultModeRef = useRef<SyncConflictDefaultMode>(conflictDefaultMode);
  conflictDefaultModeRef.current = conflictDefaultMode;

  const [conflictPolicy, setConflictPolicyState] = useState<ConflictResolutionPolicy>(() => {
    const savedMode = loadSyncConflictDefaultMode();
    return savedMode === 'ask' ? loadConflictPolicy() : syncConflictModeToCloudPolicy(savedMode);
  });
  const [pendingConflict, setPendingConflict] = useState<PendingSyncConflict | null>(null);
  const [isResolvingConflict, setIsResolvingConflict] = useState(false);
  const [outbox, setOutbox] = useState<OfflineOutboxItem[]>(() => loadOfflineOutbox());
  const [lastSupabaseRevision, setLastSupabaseRevision] = useState<number>(() =>
    loadLastSupabaseRevision()
  );
  const [lastSupabaseSyncAt, setLastSupabaseSyncAt] = useState<string | null>(() =>
    loadLastSupabaseSyncAt()
  );
  const [isSupabaseSyncing, setIsSupabaseSyncing] = useState(false);
  const [isSupabaseInitialLoading, setIsSupabaseInitialLoading] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : false
  );
  const [lastConflictNote, setLastConflictNote] = useState<string | null>(null);
  const [supabaseBackups, setSupabaseBackups] = useState<CloudBackupMeta[]>([]);
  const [extensionsSyncTick, setExtensionsSyncTick] = useState(0);

  // Guard refs prevent overlapping requests, infinite revision loops, and pull-echo loops
  const sbInFlightRef = useRef(false);
  const lastSbSyncedHashRef = useRef<string | null>(null);
  const pendingOperationRef = useRef<{ hash: string; operationId: string } | null>(null);
  const suppressNextAutoSyncRef = useRef(false);
  const sbBootstrappedActorRef = useRef<string | null>(null);

  useEffect(() => {
    const onExtUpdated = () => setExtensionsSyncTick((n) => n + 1);
    window.addEventListener(WORKSPACE_EXT_UPDATED_EVENT, onExtUpdated);
    return () => window.removeEventListener(WORKSPACE_EXT_UPDATED_EVENT, onExtUpdated);
  }, []);

  // Cross-layer anti-echo listener: when P2P Mesh applies a remote merge, suppress immediate cloud echo
  useEffect(() => {
    const handleRemoteImport = (evt: Event) => {
      const detail = (evt as CustomEvent<{ source?: string; fingerprint?: string }>).detail;
      if (!detail || detail.source === 'dual_cloud') return;
      suppressNextAutoSyncRef.current = true;
    };
    window.addEventListener(REMOTE_IMPORT_SYNC_EVENT, handleRemoteImport);
    return () => window.removeEventListener(REMOTE_IMPORT_SYNC_EVENT, handleRemoteImport);
  }, []);

  const setSupabaseWorkspaceId = useCallback((raw: string) => {
    const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
    setSupabaseWorkspaceIdState(clean);
    if (clean.length >= 3) {
      saveSupabaseWorkspaceId(clean);
    }
  }, []);

  const checkWorkspaceInit = useCallback(
    async (wid?: string) => {
      const target = (wid ?? supabaseWorkspaceId).trim();
      if (!isOnline || target.length < 3) return null;
      const res = await checkSupabaseWorkspaceState(target);
      if (res.ok) {
        setSupabaseWorkspaceInitialized(Boolean(res.initialized));
        return Boolean(res.initialized);
      }
      return null;
    },
    [isOnline, supabaseWorkspaceId]
  );

  const setupIndependentSupabase = useCallback(
    async (workspaceId: string, passcode: string): Promise<boolean> => {
      if (!isOnline) {
        showToast('برنامه در حالت آفلاین یا محلی (Local) است؛ فعال‌سازی ابری Supabase بدون اتصال آنلاین انجام نمی‌شود.');
        return false;
      }
      const wid = workspaceId.trim();
      if (wid.length < 3) {
        showToast('شناسه فضای کاری باید حداقل ۳ کاراکتر انگلیسی یا عدد باشد.');
        return false;
      }
      if (passcode.length < 6) {
        showToast('رمز عبور مستقل Supabase باید حداقل ۶ کاراکتر باشد.');
        return false;
      }
      setIsSupabaseAuthLoading(true);
      setLastSupabaseError(null);
      setLastActivationErrorCode(null);
      try {
        const res = await setupSupabaseWorkspaceAuth(wid, passcode);
        if (!res.ok || !res.token) {
          const err = res.error || 'خطا در فعال‌سازی حساب مستقل Supabase.';
          setLastSupabaseError(err);
          setLastActivationErrorCode(res.code || 'SETUP_FAILED');
          setLastActivationFailedAt(new Date().toISOString());
          setAutoDiagnosticRunCount((c) => c + 1);
          showToast(err);
          // Automatically run live network & API key diagnostics on activation failure
          void runServerTestRef.current(true);
          return false;
        }
        saveSupabaseWorkspaceId(wid);
        setSupabaseWorkspaceIdState(wid);
        setSupabaseSessionToken(res.token);
        setSupabaseCookieAuthenticated(true);
        setSupabaseWorkspaceInitialized(true);
        sbBootstrappedActorRef.current = `sbw_${wid}`;
        logActivity(
          'همگام‌سازی Supabase',
          'فعال‌سازی مستقل Supabase',
          `فضای کاری «${wid}» روی Supabase PostgreSQL فعال شد.`
        );
        // Immediately push initial snapshot so server revision increments from #0 to #1 right away
        const synced = await syncSupabaseNowRef.current(false, res.token);
        if (!synced) {
          setLastActivationFailedAt(new Date().toISOString());
          setAutoDiagnosticRunCount((c) => c + 1);
          void runServerTestRef.current(true);
          showToast(`فضای کاری مستقل Supabase («${wid}») ایجاد شد؛ لطفاً گزارش عیب‌یابی خودکار را بررسی کنید.`);
        }
        return true;
      } finally {
        setIsSupabaseAuthLoading(false);
      }
    },
    [isOnline, logActivity, showToast]
  );

  const loginIndependentSupabase = useCallback(
    async (workspaceId: string, passcode: string): Promise<boolean> => {
      if (!isOnline) {
        showToast('برنامه در حالت آفلاین یا محلی (Local) است؛ ورود به فضای ابری Supabase متوقف شد.');
        return false;
      }
      const wid = workspaceId.trim();
      if (wid.length < 3 || passcode.length < 6) {
        showToast('شناسه فضای کاری و رمز عبور حداقل ۶ کاراکتری را وارد کنید.');
        return false;
      }
      setIsSupabaseAuthLoading(true);
      setLastSupabaseError(null);
      setLastActivationErrorCode(null);
      try {
        const res = await loginSupabaseWorkspaceAuth(wid, passcode);
        if (!res.ok || !res.token) {
          const err = res.error || 'ورود به فضای کاری مستقل Supabase ناموفق بود.';
          setLastSupabaseError(err);
          setLastActivationErrorCode(res.code || 'LOGIN_FAILED');
          setLastActivationFailedAt(new Date().toISOString());
          setAutoDiagnosticRunCount((c) => c + 1);
          showToast(err);
          // Automatically run live network & API key diagnostics on login failure
          void runServerTestRef.current(true);
          return false;
        }
        saveSupabaseWorkspaceId(wid);
        setSupabaseWorkspaceIdState(wid);
        setSupabaseSessionToken(res.token);
        setSupabaseCookieAuthenticated(true);
        setSupabaseWorkspaceInitialized(true);
        const serverRev = Number(res.currentRevision) || 0;
        if (serverRev > 0) {
          setLastSupabaseRevision(serverRev);
          saveLastSupabaseRevision(serverRev);
        }
        if (res.currentUpdatedAt) {
          const formatted = formatShamsiFromIso(res.currentUpdatedAt);
          setLastSupabaseSyncAt(formatted);
          saveLastSupabaseSyncAt(formatted);
        }
        sbBootstrappedActorRef.current = `sbw_${wid}`;
        logActivity(
          'همگام‌سازی Supabase',
          'ورود مستقل به Supabase',
          `اتصال مستقیم به فضای کاری «${wid}» برقرار شد (نسخه سرور #${toPersianDigits(serverRev)}).`
        );
        // If server has no snapshot yet (#0), immediately push #1 so server revision never stays at #0
        if (serverRev === 0) {
          await syncSupabaseNowRef.current(false, res.token);
        } else {
          await refreshSupabaseBackupsRef.current(res.token);
          showToast(`اتصال مستقل به Supabase («${wid}») برقرار شد · نسخه سرور #${toPersianDigits(serverRev)}.`);
        }
        return true;
      } finally {
        setIsSupabaseAuthLoading(false);
      }
    },
    [isOnline, logActivity, showToast]
  );

  const loginWithDeviceAuth = useCallback(
    async (label: HolooDeviceLabel, enrollmentCode?: string): Promise<boolean> => {
      if (!isOnline) {
        showToast('برنامه در حالت آفلاین است؛ ورود دستگاهی پس از برقراری اینترنت انجام می‌شود.');
        return false;
      }
      setIsSupabaseAuthLoading(true);
      setLastSupabaseError(null);
      setLastActivationErrorCode(null);
      try {
        const session = enrollmentCode
          ? await loginWithHolooDevice(label, supabaseWorkspaceId, deviceId, enrollmentCode)
          : await loginWithHolooDevice(label, supabaseWorkspaceId, deviceId);
        saveSupabaseWorkspaceId(session.workspaceId);
        setSupabaseWorkspaceIdState(session.workspaceId);
        setSupabaseCookieAuthenticated(true);
        setSupabaseAuthSource('supabase_device');
        setSupabaseDeviceLabel(session.deviceLabel);
        setDeviceLabel(session.deviceLabel);
        setSupabaseWorkspaceInitialized(true);
        sbBootstrappedActorRef.current = `sbw_${session.workspaceId}`;
        const syncState = getOrCreateAccountingSyncState(session.workspaceId);
        if (!syncState.baselineCaptured) {
          try {
            const baselineSnapshot = JSON.parse(exportBackupJson()) as Record<string, unknown>;
            capturePreexistingLocalBaseline(syncState, baselineSnapshot);
            saveAccountingSyncState(session.workspaceId, syncState);
          } catch {
            // pushNormalizedAccountingChanges also captures baseline before first upload
          }
        }
        logActivity(
          'همگام‌سازی Supabase',
          'ورود امن دستگاه مدیریتی',
          `دستگاه «${session.deviceLabel}» (${session.deviceId}) با نشست امضاشده به فضای کاری «${session.workspaceId}» متصل شد.`
        );
        await pullNormalizedAccountingChangesRef.current(true);
        showToast(`ورود امن دستگاه «${session.deviceLabel}» با موفقیت انجام شد.`);
        return true;
      } catch (err) {
        const e = err as Error & { code?: string };
        const msg = e?.message || 'ورود دستگاه ناموفق بود.';
        setLastSupabaseError(msg);
        setLastActivationErrorCode(e?.code || 'DEVICE_LOGIN_FAILED');
        setLastActivationFailedAt(new Date().toISOString());
        showToast(msg);
        return false;
      } finally {
        setIsSupabaseAuthLoading(false);
      }
    },
    [isOnline, supabaseWorkspaceId, deviceId, setDeviceLabel, exportBackupJson, logActivity, showToast]
  );

  const logoutIndependentSupabase = useCallback(() => {
    if (isOnline) {
      void logoutSupabaseWorkspaceAuth();
    }
    setSupabaseSessionToken(null);
    setSupabaseCookieAuthenticated(false);
    setSupabaseAuthSource(null);
    setSupabaseDeviceLabel(null);
    setLastSupabaseError(null);
    sbBootstrappedActorRef.current = null;
    setSupabaseBackups([]);
    showToast('اتصال مستقل Supabase قطع شد.');
  }, [isOnline, showToast]);

  const setConflictDefaultMode = useCallback(
    (mode: SyncConflictDefaultMode, silent = false) => {
      conflictDefaultModeRef.current = mode;
      setConflictDefaultModeState(mode);
      saveSyncConflictDefaultMode(mode);
      const mappedPolicy = syncConflictModeToCloudPolicy(mode);
      setConflictPolicyState(mappedPolicy);
      saveConflictPolicy(mappedPolicy);
      if (!silent) {
        const label = getConflictDefaultModeLabel(mode);
        logActivity(
          'همگام‌سازی ابری',
          'تغییر پیش‌فرض حل تداخلات',
          `پیش‌فرض حل تداخلات همگام‌سازی روی «${label}» ذخیره شد.`
        );
        showToast(`پیش‌فرض حل تداخلات ذخیره شد: ${label}`);
      }
    },
    [logActivity, showToast]
  );

  const setConflictPolicy = useCallback(
    (policy: ConflictResolutionPolicy) => {
      setConflictPolicyState(policy);
      saveConflictPolicy(policy);
      const mappedMode: SyncConflictDefaultMode =
        policy === 'last_write_wins' ? 'keep_local' : 'restore_remote';
      conflictDefaultModeRef.current = mappedMode;
      setConflictDefaultModeState(mappedMode);
      saveSyncConflictDefaultMode(mappedMode);
      logActivity(
        'همگام‌سازی ابری',
        'تغییر سیاست حل تداخل',
        policy === 'last_write_wins'
          ? 'اولویت همگام‌سازی روی «حفظ آخرین تغییر محلی (Last-Write-Wins)» تنظیم شد.'
          : 'اولویت همگام‌سازی روی «بازگردانی نسخه ابری (First-Write-Wins)» تنظیم شد.'
      );
      showToast(
        policy === 'last_write_wins'
          ? 'سیاست حل تداخل: حفظ آخرین تغییر محلی فعال شد.'
          : 'سیاست حل تداخل: بازگردانی نسخه ابری فعال شد.'
      );
    },
    [logActivity, showToast]
  );

  // ---------------- UNIFIED SUPABASE AUTO-SYNC + IDEMPOTENT OUTBOX + 3-BACKUP RETENTION ----------------
  const refreshSupabaseBackups = useCallback(
    async (overrideToken?: string | null) => {
      if (!isOnline) return null;
      const effectiveToken = overrideToken ?? supabaseSessionToken;
      if (!effectiveToken && !supabaseCookieAuthenticated) return null;
      try {
        const res = await fetchSupabaseBackups(effectiveToken);
        if (res.ok) {
          setLastSupabaseError(null);
          if (res.backups) setSupabaseBackups(res.backups);
          // CRITICAL FIX: always hydrate live server revision & timestamp from server metadata
          if (typeof res.currentRevision === 'number') {
            setLastSupabaseRevision(res.currentRevision);
            saveLastSupabaseRevision(res.currentRevision);
          }
          if (res.currentUpdatedAt) {
            const stamp = formatShamsiFromIso(res.currentUpdatedAt);
            setLastSupabaseSyncAt(stamp);
            saveLastSupabaseSyncAt(stamp);
          }
          return res;
        }
        if (res.error) {
          setLastSupabaseError(res.error);
        }
      } catch {
        // ignore transient network errors
      }
      return null;
    },
    [isOnline, supabaseSessionToken, supabaseCookieAuthenticated]
  );

  const refreshServerDiagnostics = useCallback(
    async (overrideToken?: string | null) => {
      if (!isOnline) return null;
      const diag = await fetchServerDiagnostics(overrideToken ?? supabaseSessionToken);
      if (diag) {
        setServerDiagnostics(diag);
        setSupabaseStatus({
          configured: diag.supabase.configured,
          connected: diag.supabase.connected,
          tableReady: diag.supabase.tableReady,
          projectRef: diag.supabase.projectRef,
          tableName: diag.supabase.tableName,
          latencyMs: diag.supabase.latencyMs,
          errorCode: diag.supabase.errorCode,
          checkedAt: new Date().toISOString(),
        });
        if (diag.session?.authenticated && diag.session.serverRevision > 0) {
          setLastSupabaseRevision(diag.session.serverRevision);
          saveLastSupabaseRevision(diag.session.serverRevision);
          if (diag.session.lastUpdatedAt) {
            const stamp = formatShamsiFromIso(diag.session.lastUpdatedAt);
            setLastSupabaseSyncAt(stamp);
            saveLastSupabaseSyncAt(stamp);
          }
        }
      }
      return diag;
    },
    [isOnline, supabaseSessionToken]
  );

  const runServerTest = useCallback(
    async (silent = false) => {
      if (!isOnline) {
        const offlineResult: LiveServerTestResult = {
          ok: false,
          testedAt: new Date().toISOString(),
          totalLatencyMs: 0,
          projectRef: null,
          serverRevision: lastSupabaseRevisionRef.current,
          backupCount: supabaseBackups.length,
          authSource: isSupabaseAuthenticated ? 'supabase_workspace' : 'disconnected',
          checks: [],
          error: 'دستگاه آفلاین است یا در حالت محلی (Local) قرار دارد؛ هیچ درخواست شبکه‌ای ارسال نشد.',
        };
        setServerTestResult(offlineResult);
        if (!silent) {
          showToast('دستگاه در حالت آفلاین/محلی است؛ تست شبکه بدون ارسال درخواست متوقف شد.');
        }
        return offlineResult;
      }
      setIsTestingServer(true);
      try {
        const result = await runLiveServerAndSupabaseTest(supabaseSessionToken);
        setServerTestResult(result);
        if (result.serverRevision > 0) {
          setLastSupabaseRevision(result.serverRevision);
          saveLastSupabaseRevision(result.serverRevision);
        }
        void refreshServerDiagnostics();
        if (!silent) {
          if (result.ok) {
            showToast(
              `تست زنده سرور و Supabase موفق بود (${toPersianDigits(result.totalLatencyMs)}ms · نسخه سرور #${toPersianDigits(result.serverRevision)}).`
            );
          } else {
            showToast(result.error || 'عیب‌یابی خودکار یک یا چند مشکل اتصال گزارش کرد؛ راهکارها را ببینید.');
          }
        }
        return result;
      } finally {
        setIsTestingServer(false);
      }
    },
    [isOnline, isSupabaseAuthenticated, supabaseBackups.length, supabaseSessionToken, refreshServerDiagnostics, showToast]
  );

  useEffect(() => {
    runServerTestRef.current = runServerTest;
  }, [runServerTest]);

  const refreshSupabaseStatus = useCallback(async () => {
    if (!isOnline) {
      setSupabaseStatus((prev) => ({
        ...prev,
        connected: false,
        errorCode: 'OFFLINE',
        checkedAt: new Date().toISOString(),
      }));
      return null;
    }
    const diag = await refreshServerDiagnostics();
    const status: SupabaseStatusInfo = diag
      ? {
          configured: diag.supabase.configured,
          connected: diag.supabase.connected,
          tableReady: diag.supabase.tableReady,
          projectRef: diag.supabase.projectRef,
          tableName: diag.supabase.tableName,
          latencyMs: diag.supabase.latencyMs,
          errorCode: diag.supabase.errorCode,
          checkedAt: new Date().toISOString(),
        }
      : await fetchSupabaseServerStatus();
    setSupabaseStatus(status);
    if (status.configured && status.tableReady) {
      if (isSupabaseAuthenticated) {
        void refreshSupabaseBackups();
      } else {
        void checkWorkspaceInit();
      }
    }
    return status;
  }, [isOnline, isSupabaseAuthenticated, refreshServerDiagnostics, refreshSupabaseBackups, checkWorkspaceInit]);

  // Restore persistent HttpOnly Supabase session automatically on mount
  const sessionRestoredRef = useRef(false);
  useEffect(() => {
    if (!isOnline) {
      setIsSupabaseInitialLoading(false);
      return;
    }
    if (sessionRestoredRef.current) return;
    sessionRestoredRef.current = true;
    let cancelled = false;
    const safetyTimer = window.setTimeout(() => {
      if (!cancelled) setIsSupabaseInitialLoading(false);
    }, 4500);

    void (async () => {
      try {
        const me = await fetchSupabaseSessionMe();
        if (cancelled) return;
        if (me.authenticated && me.workspaceId) {
          saveSupabaseWorkspaceId(me.workspaceId);
          setSupabaseWorkspaceIdState(me.workspaceId);
          setSupabaseCookieAuthenticated(true);
          setSupabaseAuthSource(me.authSource || 'supabase_workspace');
          if (me.deviceLabel) {
            setSupabaseDeviceLabel(me.deviceLabel);
          }
          setSupabaseWorkspaceInitialized(true);
          if (me.serverRevision > 0) {
            setLastSupabaseRevision(me.serverRevision);
            saveLastSupabaseRevision(me.serverRevision);
          }
          if (me.updatedAt) {
            const stamp = formatShamsiFromIso(me.updatedAt);
            setLastSupabaseSyncAt(stamp);
            saveLastSupabaseSyncAt(stamp);
          }
        }
        if (!cancelled) {
          const st = await refreshSupabaseStatus();
          if (!me.authenticated || !st?.configured || !st?.tableReady) {
            setIsSupabaseInitialLoading(false);
          }
        }
      } catch {
        // Offline or transient network abort; local IndexedDB continues uninterrupted
        if (!cancelled) setIsSupabaseInitialLoading(false);
      } finally {
        window.clearTimeout(safetyTimer);
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(safetyTimer);
    };
  }, [isOnline, refreshSupabaseStatus]);

  const syncSupabaseNow = useCallback(
    async (silent = false, overrideToken?: string | null): Promise<boolean> => {
      if (sbInFlightRef.current) return false;
      const snapshotJson = exportBackupJson();
      const snapshotHash = fingerprintWorkspacePayload(snapshotJson);

      if (
        silent &&
        lastSupabaseRevisionRef.current > 0 &&
        lastSbSyncedHashRef.current === snapshotHash &&
        loadOfflineOutbox().length === 0
      ) {
        return true;
      }

      // Deterministic idempotency key per payload hash so network retries are 100% idempotent
      const operationId =
        pendingOperationRef.current && pendingOperationRef.current.hash === snapshotHash
          ? pendingOperationRef.current.operationId
          : `op_${Date.now().toString(36)}_${snapshotHash.slice(0, 16)}`;
      pendingOperationRef.current = { hash: snapshotHash, operationId };

      if (!isOnline) {
        const updated = enqueueOfflineOutboxItem({
          summary: `تغییر آفلاین (${toPersianDigits(vouchers.length)} سند · ${toPersianDigits(invoices.length)} فاکتور)`,
          voucherCount: vouchers.length,
          invoiceCount: invoices.length,
          productCount: products.length,
        });
        setOutbox(updated);
        void enqueueSyncOutboxOperation({
          operationId,
          target: 'supabase',
          workspaceId: supabaseWorkspaceId || 'default',
          deviceId,
          clientRevision: lastSupabaseRevisionRef.current,
          payloadHash: snapshotHash,
          createdAt: new Date().toISOString(),
          retryCount: 0,
          status: 'pending',
        });
        if (!silent) {
          showToast('دستگاه آفلاین است؛ تغییرات با کلید یکتا در صف همگام‌سازی ذخیره شد.');
        }
        return false;
      }

      const effectiveToken = overrideToken ?? supabaseSessionToken;
      if (!effectiveToken && !supabaseCookieAuthenticated) {
        if (!silent) {
          showToast('برای همگام‌سازی ابری، ابتدا به فضای کاری Supabase متصل شوید.');
        }
        return false;
      }

      // Signed 3-device sessions use record-level normalized sync instead of full-snapshot overwrite
      if (supabaseAuthSource === 'supabase_device') {
        sbInFlightRef.current = true;
        setIsSupabaseSyncing(true);
        try {
          const pulled = await pullNormalizedAccountingChangesRef.current(silent);
          const pushed = await pushNormalizedAccountingChangesRef.current(silent);
          if (pulled || pushed) {
            lastSbSyncedHashRef.current = snapshotHash;
            const timeStr = new Date().toLocaleTimeString('fa-IR', {
              hour: '2-digit',
              minute: '2-digit',
            });
            const stamp = `${getTodayShamsi()} · ${timeStr}`;
            setLastSupabaseSyncAt(stamp);
            saveLastSupabaseSyncAt(stamp);
            clearOfflineOutbox();
            setOutbox([]);
            if (!silent && pushed) {
              showToast('همگام‌سازی رکوردی (Record-Level) با Supabase با موفقیت انجام شد.');
            }
            return pushed;
          }
          return false;
        } finally {
          sbInFlightRef.current = false;
          setIsSupabaseSyncing(false);
        }
      }

      if (!supabaseStatus.configured || !supabaseStatus.tableReady) {
        const freshStatus = await refreshSupabaseStatus();
        if (!freshStatus?.configured || !freshStatus.tableReady) {
          const msg = freshStatus?.configured
            ? 'جدول Supabase هنوز ایجاد نشده است (فایل supabase/schema.sql را در SQL Editor اجرا کنید).'
            : 'اطلاعات اتصال Supabase (SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY) هنوز در تنظیمات سرور وارد نشده است.';
          setLastSupabaseError(msg);
          if (!silent) showToast(msg);
          return false;
        }
      }

      sbInFlightRef.current = true;
      setIsSupabaseSyncing(true);
      try {
        void enqueueSyncOutboxOperation({
          operationId,
          target: 'supabase',
          workspaceId: supabaseWorkspaceId || 'default',
          deviceId,
          clientRevision: lastSupabaseRevisionRef.current,
          payloadHash: snapshotHash,
          createdAt: new Date().toISOString(),
          retryCount: 0,
          status: 'pending',
        });

        const activeDefaultMode = conflictDefaultModeRef.current;
        // Always probe with first_write_wins on automatic/initial sync so conflicting financial
        // documents (vouchers/invoices/cheques) are NEVER silently overwritten on the server.
        // Explicit user approval in resolvePendingConflict('keep_local') sends last_write_wins.
        const effectivePolicy: ConflictResolutionPolicy =
          activeDefaultMode === 'ask' ? syncConflictModeToCloudPolicy(activeDefaultMode) : 'first_write_wins';

        const res = await pushSnapshotToSupabase({
          idToken: effectiveToken,
          operationId,
          deviceId,
          deviceLabel,
          conflictPolicy: effectivePolicy,
          clientRevision: lastSupabaseRevisionRef.current,
          companyName: profile.companyName,
          fiscalYear: profile.fiscalYear,
          voucherCount: vouchers.length,
          invoiceCount: invoices.length,
          productCount: products.length,
          snapshotJson,
        });

        if (!res.ok || !res.data) {
          const errMsg = res.error || 'خطا در همگام‌سازی با Supabase';
          setLastSupabaseError(errMsg);
          const updated = enqueueOfflineOutboxItem({
            summary: `تلاش ناموفق همگام‌سازی Supabase (${res.code || 'RETRY'})`,
            voucherCount: vouchers.length,
            invoiceCount: invoices.length,
            productCount: products.length,
          });
          setOutbox(updated);
          if (!silent) showToast(errMsg);
          return false;
        }

        setLastSupabaseError(null);

        // Check if server detected a revision conflict: ALWAYS halt for human review if financial
        // documents (vouchers, invoices, cheques) collide OR when user preference is 'ask'.
        if (res.data.status === 'conflict_kept_remote' && res.data.remoteSnapshotJson) {
          const decision = resolveConflictDecision(activeDefaultMode);
          const summary = analyzeAccountingSnapshotConflict(
            snapshotJson,
            res.data.remoteSnapshotJson
          );
          const hasFinancialDocConflict = summary.previews.some(
            (p) =>
              p.collection === 'vouchers' ||
              p.collection === 'invoices' ||
              p.collection === 'cheques'
          );
          if ((!decision.autoResolved || hasFinancialDocConflict) && summary.hasConflicts) {
            const conflictRecord: PendingSyncConflict = {
              id: `sb_conflict_${Date.now()}`,
              source: 'supabase',
              sourceLabel: 'سرور ابری Supabase PostgreSQL',
              remoteDeviceLabel: res.data.remoteDeviceLabel || 'دستگاه دیگر',
              detectedAt: new Date().toISOString(),
              localRevision: lastSupabaseRevisionRef.current,
              remoteRevision: res.data.serverRevision,
              localSnapshotJson: snapshotJson,
              remoteSnapshotJson: res.data.remoteSnapshotJson,
              summary,
            };
            const note = `تداخل در ${toPersianDigits(summary.totalConflictingDocs)} سند حسابداری با «${conflictRecord.remoteDeviceLabel}» شناسایی شد (توقف خودکار برای تایید کاربر).`;
            setLastConflictNote(note);
            setPendingConflict(conflictRecord);
            void markSyncOutboxOperationStatus(operationId, 'conflict');
            playWarningTone();
            logActivity('همگام‌سازی Supabase', 'توقف خودکار در تداخل اسناد مالی', note);
            showToast(
              'تداخل در اسناد مالی شناسایی شد؛ برای جلوگیری از بازنویسی خودکار، لطفاً نسخه نهایی را انتخاب کنید.'
            );
            return false;
          }
          // Non-financial conflict with 'keep_local' saved preference: push cleanly using LWW
          if (decision.autoResolved && !hasFinancialDocConflict && decision.choice === 'keep_local') {
            const forceOpId = `${operationId}_lww`;
            const forceRes = await pushSnapshotToSupabase({
              idToken: effectiveToken,
              operationId: forceOpId,
              deviceId,
              deviceLabel,
              conflictPolicy: 'last_write_wins',
              clientRevision: res.data.serverRevision,
              companyName: profile.companyName,
              fiscalYear: profile.fiscalYear,
              voucherCount: vouchers.length,
              invoiceCount: invoices.length,
              productCount: products.length,
              snapshotJson,
            });
            if (forceRes.ok && forceRes.data) {
              res.data = forceRes.data;
            }
          }
        }

        const timeStr = new Date().toLocaleTimeString('fa-IR', {
          hour: '2-digit',
          minute: '2-digit',
        });
        const stamp = `${getTodayShamsi()} · ${timeStr}`;

        setLastSupabaseRevision(res.data.serverRevision);
        saveLastSupabaseRevision(res.data.serverRevision);
        setLastSupabaseSyncAt(stamp);
        saveLastSupabaseSyncAt(stamp);
        clearOfflineOutbox();
        setOutbox([]);
        pendingOperationRef.current = null;
        void markSyncOutboxOperationStatus(operationId, 'synced');
        void clearPendingSyncOutboxOperations();

        if (Array.isArray(res.data.retainedBackups)) {
          setSupabaseBackups(normalizeSupabaseBackups(res.data.retainedBackups));
        }

        const prunedCount = Number(res.data.prunedBackupsCount) || 0;
        const pruneNote =
          prunedCount > 0 ? ` · ${toPersianDigits(prunedCount)} نسخه قدیمی پاکسازی شد` : '';

        if (res.data.status === 'idempotent_replay') {
          lastSbSyncedHashRef.current = snapshotHash;
          if (!silent) {
            showToast(
              `این نسخه قبلاً با موفقیت در Supabase ثبت شده بود (نسخه #${toPersianDigits(res.data.serverRevision)} — بدون تکرار).`
            );
          }
        } else if (res.data.status === 'conflict_kept_remote') {
          const note = `تداخل با «${res.data.remoteDeviceLabel || 'دستگاه دیگر'}» به‌صورت خودکار حل شد: طبق پیش‌فرض ذخیره‌شده، نسخه ابری شماره #${toPersianDigits(res.data.serverRevision)} بازگردانی گردید.`;
          setLastConflictNote(note);
          logActivity('همگام‌سازی Supabase', 'حل خودکار تداخل (بازگردانی نسخه ابری)', note);
          if (res.data.remoteSnapshotJson) {
            suppressNextAutoSyncRef.current = true;
            const remoteHash = fingerprintWorkspacePayload(res.data.remoteSnapshotJson);
            lastSbSyncedHashRef.current = remoteHash;
            importBackupJson(res.data.remoteSnapshotJson, { isInternalSync: true });
            notifyRemoteImportApplied('dual_cloud', remoteHash);
            void recordInboxOperation({
              operationId: `sb_conflict_remote_r${res.data.serverRevision}_${remoteHash.slice(0, 12)}`,
              sourceDeviceId: res.data.remoteDeviceLabel || 'supabase_cloud',
              payloadHash: remoteHash,
              receivedAt: new Date().toISOString(),
            });
          }
          playSuccessChime();
          showToast(note);
        } else if (res.data.status === 'conflict_overwrote_remote') {
          lastSbSyncedHashRef.current = snapshotHash;
          const note = `تداخل ویرایش به‌صورت خودکار حل شد: طبق پیش‌فرض ذخیره‌شده، آخرین تغییر محلی شما به‌عنوان نسخه #${toPersianDigits(res.data.serverRevision)} ثبت گردید${pruneNote}.`;
          setLastConflictNote(note);
          logActivity('همگام‌سازی Supabase', 'حل خودکار تداخل (حفظ آخرین تغییر محلی)', note);
          playSuccessChime();
          showToast(note);
        } else {
          lastSbSyncedHashRef.current = snapshotHash;
          setLastConflictNote(null);
          if (!silent) {
            showToast(
              `ارسال به Supabase انجام شد (نسخه #${toPersianDigits(res.data.serverRevision)} · نگهداری ${toPersianDigits(MAX_CLOUD_BACKUPS)} نسخه آخر${pruneNote}).`
            );
          }
        }
        return true;
      } finally {
        sbInFlightRef.current = false;
        setIsSupabaseSyncing(false);
      }
    },
    [
      exportBackupJson,
      isOnline,
      vouchers.length,
      invoices.length,
      products.length,
      supabaseWorkspaceId,
      supabaseSessionToken,
      supabaseCookieAuthenticated,
      supabaseStatus.configured,
      supabaseStatus.tableReady,
      refreshSupabaseStatus,
      deviceId,
      deviceLabel,
      profile.companyName,
      profile.fiscalYear,
      logActivity,
      importBackupJson,
      showToast,
    ]
  );

  const pullFromSupabase = useCallback(
    async (backupId?: string, silent = false): Promise<boolean> => {
      if (sbInFlightRef.current) return false;
      if (!isOnline || (!supabaseSessionToken && !supabaseCookieAuthenticated)) {
        if (!silent) {
          showToast('برای دریافت از Supabase اتصال اینترنت و فعال‌سازی مستقل Supabase لازم است.');
        }
        return false;
      }
      sbInFlightRef.current = true;
      setIsSupabaseSyncing(true);
      try {
        const res = await pullSnapshotFromSupabase(supabaseSessionToken, backupId);
        if (!res.ok) {
          setLastSupabaseError(res.error || 'خطا در دریافت از Supabase');
          if (!silent) showToast(res.error || 'خطا در دریافت از Supabase');
          return false;
        }
        setLastSupabaseError(null);
        if (!res.found || !res.snapshotJson) {
          if (!silent) showToast('هنوز نسخه‌ای روی Supabase برای این فضای کاری ذخیره نشده است.');
          return false;
        }
        const pullHash = fingerprintWorkspacePayload(res.snapshotJson);
        const rev = res.revision || 1;
        const inboxOpId = `sb_pull_${backupId || 'latest'}_r${rev}_${pullHash.slice(0, 12)}`;
        if (silent && (await isInboxOperationProcessed(inboxOpId))) {
          return true;
        }
        suppressNextAutoSyncRef.current = true;
        const imported = importBackupJson(res.snapshotJson, { isInternalSync: true });
        if (imported) {
          lastSbSyncedHashRef.current = pullHash;
          notifyRemoteImportApplied('dual_cloud', pullHash);
          void recordInboxOperation({
            operationId: inboxOpId,
            sourceDeviceId: res.lastDeviceLabel || 'supabase_cloud',
            payloadHash: pullHash,
            receivedAt: new Date().toISOString(),
          });
          setLastSupabaseRevision(rev);
          saveLastSupabaseRevision(rev);
          const timeStr = new Date().toLocaleTimeString('fa-IR', {
            hour: '2-digit',
            minute: '2-digit',
          });
          const stamp = `${getTodayShamsi()} · ${timeStr}`;
          setLastSupabaseSyncAt(stamp);
          saveLastSupabaseSyncAt(stamp);
          clearOfflineOutbox();
          setOutbox([]);
          void clearPendingSyncOutboxOperations();
          logActivity(
            'همگام‌سازی Supabase',
            backupId ? 'بازیابی از نسخه پشتیبان' : 'دریافت نسخه ابری',
            `نسخه #${toPersianDigits(rev)} از Supabase PostgreSQL دریافت و بازیابی شد.`
          );
          if (!silent) {
            showToast(`نسخه #${toPersianDigits(rev)} از Supabase PostgreSQL دریافت و بازیابی شد.`);
          }
        } else {
          suppressNextAutoSyncRef.current = false;
        }
        return imported;
      } finally {
        sbInFlightRef.current = false;
        setIsSupabaseSyncing(false);
      }
    },
    [isOnline, supabaseSessionToken, supabaseCookieAuthenticated, importBackupJson, logActivity, showToast]
  );

  const removeSupabaseBackup = useCallback(
    async (backupId: string) => {
      if ((!supabaseSessionToken && !supabaseCookieAuthenticated) || !isOnline) return;
      const res = await deleteSupabaseBackup(supabaseSessionToken, backupId);
      if (res.ok && res.backups) {
        setSupabaseBackups(res.backups);
        showToast('نسخه پشتیبان انتخاب‌شده از Supabase حذف شد.');
      }
    },
    [supabaseSessionToken, supabaseCookieAuthenticated, isOnline, showToast]
  );

  const pullNormalizedAccountingChanges = useCallback(
    async (silent = false): Promise<boolean> => {
      if (!isOnline || !supabaseCookieAuthenticated) return false;
      const wid = supabaseWorkspaceId || 'atlasris_main';
      const state = getOrCreateAccountingSyncState(wid);
      let cursor = state.lastEventId || '0';
      let appliedCount = 0;

      let localSnapshot: Record<string, unknown> | null = null;
      try {
        localSnapshot = JSON.parse(exportBackupJson()) as Record<string, unknown>;
      } catch {
        localSnapshot = null;
      }
      if (!localSnapshot) return false;

      let pages = 0;
      while (pages < 25) {
        pages += 1;
        const page = await fetchSupabaseAccountingChanges(cursor, 200);
        if (!page.ok) {
          if (!silent && page.error) setLastSupabaseError(page.error);
          return false;
        }
        for (const ev of page.events) {
          const key = `${ev.collection_name}:${ev.record_id}`;
          const colArr = Array.isArray(localSnapshot[ev.collection_name])
            ? ([...(localSnapshot[ev.collection_name] as Array<Record<string, unknown>>)] as Array<Record<string, unknown>>)
            : [];
          const idx = colArr.findIndex((item) => String(item?.id || '') === ev.record_id);
          const existing = idx >= 0 ? colArr[idx] : null;
          const known = state.known[key];

          if (ev.action === 'delete' || ev.deleted_at) {
            if (existing && !known) {
              setLastConflictNote('رکورد محلیِ همگام‌نشده حذف نشد.');
              state.ignoredIds[key] = true;
              continue;
            }
            if (idx >= 0) {
              colArr.splice(idx, 1);
              localSnapshot[ev.collection_name] = colArr;
              appliedCount += 1;
            }
            delete state.known[key];
            delete state.ignoredIds[key];
          } else if (ev.payload && typeof ev.payload === 'object') {
            if (idx >= 0) {
              colArr[idx] = ev.payload;
            } else {
              colArr.push(ev.payload);
            }
            localSnapshot[ev.collection_name] = colArr;
            delete state.ignoredIds[key];
            state.known[key] = {
              version: Number(ev.record_version) || 1,
              hash: fingerprintWorkspacePayload(JSON.stringify(ev.payload)),
            };
            appliedCount += 1;
          }
        }
        cursor = page.nextCursor || cursor;
        state.lastEventId = cursor;
        if (!page.hasMore) break;
      }

      saveAccountingSyncState(wid, state);
      if (appliedCount > 0) {
        const mergedJson = JSON.stringify(localSnapshot);
        suppressNextAutoSyncRef.current = true;
        const imported = importBackupJson(mergedJson, { isInternalSync: true });
        if (imported) {
          const mergedHash = fingerprintWorkspacePayload(mergedJson);
          lastSbSyncedHashRef.current = mergedHash;
          notifyRemoteImportApplied('dual_cloud', mergedHash);
        } else {
          suppressNextAutoSyncRef.current = false;
        }
      }
      return true;
    },
    [isOnline, supabaseCookieAuthenticated, supabaseWorkspaceId, exportBackupJson, importBackupJson]
  );

  const pushNormalizedAccountingChanges = useCallback(
    async (silent = false): Promise<boolean> => {
      if (!isOnline || !supabaseCookieAuthenticated) return false;
      const wid = supabaseWorkspaceId || 'atlasris_main';
      const state = getOrCreateAccountingSyncState(wid);

      // Retry any previously interrupted batch with the EXACT same operationId (idempotency guarantee)
      if (state.pending && state.pending.mutations.length > 0) {
        const retryRes = await applySupabaseAccountingTransaction(state.pending);
        if (!retryRes.ok) {
          if (retryRes.code === 'VERSION_CONFLICT') {
            setLastConflictNote('تعارض نسخه در رکورد حسابداری شناسایی شد؛ بازنویسی خودکار متوقف گردید.');
            state.pending = null;
            saveAccountingSyncState(wid, state);
          }
          if (!silent && retryRes.error) showToast(retryRes.error);
          return false;
        }
        for (const rec of retryRes.records || []) {
          const k = `${rec.collection_name}:${rec.record_id}`;
          if (rec.deleted_at) {
            delete state.known[k];
          } else {
            state.known[k] = {
              version: Number(rec.record_version) || 1,
              hash: fingerprintWorkspacePayload(JSON.stringify(rec.payload || {})),
            };
          }
        }
        state.pending = null;
        saveAccountingSyncState(wid, state);
      }

      let localSnapshot: Record<string, unknown> | null = null;
      try {
        localSnapshot = JSON.parse(exportBackupJson()) as Record<string, unknown>;
      } catch {
        return false;
      }
      if (!localSnapshot) return false;

      if (!state.baselineCaptured) {
        capturePreexistingLocalBaseline(state, localSnapshot);
        saveAccountingSyncState(wid, state);
        return true;
      }

      const mutations: SupabaseAccountingMutationInput[] = [];
      for (const collectionName of NORMALIZED_COLLECTIONS) {
        const rows = Array.isArray(localSnapshot[collectionName])
          ? (localSnapshot[collectionName] as Array<Record<string, unknown>>)
          : [];
        for (const row of rows) {
          const recordId = String(row?.id || '').trim();
          if (!recordId || !/^[A-Za-z0-9_:.@-]{1,160}$/.test(recordId)) continue;
          const key = `${collectionName}:${recordId}`;
          if (state.ignoredIds[key]) continue;
          const known = state.known[key];
          const rowHash = fingerprintWorkspacePayload(JSON.stringify(row));
          if (known && known.hash === rowHash) continue;

          const mutation: SupabaseAccountingMutationInput = {
            collectionName,
            recordId,
            action: 'upsert',
            expectedVersion: known?.version ?? 0,
            payload: row,
          };
          if (collectionName === 'vouchers') {
            mutation.fiscalYear = String(row.fiscalYear || profile.fiscalYear || '1405');
            mutation.sequenceNo = Math.max(1, Number(row.voucherNumber) || 1);
          }
          mutations.push(mutation);
        }
      }

      if (mutations.length === 0) return true;
      if (mutations.length > 1000) {
        const err = 'تعداد تغییرات همگام‌سازی بیش از سقف ۱۰۰۰ رکورد در یک تراکنش اتمیک است؛ برای جلوگیری از ثبت ناقص ارسال متوقف شد.';
        setLastSupabaseError(err);
        if (!silent) showToast(err);
        return false;
      }

      const batch = mutations.slice(0, 1000);
      const operationId = generateOperationUuid();
      state.pending = {
        operationId,
        mutations: batch,
      };
      saveAccountingSyncState(wid, state);

      const res = await applySupabaseAccountingTransaction(state.pending);
      if (!res.ok) {
        if (res.ambiguousNetwork) {
          // Keep state.pending unchanged so next retry reuses the exact same operationId
          if (!silent && res.error) showToast(res.error);
          return false;
        }
        state.pending = null;
        saveAccountingSyncState(wid, state);
        if (res.code === 'VERSION_CONFLICT') {
          const msg = 'تعارض نسخه رکورد با دستگاه دیگر شناسایی شد؛ برای جلوگیری از بازنویسی، ارسال متوقف شد.';
          setLastConflictNote(msg);
          if (!silent) showToast(msg);
        } else if (!silent && res.error) {
          setLastSupabaseError(res.error);
          showToast(res.error);
        }
        return false;
      }

      for (const rec of res.records || []) {
        const k = `${rec.collection_name}:${rec.record_id}`;
        state.known[k] = {
          version: Number(rec.record_version) || 1,
          hash: fingerprintWorkspacePayload(JSON.stringify(rec.payload || {})),
        };
      }
      state.pending = null;
      saveAccountingSyncState(wid, state);

      return true;
    },
    [isOnline, supabaseCookieAuthenticated, supabaseWorkspaceId, exportBackupJson, profile.fiscalYear, showToast]
  );

  const pullNormalizedAccountingChangesRef = useRef(pullNormalizedAccountingChanges);
  useEffect(() => {
    pullNormalizedAccountingChangesRef.current = pullNormalizedAccountingChanges;
  }, [pullNormalizedAccountingChanges]);

  const pushNormalizedAccountingChangesRef = useRef(pushNormalizedAccountingChanges);
  useEffect(() => {
    pushNormalizedAccountingChangesRef.current = pushNormalizedAccountingChanges;
  }, [pushNormalizedAccountingChanges]);

  const refreshSupabaseBackupsRef = useRef(refreshSupabaseBackups);
  useEffect(() => {
    refreshSupabaseBackupsRef.current = refreshSupabaseBackups;
  }, [refreshSupabaseBackups]);

  // Refs to prevent revision state updates from re-triggering effects
  const syncSupabaseNowRef = useRef(syncSupabaseNow);
  useEffect(() => {
    syncSupabaseNowRef.current = syncSupabaseNow;
  }, [syncSupabaseNow]);

  const pullFromSupabaseRef = useRef(pullFromSupabase);
  useEffect(() => {
    pullFromSupabaseRef.current = pullFromSupabase;
  }, [pullFromSupabase]);

  const lastSupabaseRevisionRef = useRef(lastSupabaseRevision);
  useEffect(() => {
    lastSupabaseRevisionRef.current = lastSupabaseRevision;
  }, [lastSupabaseRevision]);

  // 1. AUTO-BOOTSTRAP FOR SUPABASE (hydrates latest cloud snapshot on startup if remote revision is newer)
  useEffect(() => {
    if (!supabaseActorKey || !isOnline || !supabaseStatus.configured || !supabaseStatus.tableReady) {
      if (!supabaseActorKey) {
        sbBootstrappedActorRef.current = null;
        setSupabaseBackups([]);
      }
      return;
    }
    if (sbBootstrappedActorRef.current === supabaseActorKey) return;
    sbBootstrappedActorRef.current = supabaseActorKey;

    let cancelled = false;
    void (async () => {
      try {
        const meta = await refreshSupabaseBackups();
        if (cancelled || !meta) return;

        const remoteRev = meta.currentRevision || 0;
        const localRev = lastSupabaseRevisionRef.current;

        if (remoteRev === 0 || loadOfflineOutbox().length > 0) {
          await syncSupabaseNowRef.current(true);
        } else if (
          remoteRev > localRev &&
          meta.currentDeviceId !== deviceId
        ) {
          await pullFromSupabaseRef.current(undefined, true);
        } else {
          setLastSupabaseRevision(Math.max(localRev, remoteRev));
          saveLastSupabaseRevision(Math.max(localRev, remoteRev));
        }
      } catch {
        // Ignore transient offline bootstrap errors; queued changes stay safe in IndexedDB
      } finally {
        if (!cancelled) setIsSupabaseInitialLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    supabaseActorKey,
    isOnline,
    supabaseStatus.configured,
    supabaseStatus.tableReady,
    deviceId,
    refreshSupabaseBackups,
  ]);

  // 2. BACKGROUND POLL + PERIODIC AUTO-BACKUP + WINDOW FOCUS SYNC FOR SUPABASE
  useEffect(() => {
    if (!supabaseActorKey || !isOnline || !supabaseStatus.configured || !supabaseStatus.tableReady) {
      return;
    }

    const checkRemoteSupabase = async () => {
      if (document.visibilityState !== 'visible' || sbInFlightRef.current) return;
      const meta = await refreshSupabaseBackups();
      if (!meta || !meta.ok) return;
      const remoteRev = meta.currentRevision || 0;
      if (remoteRev === 0 && supabaseAutoBackupEnabled) {
        await syncSupabaseNowRef.current(true);
        return;
      }
      if (
        remoteRev > lastSupabaseRevisionRef.current &&
        meta.currentDeviceId &&
        meta.currentDeviceId !== deviceId &&
        loadOfflineOutbox().length === 0
      ) {
        await pullFromSupabaseRef.current(undefined, true);
      }
    };

    const pollInterval = window.setInterval(() => {
      void checkRemoteSupabase();
    }, 45_000);

    // Periodic auto-backup heartbeat (every 5 minutes) to Supabase
    const autoBackupInterval = window.setInterval(() => {
      if (!supabaseAutoBackupEnabled || sbInFlightRef.current) return;
      void syncSupabaseNowRef.current(true);
    }, 5 * 60_000);

    const onFocus = () => {
      void checkRemoteSupabase();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      window.clearInterval(pollInterval);
      window.clearInterval(autoBackupInterval);
      window.removeEventListener('focus', onFocus);
    };
  }, [
    supabaseActorKey,
    isOnline,
    supabaseStatus.configured,
    supabaseStatus.tableReady,
    supabaseAutoBackupEnabled,
    deviceId,
    refreshSupabaseBackups,
  ]);

  // 3. OFFLINE-FIRST MUTATION OBSERVER: syncs Supabase automatically on any accounting or extension change
  const didMountRef = useRef(false);
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }

    if (suppressNextAutoSyncRef.current) {
      suppressNextAutoSyncRef.current = false;
      return;
    }

    if (!isOnline) {
      if (isSupabaseAuthenticated && supabaseAutoBackupEnabled) {
        const updated = enqueueOfflineOutboxItem({
          summary: `تغییر آفلاین (${toPersianDigits(vouchers.length)} سند · ${toPersianDigits(invoices.length)} فاکتور)`,
          voucherCount: vouchers.length,
          invoiceCount: invoices.length,
          productCount: products.length,
        });
        setOutbox(updated);
      }
      return;
    }

    if (
      isSupabaseAuthenticated &&
      supabaseAutoBackupEnabled &&
      supabaseStatus.configured &&
      supabaseStatus.tableReady
    ) {
      const t = window.setTimeout(() => {
        void syncSupabaseNowRef.current(true);
      }, 2500);
      return () => window.clearTimeout(t);
    }
  }, [
    isOnline,
    isSupabaseAuthenticated,
    supabaseAutoBackupEnabled,
    supabaseStatus.configured,
    supabaseStatus.tableReady,
    profile,
    accounts,
    vouchers,
    invoices,
    products,
    parties,
    cheques,
    employees,
    assets,
    costCenters,
    currencies,
    exchangeRates,
    importDossiers,
    salesOrders,
    subcontractJobs,
    rbacOperators,
    extensionsSyncTick,
  ]);

  // 4. GUARANTEED AUTO-DRAIN WHEN ONLINE + AUTHENTICATED (handles page reloads AND reconnects!)
  const autoDrainAttemptedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isOnline || outbox.length === 0) {
      if (outbox.length === 0) {
        autoDrainAttemptedRef.current = null;
      }
      return;
    }
    const drainKey = `${outbox.length}_${supabaseActorKey || 'no_sb'}_${supabaseStatus.tableReady ? '1' : '0'}`;
    if (autoDrainAttemptedRef.current === drainKey) return;

    if (isSupabaseAuthenticated && supabaseStatus.configured && supabaseStatus.tableReady) {
      autoDrainAttemptedRef.current = drainKey;
      const t = window.setTimeout(() => {
        void syncSupabaseNowRef.current(true);
      }, 600);
      return () => window.clearTimeout(t);
    }
  }, [
    isOnline,
    outbox.length,
    isSupabaseAuthenticated,
    supabaseActorKey,
    supabaseStatus.configured,
    supabaseStatus.tableReady,
  ]);

  // 5. AUTO-FLUSH UPON RECONNECTING
  const prevOnlineRef = useRef(isOnline);
  useEffect(() => {
    const justReconnected = !prevOnlineRef.current && isOnline;
    prevOnlineRef.current = isOnline;
    if (justReconnected) {
      autoDrainAttemptedRef.current = null;
      if (isSupabaseAuthenticated) {
        void refreshSupabaseStatus().then((st) => {
          if (st?.configured && st.tableReady && loadOfflineOutbox().length > 0) {
            void syncSupabaseNowRef.current(false);
          }
        });
      }
    }
  }, [isOnline, isSupabaseAuthenticated, refreshSupabaseStatus]);

  const flushOutboxNow = useCallback(async (): Promise<boolean> => {
    if (!isOnline) {
      showToast('دستگاه آفلاین است؛ پس از اتصال به اینترنت صف به‌صورت خودکار ارسال می‌شود.');
      return false;
    }
    let drained = false;
    if (isSupabaseAuthenticated && supabaseStatus.configured && supabaseStatus.tableReady) {
      drained = (await syncSupabaseNow(false)) || drained;
    }
    if (!isSupabaseAuthenticated) {
      clearOfflineOutbox();
      setOutbox([]);
      void clearPendingSyncOutboxOperations();
      showToast('همه تغییرات روی حافظه محلی IndexedDB ذخیره هستند؛ صف قدیمی پاکسازی شد.');
      return true;
    }
    if (drained) {
      clearOfflineOutbox();
      setOutbox([]);
      void clearPendingSyncOutboxOperations();
    }
    return drained;
  }, [
    isOnline,
    isSupabaseAuthenticated,
    supabaseStatus.configured,
    supabaseStatus.tableReady,
    syncSupabaseNow,
    showToast,
  ]);

  const resolvePendingConflict = useCallback(
    async (
      choice: SyncConflictResolutionChoice,
      rememberAsDefault: boolean
    ): Promise<boolean> => {
      if (!pendingConflict) return false;
      setIsResolvingConflict(true);
      try {
        if (rememberAsDefault) {
          setConflictDefaultMode(choice, true);
        }

        const defaultSuffix = rememberAsDefault
          ? ' و به‌عنوان پیش‌فرض حل تداخلات آینده ذخیره شد'
          : '';

        if (choice === 'restore_remote') {
          suppressNextAutoSyncRef.current = true;
          const imported = importBackupJson(pendingConflict.remoteSnapshotJson, { isInternalSync: true });
          if (!imported) {
            suppressNextAutoSyncRef.current = false;
            showToast('بازیابی نسخه ابری ناموفق بود؛ لطفاً دوباره تلاش کنید.');
            return false;
          }
          const resolvedHash = fingerprintWorkspacePayload(pendingConflict.remoteSnapshotJson);
          lastSbSyncedHashRef.current = resolvedHash;
          notifyRemoteImportApplied('dual_cloud', resolvedHash);
          void recordInboxOperation({
            operationId: `sb_resolve_remote_r${pendingConflict.remoteRevision}_${resolvedHash.slice(0, 12)}`,
            sourceDeviceId: pendingConflict.remoteDeviceLabel || 'supabase_cloud',
            payloadHash: resolvedHash,
            receivedAt: new Date().toISOString(),
          });
          setLastSupabaseRevision(pendingConflict.remoteRevision);
          saveLastSupabaseRevision(pendingConflict.remoteRevision);
          const timeStr = new Date().toLocaleTimeString('fa-IR', {
            hour: '2-digit',
            minute: '2-digit',
          });
          const stamp = `${getTodayShamsi()} · ${timeStr}`;
          setLastSupabaseSyncAt(stamp);
          saveLastSupabaseSyncAt(stamp);
          clearOfflineOutbox();
          setOutbox([]);
          pendingOperationRef.current = null;
          void clearPendingSyncOutboxOperations();
          setPendingConflict(null);

          const note = `نسخه ابری شماره #${toPersianDigits(pendingConflict.remoteRevision)} از «${pendingConflict.remoteDeviceLabel}» بازگردانی شد${defaultSuffix}.`;
          setLastConflictNote(note);
          logActivity('همگام‌سازی Supabase', 'حل تداخل توسط کاربر (نسخه ابری)', note);
          playSuccessChime();
          showToast(note);
          return true;
        }

        // choice === 'keep_local': push latest local snapshot onto cloud cleanly
        if (!isOnline) {
          showToast('دستگاه در حالت آفلاین یا محلی است؛ ارسال نسخه محلی به ابر تا اتصال مجدد متوقف شد.');
          return false;
        }
        const localJson = exportBackupJson();
        const localHash = fingerprintWorkspacePayload(localJson);
        const opId = `op_resolve_local_${Date.now().toString(36)}_${localHash.slice(0, 12)}`;
        const pushRes = await pushSnapshotToSupabase({
          idToken: supabaseSessionToken,
          operationId: opId,
          deviceId,
          deviceLabel,
          conflictPolicy: 'last_write_wins',
          clientRevision: pendingConflict.remoteRevision,
          companyName: profile.companyName,
          fiscalYear: profile.fiscalYear,
          voucherCount: vouchers.length,
          invoiceCount: invoices.length,
          productCount: products.length,
          snapshotJson: localJson,
        });

        if (!pushRes.ok || !pushRes.data) {
          const errMsg = pushRes.error || 'خطا در ثبت نسخه محلی روی سرور Supabase';
          setLastSupabaseError(errMsg);
          showToast(errMsg);
          return false;
        }

        lastSbSyncedHashRef.current = localHash;
        setLastSupabaseRevision(pushRes.data.serverRevision);
        saveLastSupabaseRevision(pushRes.data.serverRevision);
        const timeStr = new Date().toLocaleTimeString('fa-IR', {
          hour: '2-digit',
          minute: '2-digit',
        });
        const stamp = `${getTodayShamsi()} · ${timeStr}`;
        setLastSupabaseSyncAt(stamp);
        saveLastSupabaseSyncAt(stamp);
        if (Array.isArray(pushRes.data.retainedBackups)) {
          setSupabaseBackups(normalizeSupabaseBackups(pushRes.data.retainedBackups));
        }
        clearOfflineOutbox();
        setOutbox([]);
        pendingOperationRef.current = null;
        void clearPendingSyncOutboxOperations();
        setPendingConflict(null);

        const note = `آخرین تغییر محلی حفظ و به‌عنوان نسخه #${toPersianDigits(pushRes.data.serverRevision)} در ابر ثبت شد${defaultSuffix}.`;
        setLastConflictNote(note);
        logActivity('همگام‌سازی Supabase', 'حل تداخل توسط کاربر (حفظ محلی)', note);
        playSuccessChime();
        showToast(note);
        return true;
      } finally {
        setIsResolvingConflict(false);
      }
    },
    [
      isOnline,
      pendingConflict,
      setConflictDefaultMode,
      importBackupJson,
      exportBackupJson,
      supabaseSessionToken,
      deviceId,
      deviceLabel,
      profile.companyName,
      profile.fiscalYear,
      vouchers.length,
      invoices.length,
      products.length,
      logActivity,
      showToast,
    ]
  );

  const dismissPendingConflict = useCallback(() => {
    setPendingConflict(null);
  }, []);

  const clearPendingOutbox = useCallback(() => {
    clearOfflineOutbox();
    setOutbox([]);
    pendingOperationRef.current = null;
    autoDrainAttemptedRef.current = null;
    void clearPendingSyncOutboxOperations();
    showToast('صف انتظار همگام‌سازی پاکسازی شد (اطلاعات شما در پایگاه داده محلی محفوظ است).');
  }, [showToast]);

  const wipeCloudStorage = useCallback(
    async (options: {
      supabase?: boolean;
      disconnectSupabaseSession?: boolean;
    }): Promise<{
      ok: boolean;
      details: string[];
      warnings: string[];
    }> => {
      const details: string[] = [];
      const warnings: string[] = [];

      if (options.supabase) {
        if (!isOnline) {
          warnings.push('دستگاه آفلاین است؛ پاکسازی فضای ابری Supabase انجام نشد.');
        } else if (!isSupabaseAuthenticated) {
          warnings.push('نشست Supabase فعال نیست؛ برای پاکسازی Supabase ابتدا وارد فضای کاری شوید.');
        } else {
          const sbRes = await resetSupabaseCloudStorage(supabaseSessionToken, {
            clearWorkspace: true,
            clearBackups: true,
            clearAuditLogs: true,
          });
          if (sbRes.ok) {
            suppressNextAutoSyncRef.current = true;
            setSupabaseBackups([]);
            setLastSupabaseRevision(0);
            saveLastSupabaseRevision(0);
            setLastSupabaseSyncAt(null);
            saveLastSupabaseSyncAt(null);
            lastSbSyncedHashRef.current = null;
            clearOfflineOutbox();
            setOutbox([]);
            void clearPendingSyncOutboxOperations();
            details.push(
              `فضای ابری Supabase پاکسازی شد (${toPersianDigits(sbRes.deletedBackups || 0)} نسخه پشتیبان و اسنپ‌شات اصلی حذف شد).`
            );
            if (options.disconnectSupabaseSession) {
              await logoutSupabaseWorkspaceAuth().catch(() => undefined);
              setSupabaseSessionToken(null);
              setSupabaseCookieAuthenticated(false);
              sbBootstrappedActorRef.current = null;
            }
          } else {
            warnings.push(sbRes.error || 'پاکسازی فضای ابری Supabase با خطا مواجه شد.');
          }
        }
      }

      return {
        ok: warnings.length === 0,
        details,
        warnings,
      };
    },
    [isOnline, isSupabaseAuthenticated, supabaseSessionToken]
  );

  return {
    // Unified Supabase Cloud Session & Controls
    supabaseStatus,
    supabaseBackups,
    supabaseWorkspaceId,
    setSupabaseWorkspaceId,
    supabaseWorkspaceInitialized,
    isSupabaseAuthenticated,
    supabaseAuthMode,
    supabaseAuthSource,
    supabaseDeviceLabel,
    isSupabaseAuthLoading,
    isSupabaseInitialLoading,
    supabaseAutoBackupEnabled,
    setSupabaseAutoBackupEnabled,
    lastSupabaseError,
    checkWorkspaceInit,
    setupIndependentSupabase,
    loginIndependentSupabase,
    loginWithDeviceAuth,
    logoutIndependentSupabase,
    pullNormalizedAccountingChanges,
    pushNormalizedAccountingChanges,
    conflictPolicy,
    setConflictPolicy,
    conflictDefaultMode,
    setConflictDefaultMode,
    pendingConflict,
    isResolvingConflict,
    resolvePendingConflict,
    dismissPendingConflict,
    pendingQueueCount: outbox.length,
    outboxItems: outbox,
    flushOutboxNow,
    clearPendingOutbox,
    lastSupabaseRevision,
    lastSupabaseSyncAt,
    isSupabaseSyncing,
    lastConflictNote,
    syncSupabaseNow,
    pullFromSupabase,
    refreshSupabaseStatus,
    removeSupabaseBackup,

    // Live Server Display & Interactive Diagnostics/Test
    serverDiagnostics,
    isTestingServer,
    serverTestResult,
    lastActivationErrorCode,
    lastActivationFailedAt,
    autoDiagnosticRunCount,
    refreshServerDiagnostics,
    runServerTest,

    wipeCloudStorage,
    maxCloudBackups: MAX_CLOUD_BACKUPS,
  };
}

export type DualCloudSyncController = ReturnType<typeof useDualCloudSync>;
