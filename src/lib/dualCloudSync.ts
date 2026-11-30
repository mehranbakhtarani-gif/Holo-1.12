import {
  buildStandaloneLocalDiagnostics,
  detectCloudflareWorkerBackend,
  detectOptionalBackendServer,
  isJsonHttpResponse,
} from './staticRuntimeGuard';

export const MAX_CLOUD_BACKUPS = 3;

export interface CloudBackupMeta {
  id: string;
  provider: 'supabase';
  revision: number;
  savedAt: string;
  savedAtShamsi: string;
  deviceLabel: string;
  companyName: string;
  fiscalYear: string;
  voucherCount: number;
  invoiceCount: number;
  productCount: number;
  sizeKb?: number;
}

export type ConflictResolutionPolicy = 'last_write_wins' | 'first_write_wins';

export interface SupabaseStatusInfo {
  configured: boolean;
  connected: boolean;
  tableReady: boolean;
  keyRole?: string | null;
  projectRef: string | null;
  tableName: string;
  latencyMs: number | null;
  errorCode: string | null;
  checkedAt: string | null;
}

export interface OfflineOutboxItem {
  id: string;
  queuedAt: string;
  summary: string;
  voucherCount: number;
  invoiceCount: number;
  productCount: number;
}

export interface RawServerBackupMeta {
  id: string;
  provider: 'supabase';
  revision: number;
  savedAt: string;
  deviceLabel: string;
  companyName: string;
  fiscalYear: string;
  voucherCount: number;
  invoiceCount: number;
  productCount: number;
}

export interface SupabaseSyncResponse {
  status: 'synced' | 'conflict_kept_remote' | 'conflict_overwrote_remote' | 'idempotent_replay';
  idempotentReplay?: boolean;
  operationId?: string;
  serverRevision: number;
  conflictPolicy: ConflictResolutionPolicy;
  syncedAt: string;
  remoteDeviceLabel?: string;
  remoteSnapshotJson?: string;
  retainedBackups?: RawServerBackupMeta[];
  prunedBackupsCount?: number;
}

export interface SupabaseWorkspaceAuthResult {
  ok: boolean;
  workspaceId?: string;
  token?: string;
  expiresAt?: string;
  currentRevision?: number;
  currentUpdatedAt?: string | null;
  error?: string;
  code?: string;
}

export interface SupabaseSessionMeResponse {
  authenticated: boolean;
  authSource?: 'supabase_workspace' | 'supabase_device';
  workspaceId: string | null;
  deviceId?: string;
  deviceLabel?: string;
  role?: 'admin';
  serverRevision: number;
  updatedAt: string | null;
  backupCount: number;
}

export interface ServerDiagnosticsResponse {
  server: {
    status: 'ok';
    service: string;
    mode: 'development' | 'production';
    port: number;
    nodeVersion: string;
    uptimeSec: number;
    localAiPolicy: 'local_slm_only';
    independentSupabaseMode: boolean;
    timestamp: string;
  };
  supabase: {
    configured: boolean;
    connected: boolean;
    tableReady: boolean;
    auditTableReady: boolean;
    projectRef: string | null;
    tableName: string;
    auditTableName: string;
    latencyMs: number | null;
    errorCode: string | null;
  };
  session: {
    authenticated: boolean;
    authSource: 'supabase_workspace' | 'disconnected';
    workspaceId: string | null;
    serverRevision: number;
    lastUpdatedAt: string | null;
    backupCount: number;
  };
}

export interface LiveServerTestCheck {
  id: string;
  title: string;
  ok: boolean;
  latencyMs: number;
  detail: string;
}

export interface SupabaseRemediationItem {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  summary: string;
  steps: string[];
  envKeyHint?: string;
}

export interface LiveServerTestResult {
  ok: boolean;
  testedAt: string;
  totalLatencyMs: number;
  projectRef: string | null;
  serverRevision: number;
  backupCount: number;
  authSource: string;
  keyRole?: string | null;
  networkReachable?: boolean;
  rlsWriteReady?: boolean;
  remediations?: SupabaseRemediationItem[];
  checks: LiveServerTestCheck[];
  error?: string;
}

export interface SupabaseBackupsListResponse {
  ok: boolean;
  maxBackups?: number;
  currentRevision?: number;
  currentUpdatedAt?: string | null;
  currentDeviceId?: string;
  currentDeviceLabel?: string;
  prunedCount?: number;
  backups?: CloudBackupMeta[];
  error?: string;
}

export function formatShamsiFromIso(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const datePart = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
    const timePart = d.toLocaleTimeString('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${datePart} · ${timePart}`;
  } catch {
    return iso;
  }
}

export function normalizeSupabaseBackups(raw?: RawServerBackupMeta[]): CloudBackupMeta[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 3).map((b) => ({
    id: b.id,
    provider: 'supabase',
    revision: Number(b.revision) || 1,
    savedAt: b.savedAt || new Date().toISOString(),
    savedAtShamsi: formatShamsiFromIso(b.savedAt || new Date().toISOString()),
    deviceLabel: b.deviceLabel || 'دستگاه کاری',
    companyName: b.companyName || '',
    fiscalYear: b.fiscalYear || '1405',
    voucherCount: Number(b.voucherCount) || 0,
    invoiceCount: Number(b.invoiceCount) || 0,
    productCount: Number(b.productCount) || 0,
  }));
}

const POLICY_STORAGE_KEY = 'holoo_apex_conflict_policy_v1';
const OUTBOX_STORAGE_KEY = 'holoo_apex_offline_outbox_v1';
const REVISION_STORAGE_KEY = 'holoo_apex_supabase_revision_v1';
const LAST_SYNC_STORAGE_KEY = 'holoo_apex_supabase_last_sync_v1';
const SB_WORKSPACE_ID_KEY = 'holoo_apex_supabase_workspace_id_v1';
const SB_AUTO_BACKUP_KEY = 'holoo_apex_supabase_auto_backup_v1';

