-- Holoo Apex: normalized accounting records and atomic voucher numbering.
-- Additive migration. Does not alter or delete existing workspace snapshots,
-- audit rows, Firebase data, or the device-authentication tables.
--
-- Apply only after review in the Billion project's SQL Editor.
-- The application server accesses these tables with service_role after verifying
-- the sbd1 device session. Browser clients must never receive service_role.

create table if not exists public.holoo_apex_records (
  workspace_id text not null,
  collection_name text not null check (
    collection_name in (
      'accounts', 'parties', 'products', 'vouchers', 'invoices', 'cheques',
      'employees', 'assets', 'costCenters', 'currencies', 'exchangeRates',
      'importDossiers', 'salesOrders', 'subcontractJobs', 'rbacOperators',
      'auditLogs'
    )
  ),
  record_id text not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  record_version bigint not null default 1 check (record_version > 0),
  fiscal_year text,
  sequence_no bigint,
  updated_by_device text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (workspace_id, collection_name, record_id),
  check (
    (collection_name = 'vouchers' and (sequence_no is null or sequence_no > 0))
    or
    (collection_name <> 'vouchers' and sequence_no is null)
  )
);

create index if not exists idx_holoo_apex_records_collection_updated
  on public.holoo_apex_records (workspace_id, collection_name, updated_at desc)
  where deleted_at is null;

create unique index if not exists idx_holoo_apex_records_voucher_sequence
  on public.holoo_apex_records (workspace_id, fiscal_year, sequence_no)
  where collection_name = 'vouchers'
    and deleted_at is null
    and sequence_no is not null;

alter table public.holoo_apex_records enable row level security;
revoke all on table public.holoo_apex_records from anon, authenticated;
grant all on table public.holoo_apex_records to service_role;

-- A separate counter per workspace and fiscal year prevents collisions between
-- simultaneous device sessions. The RPC is called only by the trusted server.
create table if not exists public.holoo_apex_voucher_counters (
  workspace_id text not null,
  fiscal_year text not null,
  last_number bigint not null default 0 check (last_number >= 0),
  updated_by_device text not null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, fiscal_year)
);

alter table public.holoo_apex_voucher_counters enable row level security;
revoke all on table public.holoo_apex_voucher_counters from anon, authenticated;
grant all on table public.holoo_apex_voucher_counters to service_role;

create or replace function public.holoo_reserve_voucher_number(
  p_workspace_id text,
  p_fiscal_year text,
  p_fallback_max bigint,
  p_device_id text
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next bigint;
begin
  if p_workspace_id is null or length(trim(p_workspace_id)) = 0
     or p_fiscal_year is null or length(trim(p_fiscal_year)) = 0
     or p_fallback_max is null or p_fallback_max < 0
     or p_device_id is null or length(trim(p_device_id)) = 0 then
    raise exception 'Invalid voucher counter arguments'
      using errcode = '22023';
  end if;

  insert into public.holoo_apex_voucher_counters (
    workspace_id, fiscal_year, last_number, updated_by_device, updated_at
  )
  values (
    p_workspace_id, p_fiscal_year, p_fallback_max + 1, left(p_device_id, 64), now()
  )
  on conflict (workspace_id, fiscal_year)
  do update set
    last_number = greatest(
      public.holoo_apex_voucher_counters.last_number,
      excluded.last_number - 1
    ) + 1,
    updated_by_device = excluded.updated_by_device,
    updated_at = now()
  returning last_number into v_next;

  return v_next;
end;
$$;

revoke all on function public.holoo_reserve_voucher_number(text, text, bigint, text)
  from public, anon, authenticated;
grant execute on function public.holoo_reserve_voucher_number(text, text, bigint, text)
  to service_role;
