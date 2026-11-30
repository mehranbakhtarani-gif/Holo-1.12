import { resolveSupabaseApiBaseUrl } from './dualCloudSync';
import type { DevicePresenceRecord } from './apexExtensions';

type PresenceRow = {
  device_id: string;
  owner_id?: string;
  device_label: string;
  operator_name: string;
  active_module: string;
  editing_record_key: string | null;
  editing_record_label: string | null;
  heartbeat_at: string;
};

function apiUrl(base: string, path: string): string {
  return base ? `${base}${path}` : path;
}

function headers(json = false): HeadersInit {
  return {
    'X-Requested-With': 'HolooApex',
    ...(json ? { 'Content-Type': 'application/json' } : {}),
  };
}

export async function fetchSupabaseDevicePresence(): Promise<{ devices: DevicePresenceRecord[]; currentDeviceId: string | null }> {
  const base = await resolveSupabaseApiBaseUrl();
  if (base === null) return { devices: [], currentDeviceId: null };
  try {
    const response = await fetch(apiUrl(base, '/api/supabase/presence'), {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: headers(),
    });
    if (!response.ok) return { devices: [], currentDeviceId: null };
    const data = await response.json() as { ok?: boolean; devices?: PresenceRow[]; currentDeviceId?: string };
    if (data.ok !== true || !Array.isArray(data.devices)) return { devices: [], currentDeviceId: null };
    const devices = data.devices.flatMap((row) => {
      const lastSeenMs = Date.parse(row.heartbeat_at);
      if (!row.device_id || !Number.isFinite(lastSeenMs)) return [];
      return [{
        id: row.device_id,
        ownerId: row.owner_id || '',
        deviceId: row.device_id,
        deviceLabel: row.device_label,
        operatorName: row.operator_name,
        activeModule: row.active_module,
        ...(row.editing_record_key ? { editingRecordKey: row.editing_record_key } : {}),
        ...(row.editing_record_label ? { editingRecordLabel: row.editing_record_label } : {}),
        lastSeenMs,
      }];
    });
    return { devices, currentDeviceId: data.currentDeviceId || null };
  } catch {
    return { devices: [], currentDeviceId: null };
  }
}

export async function publishSupabaseDevicePresence(params: {
  activeModule: string;
  editingRecordKey?: string;
  editingRecordLabel?: string;
}): Promise<boolean> {
  const base = await resolveSupabaseApiBaseUrl();
  if (base === null) return false;
  try {
    const response = await fetch(apiUrl(base, '/api/supabase/presence'), {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: headers(true),
      body: JSON.stringify({
        activeModule: params.activeModule.slice(0, 80),
        editingRecordKey: params.editingRecordKey?.slice(0, 180) || null,
        editingRecordLabel: params.editingRecordLabel?.slice(0, 180) || null,
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function removeSupabaseDevicePresence(): Promise<void> {
  const base = await resolveSupabaseApiBaseUrl();
  if (base === null) return;
  try {
    await fetch(apiUrl(base, '/api/supabase/presence'), {
      method: 'DELETE',
      credentials: 'include',
      cache: 'no-store',
      headers: headers(),
      keepalive: true,
    });
  } catch {
    // Presence expires automatically after its heartbeat TTL.
  }
}
