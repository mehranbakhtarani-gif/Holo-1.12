-- Durable idempotency for accounting commands.
-- Additive only; no existing accounting or workspace rows are modified.
-- Apply after 202611300001_accounting_records_and_voucher_counters.sql.

create table if not exists public.holoo_apex_operation_ledger (
  workspace_id text not null,
  operation_id uuid not null,
  operation_type text not null check (length(operation_type) between 1 and 80),
  request_hash text not null check (request_hash ~ '^[a-f0-9]{64}$'),
  result jsonb,
  created_by_device text not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (workspace_id, operation_id),
  check ((result is null and completed_at is null) or (result is not null and completed_at is not null))
);

create index if not exists idx_holoo_operation_ledger_created
  on public.holoo_apex_operation_ledger (workspace_id, created_at desc);

alter table public.holoo_apex_operation_ledger enable row level security;
revoke all on table public.holoo_apex_operation_ledger from public, anon, authenticated;
grant all on table public.holoo_apex_operation_ledger to service_role;

-- This overload makes voucher reservation and its idempotency receipt one
-- PostgreSQL transaction. Repeating the same operation ID returns the same
-- number; reusing it with different input is rejected.
create or replace function public.holoo_reserve_voucher_number(
  p_workspace_id text,
  p_fiscal_year text,
  p_fallback_max bigint,
  p_device_id text,
  p_operation_id uuid,
  p_request_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.holoo_apex_operation_ledger%rowtype;
  v_next bigint;
  v_result jsonb;
begin
  if p_workspace_id is null or length(trim(p_workspace_id)) = 0
     or p_fiscal_year is null or p_fiscal_year !~ '^[0-9]{2,8}$'
     or p_fallback_max is null or p_fallback_max < 0
     or p_device_id is null or length(trim(p_device_id)) = 0
     or p_operation_id is null
     or p_request_hash is null or p_request_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid voucher reservation arguments'
      using errcode = '22023';
  end if;

  insert into public.holoo_apex_operation_ledger (
    workspace_id, operation_id, operation_type, request_hash, created_by_device
  ) values (
    p_workspace_id, p_operation_id, 'reserve_voucher_number',
    p_request_hash, left(p_device_id, 64)
  ) on conflict (workspace_id, operation_id) do nothing;

  select * into v_existing
  from public.holoo_apex_operation_ledger
  where workspace_id = p_workspace_id and operation_id = p_operation_id
  for update;

  if v_existing.request_hash <> p_request_hash
     or v_existing.operation_type <> 'reserve_voucher_number' then
    raise exception 'Idempotency key reused with different request'
      using errcode = '22023';
  end if;

  if v_existing.result is not null then
    return v_existing.result;
  end if;

  insert into public.holoo_apex_voucher_counters (
    workspace_id, fiscal_year, last_number, updated_by_device, updated_at
  ) values (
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

  v_result := jsonb_build_object(
    'number', v_next,
    'fiscalYear', p_fiscal_year,
    'operationId', p_operation_id
  );

  update public.holoo_apex_operation_ledger
  set result = v_result, completed_at = now()
  where workspace_id = p_workspace_id and operation_id = p_operation_id;

  return v_result;
end;
$$;

revoke all on function public.holoo_reserve_voucher_number(text, text, bigint, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.holoo_reserve_voucher_number(text, text, bigint, text, uuid, text)
  to service_role;