const DEFAULT_SUPABASE_WORKER_BASE_URL = 'https://holoo-apex-api.mehranbakhtarani.workers.dev';

function getConfiguredWorkerBaseUrl(): string {
  try {
    const envObj = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    const custom = envObj?.VITE_SUPABASE_API_BASE_URL?.trim();
    if (custom && /^https?:\/\//i.test(custom)) {
      return custom.replace(/\/+$/, '');
    }
  } catch {
    // ignore in non-Vite runtimes
  }
  return DEFAULT_SUPABASE_WORKER_BASE_URL;
}

function shouldAttemptExternalWorker(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const envObj = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    if (envObj?.VITE_SUPABASE_API_BASE_URL?.trim()) return true;
  } catch {
    // ignore
  }
  const host = (window.location?.hostname || '').toLowerCase();
  return host === 'mehranbakhtarani-gif.github.io';
}

/**
 * Resolves the active Supabase API base URL without Express↔Worker CORS deadlocks:
 * - In Node unit-test environments (`typeof window === 'undefined'`): uses the Worker base URL.
 * - When local/hosted Express `server.ts` is reachable on same-origin (`/api/health` → ok):
 *   returns `''` so requests hit same-origin `/api/supabase/*` directly without CORS errors.
 * - Otherwise (static GitHub Pages / custom static host with VITE_SUPABASE_API_BASE_URL):
 *   probes `${workerBase}/api/health` once and routes to the Worker if reachable.
 * - Otherwise (pure standalone static PWA without backend): returns `null` (zero failed 404s).
 */
export async function resolveSupabaseApiBaseUrl(): Promise<string | null> {
  if (typeof window === 'undefined') {
    return getConfiguredWorkerBaseUrl();
  }
  if (await detectOptionalBackendServer()) {
    return '';
  }
  if (shouldAttemptExternalWorker()) {
    const workerBase = getConfiguredWorkerBaseUrl();
    if (await detectCloudflareWorkerBackend(workerBase)) {
      return workerBase;
    }
  }
  return null;
}

function buildSupabaseApiUrl(baseUrl: string, path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return baseUrl ? `${baseUrl}${cleanPath}` : cleanPath;
}

export function loadSupabaseAutoBackupEnabled(): boolean {
  try {
    const val = localStorage.getItem(SB_AUTO_BACKUP_KEY);
    if (val === '0' || val === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveSupabaseAutoBackupEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SB_AUTO_BACKUP_KEY, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}

function buildApiHeaders(token?: string | null, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'HolooApex',
    ...extra,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function loadSavedSupabaseWorkspaceId(): string {
  try {
    const val = localStorage.getItem(SB_WORKSPACE_ID_KEY) || '';
    return /^[a-zA-Z0-9_-]{3,48}$/.test(val) ? val : 'atlasris_main';
  } catch {
    return 'atlasris_main';
  }
}

export function saveSupabaseWorkspaceId(workspaceId: string): void {
  try {
    localStorage.setItem(SB_WORKSPACE_ID_KEY, workspaceId);
  } catch {
    // ignore
  }
}

export async function checkSupabaseWorkspaceState(
  workspaceId: string
): Promise<{ ok: boolean; initialized?: boolean; error?: string }> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return { ok: false, error: 'نسخه مستقل بدون سرور فعال است (نیازی به سرور بک‌اند نیست).' };
  }
  try {
    const resp = await fetch(
      buildSupabaseApiUrl(apiBase, `/api/supabase/auth/state?workspaceId=${encodeURIComponent(workspaceId)}`),
      { method: 'GET', cache: 'no-store', credentials: 'include' }
    );
    if (!isJsonHttpResponse(resp)) {
      return { ok: false, error: 'نسخه مستقل بدون سرور فعال است.' };
    }
    const json = (await resp.json().catch(() => ({}))) as {
      initialized?: boolean;
      error?: string;
    };
    if (!resp.ok) return { ok: false, error: json.error || 'خطا در بررسی فضای کاری Supabase' };
    return { ok: true, initialized: Boolean(json.initialized) };
  } catch {
    return { ok: false, error: 'ارتباط با سرور Supabase برقرار نشد.' };
  }
}

export async function fetchSupabaseSessionMe(): Promise<SupabaseSessionMeResponse> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return { authenticated: false, workspaceId: null, serverRevision: 0, updatedAt: null, backupCount: 0 };
  }
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, '/api/supabase/auth/me'), {
      method: 'GET',
      cache: 'no-store',
      credentials: 'include',
      headers: buildApiHeaders(),
    });
    if (!resp.ok || !isJsonHttpResponse(resp)) {
      return { authenticated: false, workspaceId: null, serverRevision: 0, updatedAt: null, backupCount: 0 };
    }
    const json = (await resp.json().catch(() => ({}))) as Partial<SupabaseSessionMeResponse>;
    return {
      authenticated: Boolean(json.authenticated),
      authSource: json.authSource,
      workspaceId: json.workspaceId ?? null,
      deviceId: json.deviceId,
      deviceLabel: json.deviceLabel,
      role: json.role,
      serverRevision: Number(json.serverRevision) || 0,
      updatedAt: json.updatedAt ?? null,
      backupCount: Number(json.backupCount) || 0,
    };
  } catch {
    return { authenticated: false, workspaceId: null, serverRevision: 0, updatedAt: null, backupCount: 0 };
  }
}

