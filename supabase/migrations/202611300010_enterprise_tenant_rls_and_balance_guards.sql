-- ============================================================================
-- Migration 0010: Enterprise Multi-Tenant RLS (Supabase Auth auth.uid()),
-- Database-Level Double-Entry Voucher Balance Lock, and Atomic Safe Reset RPC
-- ============================================================================
-- Additive, idempotent migration. Preserves all existing workspaces, normalized
-- records, rolling 3-version snapshots, and immutable audit logs.
-- Zero Firebase/Firestore dependencies.
-- ============================================================================

-- 1. Multi-Tenant Workspace Membership Table (binds Supabase Auth auth.uid() to tenant_id / workspace_id)
create table if not exists public.holoo_tenant_memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null check (tenant_id ~ '^[A-Za-z0-9_-]{3,64}$'),
  user_id uuid not null,
  role text not null default 'accountant'
    check (role in ('owner', 'finance_manager', 'accountant', 'warehouse', 'treasury', 'auditor', 'viewer')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id)
);

create index if not exists idx_holoo_tenant_memberships_user
  on public.holoo_tenant_memberships (user_id, active)
  where active = true;

create index if not exists idx_holoo_tenant_memberships_tenant
  on public.holoo_tenant_memberships (tenant_id, active)
  where active = true;

alter table public.holoo_tenant_memberships enable row level security;
revoke all on table public.holoo_tenant_memberships from public, anon;
grant select on table public.holoo_tenant_memberships to authenticated;
grant all on table public.holoo_tenant_memberships to service_role;

drop policy if exists holoo_tenant_memberships_self_read on public.holoo_tenant_memberships;
create policy holoo_tenant_memberships_self_read
  on public.holoo_tenant_memberships
  for select
  to authenticated
  using (user_id = auth.uid() and active = true);

