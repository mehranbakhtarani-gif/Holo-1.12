-- Durable, commit-ordered change feed for normalized accounting records.
-- The per-workspace counter is updated in the same transaction as each record
-- mutation. Row locking serializes event IDs within a workspace through commit,
-- avoiding gaps caused by transactions committing out of sequence.

create table if not exists public.holoo_apex_change_counters (
  workspace_id text primary key,
  last_event_id bigint not null default 0 check (last_event_id >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.holoo_apex_change_events (
  workspace_id text not null,
  event_id bigint not null check (event_id > 0),
  collection_name text not null,
  record_id text not null,
  record_version bigint not null,
  action text not null check (action in ('upsert', 'delete')),
  payload jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (workspace_id, event_id),
  check (
    (action = 'upsert' and payload is not null and jsonb_typeof(payload) = 'object' and deleted_at is null)
    or
    (action = 'delete' and payload is null and deleted_at is not null)
  )
);

create index if not exists idx_holoo_apex_change_events_workspace_collection_event
  on public.holoo_apex_change_events (workspace_id, collection_name, event_id);

alter table public.holoo_apex_change_counters enable row level security;
alter table public.holoo_apex_change_events enable row level security;
revoke all on table public.holoo_apex_change_counters from public, anon, authenticated;
revoke all on table public.holoo_apex_change_events from public, anon, authenticated;
grant all on table public.holoo_apex_change_counters to service_role;
grant all on table public.holoo_apex_change_events to service_role;

create or replace function public.holoo_capture_accounting_record_change()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_event_id bigint;
  v_action text;
begin
  insert into public.holoo_apex_change_counters (workspace_id, last_event_id, updated_at)
  values (new.workspace_id, 1, clock_timestamp())
  on conflict (workspace_id)
  do update set
    last_event_id = public.holoo_apex_change_counters.last_event_id + 1,
    updated_at = clock_timestamp()
  returning last_event_id into v_event_id;

  v_action := case when new.deleted_at is null then 'upsert' else 'delete' end;

  insert into public.holoo_apex_change_events (
    workspace_id, event_id, collection_name, record_id, record_version,
    action, payload, deleted_at, created_at
  ) values (
    new.workspace_id, v_event_id, new.collection_name, new.record_id,
    new.record_version, v_action,
    case when v_action = 'upsert' then new.payload else null end,
    new.deleted_at, clock_timestamp()
  );

  return new;
end;
$$;

drop trigger if exists trg_holoo_apex_capture_accounting_record_change
  on public.holoo_apex_records;

create trigger trg_holoo_apex_capture_accounting_record_change
after insert or update on public.holoo_apex_records
for each row execute function public.holoo_capture_accounting_record_change();

revoke all on function public.holoo_capture_accounting_record_change() from public, anon, authenticated;