export async function logoutSupabaseWorkspaceAuth(): Promise<boolean> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return true;
  }
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, '/api/supabase/auth/logout'), {
      method: 'POST',
      credentials: 'include',
      headers: buildApiHeaders(),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export async function setupSupabaseWorkspaceAuth(
  workspaceId: string,
  passcode: string
): Promise<SupabaseWorkspaceAuthResult> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return {
      ok: false,
      error: 'برنامه در حالت مستقل استاتیک (بدون server.ts) اجرا می‌شود؛ همگام‌سازی محلی و P2P فعال است.',
      code: 'STANDALONE_STATIC_PWA',
    };
  }
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, '/api/supabase/auth/setup'), {
      method: 'POST',
      credentials: 'include',
      headers: buildApiHeaders(null, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ workspaceId, passcode }),
    });
    const json = (await resp.json().catch(() => ({}))) as SupabaseWorkspaceAuthResult;
    if (!resp.ok) {
      return {
        ok: false,
        error: json.error || 'فعال‌سازی فضای کاری ناموفق بود.',
        code: json.code || `HTTP_${resp.status}`,
      };
    }
    return {
      ok: true,
      workspaceId: json.workspaceId,
      token: json.token,
      expiresAt: json.expiresAt,
      currentRevision: Number(json.currentRevision) || 0,
      currentUpdatedAt: json.currentUpdatedAt ?? null,
    };
  } catch {
    return {
      ok: false,
      error: 'ارتباط با سرور Supabase برقرار نشد.',
      code: 'NETWORK_ERROR',
    };
  }
}

export async function loginSupabaseWorkspaceAuth(
  workspaceId: string,
  passcode: string
): Promise<SupabaseWorkspaceAuthResult> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return {
      ok: false,
      error: 'برنامه در حالت مستقل استاتیک (بدون server.ts) اجرا می‌شود؛ همگام‌سازی محلی و P2P فعال است.',
      code: 'STANDALONE_STATIC_PWA',
    };
  }
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, '/api/supabase/auth/login'), {
      method: 'POST',
      credentials: 'include',
      headers: buildApiHeaders(null, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ workspaceId, passcode }),
    });
    const json = (await resp.json().catch(() => ({}))) as SupabaseWorkspaceAuthResult;
    if (!resp.ok) {
      return {
        ok: false,
        error: json.error || 'ورود به فضای کاری Supabase ناموفق بود.',
        code: json.code || `HTTP_${resp.status}`,
      };
    }
    return {
      ok: true,
      workspaceId: json.workspaceId,
      token: json.token,
      expiresAt: json.expiresAt,
      currentRevision: Number(json.currentRevision) || 0,
      currentUpdatedAt: json.currentUpdatedAt ?? null,
    };
  } catch {
    return {
      ok: false,
      error: 'ارتباط با سرور Supabase برقرار نشد.',
      code: 'NETWORK_ERROR',
    };
  }
}

export async function fetchServerDiagnostics(
  token?: string | null
): Promise<ServerDiagnosticsResponse | null> {
  if (!(await detectOptionalBackendServer())) {
    return buildStandaloneLocalDiagnostics() as unknown as ServerDiagnosticsResponse;
  }
  try {
    const resp = await fetch('/api/server/diagnostics', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'include',
      headers: buildApiHeaders(token),
    });
    if (!resp.ok || !isJsonHttpResponse(resp)) {
      return buildStandaloneLocalDiagnostics() as unknown as ServerDiagnosticsResponse;
    }
    return (await resp.json()) as ServerDiagnosticsResponse;
  } catch {
    return buildStandaloneLocalDiagnostics() as unknown as ServerDiagnosticsResponse;
  }
}

export async function runLiveServerAndSupabaseTest(
  token?: string | null
): Promise<LiveServerTestResult> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return {
      ok: true,
      testedAt: new Date().toISOString(),
      totalLatencyMs: 0,
      projectRef: null,
      serverRevision: 0,
      backupCount: 0,
      authSource: 'disconnected',
      keyRole: 'standalone_local',
      networkReachable: typeof navigator !== 'undefined' ? navigator.onLine : true,
      rlsWriteReady: false,
      remediations: [],
      checks: [
        {
          id: 'standalone_static_pwa',
          title: 'حالت مستقل استاتیک (بدون نیاز به سرور)',
          ok: true,
          latencyMs: 0,
          detail: 'کل هسته حسابداری، IndexedDB و پشتیبان رمزنگاری‌شده بدون نیاز به server.ts فعال است.',
        },
      ],
    };
  }
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, '/api/supabase/test'), {
      method: 'POST',
      credentials: 'include',
      headers: buildApiHeaders(token, { 'Content-Type': 'application/json' }),
    });
    const json = (await resp.json().catch(() => ({}))) as Partial<LiveServerTestResult>;
    if (!resp.ok) {
      return {
        ok: false,
        testedAt: new Date().toISOString(),
        totalLatencyMs: 0,
        projectRef: null,
        serverRevision: 0,
        backupCount: 0,
        authSource: 'disconnected',
        checks: [],
        error: json.error || `خطای سرور هنگام اجرای تست (HTTP ${resp.status})`,
      };
    }
    return {
      ok: Boolean(json.ok),
      testedAt: json.testedAt || new Date().toISOString(),
      totalLatencyMs: Number(json.totalLatencyMs) || 0,
      projectRef: json.projectRef ?? null,
      serverRevision: Number(json.serverRevision) || 0,
      backupCount: Number(json.backupCount) || 0,
      authSource: json.authSource || 'disconnected',
      keyRole: json.keyRole ?? null,
      networkReachable: typeof json.networkReachable === 'boolean' ? json.networkReachable : undefined,
      rlsWriteReady: typeof json.rlsWriteReady === 'boolean' ? json.rlsWriteReady : undefined,
      remediations: Array.isArray(json.remediations) ? json.remediations : [],
      checks: Array.isArray(json.checks) ? json.checks : [],
    };
  } catch {
    return {
      ok: false,
      testedAt: new Date().toISOString(),
      totalLatencyMs: 0,
      projectRef: null,
      serverRevision: 0,
      backupCount: 0,
      authSource: 'disconnected',
      keyRole: null,
      networkReachable: false,
      rlsWriteReady: false,
      remediations: [
        {
          id: 'express_unreachable',
          severity: 'critical',
          title: 'دسترسی به سرور محلی Express برقرار نشد',
          summary: 'مرورگر نتوانست به مسیر /api/supabase/test پاسخ بگیرد.',
          steps: [
            'اتصال اینترنت دستگاه خود را بررسی کنید (وضعیت آفلاین یا قطعی موقت).',
            'اطمینان حاصل کنید سرور برنامه روی پورت ۳۰۰۰ در حال اجرا است و صفحه را یک‌بار تازه‌سازی کنید.',
          ],
        },
      ],
      checks: [],
      error: 'عدم دسترسی به سرور برنامه (ممکن است دستگاه آفلاین باشد یا سرور در حال راه‌اندازی باشد).',
    };
  }
}

