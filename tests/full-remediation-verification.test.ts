import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import worker from '../worker/index.js';
import {
  diffShamsiDays,
  getFiscalYearEndShamsiDate,
  getJalaliMonthLength,
  gregorianToJalali,
  isJalaliLeapYear,
  isValidJalaliDate,
  jalaliToGregorian,
  jalaliToJdn,
  jdnToJalali,
} from '../src/lib/jalaliCalendar';
import {
  calculateEidiAndSeverance,
  isValidShamsiDate,
  planYearEndClosing,
} from '../src/lib/accountingEngine';
import {
  applyInventoryMovementStep,
  normalizeProductCostState,
} from '../src/lib/inventoryCostingEngine';
import {
  calculateChequeRasGiri,
  dayIndexToShamsi,
  shamsiToDayIndex,
} from '../src/lib/format';
import { getStatutoryParamsForYear } from '../src/lib/iranStatutoryParams';
import { evaluateMultiDeviceSyncState } from '../src/lib/dualCloudSync';
import {
  allocateDeviceInventoryQuotas,
  checkOfflineQuotaAvailability,
  detectMultiDeviceInventoryOversell,
} from '../src/lib/offlineInventoryQuota';
import { analyzeAccountingSnapshotConflict } from '../src/lib/syncConflictResolver';
import {
  capturePreexistingLocalBaseline,
  createInitialAccountingSyncState,
} from '../src/hooks/useDualCloudSync';
import type { Account, Product, Voucher } from '../src/types/accounting';

console.log('=== Running Full Accounting Remediation Verification Suite ===');

// ---------------------------------------------------------------------------
// 1. Exact Jalali Calendar & Leap-Year Arithmetic
// ---------------------------------------------------------------------------
assert.equal(isJalaliLeapYear(1395), true, '1395 SH is a leap year');
assert.equal(isJalaliLeapYear(1399), true, '1399 SH is a leap year');
assert.equal(isJalaliLeapYear(1403), true, '1403 SH is a leap year');
assert.equal(isJalaliLeapYear(1404), false, '1404 SH is NOT a leap year');
assert.equal(isJalaliLeapYear(1405), false, '1405 SH is NOT a leap year');
assert.equal(isJalaliLeapYear(1406), false, '1406 SH is NOT a leap year');
assert.equal(isJalaliLeapYear(1407), false, '1407 SH is NOT a leap year');
assert.equal(isJalaliLeapYear(1408), true, '1408 SH is a leap year');

assert.equal(getJalaliMonthLength(1403, 12), 30);
assert.equal(getJalaliMonthLength(1405, 12), 29);
assert.equal(isValidJalaliDate('1403/12/30'), true);
assert.equal(isValidJalaliDate('1405/12/30'), false, 'Esfand 30 in non-leap year 1405 MUST be rejected');
assert.equal(isValidShamsiDate('1405/12/30'), false, 'accountingEngine.isValidShamsiDate MUST reject 1405/12/30');
assert.equal(isValidJalaliDate('1408/12/30'), true);

// Exact Gregorian round-trip across leap boundary
const gLeap = jalaliToGregorian(1403, 12, 30);
assert.deepEqual(gLeap, { year: 2025, month: 3, day: 20 }, '1403/12/30 SH = 2025-03-20');
const jBack = gregorianToJalali(2025, 3, 20);
assert.deepEqual(jBack, { year: 1403, month: 12, day: 30 });
assert.deepEqual(jdnToJalali(jalaliToJdn(1405, 6, 31)), { year: 1405, month: 6, day: 31 });

// Exact day-diff across leap vs non-leap year-end
assert.equal(diffShamsiDays('1403/12/29', '1404/01/01'), 2, '1403 has 30-day Esfand (2 days from 12/29 to 01/01)');
assert.equal(diffShamsiDays('1404/12/29', '1405/01/01'), 1, '1404 has 29-day Esfand (1 day from 12/29 to 01/01)');

