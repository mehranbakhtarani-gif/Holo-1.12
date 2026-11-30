import { resolveSupabaseApiBaseUrl } from './dualCloudSync';

export const HOLOO_DEVICE_LABELS = ['مهران', 'احسان', 'مغازه'] as const;
export type HolooDeviceLabel = (typeof HOLOO_DEVICE_LABELS)[number];

export interface HolooDeviceSession {
  workspaceId: string;
  deviceId: string;
  deviceLabel: HolooDeviceLabel;
  role: 'admin';
  sessionId?: string;
  expiresAt: string;
  authMode?: 'trusted_device_signed';
}

const TRUSTED_DEVICE_SECRET_PREFIX = 'holoo_trusted_device_secret_v1:';

function generateCryptographicSecretHex(): string {
  const bytes = new Uint8Array(32);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error('محیط مرورگر از تولید کلید رمزنگاری امن (Web Crypto) پشتیبانی نمی‌کند.');
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Retrieves or creates the physical device's local 256-bit cryptographic trust secret.
 * The raw secret stays strictly on this physical device and is hashed (SHA-256) on the
 * server/Worker against `holoo_apex_trusted_devices` so daily login remains one-tap
 * (مهران / احسان / مغازه) without a password prompt while blocking device spoofing.
 */
export function getOrCreateTrustedDeviceSecret(workspaceId: string, deviceInstanceId: string): string {
  const storageKey = `${TRUSTED_DEVICE_SECRET_PREFIX}${workspaceId}:${deviceInstanceId}`;
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(storageKey);
      if (existing && /^[a-f0-9]{64}$/.test(existing)) {
        return existing;
      }
      const created = generateCryptographicSecretHex();
      localStorage.setItem(storageKey, created);
      return created;
    }
  } catch {
    // Fallback to session-scoped generated secret if localStorage is blocked
  }
  return generateCryptographicSecretHex();
}

/**
 * Trusted device-selection login (مهران / احسان / مغازه).
 * Daily operation requires only tapping the device name (zero password prompt), while the
 * server/Worker verifies the physical device's cryptographic secret hash, applies persistent
 * global rate limiting, and issues an HMAC-SHA256 signed HttpOnly `sbd2.` session cookie.
 */
export async function loginWithHolooDevice(
  label: HolooDeviceLabel,
  workspaceId = 'atlasris_main',
  deviceInstanceId: string,
  enrollmentCode?: string
): Promise<HolooDeviceSession> {
  if (!HOLOO_DEVICE_LABELS.includes(label)) {
    throw new Error('نام دستگاه معتبر نیست (فقط مهران، احسان یا مغازه مجاز است).');
  }
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(deviceInstanceId)) {
    throw new Error('شناسه یکتای این دستگاه معتبر نیست.');
  }
  const apiBase = await resolveSupabaseApiBaseUrl();
  if (apiBase === null) {
    throw new Error('ورود دستگاهی در نسخه بدون سرور فعال نیست.');
  }
  const deviceSecret = getOrCreateTrustedDeviceSecret(workspaceId, deviceInstanceId);
  const apiUrl = apiBase
    ? `${apiBase.replace(/\/$/, '')}/api/supabase/auth/device/login`
    : '/api/supabase/auth/device/login';

  const payload: Record<string, string> = {
    workspaceId,
    deviceLabel: label,
    deviceInstanceId,
    deviceSecret,
  };
  if (enrollmentCode && enrollmentCode.trim().length > 0) {
    payload.enrollmentCode = enrollmentCode.trim();
  }

  const response = await fetch(apiUrl, {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'HolooApex' },
    body: JSON.stringify(payload),
  });
  const data = (await response.json().catch(() => ({}))) as Partial<HolooDeviceSession> & {
    error?: string;
    code?: string;
  };
  if (!response.ok) {
    const err = new Error(data.error || `ورود دستگاه ناموفق بود (HTTP ${response.status}).`) as Error & {
      code?: string;
    };
    err.code = data.code;
    throw err;
  }
  if (!data.workspaceId || !data.deviceId || !data.deviceLabel || !data.expiresAt) {
    throw new Error('پاسخ ورود دستگاه معتبر نیست.');
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('holoo:supabase-device-session'));
  }
  return data as HolooDeviceSession;
}