export function loadConflictPolicy(): ConflictResolutionPolicy {
  try {
    const raw = localStorage.getItem(POLICY_STORAGE_KEY);
    if (raw === 'first_write_wins' || raw === 'last_write_wins') {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'last_write_wins';
}

export function saveConflictPolicy(policy: ConflictResolutionPolicy): void {
  try {
    localStorage.setItem(POLICY_STORAGE_KEY, policy);
  } catch {
    // ignore
  }
}

export function loadOfflineOutbox(): OfflineOutboxItem[] {
  try {
    const raw = localStorage.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineOutboxItem[]) : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineOutboxItem(item: Omit<OfflineOutboxItem, 'id' | 'queuedAt'>): OfflineOutboxItem[] {
  const existing = loadOfflineOutbox();
  const next: OfflineOutboxItem[] = [
    ...existing.slice(-24),
    {
      ...item,
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      queuedAt: new Date().toISOString(),
    },
  ];
  try {
    localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function clearOfflineOutbox(): void {
  try {
    localStorage.removeItem(OUTBOX_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function loadLastSupabaseRevision(): number {
  try {
    const n = Number(localStorage.getItem(REVISION_STORAGE_KEY) || '0');
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}

export function saveLastSupabaseRevision(rev: number): void {
  try {
    localStorage.setItem(REVISION_STORAGE_KEY, String(Math.max(0, Math.floor(rev))));
  } catch {
    // ignore
  }
}

export function loadLastSupabaseSyncAt(): string | null {
  try {
    return localStorage.getItem(LAST_SYNC_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

export function saveLastSupabaseSyncAt(shamsiStamp: string | null): void {
  try {
    if (!shamsiStamp) {
      localStorage.removeItem(LAST_SYNC_STORAGE_KEY);
    } else {
      localStorage.setItem(LAST_SYNC_STORAGE_KEY, shamsiStamp);
    }
  } catch {
    // ignore
  }
}

export async function fetchSupabaseServerStatus(): Promise<SupabaseStatusInfo> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return {
      configured: false,
      connected: false,
      tableReady: false,
      keyRole: 'standalone_local',
      projectRef: null,
      tableName: 'holoo_apex_workspaces',
      latencyMs: 0,
      errorCode: 'STANDALONE_STATIC_PWA',
      checkedAt: new Date().toISOString(),
    };
  }
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, '/api/supabase/status'), {
      method: 'GET',
      cache: 'no-store',
    });
    if (!resp.ok || !isJsonHttpResponse(resp)) {
      return {
        configured: false,
        connected: false,
        tableReady: false,
        projectRef: null,
        tableName: 'holoo_apex_workspaces',
        latencyMs: null,
        errorCode: !isJsonHttpResponse(resp) ? 'STANDALONE_STATIC_PWA' : `HTTP_${resp.status}`,
        checkedAt: new Date().toISOString(),
      };
    }
    const data = (await resp.json()) as Omit<SupabaseStatusInfo, 'checkedAt'>;
    return {
      ...data,
      checkedAt: new Date().toISOString(),
    };
  } catch {
    return {
      configured: false,
      connected: false,
      tableReady: false,
      projectRef: null,
      tableName: 'holoo_apex_workspaces',
      latencyMs: null,
      errorCode: 'OFFLINE_OR_UNREACHABLE',
      checkedAt: new Date().toISOString(),
    };
  }
}

export async function fetchSupabaseBackups(
  idToken?: string | null
): Promise<SupabaseBackupsListResponse> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return { ok: true, maxBackups: 3, currentRevision: 0, backups: [] };
  }
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, '/api/supabase/backups'), {
      method: 'GET',
      credentials: 'include',
      headers: buildApiHeaders(idToken),
      cache: 'no-store',
    });
    const json = (await resp.json().catch(() => ({}))) as {
      maxBackups?: number;
      currentRevision?: number;
      currentUpdatedAt?: string | null;
      currentDeviceId?: string;
      currentDeviceLabel?: string;
      prunedCount?: number;
      backups?: RawServerBackupMeta[];
      error?: string;
    };
    if (!resp.ok) {
      return { ok: false, error: json.error || 'خطا در دریافت لیست پشتیبان‌های Supabase' };
    }
    return {
      ok: true,
      maxBackups: json.maxBackups ?? 3,
      currentRevision: Number(json.currentRevision) || 0,
      currentUpdatedAt: json.currentUpdatedAt ?? null,
      currentDeviceId: json.currentDeviceId || '',
      currentDeviceLabel: json.currentDeviceLabel || '',
      prunedCount: Number(json.prunedCount) || 0,
      backups: normalizeSupabaseBackups(json.backups),
    };
  } catch {
    return { ok: false, error: 'ارتباط با Supabase برقرار نشد.' };
  }
}

export async function deleteSupabaseBackup(
  idToken: string | null | undefined,
  backupId: string
): Promise<{ ok: boolean; backups?: CloudBackupMeta[]; error?: string }> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return { ok: false, error: 'در حالت مستقل بدون سرور، پشتیبان‌های ابری Supabase غیرفعال هستند.' };
  }
  try {
    const resp = await fetch(
      buildSupabaseApiUrl(apiBase, `/api/supabase/backups?backupId=${encodeURIComponent(backupId)}`),
      {
        method: 'DELETE',
        credentials: 'include',
        headers: buildApiHeaders(idToken),
      }
    );
    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      backups?: RawServerBackupMeta[];
      error?: string;
    };
    if (!resp.ok) {
      return { ok: false, error: json.error || 'خطا در حذف نسخه پشتیبان' };
    }
    return { ok: true, backups: normalizeSupabaseBackups(json.backups) };
  } catch {
    return { ok: false, error: 'ارتباط با Supabase برقرار نشد.' };
  }
}

