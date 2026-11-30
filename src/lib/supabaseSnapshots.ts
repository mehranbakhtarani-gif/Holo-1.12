import { resolveSupabaseApiBaseUrl } from './dualCloudSync';

export interface SupabaseCloudSnapshotMeta {
  id: string;
  device_label: string;
  snapshot_size_bytes: number;
  voucher_count: number;
  invoice_count: number;
  product_count: number;
  record_count: number;
  created_at: string;
  snapshot_hash: string;
}

export interface SupabaseCloudSnapshotResult {
  ok: boolean;
  snapshots?: SupabaseCloudSnapshotMeta[];
  snapshot?: Record<string, unknown>;
  metadata?: SupabaseCloudSnapshotMeta;
  id?: string;
  createdAt?: string;
  prunedCount?: number;
  recordCount?: number;
  snapshotSizeBytes?: number;
  error?: string;
}

function endpoint(base: string, suffix = ''): string {
  return `${base}/api/supabase/snapshots${suffix}`;
}

function requestHeaders(): HeadersInit {
  return { 'X-Requested-With': 'HolooApex' };
}

export async function fetchSupabaseCloudSnapshots(): Promise<SupabaseCloudSnapshotResult> {
  const base = await resolveSupabaseApiBaseUrl();
  if (base === null) return { ok: false, error: 'نسخه مستقل بدون سرور به آرشیو ابری دسترسی ندارد.' };
  try {
    const response = await fetch(endpoint(base), {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: requestHeaders(),
    });
    const data = await response.json().catch(() => ({})) as SupabaseCloudSnapshotResult;
    if (!response.ok || data.ok !== true || !Array.isArray(data.snapshots)) {
      return { ok: false, error: data.error || `دریافت فهرست Snapshotها ناموفق بود (HTTP ${response.status}).` };
    }
    return data;
  } catch {
    return { ok: false, error: 'ارتباط با آرشیو Snapshotهای Supabase برقرار نشد.' };
  }
}

export async function createSupabaseCloudSnapshot(): Promise<SupabaseCloudSnapshotResult> {
  const base = await resolveSupabaseApiBaseUrl();
  if (base === null) return { ok: false, error: 'نسخه مستقل بدون سرور به آرشیو ابری دسترسی ندارد.' };
  try {
    const response = await fetch(endpoint(base), {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { ...requestHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const data = await response.json().catch(() => ({})) as SupabaseCloudSnapshotResult;
    if (!response.ok || data.ok !== true) {
      return { ok: false, error: data.error || `ایجاد Snapshot ناموفق بود (HTTP ${response.status}).` };
    }
    return data;
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای ایجاد Snapshot برقرار نشد.' };
  }
}

export async function downloadSupabaseCloudSnapshot(snapshotId: string): Promise<SupabaseCloudSnapshotResult> {
  const base = await resolveSupabaseApiBaseUrl();
  if (base === null) return { ok: false, error: 'نسخه مستقل بدون سرور به آرشیو ابری دسترسی ندارد.' };
  try {
    const response = await fetch(endpoint(base, `/${encodeURIComponent(snapshotId)}`), {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: requestHeaders(),
    });
    const data = await response.json().catch(() => ({})) as SupabaseCloudSnapshotResult;
    if (!response.ok || data.ok !== true || !data.snapshot) {
      return { ok: false, error: data.error || `دریافت Snapshot ناموفق بود (HTTP ${response.status}).` };
    }
    return data;
  } catch {
    return { ok: false, error: 'دانلود Snapshot از Supabase ناموفق بود.' };
  }
}

export async function deleteSupabaseCloudSnapshot(snapshotId: string): Promise<{ ok: boolean; error?: string }> {
  const base = await resolveSupabaseApiBaseUrl();
  if (base === null) return { ok: false, error: 'نسخه مستقل بدون سرور به آرشیو ابری دسترسی ندارد.' };
  try {
    const response = await fetch(endpoint(base, `/${encodeURIComponent(snapshotId)}`), {
      method: 'DELETE',
      credentials: 'include',
      cache: 'no-store',
      headers: requestHeaders(),
    });
    const data = await response.json().catch(() => ({})) as { ok?: boolean; error?: string };
    return response.ok && data.ok === true
      ? { ok: true }
      : { ok: false, error: data.error || `حذف Snapshot ناموفق بود (HTTP ${response.status}).` };
  } catch {
    return { ok: false, error: 'حذف Snapshot از Supabase ناموفق بود.' };
  }
}