// Cheque Ras-Giri across leap-year boundary
const d1 = shamsiToDayIndex('1403/12/30');
assert.equal(dayIndexToShamsi(d1), '1403/12/30');
const ras = calculateChequeRasGiri(
  [
    { amount: 100_000_000, dueDate: '1403/12/20' },
    { amount: 100_000_000, dueDate: '1404/01/10' },
  ],
  '1403/12/20'
);
// 1403/12/20 -> 1403/12/30 = 10 days + 10 days into Farvardin 1404 = 20 days; midpoint = 10 days -> 1403/12/30
assert.equal(ras.averageDueDate, '1403/12/30', 'Ras-Giri midpoint across leap Esfand must land exactly on 1403/12/30');

// Fiscal-year closing date respects leap years
assert.equal(getFiscalYearEndShamsiDate('1403'), '1403/12/30');
assert.equal(getFiscalYearEndShamsiDate('1405'), '1405/12/29');

const sampleAccounts: Account[] = [
  { id: 'a1', ownerId: 'u1', code: '40101', title: 'فروش کالا', category: 'revenue', level: 'moein', nature: 'credit', isSystem: true, parentCode: '401' },
  { id: 'a2', ownerId: 'u1', code: '50101', title: 'بهای تمام‌شده', category: 'cogs', level: 'moein', nature: 'debit', isSystem: true, parentCode: '501' },
  { id: 'a3', ownerId: 'u1', code: '50201', title: 'سود (زیان) انباشته', category: 'equity', level: 'moein', nature: 'credit', isSystem: true, parentCode: '502' },
];
const sampleVouchers: Voucher[] = [
  {
    id: 'v1',
    ownerId: 'u1',
    voucherNumber: 1,
    date: '1403/11/10',
    fiscalYear: '1403',
    description: 'فروش نمونه',
    voucherType: 'sales',
    status: 'permanent',
    totalDebit: 500_000_000,
    totalCredit: 500_000_000,
    lines: [
      { accountCode: '50101', accountTitle: 'بهای تمام‌شده', description: 'COGS', debit: 300_000_000, credit: 0 },
      { accountCode: '50201', accountTitle: 'سود (زیان) انباشته', description: 'مابه التفاوت', debit: 200_000_000, credit: 0 },
      { accountCode: '40101', accountTitle: 'فروش کالا', description: 'فروش', debit: 0, credit: 500_000_000 },
    ],
  },
];
const closing1403 = planYearEndClosing({
  accounts: sampleAccounts,
  vouchers: sampleVouchers,
  fiscalYear: '1403',
  ownerId: 'u1',
  deviceId: 'dev_test',
  nextVoucherNumber: 2,
});
assert.equal(closing1403.closingVoucher.date, '1403/12/30', 'Leap-year 1403 closing voucher must be dated 1403/12/30');
assert.equal(closing1403.closingVoucher.totalDebit, closing1403.closingVoucher.totalCredit);

// ---------------------------------------------------------------------------
// 2. Authorized Negative Stock Preservation (Never Silently Clamped to 0)
// ---------------------------------------------------------------------------
const negativeProduct: Product = {
  id: 'p_neg',
  ownerId: 'u1',
  sku: 'YRN-NEG-1',
  name: 'نخ پلی‌استر ۳۰۰',
  category: 'پلی‌استر',
  unit: 'کیلوگرم',
  warehouse: 'انبار مرکزی',
  buyPrice: 2_000_000,
  sellPrice: 2_500_000,
  stock: -15,
  inventoryValueIrr: -30_000_000,
  reorderPoint: 10,
  vatExempt: false,
  costingMethod: 'moving_average',
};
const normalizedNeg = normalizeProductCostState(negativeProduct, 'moving_average');
assert.equal(normalizedNeg.stockQty, -15, 'Negative stockQty MUST be preserved, never silently clamped to 0');
assert.equal(normalizedNeg.totalValueIrr, -30_000_000, 'Signed negative inventory value MUST be preserved');