export async function resetSupabaseCloudStorage(
  idToken: string | null | undefined,
  options: { clearWorkspace?: boolean; clearBackups?: boolean; clearAuditLogs?: boolean } = {}
): Promise<{
  ok: boolean;
  deletedWorkspace?: boolean;
  deletedBackups?: number;
  deletedAuditLogs?: boolean;
  error?: string;
  code?: string;
}> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return { ok: true, deletedWorkspace: false, deletedBackups: 0, deletedAuditLogs: false };
  }
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, '/api/supabase/reset'), {
      method: 'POST',
      credentials: 'include',
      headers: buildApiHeaders(idToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        clearWorkspace: options.clearWorkspace !== false,
        clearBackups: options.clearBackups !== false,
        clearAuditLogs: options.clearAuditLogs !== false,
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      deletedWorkspace?: boolean;
      deletedBackups?: number;
      deletedAuditLogs?: boolean;
      error?: string;
      code?: string;
    };
    if (!resp.ok) {
      return {
        ok: false,
        error: json.error || 'خطا در پاکسازی فضای ابری Supabase',
        code: json.code || `HTTP_${resp.status}`,
      };
    }
    return {
      ok: true,
      deletedWorkspace: Boolean(json.deletedWorkspace),
      deletedBackups: Number(json.deletedBackups) || 0,
      deletedAuditLogs: Boolean(json.deletedAuditLogs),
    };
  } catch {
    return {
      ok: false,
      error: 'ارتباط با سرور Supabase برای پاکسازی برقرار نشد.',
      code: 'NETWORK_ERROR',
    };
  }
}

export async function pushSnapshotToSupabase(params: {
  idToken?: string | null;
  operationId?: string;
  deviceId: string;
  deviceLabel: string;
  conflictPolicy: ConflictResolutionPolicy;
  clientRevision: number;
  companyName: string;
  fiscalYear: string;
  voucherCount: number;
  invoiceCount: number;
  productCount: number;
  snapshotJson: string;
}): Promise<{ ok: boolean; data?: SupabaseSyncResponse; error?: string; code?: string }> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return {
      ok: false,
      error: 'برنامه در حالت مستقل بدون سرور اجرا می‌شود؛ اطلاعات روی حافظه محلی دستگاه ذخیره شد.',
      code: 'STANDALONE_STATIC_PWA',
    };
  }
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, '/api/supabase/sync'), {
      method: 'POST',
      credentials: 'include',
      headers: buildApiHeaders(params.idToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        ...(params.operationId ? { operationId: params.operationId } : {}),
        deviceId: params.deviceId,
        deviceLabel: params.deviceLabel,
        conflictPolicy: params.conflictPolicy,
        clientRevision: params.clientRevision,
        clientUpdatedAt: new Date().toISOString(),
        companyName: params.companyName,
        fiscalYear: params.fiscalYear,
        voucherCount: params.voucherCount,
        invoiceCount: params.invoiceCount,
        productCount: params.productCount,
        snapshotJson: params.snapshotJson,
      }),
    });

    const json = (await resp.json().catch(() => ({}))) as {
      error?: string;
      code?: string;
    } & Partial<SupabaseSyncResponse>;

    if (!resp.ok) {
      return {
        ok: false,
        error: json.error || 'خطا در همگام‌سازی با Supabase',
        code: json.code || `HTTP_${resp.status}`,
      };
    }

    return {
      ok: true,
      data: json as SupabaseSyncResponse,
    };
  } catch {
    return {
      ok: false,
      error: 'عدم دسترسی به سرور Supabase (تغییرات در صف آفلاین ذخیره ماند).',
      code: 'NETWORK_ERROR',
    };
  }
}

export async function pullSnapshotFromSupabase(
  idToken?: string | null,
  backupId?: string
): Promise<{
  ok: boolean;
  found?: boolean;
  backupId?: string;
  revision?: number;
  lastDeviceLabel?: string;
  updatedAt?: string;
  snapshotJson?: string;
  error?: string;
}> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return {
      ok: false,
      found: false,
      error: 'برنامه در حالت PWA مستقل بدون سرور اجرا می‌شود؛ دریافت از Supabase نیازمند سرور اختیاری است.',
    };
  }
  try {
    const url = backupId
      ? buildSupabaseApiUrl(apiBase, `/api/supabase/pull?backupId=${encodeURIComponent(backupId)}`)
      : buildSupabaseApiUrl(apiBase, '/api/supabase/pull');
    const resp = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: buildApiHeaders(idToken),
      cache: 'no-store',
    });
    const json = (await resp.json().catch(() => ({}))) as {
      found?: boolean;
      backupId?: string;
      revision?: number;
      lastDeviceLabel?: string;
      updatedAt?: string;
      snapshotJson?: string;
      error?: string;
    };
    if (!resp.ok) {
      return { ok: false, error: json.error || 'خطا در بازیابی از Supabase' };
    }
    return { ok: true, ...json };
  } catch {
    return { ok: false, error: 'ارتباط با Supabase برقرار نشد.' };
  }
}

