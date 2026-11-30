import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker from '../worker/index.js';

const origin = 'https://mehranbakhtarani-gif.github.io';
const env = {
  SUPABASE_URL: 'https://pnzxxdaxvjfacztussxl.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service_role_test_key',
  SESSION_SIGNING_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef',
  DEVICE_ENROLLMENT_SECRET: 'HOLO-ENROLL-TEST',
};
const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
const trustedDevices = new Map<string, { device_id: string; device_label: string; device_secret_hash: string; status: string }>();
const deviceSessions = new Map<string, {
  session_id: string;
  workspace_id: string;
  device_id: string;
  token_hash: string;
  expires_at: string;
  revoked_at: string | null;
}>();
let forceTrustedDeviceStoreError = false;
const originalFetch = globalThis.fetch;

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = String(init?.method || 'GET').toUpperCase();
  let body: Record<string, unknown> | undefined;
  if (typeof init?.body === 'string') body = JSON.parse(init.body) as Record<string, unknown>;
  calls.push({ url, method, body });

  if (url.includes('/rpc/holoo_check_and_increment_rate_limit')) {
    return new Response(JSON.stringify({ allowed: true, attempts: 1, retryAfterSeconds: 0 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  if (url.includes('holoo_apex_trusted_devices')) {
    if (forceTrustedDeviceStoreError) {
      return new Response(JSON.stringify({ message: 'DB error' }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (method === 'GET') {
      const m = url.match(/device_id=eq\.([^&]+)/);
      const devId = m ? decodeURIComponent(m[1]) : '';
      const found = trustedDevices.get(devId);
      return new Response(JSON.stringify(found ? [found] : []), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (method === 'POST' && body) {
      trustedDevices.set(String(body.device_id), {
        device_id: String(body.device_id),
        device_label: String(body.device_label),
        device_secret_hash: String(body.device_secret_hash),
        status: String(body.status || 'active'),
      });
      return new Response('[]', { status: 201, headers: { 'content-type': 'application/json' } });
    }
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.includes('holoo_apex_device_sessions')) {
    if (method === 'POST' && body) {
      deviceSessions.set(String(body.session_id), {
        session_id: String(body.session_id),
        workspace_id: String(body.workspace_id),
        device_id: String(body.device_id),
        token_hash: String(body.token_hash),
        expires_at: String(body.expires_at),
        revoked_at: null,
      });
      return new Response('[]', { status: 201, headers: { 'content-type': 'application/json' } });
    }
    if (method === 'GET') {
      const m = url.match(/session_id=eq\.([^&]+)/);
      const sid = m ? decodeURIComponent(m[1]) : '';
      const found = deviceSessions.get(sid);
      return new Response(JSON.stringify(found ? [found] : []), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (method === 'PATCH' && body) {
      const m = url.match(/session_id=eq\.([^&]+)/);
      const sid = m ? decodeURIComponent(m[1]) : '';
      const found = deviceSessions.get(sid);
      if (found && 'revoked_at' in body) {
        found.revoked_at = body.revoked_at ? String(body.revoked_at) : null;
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.includes('holoo_apex_audit_log')) {
    return new Response('[]', { status: 201, headers: { 'content-type': 'application/json' } });
  }
  if (url.includes('/rpc/holoo_apply_accounting_batch')) {
    const mutations = Array.isArray(body?.p_mutations) ? body.p_mutations as Array<Record<string, unknown>> : [];
    const mirrored = mutations.map((m) => ({
      workspace_id: body?.p_workspace_id,
      collection_name: m.collectionName,
      record_id: m.recordId,
      payload: m.payload ?? null,
      record_version: Number(m.expectedVersion || 0) + 1,
    }));
    return new Response(JSON.stringify({
      ok: true,
      operationId: body?.p_operation_id,
      records: mirrored,
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.includes('holoo_apex_device_presence')) {
    if (method === 'GET') {
      return new Response(JSON.stringify([{
        device_id: 'dev_test_0001',
        device_label: 'مهران',
        operator_name: 'مهران',
        active_module: 'vouchers',
        editing_record_key: 'voucher:1405:1',
        editing_record_label: 'سند ۱',
        heartbeat_at: new Date().toISOString(),
      }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.includes('/rpc/holoo_create_workspace_snapshot')) {
    return new Response(JSON.stringify({
      ok: true,
      id: '33333333-3333-4333-8333-333333333333',
      createdAt: new Date().toISOString(),
      prunedCount: 0,
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.includes('holoo_apex_workspace_snapshots')) {
    if (method === 'DELETE') {
      return new Response(JSON.stringify([{ id: '33333333-3333-4333-8333-333333333333' }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('id=eq.')) {
      return new Response(JSON.stringify([{
        id: '33333333-3333-4333-8333-333333333333',
        snapshot_payload: { schemaVersion: 1, records: [] },
        snapshot_hash: 'a'.repeat(64),
      }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.includes('holoo_apex_workspace_extensions')) {
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.includes('/rpc/holoo_reserve_voucher_number')) {
    return new Response(JSON.stringify({
      number: 1,
      fiscalYear: body?.p_fiscal_year,
      operationId: body?.p_operation_id,
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (method === 'HEAD') {
    return new Response(null, { status: 200, headers: { 'content-range': '0-0/0' } });
  }
  if (url.includes('holoo_apex_change_events')) {
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.includes('holoo_apex_records')) {
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const context = { waitUntil: (_promise: Promise<unknown>) => undefined };
const request = (path: string, method = 'GET', body?: unknown, cookie?: string, omitCsrf = false) => new Request(
  `https://worker.example${path}`,
  {
    method,
    headers: {
      Origin: origin,
      ...(method !== 'GET'
        ? {
            ...(omitCsrf ? {} : { 'X-Requested-With': 'HolooApex' }),
            'Content-Type': 'application/json',
          }
        : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  },
);

try {
  const secret1 = crypto.randomBytes(32).toString('hex');
  const secret2 = crypto.randomBytes(32).toString('hex');

  // 1. Trusted device login issues HMAC-SHA256 signed sbd2 session cookie
  const login = await worker.fetch(request('/api/supabase/auth/device/login', 'POST', {
    workspaceId: 'atlasris_main',
    deviceLabel: 'مهران',
    deviceInstanceId: 'dev_test_0001',
    deviceSecret: secret1,
    enrollmentCode: env.DEVICE_ENROLLMENT_SECRET,
  }), env, context);
  assert.equal(login.status, 200);
  const loginBody = await login.json() as { ok?: boolean; authMode?: string; workspaceId?: string; deviceId?: string; deviceLabel?: string; sessionId?: string };
  assert.equal(loginBody.ok, true);
  assert.equal(loginBody.authMode, 'trusted_device_signed');
  assert.equal(loginBody.workspaceId, 'atlasris_main');
  assert.equal(loginBody.deviceId, 'dev_test_0001');
  assert.equal(loginBody.deviceLabel, 'مهران');
  assert.ok(loginBody.sessionId, 'Server must issue a revocable sessionId');
  const setCookie = login.headers.get('set-cookie') || '';
  const cookie = setCookie.split(';')[0];
  assert.match(cookie, /^holoo_sb_session=sbd2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

  // 2. Security PoC: missing CSRF header is rejected (403)
  const csrfDenied = await worker.fetch(request('/api/supabase/auth/device/login', 'POST', {
    workspaceId: 'atlasris_main',
    deviceLabel: 'مهران',
    deviceInstanceId: 'dev_test_0001',
    deviceSecret: secret1,
  }, undefined, true), env, context);
  assert.equal(csrfDenied.status, 403);

  // 3. Security PoC: login without stable deviceInstanceId or deviceSecret is rejected (400)
  const missingInstance = await worker.fetch(request('/api/supabase/auth/device/login', 'POST', {
    workspaceId: 'atlasris_main',
    deviceLabel: 'احسان',
  }), env, context);
  assert.equal(missingInstance.status, 400);

  // 4. Security PoC: impersonating an enrolled device with wrong deviceSecret is blocked (403)
  const spoofAttempt = await worker.fetch(request('/api/supabase/auth/device/login', 'POST', {
    workspaceId: 'atlasris_main',
    deviceLabel: 'مهران',
    deviceInstanceId: 'dev_test_0001',
    deviceSecret: 'f'.repeat(64),
  }), env, context);
  assert.equal(spoofAttempt.status, 403);
  const spoofBody = await spoofAttempt.json() as { code?: string };
  assert.equal(spoofBody.code, 'DEVICE_SPOOFING_BLOCKED');

  // 5. Security PoC: forged unsigned legacy sbd0 token is rejected (401)
  const forgedUnsignedPayload = Buffer.from(JSON.stringify({
    wid: 'atlasris_main',
    label: 'مهران',
    did: 'dev_test_0001',
    exp: Date.now() + 60_000,
    v: 1,
  })).toString('base64url');
  const forgedSbd0 = await worker.fetch(
    request('/api/supabase/accounting/records/accounts', 'GET', undefined, `holoo_sb_session=sbd0.${forgedUnsignedPayload}`),
    env,
    context
  );
  assert.equal(forgedSbd0.status, 401);

  // 6. Security PoC: tampered sbd2 signature is rejected (401)
  const tamperedCookie = `${cookie.slice(0, -4)}AAAA`;
  const tamperedResp = await worker.fetch(
    request('/api/supabase/accounting/records/accounts', 'GET', undefined, tamperedCookie),
    env,
    context
  );
  assert.equal(tamperedResp.status, 401);

  // 7. Authenticated /auth/me resolves signed device session
  const me = await worker.fetch(request('/api/supabase/auth/me', 'GET', undefined, cookie), env, context);
  const meBody = await me.json() as { authenticated?: boolean; authSource?: string; workspaceId?: string; deviceLabel?: string };
  assert.equal(meBody.authenticated, true);
  assert.equal(meBody.authSource, 'supabase_device');
  assert.equal(meBody.workspaceId, 'atlasris_main');
  assert.equal(meBody.deviceLabel, 'مهران');

  // 8. Live presence write/read/delete across multiple devices
  const presenceWrite = await worker.fetch(request('/api/supabase/presence', 'POST', {
    activeModule: 'vouchers',
    editingRecordKey: 'voucher:1405:1',
    editingRecordLabel: 'سند ۱',
  }, cookie), env, context);
  assert.equal(presenceWrite.status, 200);
  const presenceCall = calls.find((call) => call.url.includes('holoo_apex_device_presence') && call.method === 'POST');
  assert.equal(presenceCall?.body?.workspace_id, 'atlasris_main');
  assert.equal(presenceCall?.body?.device_id, 'dev_test_0001');
  assert.equal(presenceCall?.body?.device_label, 'مهران');
  assert.equal(presenceCall?.body?.editing_record_key, 'voucher:1405:1');

  const secondDeviceLogin = await worker.fetch(request('/api/supabase/auth/device/login', 'POST', {
    workspaceId: 'atlasris_main',
    deviceLabel: 'مغازه',
    deviceInstanceId: 'dev_test_0002',
    deviceSecret: secret2,
    enrollmentCode: env.DEVICE_ENROLLMENT_SECRET,
  }), env, context);
  assert.equal(secondDeviceLogin.status, 200);
  const secondDeviceCookie = (secondDeviceLogin.headers.get('set-cookie') || '').split(';')[0];
  const secondPresenceWrite = await worker.fetch(request('/api/supabase/presence', 'POST', {
    activeModule: 'invoices',
  }, secondDeviceCookie), env, context);
  assert.equal(secondPresenceWrite.status, 200);
  const presenceDeviceIds = calls
    .filter((call) => call.url.includes('holoo_apex_device_presence') && call.method === 'POST')
    .map((call) => call.body?.device_id);
  assert.deepEqual(presenceDeviceIds, ['dev_test_0001', 'dev_test_0002']);

  const presenceRead = await worker.fetch(request('/api/supabase/presence', 'GET', undefined, cookie), env, context);
  assert.equal(presenceRead.status, 200);
  const presenceBody = await presenceRead.json() as { ok?: boolean; currentDeviceId?: string; devices?: Array<{ device_id: string; owner_id: string }> };
  assert.equal(presenceBody.ok, true);
  assert.equal(presenceBody.currentDeviceId, 'dev_test_0001');
  assert.equal(presenceBody.devices?.[0]?.device_id, 'dev_test_0001');
  assert.equal(presenceBody.devices?.[0]?.owner_id, 'sbw_atlasris_main');

  const presenceDelete = await worker.fetch(request('/api/supabase/presence', 'DELETE', undefined, cookie), env, context);
  assert.equal(presenceDelete.status, 200);
  const presenceDeleteCall = calls.find((call) => call.url.includes('holoo_apex_device_presence') && call.method === 'DELETE');
  assert.ok(presenceDeleteCall, 'Worker must remove only the current device presence row');

  // 9. Cloud snapshot archive routes
  const snapshotCreate = await worker.fetch(request('/api/supabase/snapshots', 'POST', {}, cookie), env, context);
  assert.equal(snapshotCreate.status, 200);
  const snapshotCreateBody = await snapshotCreate.json() as { ok?: boolean; id?: string; recordCount?: number };
  assert.equal(snapshotCreateBody.ok, true);
  assert.equal(snapshotCreateBody.id, '33333333-3333-4333-8333-333333333333');
  const snapshotRpc = calls.find((call) => call.url.includes('/rpc/holoo_create_workspace_snapshot'));
  assert.equal(snapshotRpc?.body?.p_workspace_id, 'atlasris_main');
  assert.match(String(snapshotRpc?.body?.p_snapshot_hash || ''), /^[a-f0-9]{64}$/);
  assert.equal(snapshotRpc?.body?.p_record_count, 0);

  const snapshotList = await worker.fetch(request('/api/supabase/snapshots', 'GET', undefined, cookie), env, context);
  assert.equal(snapshotList.status, 200);
  const snapshotId = '33333333-3333-4333-8333-333333333333';
  const snapshotDownload = await worker.fetch(request(`/api/supabase/snapshots/${snapshotId}`, 'GET', undefined, cookie), env, context);
  assert.equal(snapshotDownload.status, 200);
  const snapshotDelete = await worker.fetch(request(`/api/supabase/snapshots/${snapshotId}`, 'DELETE', undefined, cookie), env, context);
  assert.equal(snapshotDelete.status, 200);

  // 10. Financial integrity PoC: unbalanced voucher in normalized transaction is rejected (422)
  const unbalancedOp = '44444444-4444-4444-8444-444444444444';
  const unbalancedResp = await worker.fetch(request('/api/supabase/accounting/transactions', 'POST', {
    operationId: unbalancedOp,
    mutations: [{
      collectionName: 'vouchers',
      recordId: 'vch_bad_1',
      action: 'upsert',
      expectedVersion: 0,
      fiscalYear: '1405',
      sequenceNo: 1,
      payload: {
        id: 'vch_bad_1',
        lines: [
          { accountCode: '10101', debit: 1000000, credit: 0 },
          { accountCode: '40101', debit: 0, credit: 900000 },
        ],
      },
    }],
  }, cookie), env, context);
  assert.equal(unbalancedResp.status, 422);
  const unbalancedBody = await unbalancedResp.json() as { code?: string };
  assert.equal(unbalancedBody.code, 'UNBALANCED_VOUCHER_REJECTED');

  // 11. Valid atomic normalized transaction & voucher reservation
  const operationId = '11111111-1111-4111-8111-111111111111';
  const transaction = await worker.fetch(request('/api/supabase/accounting/transactions', 'POST', {
    operationId,
    mutations: [{
      collectionName: 'accounts',
      recordId: 'cash-1',
      action: 'upsert',
      expectedVersion: 0,
      payload: { name: 'Cash' },
    }],
  }, cookie), env, context);
  assert.equal(transaction.status, 200);
  const transactionBody = await transaction.json() as { ok?: boolean; operationId?: string };
  assert.equal(transactionBody.ok, true);
  assert.equal(transactionBody.operationId, operationId);
  const batchCall = calls.find((call) => call.url.includes('/rpc/holoo_apply_accounting_batch'));
  assert.ok(batchCall, 'Worker must call the atomic accounting batch RPC');
  assert.equal(batchCall?.body?.p_workspace_id, 'atlasris_main');
  assert.equal(batchCall?.body?.p_operation_id, operationId);
  assert.match(String(batchCall?.body?.p_request_hash || ''), /^[a-f0-9]{64}$/);

  const reserveId = '22222222-2222-4222-8222-222222222222';
  const reserve = await worker.fetch(request('/api/supabase/accounting/vouchers/reserve-number', 'POST', {
    fiscalYear: '1405',
    fallbackMax: 0,
    operationId: reserveId,
  }, cookie), env, context);
  assert.equal(reserve.status, 200);
  const reserveBody = await reserve.json() as { ok?: boolean; number?: number; operationId?: string };
  assert.equal(reserveBody.ok, true);
  assert.equal(reserveBody.number, 1);
  assert.equal(reserveBody.operationId, reserveId);

  const inventory = await worker.fetch(request('/api/supabase/accounting/migration/inventory', 'GET', undefined, cookie), env, context);
  assert.equal(inventory.status, 200);
  const records = await worker.fetch(request('/api/supabase/accounting/records/accounts', 'GET', undefined, cookie), env, context);
  assert.equal(records.status, 200);
  const changes = await worker.fetch(request('/api/supabase/accounting/changes', 'GET', undefined, cookie), env, context);
  assert.equal(changes.status, 200);

  // 12. Fail-closed enrollment & DB outage protections
  const envWithoutEnroll = {
    SUPABASE_URL: env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY,
    SESSION_SIGNING_SECRET: env.SESSION_SIGNING_SECRET,
  };
  const missingEnrollSecretResp = await worker.fetch(request('/api/supabase/auth/device/login', 'POST', {
    workspaceId: 'atlasris_main',
    deviceLabel: 'احسان',
    deviceInstanceId: 'dev_test_0003',
    deviceSecret: crypto.randomBytes(32).toString('hex'),
  }), envWithoutEnroll, context);
  assert.equal(missingEnrollSecretResp.status, 503);
  assert.equal(((await missingEnrollSecretResp.json()) as { code?: string }).code, 'ENROLLMENT_SECRET_NOT_CONFIGURED');

  forceTrustedDeviceStoreError = true;
  try {
    const dbUnavailableResp = await worker.fetch(request('/api/supabase/auth/device/login', 'POST', {
      workspaceId: 'atlasris_main',
      deviceLabel: 'مهران',
      deviceInstanceId: 'dev_test_0001',
      deviceSecret: secret1,
    }), env, context);
    assert.equal(dbUnavailableResp.status, 503);
    assert.equal(((await dbUnavailableResp.json()) as { code?: string }).code, 'TRUSTED_DEVICE_STORE_UNAVAILABLE');
  } finally {
    forceTrustedDeviceStoreError = false;
  }

  // 13. Strict Integer Rial rejection, costLayers stock reconciliation, and invoice math validation
  const fractionalVoucherResp = await worker.fetch(request('/api/supabase/accounting/transactions', 'POST', {
    operationId: crypto.randomUUID(),
    mutations: [{
      collectionName: 'vouchers',
      recordId: 'vch_frac_1',
      action: 'upsert',
      expectedVersion: 0,
      fiscalYear: '1405',
      sequenceNo: 2,
      payload: {
        id: 'vch_frac_1',
        lines: [
          { accountCode: '10101', debit: 100.5, credit: 0 },
          { accountCode: '40101', debit: 0, credit: 100.5 },
        ],
      },
    }],
  }, cookie), env, context);
  assert.equal(fractionalVoucherResp.status, 422);
  assert.equal(((await fractionalVoucherResp.json()) as { code?: string }).code, 'NON_INTEGER_RIAL_REJECTED');

  const badLayerProductResp = await worker.fetch(request('/api/supabase/accounting/transactions', 'POST', {
    operationId: crypto.randomUUID(),
    mutations: [{
      collectionName: 'products',
      recordId: 'prod_layer_bad',
      action: 'upsert',
      expectedVersion: 0,
      payload: {
        id: 'prod_layer_bad',
        name: 'نخ پنبه',
        buyPrice: 100_000,
        sellPrice: 150_000,
        stock: 10,
        inventoryValueIrr: 1_000_000,
        costLayers: [{ remainingQty: 4, unitCostIrr: 100_000, totalCostIrr: 400_000 }],
      },
    }],
  }, cookie), env, context);
  assert.equal(badLayerProductResp.status, 422);
  assert.equal(((await badLayerProductResp.json()) as { code?: string }).code, 'INVALID_INVENTORY_RECORD');

  const badInvoiceMathResp = await worker.fetch(request('/api/supabase/accounting/transactions', 'POST', {
    operationId: crypto.randomUUID(),
    mutations: [{
      collectionName: 'invoices',
      recordId: 'inv_math_bad',
      action: 'upsert',
      expectedVersion: 0,
      payload: {
        id: 'inv_math_bad',
        invoiceType: 'sale',
        items: [{ productId: 'p1', quantity: 2, unitPrice: 500_000, vatAmount: 0 }],
        subtotal: 1_000_000,
        discount: 0,
        vatAmount: 0,
        grandTotal: 1_500_000,
      },
    }],
  }, cookie), env, context);
  assert.equal(badInvoiceMathResp.status, 422);
  assert.equal(((await badInvoiceMathResp.json()) as { code?: string }).code, 'INVALID_INVOICE_RECORD');

  // 14. Logout revokes session in holoo_apex_device_sessions so token stops working immediately
  const logoutResp = await worker.fetch(request('/api/supabase/auth/logout', 'POST', {}, cookie), env, context);
  assert.equal(logoutResp.status, 200);
  const afterLogoutChanges = await worker.fetch(request('/api/supabase/accounting/changes', 'GET', undefined, cookie), env, context);
  assert.equal(afterLogoutChanges.status, 401, 'Revoked session token MUST be rejected after logout');

  console.log('PASS  Cloudflare Worker signed device auth, security PoC blocks, and normalized accounting API integration');
} finally {
  globalThis.fetch = originalFetch;
}
