-- Transient device presence for workspace collaboration.
-- This table starts empty; no Firebase or local history is imported.
create table if not exists public.holoo_apex_device_presence (
  workspace_id text not null check (workspace_id ~ '^[A-Za-z0-9_-]{3,48}$'),
  device_id text not null check (length(device_id) between 1 and 64),
  device_label text not null check (device_label in ('مهران', 'احسان', 'مغازه')),
  operator_name text not null check (length(operator_name) between 1 and 80),
  active_module text not null default 'dashboard' check (length(active_module) between 1 and 80),
  editing_record_key text check (editing_record_key is null or length(editing_record_key) <= 180),
  editing_record_label text check (editing_record_label is null or length(editing_record_label) <= 180),
  heartbeat_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, device_id)
);
create index if not exists holoo_apex_device_presence_heartbeat_idx
  on public.holoo_apex_device_presence (workspace_id, heartbeat_at desc);
alter table public.holoo_apex_device_presence enable row level security;
revoke all on table public.holoo_apex_device_presence from public, anon, authenticated;
grant all on table public.holoo_apex_device_presence to service_role;
