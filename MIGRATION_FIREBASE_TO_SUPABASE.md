# Firebase to Supabase Cutover

## Current status — 2026-11-30

The Firebase-to-Supabase migration was merged through PR #22. The follow-up Supabase device-presence implementation was merged through PR #23, and the manual cloud Snapshot archive through PR #24.

- Merge commit: `46a471492dc784cdf13bdc8d4a87aa10292c2d64`
- PR: https://github.com/mehranbakhtarani-gif/Holo-11.29-/pull/22
- CI and GitHub Pages deployment for the migration commit: passed.
- Device-presence PR #23 merge commit: `3285b688f04b6686dbf241344561f898238fe63a`.
- CI and GitHub Pages deployment for PR #23 merge: passed.
- Snapshot archive PR #24 merge commit: `3e75c50747391dc074f54a849d036aa4ec45036c`.
- Unique physical-device identity PR #25 merge commit: `380d895d28e819ca0b08aecf52fcafbb4905b686`.
- CI and GitHub Pages deployment for PR #25 merge: passed.
- Migration source branch: `migration/remove-firebase-supabase`.
- Firebase data was **not** exported, imported, compared, or copied into Supabase.
- The Firebase project and its resources have **not** been deleted.

## Approved data and login decisions

The user selected a zero-data cutover. Supabase starts with a new normalized accounting store; no existing Firebase or legacy local records are to be imported.

The device-entry screen offers three labels: `مهران`, `احسان`, and `مغازه`. All three are administrators with equal permissions. Daily login on already-enrolled physical devices remains one-tap without a daily password prompt by verifying a per-device 256-bit cryptographic secret (`holoo_trusted_device_secret_v1:*`) SHA-256 hashed in `holoo_apex_trusted_devices`, while enrolling a brand-new physical device requires `DEVICE_ENROLLMENT_SECRET` (failing closed with `503`/`403` if missing or invalid). Device login issues an HMAC-SHA256 signed `sbd2.<payload>.<sig>` HttpOnly cookie tied to a revocable server session row in `holoo_apex_device_sessions` checked alongside `holoo_apex_trusted_devices.status = 'active'` on every authenticated API request, with database-backed rate limiting in `holoo_apex_auth_rate_limits`.

At the first successful Supabase device login (and before any normalized push), `capturePreexistingLocalBaseline` explicitly quarantines all pre-existing local record IDs into `ignoredIds` (`baselineCaptured = true`). They are never uploaded. Only eligible records created after that baseline are sent to normalized Supabase sync. Local IndexedDB remains the offline/local source of truth.

## Supabase target and schema

- Project: `Billion`
- Project ref: `pnzxxdaxvjfacztussxl`
- Region: `eu-west-1`
- Workspace: `atlasris_main`

Migrations 001–009 are applied in the live project; remediation migrations `0010`–`0012` are committed on `fix/full-accounting-remediation` and pending live execution. The full schema includes:

- `holoo_apex_records`
- `holoo_apex_voucher_counters`
- `holoo_apex_operation_ledger`
- `holoo_apex_change_counters`
- `holoo_apex_change_events`
- `holoo_apex_workspace_extensions`
- `holoo_apex_device_presence`
- `holoo_apex_workspace_snapshots`
- `holoo_tenant_memberships` (Migration 0010)
- `holoo_apex_trusted_devices`, `holoo_apex_device_sessions`, `holoo_apex_auth_rate_limits`, `holoo_apex_fiscal_periods` (Migrations 0011–0012)

The server-side batch API supports idempotent atomic mutations, optimistic record versions, soft deletes, and durable change-feed events. Voucher number reservation is performed through an idempotent server endpoint. Workspace extension settings use optimistic concurrency.

The app maps 16 accounting collections: accounts, parties, products, vouchers, invoices, cheques, employees, assets, costCenters, currencies, exchangeRates, importDossiers, salesOrders, subcontractJobs, rbacOperators, and auditLogs.

The older `holoo_apex_workspaces` and `holoo_apex_audit_log` objects are legacy tables. They were not dropped and their existing rows were not migrated into the normalized store. Do not delete or rewrite them without a separate review.

## Application migration state

