import assert from 'node:assert/strict';
import fs from 'node:fs';

const server = fs.readFileSync('server.ts', 'utf8');
const worker = fs.readFileSync('worker/index.js', 'utf8');
const clientSync = fs.readFileSync('src/lib/dualCloudSync.ts', 'utf8');
const migration = fs.readFileSync(
  'supabase/migrations/202611300001_accounting_records_and_voucher_counters.sql',
  'utf8'
);
const idempotencyMigration = fs.readFileSync(
  'supabase/migrations/202611300002_accounting_operation_idempotency.sql',
  'utf8'
);
const mutationMigration = fs.readFileSync(
  'supabase/migrations/202611300003_idempotent_accounting_record_mutations.sql',
  'utf8'
);
const batchMigration = fs.readFileSync(
  'supabase/migrations/202611300004_atomic_accounting_business_batches.sql',
  'utf8'
);
const changeFeedMigration = fs.readFileSync(
  'supabase/migrations/202611300005_durable_accounting_change_feed.sql',
  'utf8'
);
const hardeningMigration = fs.readFileSync(
  'supabase/migrations/202611300012_hardening_rls_fk_indexes_and_integer_balance.sql',
  'utf8'
);

const requiredServerContracts = [
  "app.get('/api/supabase/accounting/migration/inventory'",
  "app.get('/api/supabase/accounting/records/:collection'",
  "method: 'HEAD'",
  "Prefer: 'count=exact'",
  'includesSoftDeleted: true',
  'readOnly: true',
  "query.set('or',",
  'nextCursor: last?.updated_at',
  'hasMore,',
  "app.get('/api/supabase/accounting/changes'",
  "app.get('/api/supabase/auth/me'",
  'holoo_apex_change_counters?',
  "select: 'last_event_id,updated_at'",
  'backupCount: 0',
  "holoo_apex_change_events?",
  "event_id: `gt.${afterEventId}`",
  "order: 'event_id.asc'",
  "app.get('/api/supabase/accounting/records/:collection/:recordId'",
  "app.put('/api/supabase/accounting/records/:collection/:recordId'",
  "app.delete('/api/supabase/accounting/records/:collection/:recordId'",
  "app.post('/api/supabase/accounting/vouchers/reserve-number'",
  "app.post('/api/supabase/accounting/transactions'",
  'rpc/holoo_apply_accounting_batch',
  "'/api/supabase/accounting/transactions'",
  "actor.authSource !== 'supabase_device'",
  "actor.workspaceId",
  "actor.deviceId",
  "VERSION_CONFLICT",
  'p_expected_version: expectedVersion',
  "rpc/holoo_reserve_voucher_number",
  "/^[0-9]{2,8}$/",
];

for (const contract of requiredServerContracts) {
  assert.ok(server.includes(contract), `Missing server accounting contract: ${contract}`);
}

for (const contract of [
  'create table if not exists public.holoo_apex_records',
  'create table if not exists public.holoo_apex_voucher_counters',
  'create or replace function public.holoo_reserve_voucher_number',
  'enable row level security',
  'revoke all on table public.holoo_apex_records from anon, authenticated',
  'grant all on table public.holoo_apex_records to service_role',
  'revoke all on function public.holoo_reserve_voucher_number',
]) {
  assert.ok(migration.includes(contract), `Missing SQL accounting contract: ${contract}`);
}

for (const contract of [
  'create table if not exists public.holoo_apex_operation_ledger',
  'primary key (workspace_id, operation_id)',
  'request_hash',
  'for update',
  'v_existing.result is not null',
  'grant execute on function public.holoo_reserve_voucher_number(text, text, bigint, text, uuid, text)',
]) {
  assert.ok(idempotencyMigration.includes(contract), `Missing idempotency contract: ${contract}`);
}

for (const contract of [
  'create or replace function public.holoo_apply_accounting_record_mutation',
  'accounting_record_upsert',
  'accounting_record_delete',
  'for update',
  'v_existing.result is not null',
  'record_version = p_expected_version',
  'grant execute on function public.holoo_apply_accounting_record_mutation',
]) {
  assert.ok(mutationMigration.includes(contract), `Missing record mutation contract: ${contract}`);
}

