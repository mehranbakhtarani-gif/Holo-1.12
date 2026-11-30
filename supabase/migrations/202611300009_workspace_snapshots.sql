-- Explicit cloud snapshots of the normalized Supabase store only.
-- No Firebase records or legacy local cache are copied into this archive.
create table if not exists public.holoo_apex_workspace_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null check (workspace_id ~ '^[A-Za-z0-9_-]{3,48}$'),
  device_id text not null check (length(device_id) between 1 and 64),
  device_label text not null check (device_label in ('مهران', 'احسان', 'مغازه')),
  snapshot_payload jsonb not null check (jsonb_typeof(snapshot_payload) = 'object' and pg_column_size(snapshot_payload) <= 8388608),
  snapshot_hash text not null check (snapshot_hash ~ '^[a-f0-9]{64}$'),
  snapshot_size_bytes integer not null check (snapshot_size_bytes between 1 and 8388608),
  voucher_count integer not null default 0 check (voucher_count >= 0),
  invoice_count integer not null default 0 check (invoice_count >= 0),
  product_count integer not null default 0 check (product_count >= 0),
  record_count integer not null default 0 check (record_count >= 0),
  created_at timestamptz not null default now()
);
create index if not exists holoo_apex_workspace_snapshots_recent_idx
  on public.holoo_apex_workspace_snapshots (workspace_id, created_at desc, id desc);
alter table public.holoo_apex_workspace_snapshots enable row level security;
revoke all on table public.holoo_apex_workspace_snapshots from public, anon, authenticated;
grant all on table public.holoo_apex_workspace_snapshots to service_role;

create or replace function public.holoo_create_workspace_snapshot(
  p_workspace_id text,
  p_device_id text,
  p_device_label text,
  p_snapshot_json jsonb,
  p_snapshot_hash text,
  p_snapshot_size_bytes integer,
  p_voucher_count integer,
  p_invoice_count integer,
  p_product_count integer,
  p_record_count integer
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_created_at timestamptz;
  v_pruned_count integer := 0;
begin
  if p_workspace_id is null or p_workspace_id !~ '^[A-Za-z0-9_-]{3,48}$'
     or p_device_id is null or length(trim(p_device_id)) < 1 or length(p_device_id) > 64
     or p_device_label is null or p_device_label not in ('مهران', 'احسان', 'مغازه')
     or p_snapshot_json is null or jsonb_typeof(p_snapshot_json) <> 'object'
     or pg_column_size(p_snapshot_json) > 8388608
     or p_snapshot_hash is null or p_snapshot_hash !~ '^[a-f0-9]{64}$'
     or p_snapshot_size_bytes is null or p_snapshot_size_bytes < 1 or p_snapshot_size_bytes > 8388608
     or p_voucher_count is null or p_voucher_count < 0
     or p_invoice_count is null or p_invoice_count < 0
     or p_product_count is null or p_product_count < 0
     or p_record_count is null or p_record_count < 0 then
    raise exception 'Invalid workspace snapshot' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id, 0));

  insert into public.holoo_apex_workspace_snapshots (
    workspace_id, device_id, device_label, snapshot_payload, snapshot_hash,
    snapshot_size_bytes, voucher_count, invoice_count, product_count, record_count
  ) values (
    p_workspace_id, left(p_device_id, 64), p_device_label, p_snapshot_json, p_snapshot_hash,
    p_snapshot_size_bytes, p_voucher_count, p_invoice_count, p_product_count, p_record_count
  ) returning id, created_at into v_id, v_created_at;

  with stale as (
    select id
    from public.holoo_apex_workspace_snapshots
    where workspace_id = p_workspace_id
    order by created_at desc, id desc
    offset 3
  )
  delete from public.holoo_apex_workspace_snapshots s
  using stale
  where s.id = stale.id;

  get diagnostics v_pruned_count = row_count;
  return jsonb_build_object(
    'ok', true,
    'id', v_id,
    'createdAt', v_created_at,
    'prunedCount', v_pruned_count
  );
end;
$$;

revoke all on function public.holoo_create_workspace_snapshot(text, text, text, jsonb, text, integer, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.holoo_create_workspace_snapshot(text, text, text, jsonb, text, integer, integer, integer, integer, integer) to service_role;