const positiveProduct: Product = { ...negativeProduct, stock: 5, inventoryValueIrr: 10_000_000 };
const stepNeg = applyInventoryMovementStep(
  normalizeProductCostState(positiveProduct, 'moving_average'),
  {
    id: 'mv_neg_test',
    productId: positiveProduct.id,
    kind: 'sale',
    qty: 8,
    date: '1405/02/01',
    allowNegativeStock: true,
  }
);
assert.equal(stepNeg.nextState.stockQty, -3, 'Authorized issue beyond stock preserves -3 deficit');
assert.equal(stepNeg.nextState.totalValueIrr, -6_000_000, 'Authorized issue preserves signed negative value -6,000,000 IRR');

// ---------------------------------------------------------------------------
// 3. Statutory Tax/Labor Verification Metadata & Eidi/Severance Calculation
// ---------------------------------------------------------------------------
const params1405 = getStatutoryParamsForYear('1405');
assert.equal(params1405.verificationStatus, 'provisional_needs_confirmation');
assert.equal(params1405.requiresUserVerification, true);

const eidiNoCap = calculateEidiAndSeverance({
  monthlyBaseSalaryIrr: 150_000_000,
  workedDaysInYear: 365,
  fiscalYear: '1405',
});
assert.equal(eidiNoCap.daysInYear, 365);
assert.equal(eidiNoCap.eidiGrossIrr, 300_000_000);
assert.equal(eidiNoCap.severanceIrr, 150_000_000);
assert.equal(eidiNoCap.requiresAccountantConfirmation, true, 'Must flag accountant confirmation when official Eidi cap is not provided');

const eidiWithConfirmedCap = calculateEidiAndSeverance({
  monthlyBaseSalaryIrr: 150_000_000,
  workedDaysInYear: 183,
  fiscalYear: '1403',
  confirmedStatutoryEidiCeilingIrr: 215_000_000,
});
assert.equal(eidiWithConfirmedCap.daysInYear, 366, 'Leap year 1403 uses 366 days denominator');
assert.equal(eidiWithConfirmedCap.statutoryCeilingApplied, true);
assert.equal(eidiWithConfirmedCap.requiresAccountantConfirmation, false);

// ---------------------------------------------------------------------------
// 4. Zero Firebase Footprint Across Entire Runtime Codebase
// ---------------------------------------------------------------------------
const runtimeFiles = [
  'server.ts',
  'worker/index.js',
  'src/App.tsx',
  'src/context/AccountingContext.tsx',
  'src/context/WorkspaceExtensionsContext.tsx',
  'src/lib/dualCloudSync.ts',
  'src/lib/deviceAuth.ts',
  'src/hooks/useDualCloudSync.ts',
];
for (const file of runtimeFiles) {
  const content = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
  assert.ok(!content.includes("from 'firebase/"), `${file} must NOT import Firebase SDK`);
  assert.ok(!content.includes('firebase/firestore'), `${file} must NOT reference Firestore`);
}

