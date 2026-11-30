# Supabase Normalized Accounting Store

## Approved data policy

This project is using a **zero-data cutover**. No Firebase export is required or wanted. No Firebase business data, customer records, documents, or historical balances are to be copied into Supabase. The normalized accounting tables start empty.

At the first Supabase device login on a browser, the app records the IDs already present in that browser's local workspace as an ignored baseline. Those records are not uploaded. Records created after the baseline are synchronized through the normalized record API. This is deliberate: it prevents old Firebase-derived or cached local data from being imported by accident.

## Target project and live migrations

- Project: `Billion`
- Project ref: `pnzxxdaxvjfacztussxl`
- Region: `eu-west-1`
- Workspace ID: `atlasris_main`

Applied migrations:

- `202611300001_accounting_records_and_voucher_counters.sql`
- `202611300002_accounting_operation_idempotency.sql`
- `202611300003_idempotent_accounting_record_mutations.sql`
- `202611300004_atomic_accounting_business_batches.sql`
- `202611300005_durable_accounting_change_feed.sql`

Core tables:

| Table | Purpose |
|---|---|
| `holoo_apex_records` | Normalized per-collection accounting records, record versions, and soft-delete tombstones |
| `holoo_apex_voucher_counters` | Atomic voucher numbering scoped by workspace and fiscal year |
| `holoo_apex_operation_ledger` | Idempotency ledger for atomic record batches |
| `holoo_apex_change_counters` | Transactional per-workspace change-feed watermark |
| `holoo_apex_change_events` | Durable append-only record-change events |

The normalized tables are intended to contain no imported historical data. Legacy tables `holoo_apex_workspaces` and `holoo_apex_audit_log` remain untouched; their rows are not part of this new record store.

## Record-write contract

- The browser calls the trusted server; it does not receive direct `anon` or `authenticated` write grants on accounting tables.
- `holoo_apply_accounting_batch` applies 1–100 mutations in one PostgreSQL transaction.
- Each mutation uses an expected record version (compare-and-swap). A stale version is rejected; the client must not silently overwrite the remote record.
- Voucher mutations carry fiscal year and sequence number so the database can enforce unique numbering.
- The operation ledger makes retries idempotent. The browser persists a pending batch and reuses its operation ID after an ambiguous network result.
- Record inserts/updates create change-feed events in the same transaction as the record write.
- The per-workspace change counter row is locked and incremented transactionally, so event IDs form a commit-ordered cursor for that workspace.
- Soft deletes emit tombstones; the change feed does not require scanning `updated_at` pages to discover deletions.

## Client sync behavior

`useDualCloudSync` now uses the normalized record API and the durable change feed:

1. On first login, the current local record IDs are captured as ignored IDs. No pre-existing local/Firebase-derived records are uploaded.
2. Remote change events are fetched from the persisted per-workspace event cursor and merged into the local workspace.
3. Local records created after the baseline are inserted; later edits use the last known record version; deletions of records already synchronized become soft-delete mutations.
4. Mutations are sent in batches of at most 100 and each pending batch is persisted with its operation ID before the request.
5. Conflicting local/remote edits stop the sync and preserve the local copy for review.
6. Legacy whole-workspace JSON snapshot push/pull and backup-list behavior is disabled in the active client flow.

## Explicit exclusions

- No Firebase export, comparison, import, or historical data migration.
- No automated mapping of old Firebase IDs or balances.
- No automatic copy of existing local IndexedDB records into the new database.
- No deletion of Firebase Auth users, Firestore data, Storage objects, or the Firebase project until the complete application cutover has passed validation.
- No dropping of the legacy Supabase workspace/audit tables as part of this phase.

## Validation still required

- End-to-end create/read/update/soft-delete tests for all 16 allow-listed collections.
- Voucher-number concurrency tests against the live PostgreSQL function.
- Offline queue/retry and lost-ack idempotency tests.
- Multi-device event-feed replay and cursor-resume tests.
- Local/remote conflict tests that prove no silent overwrite.
- A final repository-wide Firebase reference scan, TypeScript check, full test suite, and production build.

The old Firebase export/preflight analyzer is historical code only. The Settings export workflow has been removed and must not be reintroduced.