- Firebase Auth and Firestore SDK imports/runtime code have been removed from the active application.
- Firebase sign-in and Firebase cloud-backup UI have been removed.
- Firebase dependencies are absent from `package.json`, `package-lock.json`, and `bun.lock` (CI and Pages workflows use deterministic `npm ci`).
- The old `src/lib/firebase.ts` module and Firebase configuration file are absent from the merged tree.
- Normalized Supabase sync uses the batch mutation API and durable change feed. Existing local IDs are excluded from the initial upload baseline.
- Un-synced local records are protected from remote delete events; conflicting events stop sync rather than silently deleting local data.
- Workspace extension settings are stored in Supabase with revision checks.
- The old whole-workspace cloud Snapshot backup/restore flow is disabled. Local IndexedDB snapshots and JSON export/import remain available. The Supabase auto option schedules record synchronization; it is not a cloud Snapshot backup. The Settings UI now labels it accordingly.
- Cloud device presence now uses the dedicated `holoo_apex_device_presence` table and session-scoped Worker/Express endpoints. Each browser/device uses its stable local device ID separately from the selected operator label, so two physical devices using the same operator can appear independently. Visible devices publish a heartbeat every 25 seconds; records older than 90 seconds are excluded. The feature reports online state and the currently edited record as advisory UI information; it is not a transactional lock or authorization control. Existing sessions created before the unique-ID update should sign out and sign in once to register their device ID. Local/P2P presence remains available.
- Manual cloud Snapshot archive now uses `holoo_apex_workspace_snapshots`. Snapshot contents are generated server-side from normalized `holoo_apex_records` plus workspace extensions only; local IndexedDB and Firebase-derived data are excluded. The API supports create/list/download/delete, retains the newest three snapshots per workspace, and caps each archive at 8 MiB. Settings UI exposes these actions. Restore into the active accounting store is not implemented yet.

## Deployment and verification caveats

- The merge commit passed CI and the GitHub Pages deployment workflow.
- Contract tests and build checks passed on the migration branch before merge.
- Live HTTP smoke tests against the Cloudflare Worker could not be completed from the execution environment because outbound requests to the Worker hostname were blocked.
- Cloudflare Worker `holoo-apex-api` was updated from the merged `main` source on 2026-11-30 after PR #25. Latest deployment ID: `3a42ec6b-57e8-45a6-8b5b-9a93a9fda0a5`; version ID: `d83aea73-5ac2-4482-b9d1-d131acf8a531`; rollout: 100%. The existing `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` bindings were verified preserved. CI and GitHub Pages deployment for main SHA `380d895d28e819ca0b08aecf52fcafbb4905b686` passed. Presence and Snapshot tables were applied to Billion and verified empty with RLS enabled, no `anon`/`authenticated` SELECT privilege, and service_role-only access. The Snapshot retention RPC was exercised with a temporary test row and left the archive empty. A live HTTP smoke test remains outstanding because outbound requests to the Worker hostname are blocked from the execution environment.
- The app uses the local IndexedDB source while offline; cross-device sync requires the Worker API and Supabase to be reachable. Remote changes are read from the durable change feed by a visible-tab poll every 45 seconds and on window focus; this is not a Supabase Realtime push subscription.
- No separate Firebase Storage, Firebase Cloud Messaging, or Firebase Cloud Functions integration was identified in the legacy Firebase bootstrap module. Do not add replacement services for unused Firebase products without evidence of an application requirement.

## Remaining operational cleanup

1. Apply pending SQL migrations `0010`–`0012` to the live Supabase PostgreSQL database, set `DEVICE_ENROLLMENT_SECRET` and `SESSION_SIGNING_SECRET` on the Express server and Cloudflare Worker, and redeploy Cloudflare Worker `holoo-apex-api` from the hardened branch source.
2. Exercise device enrollment/login, session revocation, presence heartbeat/read/expiry, Snapshot create/list/download/delete, workspace extension read/write, voucher reservation, server-side invoice/inventory/integer-Rial validation, accounting mutation, and change-feed read against the live service.
3. Implement and test restore from a cloud Snapshot into the normalized accounting store. Current UI explicitly supports only create, list, download, and delete.
4. Complete an application-level multi-device test for all 16 collections, including create, read, update, soft delete, offline queue/retry, duplicate replay, and conflict preservation. CI contract tests alone do not prove every live path.
5. After runtime verification, complete the user-authorized Firebase project cleanup. No Firebase data is to be migrated. The Firebase project has not yet been deleted; confirm the exact project in its console before removing Auth users, Firestore data, Storage objects if any, and project resources.
6. The separate Supabase project `Holoo pro` (`qsdlthvnfmjbodtdkbqc`) has not been deleted. The available Supabase project tools do not expose a delete-project action; if still desired, delete it manually in the Supabase Dashboard after confirming it is the correct project.

## Safety constraints

- Never copy Firebase records into Supabase.
- Never delete the Firebase project or its data until the live Supabase cutover has been verified.
- Never drop legacy Supabase tables as a shortcut to finishing the migration.
- Do not claim production Worker deployment or live runtime tests succeeded unless independently verified.
