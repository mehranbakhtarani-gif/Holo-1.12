import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const sql = fs.readFileSync(
  path.join(root, 'supabase/migrations/202611300001_accounting_records_and_voucher_counters.sql'),
  'utf8'
);
const accounting = fs.readFileSync(path.join(root, 'src/context/AccountingContext.tsx'), 'utf8');
const operationalDb = fs.readFileSync(path.join(root, 'src/lib/operationalDb.ts'), 'utf8');

assert.ok(sql.includes('create table if not exists public.holoo_apex_records'), 'Normalized accounting record table is required');
assert.ok(sql.includes('record_version bigint not null default 1'), 'Remote records must support optimistic concurrency versions');
assert.ok(sql.includes('deleted_at timestamptz'), 'Deletes must be represented as tombstones');
assert.ok(sql.includes('idx_holoo_apex_records_voucher_sequence'), 'Voucher sequence must have a unique database constraint');
assert.ok(sql.includes('create table if not exists public.holoo_apex_voucher_counters'), 'Voucher counters must be workspace/fiscal-year scoped');
assert.ok(sql.includes('create or replace function public.holoo_reserve_voucher_number'), 'Atomic voucher reservation RPC is required');
assert.ok(sql.includes('on conflict (workspace_id, fiscal_year)'), 'Voucher reservations must serialize concurrent upserts');
assert.ok(sql.includes('revoke all on table public.holoo_apex_records from anon, authenticated'), 'Browser roles must not access accounting records directly');
assert.ok(sql.includes('grant all on table public.holoo_apex_records to service_role'), 'Trusted server role must access accounting records');
assert.ok(sql.includes('revoke all on function public.holoo_reserve_voucher_number'), 'Voucher RPC must not be executable by public roles');
assert.ok(!accounting.includes('onAuthStateChanged('), 'Firebase auth listener must be disabled during the Supabase-only cutover');
assert.ok(!accounting.includes('getAuth(') && !accounting.includes('signInWith'), 'Local-first startup must not include any Firebase authentication calls');
assert.ok(!accounting.includes('runTransaction(db'), 'Firestore transactions must be removed from the accounting context');
assert.ok(!accounting.includes("from 'firebase/firestore'") && !accounting.includes("from 'firebase/auth'"), 'Accounting context must not import Firebase SDK modules');
for (const operation of ['setDoc(', 'updateDoc(', 'deleteDoc(', 'onSnapshot(', 'writeBatch(', 'getDocs(', 'getDoc(']) {
  assert.ok(!accounting.includes(operation), `Accounting context must not issue ${operation} Firestore operations`);
}
assert.ok(operationalDb.includes("'syncOutbox'") && operationalDb.includes("'syncInbox'"), 'Existing offline outbox/inbox stores must be preserved');

console.log('PASS  Supabase accounting schema contract and Firebase auth cutover guards');