-- Helper: checks whether the current Supabase Auth user belongs to a tenant/workspace
create or replace function public.holoo_is_tenant_member(p_tenant_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    auth.uid() is not null
    and (
      p_tenant_id = ('sbauth_' || auth.uid()::text)
      or exists (
        select 1
        from public.holoo_tenant_memberships m
        where m.tenant_id = p_tenant_id
          and m.user_id = auth.uid()
          and m.active = true
      )
    );
$$;

revoke all on function public.holoo_is_tenant_member(text) from public, anon;
grant execute on function public.holoo_is_tenant_member(text) to authenticated, service_role;

-- 2. Strict Tenant-Isolated RLS Policies for Supabase Auth (authenticated role)
--    Public/anon role remains 100% denied across every financial table.

do $$
begin
  if to_regclass('public.holoo_apex_workspaces') is not null then
    alter table public.holoo_apex_workspaces enable row level security;
    revoke all on table public.holoo_apex_workspaces from public, anon;

    drop policy if exists holoo_workspaces_tenant_select on public.holoo_apex_workspaces;
    create policy holoo_workspaces_tenant_select
      on public.holoo_apex_workspaces
      for select
      to authenticated
      using (
        owner_id = ('sbauth_' || auth.uid()::text)
        or owner_id like ('sbauth_' || auth.uid()::text || '__bak__%')
        or public.holoo_is_tenant_member(owner_id)
      );

    drop policy if exists holoo_workspaces_tenant_upsert on public.holoo_apex_workspaces;
    create policy holoo_workspaces_tenant_upsert
      on public.holoo_apex_workspaces
      for all
      to authenticated
      using (
        owner_id = ('sbauth_' || auth.uid()::text)
        or owner_id like ('sbauth_' || auth.uid()::text || '__bak__%')
        or public.holoo_is_tenant_member(owner_id)
      )
      with check (
        owner_id = ('sbauth_' || auth.uid()::text)
        or owner_id like ('sbauth_' || auth.uid()::text || '__bak__%')
        or public.holoo_is_tenant_member(owner_id)
      );
  end if;

  if to_regclass('public.holoo_apex_audit_log') is not null then
    alter table public.holoo_apex_audit_log enable row level security;
    revoke all on table public.holoo_apex_audit_log from public, anon;

    -- Immutable Audit Trail: authenticated tenants may read & append only (no UPDATE/DELETE)
    drop policy if exists holoo_audit_log_tenant_select on public.holoo_apex_audit_log;
    create policy holoo_audit_log_tenant_select
      on public.holoo_apex_audit_log
      for select
      to authenticated
      using (
        owner_id = ('sbauth_' || auth.uid()::text)
        or public.holoo_is_tenant_member(owner_id)
      );

    drop policy if exists holoo_audit_log_tenant_insert on public.holoo_apex_audit_log;
    create policy holoo_audit_log_tenant_insert
      on public.holoo_apex_audit_log
      for insert
      to authenticated
      with check (
        owner_id = ('sbauth_' || auth.uid()::text)
        or public.holoo_is_tenant_member(owner_id)
      );
  end if;

  if to_regclass('public.holoo_apex_records') is not null then
    alter table public.holoo_apex_records enable row level security;
    drop policy if exists holoo_records_tenant_isolation on public.holoo_apex_records;
    create policy holoo_records_tenant_isolation
      on public.holoo_apex_records
      for all
      to authenticated
      using (public.holoo_is_tenant_member(workspace_id))
      with check (public.holoo_is_tenant_member(workspace_id));
  end if;

  if to_regclass('public.holoo_apex_workspace_snapshots') is not null then
    alter table public.holoo_apex_workspace_snapshots enable row level security;
    drop policy if exists holoo_snapshots_tenant_isolation on public.holoo_apex_workspace_snapshots;
    create policy holoo_snapshots_tenant_isolation
      on public.holoo_apex_workspace_snapshots
      for all
      to authenticated
      using (public.holoo_is_tenant_member(workspace_id))
      with check (public.holoo_is_tenant_member(workspace_id));
  end if;
end $$;

-- 3. Database-Level Double-Entry Financial Balance Lock Trigger
--    Guarantees no unbalanced voucher, zero-amount line, or dual-sided line
--    can ever be committed into public.holoo_apex_records.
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

    if round(v_debit) = 0 and round(v_credit) = 0 then
      raise exception 'Double-entry balance lock: zero-amount voucher line not allowed'
        using errcode = '22023';
    end if;

    if round(v_debit) > 0 and round(v_credit) > 0 then
      raise exception 'Double-entry balance lock: dual-sided debit and credit line not allowed'
        using errcode = '22023';
    end if;

    v_total_debit := v_total_debit + round(v_debit)::bigint;
    v_total_credit := v_total_credit + round(v_credit)::bigint;
  end loop;

  if v_line_count < 2 or v_total_debit <= 0 or v_total_debit <> v_total_credit then
    raise exception 'Double-entry balance lock: unbalanced voucher (debit=% vs credit=%)',
      v_total_debit, v_total_credit
      using errcode = '22023';
  end if;

  return new;
end;
$$;

do $$
begin
  if to_regclass('public.holoo_apex_records') is not null then
    drop trigger if exists trg_holoo_enforce_balanced_voucher on public.holoo_apex_records;
    create trigger trg_holoo_enforce_balanced_voucher
      before insert or update on public.holoo_apex_records
      for each row
      execute function public.holoo_enforce_balanced_voucher_record();
  end if;
end $$;

-- 4. Atomic Safe Workspace Cleanup / Fiscal Reset RPC
--    Atomically resets tenant records & rolling snapshots while preserving
--    the immutable audit log and writing a tamper-evident reset receipt.
create or replace function public.holoo_safe_reset_workspace(
  p_workspace_id text,
  p_device_id text,
  p_reason text default 'fiscal_reset'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted_records integer := 0;
  v_deleted_snapshots integer := 0;
  v_now timestamptz := now();
begin
  if p_workspace_id is null or p_workspace_id !~ '^[A-Za-z0-9_-]{3,64}$'
     or p_device_id is null or length(trim(p_device_id)) < 1 or length(p_device_id) > 64 then
    raise exception 'Invalid safe workspace reset arguments' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('reset:' || p_workspace_id, 0));

  if to_regclass('public.holoo_apex_records') is not null then
    delete from public.holoo_apex_records
    where workspace_id = p_workspace_id
      and collection_name <> 'auditLogs';
    get diagnostics v_deleted_records = row_count;
  end if;

  if to_regclass('public.holoo_apex_workspace_snapshots') is not null then
    delete from public.holoo_apex_workspace_snapshots
    where workspace_id = p_workspace_id;
    get diagnostics v_deleted_snapshots = row_count;
  end if;

  if to_regclass('public.holoo_apex_audit_log') is not null then
    insert into public.holoo_apex_audit_log (
      owner_id, device_id, device_label, action, conflict_policy,
      client_revision, server_revision, outcome, details, created_at
    ) values (
      p_workspace_id,
      left(p_device_id, 64),
      'Atomic Safe Reset RPC',
      'workspace_safe_reset',
      'immutable_audit',
      0,
      0,
      'ok',
      left(coalesce(p_reason, 'fiscal_reset') || ' (records=' || v_deleted_records || ', snapshots=' || v_deleted_snapshots || ')', 280),
      v_now
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'workspaceId', p_workspace_id,
    'deletedRecords', v_deleted_records,
    'deletedSnapshots', v_deleted_snapshots,
    'auditTrailPreserved', true,
    'resetAt', v_now
  );
end;
$$;

revoke all on function public.holoo_safe_reset_workspace(text, text, text)
  from public, anon, authenticated;
grant execute on function public.holoo_safe_reset_workspace(text, text, text)
  to service_role;
