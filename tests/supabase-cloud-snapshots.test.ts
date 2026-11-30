import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/202611300009_workspace_snapshots.sql'), 'utf8');
const worker = fs.readFileSync(path.join(root, 'worker/index.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
const client = fs.readFileSync(path.join(root, 'src/lib/supabaseSnapshots.ts'), 'utf8');
const settings = fs.readFileSync(path.join(root, 'src/components/SettingsView.tsx'), 'utf8');

assert.ok(migration.includes('holoo_apex_workspace_snapshots'), 'Dedicated cloud snapshot archive table is required');
assert.ok(migration.includes('pg_advisory_xact_lock'), 'Snapshot retention must serialize concurrent creates');
assert.ok(migration.includes('offset 3'), 'Only the newest three snapshots must be retained');
assert.ok(migration.includes('enable row level security'), 'Snapshot archive must enable RLS');
assert.ok(migration.includes('revoke all on table public.holoo_apex_workspace_snapshots from public, anon, authenticated'), 'Browser roles must not access snapshot payloads directly');
assert.ok(migration.includes('grant all on table public.holoo_apex_workspace_snapshots to service_role'), 'Trusted server role must access snapshots');

assert.ok(worker.includes('async function snapshotRoutes'), 'Worker must implement snapshot routes');
assert.ok(worker.includes('holoo_apex_records?'), 'Snapshots must be built from normalized Supabase records, not local cache');
assert.ok(worker.includes('rpc/holoo_create_workspace_snapshot'), 'Snapshot creation must use the retention RPC');
assert.ok(worker.includes('snapshotSizeBytes'), 'Worker must return snapshot size metadata');
assert.ok(server.includes("app.post('/api/supabase/snapshots'"), 'Express must expose snapshot creation');
assert.ok(server.includes("app.get('/api/supabase/snapshots/:snapshotId'"), 'Express must expose snapshot download');
assert.ok(client.includes('/api/supabase/snapshots'), 'Client must use the dedicated snapshot API');
assert.ok(settings.includes('آرشیو Snapshot ابری') && settings.includes('بازیابی مستقیم Snapshot'), 'Settings must disclose current archive and restore capabilities');

console.log('PASS  Supabase cloud snapshot schema, API, and Settings contract');