// ---------------------------------------------------------------------------
// 5. Security PoCs Against Live Worker Fetch Handler (Revoked Device, Enrollment Code, Expired Token)
// ---------------------------------------------------------------------------
const origin = 'https://mehranbakhtarani-gif.github.io';
const secEnv = {
  SUPABASE_URL: 'https://pnzxxdaxvjfacztussxl.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service_role_test_key',
  SESSION_SIGNING_SECRET: 'super_secret_signing_key_32_bytes_min',
  DEVICE_ENROLLMENT_SECRET: 'HOLO-PAIR-2026',
};
const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/rpc/holoo_check_and_increment_rate_limit')) {
      return new Response(JSON.stringify({ allowed: true, attempts: 1, retryAfterSeconds: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('holoo_apex_trusted_devices')) {
      if (url.includes('dev_revoked_99')) {
        return new Response(JSON.stringify([{
          device_id: 'dev_revoked_99',
          device_label: 'مغازه',
          device_secret_hash: 'a'.repeat(64),
          status: 'revoked',
        }]), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  const ctx = { waitUntil: (_p: Promise<unknown>) => undefined };

  // PoC A: Brand-new device without valid enrollment code blocked when DEVICE_ENROLLMENT_SECRET is set
  const enrollBlocked = await worker.fetch(
    new Request('https://worker.example/api/supabase/auth/device/login', {
      method: 'POST',
      headers: { Origin: origin, 'X-Requested-With': 'HolooApex', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'atlasris_main',
        deviceLabel: 'احسان',
        deviceInstanceId: 'dev_brand_new_01',
        deviceSecret: crypto.randomBytes(32).toString('hex'),
        enrollmentCode: 'WRONG-CODE',
      }),
    }),
    secEnv,
    ctx
  );
  assert.equal(enrollBlocked.status, 403);
  assert.equal(((await enrollBlocked.json()) as { code?: string }).code, 'ENROLLMENT_CODE_REQUIRED');

  // PoC B: Revoked physical device blocked (403 DEVICE_REVOKED)
  const revokedBlocked = await worker.fetch(
    new Request('https://worker.example/api/supabase/auth/device/login', {
      method: 'POST',
      headers: { Origin: origin, 'X-Requested-With': 'HolooApex', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'atlasris_main',
        deviceLabel: 'مغازه',
        deviceInstanceId: 'dev_revoked_99',
        deviceSecret: crypto.randomBytes(32).toString('hex'),
      }),
    }),
    secEnv,
    ctx
  );
  assert.equal(revokedBlocked.status, 403);
  assert.equal(((await revokedBlocked.json()) as { code?: string }).code, 'DEVICE_REVOKED');

  // PoC C: Expired HMAC-signed token is rejected (401)
  const expiredPayload = Buffer.from(JSON.stringify({
    v: 2,
    sid: crypto.randomUUID(),
    wid: 'atlasris_main',
    label: 'مهران',
    did: 'dev_test_0001',
    role: 'admin',
    iat: Date.now() - 120_000,
    exp: Date.now() - 1_000,
  })).toString('base64url');
  const expiredSig = crypto
    .createHmac('sha256', secEnv.SESSION_SIGNING_SECRET)
    .update(`sbd2.${expiredPayload}`)
    .digest('base64url');
  const expiredResp = await worker.fetch(
    new Request('https://worker.example/api/supabase/accounting/changes', {
      method: 'GET',
      headers: { Origin: origin, Cookie: `holoo_sb_session=sbd2.${expiredPayload}.${expiredSig}` },
    }),
    secEnv,
    ctx
  );
  assert.equal(expiredResp.status, 401, 'Expired signed token MUST be rejected');
} finally {
  globalThis.fetch = originalFetch;
}

// ---------------------------------------------------------------------------
// 6. 3-Device Simultaneous Concurrency & Idempotency Guard
// ---------------------------------------------------------------------------
const seenOps = new Set<string>(['op_already_committed']);
const replayCheck = evaluateMultiDeviceSyncState({
  operationId: 'op_already_committed',
  seenOperationIds: seenOps,
  localRevision: 5,
  remoteRevision: 6,
  localDeviceId: 'dev_mehran',
  remoteDeviceId: 'dev_ehsan',
  localSummary: { voucherCount: 10, invoiceCount: 5, productCount: 20, payloadHash: 'hash_a' },
  remoteSummary: { voucherCount: 10, invoiceCount: 5, productCount: 20, payloadHash: 'hash_a' },
  policy: 'manual_review',
});
assert.equal(replayCheck.resolutionAction, 'idempotent_skip', 'Mid-commit retry with same operationId must deduplicate');

const conflictCheck = evaluateMultiDeviceSyncState({
  operationId: 'op_new_edit',
  seenOperationIds: seenOps,
  localRevision: 5,
  remoteRevision: 6,
  localDeviceId: 'dev_mehran',
  remoteDeviceId: 'dev_maghazeh',
  localSummary: { voucherCount: 11, invoiceCount: 5, productCount: 20, payloadHash: 'hash_mehran' },
  remoteSummary: { voucherCount: 11, invoiceCount: 6, productCount: 20, payloadHash: 'hash_maghazeh' },
  policy: 'manual_review',
});
assert.equal(conflictCheck.hasConflict, true);
assert.equal(conflictCheck.resolutionAction, 'halt_for_manual_merge', 'Concurrent divergence must halt instead of silently overwriting');

// ---------------------------------------------------------------------------
// 7. Backend Inventory/Invoice Validation (Issue #18), Revoked Session, Issue #16 IDB, Snapshot Restore & VouchersView UI Contracts
// ---------------------------------------------------------------------------
const validSessionId = crypto.randomUUID();
const validAdminPayload = Buffer.from(JSON.stringify({
  v: 2,
  sid: validSessionId,
  wid: 'atlasris_main',
  label: 'مهران',
  did: 'dev_mehran_01',
  role: 'admin',
  iat: Date.now() - 1_000,
  exp: Date.now() + 600_000,
})).toString('base64url');
const validAdminSig = crypto
  .createHmac('sha256', secEnv.SESSION_SIGNING_SECRET)
  .update(`sbd2.${validAdminPayload}`)
  .digest('base64url');
const validToken = `sbd2.${validAdminPayload}.${validAdminSig}`;
const validCookie = `holoo_sb_session=${validToken}`;
const validTokenHash = crypto.createHash('sha256').update(validToken).digest('hex');

const revokedSessionId = crypto.randomUUID();
const revokedAdminPayload = Buffer.from(JSON.stringify({
  v: 2,
  sid: revokedSessionId,
  wid: 'atlasris_main',
  label: 'مهران',
  did: 'dev_mehran_01',
  role: 'admin',
  iat: Date.now() - 1_000,
  exp: Date.now() + 600_000,
})).toString('base64url');
const revokedAdminSig = crypto
  .createHmac('sha256', secEnv.SESSION_SIGNING_SECRET)
  .update(`sbd2.${revokedAdminPayload}`)
  .digest('base64url');
const revokedCookie = `holoo_sb_session=sbd2.${revokedAdminPayload}.${revokedAdminSig}`;

try {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('holoo_apex_device_sessions')) {
      if (url.includes(revokedSessionId)) {
        return new Response(JSON.stringify([{
          session_id: revokedSessionId,
          token_hash: '0'.repeat(64),
          revoked_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 600_000).toISOString(),
        }]), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.includes(validSessionId)) {
        return new Response(JSON.stringify([{
          session_id: validSessionId,
          token_hash: validTokenHash,
          revoked_at: null,
          expires_at: new Date(Date.now() + 600_000).toISOString(),
        }]), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('holoo_apex_trusted_devices')) {
      return new Response(JSON.stringify([{ status: 'active' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  const revokedSessResp = await worker.fetch(
    new Request('https://worker.example/api/supabase/accounting/changes', {
      method: 'GET',
      headers: { Origin: origin, Cookie: revokedCookie },
    }),
    secEnv,
    { waitUntil: () => undefined }
  );
  assert.equal(revokedSessResp.status, 401, 'Revoked session row MUST be rejected (401)');

  const badProductResp = await worker.fetch(
    new Request('https://worker.example/api/supabase/accounting/transactions', {
      method: 'POST',
      headers: { Origin: origin, 'X-Requested-With': 'HolooApex', 'Content-Type': 'application/json', Cookie: validCookie },
      body: JSON.stringify({
        operationId: crypto.randomUUID(),
        mutations: [
          {
            collectionName: 'products',
            recordId: 'prod_bad_1',
            action: 'upsert',
            expectedVersion: 0,
            payload: { id: 'prod_bad_1', name: 'نخ', buyPrice: -100, sellPrice: 200, stock: 5 },
          },
        ],
      }),
    }),
    secEnv,
    { waitUntil: () => undefined }
  );
  assert.equal(badProductResp.status, 422, 'Negative product buyPrice MUST be rejected by Worker');
  assert.equal(((await badProductResp.json()) as { code?: string }).code, 'INVALID_INVENTORY_RECORD');

  const badInvoiceResp = await worker.fetch(
    new Request('https://worker.example/api/supabase/accounting/transactions', {
      method: 'POST',
      headers: { Origin: origin, 'X-Requested-With': 'HolooApex', 'Content-Type': 'application/json', Cookie: validCookie },
      body: JSON.stringify({
        operationId: crypto.randomUUID(),
        mutations: [
          {
            collectionName: 'invoices',
            recordId: 'inv_bad_1',
            action: 'upsert',
            expectedVersion: 0,
            payload: { id: 'inv_bad_1', invoiceType: 'sale', items: [], totalAmount: 0 },
          },
        ],
      }),
    }),
    secEnv,
    { waitUntil: () => undefined }
  );
  assert.equal(badInvoiceResp.status, 422, 'Empty-item invoice MUST be rejected by Worker');
  assert.equal(((await badInvoiceResp.json()) as { code?: string }).code, 'INVALID_INVOICE_RECORD');
} finally {
  globalThis.fetch = originalFetch;
}

// ---------------------------------------------------------------------------
// 8. Clean-DB Baseline Guard, 3-Device Offline Quotas, 10-Stock / 7+6=13 Oversell Quarantine, & Standalone PWA
// ---------------------------------------------------------------------------
// 8A. Clean-DB Policy: capturePreexistingLocalBaseline prevents preexisting demo/local rows from being pushed with expectedVersion=0
const initialSyncState = createInitialAccountingSyncState();
assert.equal(initialSyncState.baselineCaptured, false);
capturePreexistingLocalBaseline(initialSyncState, {
  accounts: [{ id: 'acc-pre-1' }],
  products: [{ id: 'prod-pre-1' }],
  vouchers: [],
});
assert.equal(initialSyncState.baselineCaptured, true);
assert.ok(initialSyncState.ignoredIds['accounts:acc-pre-1'], 'Pre-existing local account MUST enter ignoredIds on clean-DB enroll');
assert.ok(initialSyncState.ignoredIds['products:prod-pre-1'], 'Pre-existing local product MUST enter ignoredIds on clean-DB enroll');

// 8B. Independent per-device offline inventory quotas for 10 units across مهران, احسان, مغازه
const quotas = allocateDeviceInventoryQuotas({
  productId: 'p_yarn_10',
  productName: 'دوک نخ ۱۰ عددی',
  totalAvailableStock: 10,
  shares: [
    { deviceId: 'dev_mehran', deviceLabel: 'مهران' },
    { deviceId: 'dev_ehsan', deviceLabel: 'احسان' },
    { deviceId: 'dev_maghazeh', deviceLabel: 'مغازه' },
  ],
});
assert.equal(quotas.length, 3);
const totalAllocated = quotas.reduce((sum, item) => sum + item.allocatedQuotaQty, 0);
assert.equal(totalAllocated, 10, 'Per-device offline quota split across 3 devices must equal total available stock');
const mehranQuota = quotas.find((q) => q.deviceLabel === 'مهران')!;
assert.equal(
  checkOfflineQuotaAvailability({
    productId: 'p_yarn_10',
    productName: 'دوک نخ ۱۰ عددی',
    deviceId: 'dev_mehran',
    deviceLabel: 'مهران',
    requestedQty: 7,
    deviceQuotaQty: mehranQuota.allocatedQuotaQty,
    deviceAlreadySoldOfflineQty: 0,
    allowNegativeStock: false,
  }).allowed,
  false,
  'Offline quota guard MUST stop مهران from selling 7 offline when quota is <= 4'
);
assert.equal(
  checkOfflineQuotaAvailability({
    productId: 'p_yarn_10',
    productName: 'دوک نخ ۱۰ عددی',
    deviceId: 'dev_mehran',
    deviceLabel: 'مهران',
    requestedQty: 7,
    deviceQuotaQty: mehranQuota.allocatedQuotaQty,
    deviceAlreadySoldOfflineQty: 0,
    allowNegativeStock: false,
  }).code,
  'OFFLINE_DEVICE_QUOTA_EXCEEDED'
);

// 8C. Concurrent offline oversell quarantine: Initial stock=10, مهران sells 7 offline + احسان sells 6 offline = 13 > 10
const baselineProducts = [{ id: 'p_yarn_10', name: 'دوک نخ ۱۰ عددی', stock: 10, unit: 'عدد' }];
const baselineInvoices: Array<Record<string, unknown>> = [];
const localProducts = [{ id: 'p_yarn_10', name: 'دوک نخ ۱۰ عددی', stock: 3, unit: 'عدد' }];
const localInvoices = [{
  id: 'inv_m_1',
  invoiceNumber: 'M-101',
  invoiceType: 'sale',
  date: '1405/03/01',
  partyName: 'مشتری مهران',
  items: [{ productId: 'p_yarn_10', productName: 'دوک نخ ۱۰ عددی', quantity: 7 }],
}];
const remoteProducts = [{ id: 'p_yarn_10', name: 'دوک نخ ۱۰ عددی', stock: 4, unit: 'عدد' }];
const remoteInvoices = [{
  id: 'inv_e_1',
  invoiceNumber: 'E-201',
  invoiceType: 'sale',
  date: '1405/03/01',
  partyName: 'مشتری احسان',
  items: [{ productId: 'p_yarn_10', productName: 'دوک نخ ۱۰ عددی', quantity: 6 }],
}];
const oversellReport = detectMultiDeviceInventoryOversell({
  baselineProducts,
  baselineInvoices,
  localProducts,
  remoteProducts,
  localInvoices,
  remoteInvoices,
});
assert.equal(oversellReport.hasOversellConflict, true);
assert.equal(oversellReport.conflicts.length, 1, '10 stock - 7 offline - 6 offline = -3 must flag exactly 1 oversell conflict');
assert.equal(oversellReport.conflicts[0].code, 'INVENTORY_OVERSELL_CONFLICT');
assert.equal(oversellReport.conflicts[0].localSoldQty, 7);
assert.equal(oversellReport.conflicts[0].remoteSoldQty, 6);
assert.equal(oversellReport.conflicts[0].combinedSoldQty, 13);
assert.equal(oversellReport.conflicts[0].resultingCombinedStock, -3);
assert.equal(oversellReport.conflicts[0].shortageQty, 3);
assert.equal(oversellReport.conflicts[0].finalizationBlocked, true);

const baselineSnap = JSON.stringify({ products: baselineProducts, invoices: baselineInvoices });
const localMehranSnap = JSON.stringify({ products: localProducts, invoices: localInvoices });
const remoteEhsanSnap = JSON.stringify({ products: remoteProducts, invoices: remoteInvoices });
const conflictSummary = analyzeAccountingSnapshotConflict(localMehranSnap, remoteEhsanSnap, { baselineSnapshotJson: baselineSnap });
assert.equal(conflictSummary.hasConflicts, true, 'Conflict resolver MUST flag concurrent offline oversell even when invoice IDs do not collide');
assert.equal(conflictSummary.oversellConflicts?.length, 1);

const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
assert.ok(!serverSrc.includes('SUPABASE_TOKEN_SECRET'), 'server.ts must not reference undeclared SUPABASE_TOKEN_SECRET');
assert.ok(serverSrc.includes('SESSION_SECRET_MISSING'), 'server.ts must fail closed with SESSION_SECRET_MISSING');
assert.ok(serverSrc.includes('validateAccountingRecordPayload'), 'server.ts must enforce Issue #18 record validation');

const opDbSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/operationalDb.ts'), 'utf8');
const extCtxSrc = fs.readFileSync(path.join(process.cwd(), 'src/context/WorkspaceExtensionsContext.tsx'), 'utf8');
assert.ok(opDbSrc.includes('saveWorkspaceExtensionsIdb') && opDbSrc.includes('loadWorkspaceExtensionsIdb'), 'Issue #16 IDB helpers required');
assert.ok(extCtxSrc.includes('saveWorkspaceExtensionsIdb') && extCtxSrc.includes('loadWorkspaceExtensionsIdb'), 'WorkspaceExtensionsContext must persist & hydrate via IndexedDB');

const accCtxSrc = fs.readFileSync(path.join(process.cwd(), 'src/context/AccountingContext.tsx'), 'utf8');
assert.ok(accCtxSrc.includes('snapshot_payload') && accCtxSrc.includes('collection_name'), 'importBackupJson must support Cloud Snapshot JSON format');
assert.ok(accCtxSrc.includes('assertAnyPermission'), 'AccountingContext mutating paths must enforce RBAC guards');

const vouchersViewSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/VouchersView.tsx'), 'utf8');
assert.ok(vouchersViewSrc.includes('vouchers-bulk-action-toolbar'), 'VouchersView must render Bulk Action toolbar');
assert.ok(vouchersViewSrc.includes('selectAllCheckboxRef') && vouchersViewSrc.includes('.indeterminate = someVisibleSelected'), 'Select-All checkbox must handle indeterminate state');
assert.ok(vouchersViewSrc.includes('bulk-delete-vouchers-title') && vouchersViewSrc.includes('تأیید حذف گروهی اسناد حسابداری'), 'Bulk Delete confirmation dialog must state selected count');
assert.ok(vouchersViewSrc.includes('motion.tr') && vouchersViewSrc.includes('voucherFilterAnimKey'), 'VouchersView table rows must animate smoothly with framer-motion on load & filter');

const viteCfgSrc = fs.readFileSync(path.join(process.cwd(), 'vite.config.ts'), 'utf8');
assert.ok(viteCfgSrc.includes('woff2'), 'VitePWA workbox must precache offline bundled Vazirmatn woff2 fonts');

const pkgLockSrc = fs.readFileSync(path.join(process.cwd(), 'package-lock.json'), 'utf8');
assert.ok(!pkgLockSrc.includes('"node_modules/firebase"'), 'package-lock.json must contain zero Firebase dependencies');

const ciYmlSrc = fs.readFileSync(path.join(process.cwd(), '.github/workflows/ci.yml'), 'utf8');
assert.ok(ciYmlSrc.includes('npm ci'), 'CI workflow must use deterministic npm ci');

const appearanceSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AppearanceStudioPopover.tsx'), 'utf8');
assert.ok(
  appearanceSrc.includes('backdropBlurPx') &&
    appearanceSrc.includes('--apex-backdrop-blur') &&
    appearanceSrc.includes('apex_appearance_studio_v1'),
  'AppearanceStudioPopover must persist backdropBlurPx in localStorage and apply --apex-backdrop-blur'
);
const indexCssSrc = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf8');
assert.ok(
  indexCssSrc.includes('var(--apex-backdrop-blur') && indexCssSrc.includes('.apex-currency-unit'),
  'index.css must wire --apex-backdrop-blur across glass surfaces and define .apex-currency-unit'
);
const appTsxSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
assert.ok(
  appTsxSrc.includes('holoo_zen_table_mode_v1') &&
    appTsxSrc.includes('scroll-pt-4') &&
    appTsxSrc.includes('hasBelowBar'),
  'App.tsx must persist zenTableMode, polish scroll-pt-4, and coordinate top-bar dividers'
);
const breadcrumbSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SmartBreadcrumbBar.tsx'), 'utf8');
assert.ok(
  breadcrumbSrc.includes('TableDensityToggle') && breadcrumbSrc.includes('onToggleZenTableMode'),
  'SmartBreadcrumbBar must surface global TableDensityToggle and Zen full-width mode toggle'
);
assert.ok(
  vouchersViewSrc.includes('vouchers-bulk-action-toolbar') &&
    vouchersViewSrc.includes('activeSelectableVouchers') &&
    vouchersViewSrc.includes('selectedVouchersBulkSummary.draftIds.length === 0') &&
    vouchersViewSrc.includes('cartableSelectAllCheckboxRef'),
  'VouchersView bulk toolbar must stay synced with active visible pool and disable Delete when no drafts are selected'
);
assert.ok(
  accCtxSrc.includes('usedInCheque') &&
    accCtxSrc.includes('usedInSubcontract') &&
    accCtxSrc.includes('usedInAsset') &&
    accCtxSrc.includes('accumulatedDepreciation > 0'),
  'AccountingContext deletion paths must enforce cross-collection referential integrity'
);
assert.ok(
  vouchersViewSrc.includes('sticky top-0') && vouchersViewSrc.includes('formatMoneyParts'),
  'VouchersView must use sticky detail headers and quiet split currency suffixes'
);

console.log('PASS  Full Accounting Remediation Verification Suite (Calendar, Inventory, Statutory, Zero-Firebase, Security PoCs, 3-Device Concurrency & Oversell Quarantine, Issues #16-#20, VouchersView & UI Polish)');
