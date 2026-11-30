-- Workspace-scoped persistence for non-core accounting extensions.
-- Additive only: no existing local or Firebase records are imported.
create table if not exists public.holoo_apex_workspace_extensions (
  workspace_id text primary key check (workspace_id ~ '^[A-Za-z0-9_-]{3,48}$'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 1048576),
  revision bigint not null default 1 check (revision > 0),
  updated_by_device text not null,
  updated_at timestamptz not null default now()
);
alter table public.holoo_apex_workspace_extensions enable row level security;
revoke all on table public.holoo_apex_workspace_extensions from public, anon, authenticated;
grant all on table public.holoo_apex_workspace_extensions to service_role;
create or replace function public.holoo_save_workspace_extensions(
  p_workspace_id text, p_device_id text, p_payload jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_revision bigint; v_updated_at timestamptz;
begin
  if p_workspace_id is null or p_workspace_id !~ '^[A-Za-z0-9_-]{3,48}$'
     or p_device_id is null or length(trim(p_device_id)) = 0
     or p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or pg_column_size(p_payload) > 1048576 then
    raise exception 'Invalid workspace extension payload' using errcode = '22023';
  end if;
  insert into public.holoo_apex_workspace_extensions (
    workspace_id, payload, revision, updated_by_device, updated_at
  ) values (p_workspace_id, p_payload, 1, left(p_device_id, 64), now())
  on conflict (workspace_id) do update set
    payload = excluded.payload,
    revision = public.holoo_apex_workspace_extensions.revision + 1,
    updated_by_device = excluded.updated_by_device,
    updated_at = now()
  returning revision, updated_at into v_revision, v_updated_at;
  return jsonb_build_object('ok', true, 'revision', v_revision, 'updatedAt', v_updated_at);
end;
$$;
revoke all on function public.holoo_save_workspace_extensions(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.holoo_save_workspace_extensions(text, text, jsonb) to service_role;
