import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/202611300008_workspace_device_presence.sql'), 'utf8');
const worker = fs.readFileSync(path.join(root, 'worker/index.js'), 'utf8');
const client = fs.readFileSync(path.join(root, 'src/lib/supabasePresence.ts'), 'utf8');
const context = fs.readFileSync(path.join(root, 'src/context/WorkspaceExtensionsContext.tsx'), 'utf8');
const expressServer = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');

assert.ok(migration.includes('create table if not exists public.holoo_apex_device_presence'), 'Dedicated presence table is required');
assert.ok(migration.includes('primary key (workspace_id, device_id)'), 'Presence rows must be unique per workspace/device');
assert.ok(migration.includes('heartbeat_at timestamptz'), 'Presence must expire based on heartbeat');
assert.ok(migration.includes('enable row level security'), 'Presence table must enable RLS');
assert.ok(migration.includes('revoke all on table public.holoo_apex_device_presence from public, anon, authenticated'), 'Browser roles must not access presence table directly');
assert.ok(migration.includes('grant all on table public.holoo_apex_device_presence to service_role'), 'Trusted Worker role must access presence table');

assert.ok(worker.includes('async function devicePresenceRoutes'), 'Worker must implement presence routes');
assert.ok(worker.includes('heartbeat_at:"gt."+cutoff'), 'Presence reads must filter stale heartbeats');
assert.ok(worker.includes('device_id:actor.deviceId'), 'Clients must not choose another device identity');
assert.ok(worker.includes('typeof d.did'), 'Worker sessions must carry a unique device instance id');
assert.ok(expressServer.includes('deviceInstanceId'), 'Express login must accept a stable device instance id');
assert.ok(worker.includes('!/^[A-Za-z0-9_-]{6,64}$/.test(rawDeviceInstanceId)'), 'Worker must strictly require a unique physical device instance id');
assert.ok(expressServer.includes('!/^[A-Za-z0-9_-]{6,64}$/.test(rawDeviceInstanceId)'), 'Express must strictly require a unique physical device instance id');
assert.ok(worker.includes('const presenceResponse=await devicePresenceRoutes'), 'Worker must dispatch presence routes');
assert.ok(expressServer.includes("app.get('/api/supabase/presence'"), 'Express backend must expose presence reads');
assert.ok(expressServer.includes("app.post('/api/supabase/presence'"), 'Express backend must expose presence heartbeats');
assert.ok(expressServer.includes("app.delete('/api/supabase/presence'"), 'Express backend must expose presence cleanup');
assert.ok(client.includes("'/api/supabase/presence'"), 'Client must use the Worker presence endpoint');
assert.ok(context.includes('fetchSupabaseDevicePresence') && context.includes('publishSupabaseDevicePresence'), 'Workspace context must publish and read presence');
assert.ok(context.includes('90_000') && context.includes('25_000'), 'Client presence must use a bounded TTL and heartbeat cadence');
assert.ok(!context.includes('const onlineDevices: DevicePresenceRecord[] = [];'), 'Presence must not remain hard-coded empty');

console.log('PASS  Supabase device presence schema, API, and client contract');