// ==================== MULTI-DEVICE CONFLICT & IDEMPOTENCY ENGINE ====================

export interface MultiDeviceSyncConflict {
  hasConflict: boolean;
  requiresManualReview: boolean;
  operationId: string;
  localRevision: number;
  remoteRevision: number;
  localDeviceId: string;
  remoteDeviceId: string;
  conflictFields: string[];
  summary: string;
  resolutionAction: 'apply_local' | 'keep_remote' | 'halt_for_manual_merge' | 'idempotent_skip';
}

/**
 * Explicit non-silent multi-device sync conflict detector.
 * Guarantees financial records are NEVER silently overwritten when two different devices
 * diverge from the same base revision; also enforces unique operationId deduplication.
 */
export function evaluateMultiDeviceSyncState(params: {
  operationId: string;
  seenOperationIds: ReadonlySet<string>;
  localRevision: number;
  remoteRevision: number;
  localDeviceId: string;
  remoteDeviceId: string;
  localSummary: { voucherCount: number; invoiceCount: number; productCount: number; payloadHash: string };
  remoteSummary: { voucherCount: number; invoiceCount: number; productCount: number; payloadHash: string };
  policy: ConflictResolutionPolicy | 'manual_review';
}): MultiDeviceSyncConflict {
  if (params.seenOperationIds.has(params.operationId)) {
    return {
      hasConflict: false,
      requiresManualReview: false,
      operationId: params.operationId,
      localRevision: params.localRevision,
      remoteRevision: params.remoteRevision,
      localDeviceId: params.localDeviceId,
      remoteDeviceId: params.remoteDeviceId,
      conflictFields: [],
      summary: `عملیات ${params.operationId} قبلاً ثبت شده است (تکرار خنثی شد).`,
      resolutionAction: 'idempotent_skip',
    };
  }

  const sameContent = params.localSummary.payloadHash === params.remoteSummary.payloadHash;
  const diverged =
    params.remoteRevision > params.localRevision &&
    params.remoteDeviceId !== params.localDeviceId &&
    !sameContent;

  if (!diverged) {
    return {
      hasConflict: false,
      requiresManualReview: false,
      operationId: params.operationId,
      localRevision: params.localRevision,
      remoteRevision: params.remoteRevision,
      localDeviceId: params.localDeviceId,
      remoteDeviceId: params.remoteDeviceId,
      conflictFields: [],
      summary: 'نسخه محلی با سرور هم‌تراز است و آماده همگام‌سازی بدون تعارض است.',
      resolutionAction: 'apply_local',
    };
  }

  const conflictFields: string[] = [];
  if (params.localSummary.voucherCount !== params.remoteSummary.voucherCount) {
    conflictFields.push(
      `تعداد اسناد (محلی: ${params.localSummary.voucherCount} در برابر سرور: ${params.remoteSummary.voucherCount})`
    );
  }
  if (params.localSummary.invoiceCount !== params.remoteSummary.invoiceCount) {
    conflictFields.push(
      `تعداد فاکتورها (محلی: ${params.localSummary.invoiceCount} در برابر سرور: ${params.remoteSummary.invoiceCount})`
    );
  }
  if (params.localSummary.productCount !== params.remoteSummary.productCount) {
    conflictFields.push(
      `تعداد کالاها (محلی: ${params.localSummary.productCount} در برابر سرور: ${params.remoteSummary.productCount})`
    );
  }
  if (conflictFields.length === 0) {
    conflictFields.push('محتوای اسناد یا مبالغ روی دو دستگاه همزمان تغییر کرده است');
  }

  if (params.policy === 'manual_review') {
    return {
      hasConflict: true,
      requiresManualReview: true,
      operationId: params.operationId,
      localRevision: params.localRevision,
      remoteRevision: params.remoteRevision,
      localDeviceId: params.localDeviceId,
      remoteDeviceId: params.remoteDeviceId,
      conflictFields,
      summary: `تعارض همزمان بین دستگاه ${params.localDeviceId} و ${params.remoteDeviceId} شناسایی شد؛ بازنویسی خودکار متوقف و به بررسی کاربر ارجاع شد.`,
      resolutionAction: 'halt_for_manual_merge',
    };
  }

  if (params.policy === 'first_write_wins') {
    return {
      hasConflict: true,
      requiresManualReview: true,
      operationId: params.operationId,
      localRevision: params.localRevision,
      remoteRevision: params.remoteRevision,
      localDeviceId: params.localDeviceId,
      remoteDeviceId: params.remoteDeviceId,
      conflictFields,
      summary: `تعارض شناسایی شد: طبق سیاست اولین ثبت، نسخه سرور (Rev ${params.remoteRevision}) حفظ می‌شود و نسخه محلی باید بازبینی شود.`,
      resolutionAction: 'keep_remote',
    };
  }

  return {
    hasConflict: true,
    requiresManualReview: true,
    operationId: params.operationId,
    localRevision: params.localRevision,
    remoteRevision: params.remoteRevision,
    localDeviceId: params.localDeviceId,
    remoteDeviceId: params.remoteDeviceId,
    conflictFields,
    summary: `تعارض شناسایی شد: نسخه محلی با ثبت هشدار تعارض و ذخیره بکاپ قبلی قابل اعمال است.`,
    resolutionAction: 'apply_local',
  };
}

// ==================== NORMALIZED RECORD-LEVEL SUPABASE ACCOUNTING API ====================

