-- Idempotent, compare-and-swap record mutations.
-- Business mutation and operation receipt are committed in one PostgreSQL transaction.
-- Apply after 202611300002_accounting_operation_idempotency.sql.

create or replace function public.holoo_apply_accounting_record_mutation(
  p_workspace_id text,
  p_device_id text,
  p_operation_id uuid,
  p_operation_type text,
  p_request_hash text,
  p_collection_name text,
  p_record_id text,
  p_expected_version bigint,
  p_payload jsonb default null,
  p_fiscal_year text default null,
  p_sequence_no bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.holoo_apex_operation_ledger%rowtype;
  v_record public.holoo_apex_records%rowtype;
  v_result jsonb;
  v_now timestamptz := now();
begin
  if p_workspace_id is null or length(trim(p_workspace_id)) = 0
     or p_device_id is null or length(trim(p_device_id)) = 0
     or p_operation_id is null
     or p_operation_type not in ('accounting_record_upsert', 'accounting_record_delete')
     or p_request_hash is null or p_request_hash !~ '^[a-f0-9]{64}$'
     or p_collection_name not in (
       'accounts', 'parties', 'products', 'vouchers', 'invoices', 'cheques',
       'employees', 'assets', 'costCenters', 'currencies', 'exchangeRates',
       'importDossiers', 'salesOrders', 'subcontractJobs', 'rbacOperators', 'auditLogs'
     )
     or p_record_id is null or length(p_record_id) < 1 or length(p_record_id) > 160
     or p_record_id !~ '^[A-Za-z0-9_:.@-]+$'
     or p_expected_version is null or p_expected_version < 0 then
    raise exception 'Invalid accounting mutation arguments' using errcode = '22023';
  end if;

  if p_operation_type = 'accounting_record_upsert' then
    if p_payload is null or jsonb_typeof(p_payload) <> 'object'
       or (p_collection_name = 'vouchers' and
           (p_fiscal_year is null or p_fiscal_year !~ '^[0-9]{2,8}$'
            or p_sequence_no is null or p_sequence_no <= 0))
       or (p_collection_name <> 'vouchers' and p_sequence_no is not null) then
      raise exception 'Invalid accounting record payload' using errcode = '22023';
    end if;
  elsif p_expected_version = 0 or p_payload is not null then
    raise exception 'Invalid delete mutation arguments' using errcode = '22023';
  end if;

  insert into public.holoo_apex_operation_ledger (
    workspace_id, operation_id, operation_type, request_hash, created_by_device
  ) values (
    p_workspace_id, p_operation_id, p_operation_type, p_request_hash, left(p_device_id, 64)
  ) on conflict (workspace_id, operation_id) do nothing;

  select * into v_existing
  from public.holoo_apex_operation_ledger
  where workspace_id = p_workspace_id and operation_id = p_operation_id
  for update;

  if v_existing.request_hash <> p_request_hash
     or v_existing.operation_type <> p_operation_type then
    raise exception 'Idempotency key reused with different request' using errcode = '22023';
  end if;

  if v_existing.result is not null then
    return v_existing.result;
  end if;

  if p_operation_type = 'accounting_record_upsert' and p_expected_version = 0 then
    insert into public.holoo_apex_records (
      workspace_id, collection_name, record_id, payload, record_version,
      fiscal_year, sequence_no, updated_by_device, created_at, updated_at, deleted_at
    ) values (
      p_workspace_id, p_collection_name, p_record_id, p_payload, 1,
      p_fiscal_year, p_sequence_no, left(p_device_id, 64), v_now, v_now, null
    ) returning * into v_record;
  elsif p_operation_type = 'accounting_record_upsert' then
    update public.holoo_apex_records
    set payload = p_payload,
        record_version = p_expected_version + 1,
        fiscal_year = p_fiscal_year,
        sequence_no = p_sequence_no,
        updated_by_device = left(p_device_id, 64),
        updated_at = v_now,
        deleted_at = null
    where workspace_id = p_workspace_id
      and collection_name = p_collection_name
      and record_id = p_record_id
      and record_version = p_expected_version
      and deleted_at is null
    returning * into v_record;
    if not found then
      raise exception 'Accounting record version conflict' using errcode = '40001';
    end if;
  else
    update public.holoo_apex_records
    set record_version = p_expected_version + 1,
        updated_by_device = left(p_device_id, 64),
        updated_at = v_now,
        deleted_at = v_now
    where workspace_id = p_workspace_id
      and collection_name = p_collection_name
      and record_id = p_record_id
      and record_version = p_expected_version
      and deleted_at is null
    returning * into v_record;
    if not found then
      raise exception 'Accounting record version conflict' using errcode = '40001';
    end if;
  end if;

  v_result := jsonb_build_object('ok', true, 'record', to_jsonb(v_record), 'operationId', p_operation_id);
  update public.holoo_apex_operation_ledger
  set result = v_result, completed_at = v_now
  where workspace_id = p_workspace_id and operation_id = p_operation_id;

  return v_result;
end;
$$;

revoke all on function public.holoo_apply_accounting_record_mutation(
  text, text, uuid, text, text, text, text, bigint, jsonb, text, bigint
) from public, anon, authenticated;
grant execute on function public.holoo_apply_accounting_record_mutation(
  text, text, uuid, text, text, text, text, bigint, jsonb, text, bigint
) to service_role;
