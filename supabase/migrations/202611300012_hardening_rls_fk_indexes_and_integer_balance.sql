-- ============================================================================
-- Migration 0012: Strict Integer-Rial Double-Entry DB Guard, Atomic Batch Cap
-- Upgrade (1000), Device Session FK Index, and Explicit RLS Policies
-- ============================================================================
-- Additive, idempotent hardening migration built on top of Migrations 0001-0011.
-- ============================================================================

-- 1. Reject non-integer (fractional) Rials explicitly in DB double-entry trigger
--    instead of coercing via round().
create or replace function public.holoo_enforce_balanced_voucher_record()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_lines jsonb;
  v_line jsonb;
  v_debit numeric;
  v_credit numeric;
  v_total_debit bigint := 0;
  v_total_credit bigint := 0;
  v_line_count integer := 0;
begin
  if new.collection_name <> 'vouchers' or new.deleted_at is not null then
    return new;
  end if;

  v_lines := new.payload -> 'lines';
  if v_lines is null or jsonb_typeof(v_lines) <> 'array' or jsonb_array_length(v_lines) < 2 then
    raise exception 'Double-entry balance lock: voucher must contain at least 2 lines'
      using errcode = '22023';
  end if;

  for v_line in select value from jsonb_array_elements(v_lines)
  loop
    v_line_count := v_line_count + 1;
    v_debit := coalesce((v_line ->> 'debit')::numeric, 0);
    v_credit := coalesce((v_line ->> 'credit')::numeric, 0);

    if v_debit < 0 or v_credit < 0 then
      raise exception 'Double-entry balance lock: negative debit/credit not allowed'
        using errcode = '22023';
    end if;

    if v_debit <> trunc(v_debit) or v_credit <> trunc(v_credit) then
      raise exception 'Double-entry balance lock: non-integer Rial debit/credit not allowed'
        using errcode = '22023';
    end if;

    if v_debit = 0 and v_credit = 0 then
      raise exception 'Double-entry balance lock: zero-amount voucher line not allowed'
        using errcode = '22023';
    end if;

    if v_debit > 0 and v_credit > 0 then
      raise exception 'Double-entry balance lock: dual-sided debit and credit line not allowed'
        using errcode = '22023';
    end if;

    v_total_debit := v_total_debit + v_debit::bigint;
    v_total_credit := v_total_credit + v_credit::bigint;
  end loop;

  if v_line_count < 2 or v_total_debit <= 0 or v_total_debit <> v_total_credit then
    raise exception 'Double-entry balance lock: unbalanced voucher (debit=% vs credit=%)',
      v_total_debit, v_total_credit
      using errcode = '22023';
  end if;

  return new;
end;
$$;