export type SupabaseAccountingCollectionName =
  | 'accounts'
  | 'parties'
  | 'products'
  | 'vouchers'
  | 'invoices'
  | 'cheques'
  | 'employees'
  | 'assets'
  | 'costCenters'
  | 'currencies'
  | 'exchangeRates'
  | 'importDossiers'
  | 'salesOrders'
  | 'subcontractJobs'
  | 'rbacOperators'
  | 'auditLogs';

export interface SupabaseAccountingRecordCursor {
  updatedAfter: string;
  afterRecordId: string;
}

export interface SupabaseAccountingRecordRow {
  record_id: string;
  payload: Record<string, unknown>;
  record_version: number;
  fiscal_year?: string | null;
  sequence_no?: number | null;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
}

export interface SupabaseAccountingRecordPage {
  ok: boolean;
  records: SupabaseAccountingRecordRow[];
  limit: number;
  nextCursor: SupabaseAccountingRecordCursor | null;
  hasMore: boolean;
  error?: string;
}

export interface SupabaseAccountingChangeEvent {
  event_id: string | number;
  collection_name: SupabaseAccountingCollectionName;
  record_id: string;
  record_version: number;
  action: 'upsert' | 'delete';
  payload: Record<string, unknown> | null;
  deleted_at: string | null;
  created_at: string;
}

export interface SupabaseAccountingChangePage {
  ok: boolean;
  events: SupabaseAccountingChangeEvent[];
  limit: number;
  nextCursor: string;
  hasMore: boolean;
  error?: string;
}

export interface SupabaseAccountingMigrationInventory {
  ok: boolean;
  workspaceId?: string;
  collectionCounts?: Record<string, number>;
  totalRecords?: number;
  checkedAt?: string;
  includesSoftDeleted?: boolean;
  readOnly?: boolean;
  error?: string;
}

export interface SupabaseAccountingMutationInput {
  collectionName: SupabaseAccountingCollectionName;
  recordId: string;
  action?: 'upsert' | 'delete';
  expectedVersion: number;
  payload?: Record<string, unknown> | null;
  fiscalYear?: string | null;
  sequenceNo?: number | null;
}

export interface SupabaseAccountingTransactionResult {
  ok: boolean;
  operationId?: string;
  records?: Array<{
    workspace_id?: string;
    collection_name: SupabaseAccountingCollectionName;
    record_id: string;
    record_version: number;
    payload?: Record<string, unknown> | null;
    deleted_at?: string | null;
  }>;
  code?: string;
  error?: string;
  ambiguousNetwork?: boolean;
}

export async function fetchSupabaseAccountingMigrationInventory(): Promise<SupabaseAccountingMigrationInventory> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return { ok: false, error: 'نسخه مستقل بدون سرور فعال است.' };
  }
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, '/api/supabase/accounting/migration/inventory'), {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: buildApiHeaders(),
    });
    const json = (await resp.json().catch(() => ({}))) as SupabaseAccountingMigrationInventory;
    if (!resp.ok || !json.ok) {
      return { ok: false, error: json.error || `خطا در گزارش موجودی رکوردها (HTTP ${resp.status})` };
    }
    return json;
  } catch {
    return { ok: false, error: 'ارتباط با مسیر گزارش موجودی Supabase برقرار نشد.' };
  }
}

export async function fetchSupabaseAccountingRecordPage(
  collection: SupabaseAccountingCollectionName,
  options?: { limit?: number; cursor?: SupabaseAccountingRecordCursor | null }
): Promise<SupabaseAccountingRecordPage> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return { ok: false, records: [], limit: 100, nextCursor: null, hasMore: false, error: 'نسخه مستقل بدون سرور فعال است.' };
  }
  const params = new URLSearchParams();
  if (options?.limit) params.set('limit', String(Math.min(200, Math.max(1, options.limit))));
  if (options?.cursor?.updatedAfter && options?.cursor?.afterRecordId) {
    params.set('updatedAfter', options.cursor.updatedAfter);
    params.set('afterRecordId', options.cursor.afterRecordId);
  }
  const qs = params.toString();
  const path = `/api/supabase/accounting/records/${encodeURIComponent(collection)}${qs ? `?${qs}` : ''}`;
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, path), {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: buildApiHeaders(),
    });
    const json = (await resp.json().catch(() => ({}))) as Partial<SupabaseAccountingRecordPage>;
    if (!resp.ok || !json.ok) {
      return {
        ok: false,
        records: [],
        limit: options?.limit || 100,
        nextCursor: null,
        hasMore: false,
        error: json.error || `خطا در خواندن صفحه رکوردها (HTTP ${resp.status})`,
      };
    }
    return {
      ok: true,
      records: Array.isArray(json.records) ? json.records : [],
      limit: Number(json.limit) || 100,
      nextCursor: json.nextCursor ?? null,
      hasMore: Boolean(json.hasMore),
    };
  } catch {
    return {
      ok: false,
      records: [],
      limit: options?.limit || 100,
      nextCursor: null,
      hasMore: false,
      error: 'ارتباط با پایگاه داده نرمال‌شده برقرار نشد.',
    };
  }
}