for (const contract of [
  'create or replace function public.holoo_apply_accounting_batch',
  "'accounting_business_batch'",
  'jsonb_array_length(p_mutations) > 100',
  'for update',
  'v_existing.result is not null',
  'Duplicate record in accounting batch',
  'record_version = v_expected_version',
  'grant execute on function public.holoo_apply_accounting_batch',
]) {
  assert.ok(batchMigration.includes(contract), `Missing atomic batch contract: ${contract}`);
}

for (const contract of [
  'create table if not exists public.holoo_apex_change_counters',
  'create table if not exists public.holoo_apex_change_events',
  'primary key (workspace_id, event_id)',
  'last_event_id = public.holoo_apex_change_counters.last_event_id + 1',
  'create or replace function public.holoo_capture_accounting_record_change',
  'after insert or update on public.holoo_apex_records',
  'trg_holoo_apex_capture_accounting_record_change',
  'revoke all on table public.holoo_apex_change_events from public, anon, authenticated',
  'grant all on table public.holoo_apex_change_events to service_role',
]) {
  assert.ok(changeFeedMigration.includes(contract), `Missing durable change-feed contract: ${contract}`);
}

for (const contract of [
  'export async function applySupabaseAccountingTransaction',
  'export async function fetchSupabaseAccountingRecordPage',
  'export async function fetchSupabaseAccountingChanges',
  'export async function applySupabaseAccountingTransaction',
  '/api/supabase/accounting/changes?',
  'SupabaseAccountingChangePage',
  'export async function fetchSupabaseAccountingMigrationInventory',
  '/api/supabase/accounting/migration/inventory',
  'afterRecordId',
  'nextCursor: SupabaseAccountingRecordCursor | null',
  'operationId: string',
  'params.mutations.length > 1000',
  "credentials: 'include'",
  "buildSupabaseApiUrl(apiBase, '/api/supabase/accounting/transactions')",
  'unchanged if the network outcome is ambiguous.',
]) {
  assert.ok(clientSync.includes(contract), `Missing client accounting transaction contract: ${contract}`);
}

for (const contract of [
  'async function accountingRoutes',
  'holoo_apply_accounting_batch',
  'rpc/holoo_reserve_voucher_number',
  'p_operation_id:op,p_request_hash:hash',
  'api/supabase/accounting/transactions',
  'api/supabase/accounting/migration/inventory',
  'api/supabase/accounting/changes',
  'const m=path.match',
  'authSource:"supabase_device"',
]) {
  assert.ok(worker.includes(contract), `Missing Cloudflare Worker accounting contract: ${contract}`);
}

const normalizedSyncHook = fs.readFileSync('src/hooks/useDualCloudSync.ts', 'utf8');
for (const contract of [
  'createInitialAccountingSyncState',
  'capturePreexistingLocalBaseline',
  'baselineCaptured',
  'ignoredIds',
  'getOrCreateAccountingSyncState',
  'pullNormalizedAccountingChanges',
  'pushNormalizedAccountingChanges',
  'state.pending = {',
  'mutations.slice(0, 1000)',
  'expectedVersion: known?.version ?? 0',
  'fetchSupabaseAccountingChanges',
  'applySupabaseAccountingTransaction',
  'saveAccountingSyncState',
  'if (existing && !known)',
  'رکورد محلیِ همگام‌نشده حذف نشد.',
]) {
  assert.ok(normalizedSyncHook.includes(contract), `Missing normalized sync contract: ${contract}`);
}

for (const contract of [
  'v_debit <> trunc(v_debit) or v_credit <> trunc(v_credit)',
  'jsonb_array_length(p_mutations) > 1000',
  'idx_holoo_apex_device_sessions_trusted_fk',
  'holoo_deny_client_',
]) {
  assert.ok(hardeningMigration.includes(contract), `Missing migration 0012 hardening contract: ${contract}`);
}

console.log('Supabase accounting API contract checks passed.');