-- 2. Raise atomic multi-record batch cap from 100 to 1000 mutations so larger
--    normalized sync batches stay within one PostgreSQL ACID transaction.
create or replace function public.holoo_apply_accounting_batch(
  p_workspace_id text,
  p_device_id text,
  p_operation_id uuid,
  p_request_hash text,
  p_mutations jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.holoo_apex_operation_ledger%rowtype;
  v_item jsonb;
  v_record public.holoo_apex_records%rowtype;
  v_collection text;
  v_record_id text;
  v_action text;
  v_expected_version bigint;
  v_payload jsonb;
  v_fiscal_year text;
  v_sequence_no bigint;
  v_results jsonb := '[]'::jsonb;
  v_result jsonb;
  v_now timestamptz := now();
  v_duplicate_count integer;
begin
  if p_workspace_id is null or length(trim(p_workspace_id)) = 0
     or p_device_id is null or length(trim(p_device_id)) = 0
     or p_operation_id is null
     or p_request_hash is null or p_request_hash !~ '^[a-f0-9]{64}$'
     or p_mutations is null or jsonb_typeof(p_mutations) <> 'array'
     or jsonb_array_length(p_mutations) < 1
     or jsonb_array_length(p_mutations) > 1000 then
    raise exception 'Invalid accounting batch arguments' using errcode = '22023';
  end if;

  select count(*) into v_duplicate_count
  from (
    select value->>'collectionName', value->>'recordId'
    from jsonb_array_elements(p_mutations)
    group by value->>'collectionName', value->>'recordId'
    having count(*) > 1
  ) duplicates;

  if v_duplicate_count > 0 then
    raise exception 'Duplicate record in accounting batch' using errcode = '22023';
  end if;

  insert into public.holoo_apex_operation_ledger (
    workspace_id, operation_id, operation_type, request_hash, created_by_device
  ) values (
    p_workspace_id, p_operation_id, 'accounting_business_batch',
    p_request_hash, left(p_device_id, 64)
  ) on conflict (workspace_id, operation_id) do nothing;

  select * into v_existing
  from public.holoo_apex_operation_ledger
  where workspace_id = p_workspace_id and operation_id = p_operation_id
  for update;

  if v_existing.request_hash <> p_request_hash
     or v_existing.operation_type <> 'accounting_business_batch' then
    raise exception 'Idempotency key reused with different request' using errcode = '22023';
  end if;

  if v_existing.result is not null then
    return v_existing.result;
  end if;

  -- Stable lock order reduces deadlock risk when concurrent batches overlap.
  for v_item in
    select value
    from jsonb_array_elements(p_mutations)
    order by value->>'collectionName', value->>'recordId'
  loop
    v_collection := v_item->>'collectionName';
    v_record_id := v_item->>'recordId';
    v_action := coalesce(v_item->>'action', 'upsert');
    v_payload := nullif(v_item->'payload', 'null'::jsonb);
    v_fiscal_year := nullif(v_item->>'fiscalYear', '');
    v_sequence_no := null;

    if coalesce(v_item->>'sequenceNo', '') <> '' then
      if (v_item->>'sequenceNo') !~ '^[0-9]{1,18}$' then
        raise exception 'Invalid accounting sequence number' using errcode = '22023';
      end if;
      v_sequence_no := (v_item->>'sequenceNo')::bigint;
    end if;

    if v_collection is null or v_collection not in (
         'accounts', 'parties', 'products', 'vouchers', 'invoices', 'cheques',
         'employees', 'assets', 'costCenters', 'currencies', 'exchangeRates',
         'importDossiers', 'salesOrders', 'subcontractJobs', 'rbacOperators', 'auditLogs'
       )
       or v_record_id is null or length(v_record_id) < 1 or length(v_record_id) > 160
       or v_record_id !~ '^[A-Za-z0-9_:.@-]+$'
       or v_action not in ('upsert', 'delete')
       or coalesce(v_item->>'expectedVersion', '') !~ '^[0-9]{1,18}$' then
      raise exception 'Invalid accounting batch mutation' using errcode = '22023';
    end if;

    v_expected_version := (v_item->>'expectedVersion')::bigint;
    if v_expected_version < 0 then
      raise exception 'Invalid expected record version' using errcode = '22023';
    end if;

    if v_action = 'upsert' then
      if v_payload is null or jsonb_typeof(v_payload) <> 'object'
         or (v_collection = 'vouchers' and
             (v_fiscal_year is null or v_fiscal_year !~ '^[0-9]{2,8}$'
              or v_sequence_no is null or v_sequence_no <= 0))
         or (v_collection <> 'vouchers' and v_sequence_no is not null) then
        raise exception 'Invalid accounting batch payload' using errcode = '22023';
      end if;

      if v_expected_version = 0 then
        insert into public.holoo_apex_records (
          workspace_id, collection_name, record_id, payload, record_version,
          fiscal_year, sequence_no, updated_by_device, created_at, updated_at, deleted_at
        ) values (
          p_workspace_id, v_collection, v_record_id, v_payload, 1,
          v_fiscal_year, v_sequence_no, left(p_device_id, 64), v_now, v_now, null
        ) returning * into v_record;
      else
        update public.holoo_apex_records
        set payload = v_payload,
            record_version = v_expected_version + 1,
            fiscal_year = v_fiscal_year,
            sequence_no = v_sequence_no,
            updated_by_device = left(p_device_id, 64),
            updated_at = v_now,
            deleted_at = null
        where workspace_id = p_workspace_id
          and collection_name = v_collection
          and record_id = v_record_id
          and record_version = v_expected_version
          and deleted_at is null
        returning * into v_record;

        if not found then
          raise exception 'Accounting batch version conflict' using errcode = '40001';
        end if;
      end if;
    else
      if v_expected_version = 0 or v_payload is not null then
        raise exception 'Invalid accounting batch delete' using errcode = '22023';
      end if;

      update public.holoo_apex_records
      set record_version = v_expected_version + 1,
          updated_by_device = left(p_device_id, 64),
          updated_at = v_now,
          deleted_at = v_now
      where workspace_id = p_workspace_id
        and collection_name = v_collection
        and record_id = v_record_id
        and record_version = v_expected_version
        and deleted_at is null
      returning * into v_record;

      if not found then
        raise exception 'Accounting batch version conflict' using errcode = '40001';
      end if;
    end if;

    v_results := v_results || jsonb_build_array(to_jsonb(v_record));
  end loop;

  v_result := jsonb_build_object(
    'ok', true,
    'operationId', p_operation_id,
    'records', v_results
  );

  update public.holoo_apex_operation_ledger
  set result = v_result, completed_at = v_now
  where workspace_id = p_workspace_id and operation_id = p_operation_id;

  return v_result;
end;
$$;

-- 3. Explicit B-tree index covering fk_holoo_device_session_trusted (no partial WHERE clause)
do $$
begin
  if to_regclass('public.holoo_apex_device_sessions') is not null then
    create index if not exists idx_holoo_apex_device_sessions_trusted_fk
      on public.holoo_apex_device_sessions (workspace_id, device_id);
  end if;
end $$;

-- 4. Explicit deny-all RLS policies for service-role-only tables and explicit anon deny
--    policies on tenant tables (satisfies Supabase Advisor RLS policy audit).
do $$
declare
  v_table text;
  v_service_only_tables text[] := array[
    'holoo_apex_voucher_counters',
    'holoo_apex_operation_ledger',
    'holoo_apex_change_counters',
    'holoo_apex_change_events',
    'holoo_apex_workspace_extensions',
    'holoo_apex_device_presence',
    'holoo_apex_trusted_devices',
    'holoo_apex_device_sessions',
    'holoo_apex_auth_rate_limits',
    'holoo_apex_fiscal_periods'
  ];
  v_tenant_tables text[] := array[
    'holoo_apex_workspaces',
    'holoo_apex_audit_log',
    'holoo_apex_records',
    'holoo_apex_workspace_snapshots',
    'holoo_tenant_memberships'
  ];
begin
  foreach v_table in array v_service_only_tables
  loop
    if to_regclass('public.' || v_table) is not null then
      execute format('alter table public.%I enable row level security', v_table);
      execute format('revoke all on table public.%I from public, anon, authenticated', v_table);
      execute format('drop policy if exists %I on public.%I', 'holoo_deny_client_' || v_table, v_table);
      execute format(
        'create policy %I on public.%I for all to anon, authenticated using (false) with check (false)',
        'holoo_deny_client_' || v_table,
        v_table
      );
    end if;
  end loop;

  foreach v_table in array v_tenant_tables
  loop
    if to_regclass('public.' || v_table) is not null then
      execute format('alter table public.%I enable row level security', v_table);
      execute format('revoke all on table public.%I from public, anon', v_table);
      execute format('drop policy if exists %I on public.%I', 'holoo_deny_anon_' || v_table, v_table);
      execute format(
        'create policy %I on public.%I for all to anon using (false) with check (false)',
        'holoo_deny_anon_' || v_table,
        v_table
      );
    end if;
  end loop;
end $$;