export async function fetchSupabaseAccountingChanges(
  afterEventId = '0',
  limit = 200
): Promise<SupabaseAccountingChangePage> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return { ok: false, events: [], limit, nextCursor: afterEventId, hasMore: false, error: 'نسخه مستقل بدون سرور فعال است.' };
  }
  const params = new URLSearchParams({
    afterEventId: String(afterEventId || '0'),
    limit: String(Math.min(500, Math.max(1, limit))),
  });
  try {
    const resp = await fetch(
      buildSupabaseApiUrl(apiBase, `/api/supabase/accounting/changes?${params.toString()}`),
      {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        headers: buildApiHeaders(),
      }
    );
    const json = (await resp.json().catch(() => ({}))) as Partial<SupabaseAccountingChangePage>;
    if (!resp.ok || !json.ok) {
      return {
        ok: false,
        events: [],
        limit,
        nextCursor: afterEventId,
        hasMore: false,
        error: json.error || `خطا در خواندن تغییرات ابری (HTTP ${resp.status})`,
      };
    }
    return {
      ok: true,
      events: Array.isArray(json.events) ? json.events : [],
      limit: Number(json.limit) || limit,
      nextCursor: String(json.nextCursor ?? afterEventId),
      hasMore: Boolean(json.hasMore),
    };
  } catch {
    return {
      ok: false,
      events: [],
      limit,
      nextCursor: afterEventId,
      hasMore: false,
      error: 'ارتباط با خوراک تغییرات (change feed) برقرار نشد.',
    };
  }
}

export async function reserveSupabaseVoucherNumber(params: {
  fiscalYear: string;
  fallbackMax: number;
  operationId: string;
}): Promise<{ ok: boolean; number?: number; fiscalYear?: string; operationId?: string; error?: string }> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return { ok: false, error: 'نسخه مستقل بدون سرور فعال است.' };
  }
  try {
    const resp = await fetch(
      buildSupabaseApiUrl(apiBase, '/api/supabase/accounting/vouchers/reserve-number'),
      {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: buildApiHeaders(null, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(params),
      }
    );
    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      number?: number;
      fiscalYear?: string;
      operationId?: string;
      error?: string;
    };
    if (!resp.ok || !json.ok || typeof json.number !== 'number') {
      return { ok: false, error: json.error || `خطا در رزرو شماره سند (HTTP ${resp.status})` };
    }
    return {
      ok: true,
      number: json.number,
      fiscalYear: json.fiscalYear,
      operationId: json.operationId,
    };
  } catch {
    return { ok: false, error: 'ارتباط با شمارنده اسناد برقرار نشد.' };
  }
}

/**
 * Applies an atomic multi-record accounting transaction batch against Supabase via the
 * server/Worker RPC (`holoo_apply_accounting_batch`).
 * Callers MUST keep `operationId` unchanged if the network outcome is ambiguous.
 */
export async function applySupabaseAccountingTransaction(params: {
  operationId: string;
  mutations: SupabaseAccountingMutationInput[];
}): Promise<SupabaseAccountingTransactionResult> {
  if (!Array.isArray(params.mutations) || params.mutations.length === 0) {
    return { ok: false, error: 'هیچ تغییری برای ثبت ارسال نشده است.', code: 'EMPTY_MUTATIONS' };
  }
  if (params.mutations.length > 1000) {
    return { ok: false, error: 'حداکثر ۱۰۰۰ تغییر در هر تراکنش اتمیک مجاز است.', code: 'BATCH_TOO_LARGE' };
  }
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return { ok: false, error: 'نسخه مستقل بدون سرور فعال است.', code: 'STANDALONE_STATIC_PWA' };
  }
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, '/api/supabase/accounting/transactions'), {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: buildApiHeaders(null, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        operationId: params.operationId,
        mutations: params.mutations,
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as SupabaseAccountingTransactionResult;
    if (!resp.ok || !json.ok) {
      return {
        ok: false,
        code: json.code || (resp.status === 409 ? 'VERSION_CONFLICT' : `HTTP_${resp.status}`),
        error: json.error || `ثبت تراکنش حسابداری ناموفق بود (HTTP ${resp.status})`,
      };
    }
    return json;
  } catch {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      ambiguousNetwork: true,
      error: 'ارتباط هنگام ثبت تراکنش قطع شد؛ شناسه عملیات برای تلاش مجدد بدون تکرار محفوظ ماند.',
    };
  }
}

export interface SupabaseWorkspaceExtensionsResult {
  ok: boolean;
  exists?: boolean;
  payload?: Record<string, unknown> | null;
  revision?: number;
  updatedAt?: string | null;
  code?: string;
  error?: string;
}

export async function loadSupabaseWorkspaceExtensions(): Promise<SupabaseWorkspaceExtensionsResult> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return { ok: false, error: 'نسخه مستقل بدون سرور فعال است.' };
  }
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, '/api/supabase/workspace-extensions'), {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: buildApiHeaders(),
    });
    const json = (await resp.json().catch(() => ({}))) as SupabaseWorkspaceExtensionsResult;
    if (!resp.ok || !json.ok) {
      return { ok: false, error: json.error || `خطا در خواندن تنظیمات فضای کاری (HTTP ${resp.status})` };
    }
    return json;
  } catch {
    return { ok: false, error: 'ارتباط با تنظیمات ابری برقرار نشد.' };
  }
}

export async function saveSupabaseWorkspaceExtensions(
  payload: Record<string, unknown>,
  expectedRevision: number
): Promise<SupabaseWorkspaceExtensionsResult> {
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    return { ok: false, error: 'نسخه مستقل بدون سرور فعال است.' };
  }
  try {
    const resp = await fetch(buildSupabaseApiUrl(apiBase, '/api/supabase/workspace-extensions'), {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: buildApiHeaders(null, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ payload, expectedRevision }),
    });
    const json = (await resp.json().catch(() => ({}))) as SupabaseWorkspaceExtensionsResult;
    if (!resp.ok || !json.ok) {
      return {
        ok: false,
        code: json.code || (resp.status === 409 ? 'REVISION_CONFLICT' : `HTTP_${resp.status}`),
        revision: json.revision,
        error: json.error || `ذخیره تنظیمات فضای کاری ناموفق بود (HTTP ${resp.status})`,
      };
    }
    return json;
  } catch {
    return { ok: false, code: 'NETWORK_ERROR', error: 'ارتباط با سرور برای ذخیره تنظیمات برقرار نشد.' };
  }
}


