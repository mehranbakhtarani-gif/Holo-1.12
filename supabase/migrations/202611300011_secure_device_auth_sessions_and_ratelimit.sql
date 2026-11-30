-- ============================================================================
-- Holo Accounting (Billion.co) — Migration 0011
-- Secure Device Enrollment, Server-Tracked Revocable Sessions, Persistent Global
-- Auth Rate Limiting, and Fiscal Period Lock Tables.
--
-- Security Design:
--  1. Zero unsigned tokens: every device session is backed by a server-verified
--     HMAC-SHA256 signature (`sbd2.<payload>.<sig>`) and tracked in
--     `public.holoo_apex_device_sessions` so stolen/lost devices can be revoked.
--  2. Trusted Device Enrollment: daily login stays one-tap (مهران / احسان / مغازه)
--     WITHOUT a password prompt on already-enrolled devices, while blocking device
--     impersonation via a per-device cryptographic secret hash stored in
--     `public.holoo_apex_trusted_devices`.
--  3. Persistent Global Rate Limiting: `public.holoo_apex_auth_rate_limits` and
--     `public.holoo_check_and_increment_rate_limit(...)` survive Cloudflare Worker
--     isolate restarts and enforce shared limits across all edge nodes.
--  4. Fiscal Period Integrity: `public.holoo_apex_fiscal_periods` tracks open/closed
--     fiscal years and closing/opening voucher links per workspace.
--  5. All tables enable RLS and deny direct anon/authenticated browser access;
--     only trusted server/Worker paths using service_role may execute them.
--
-- Reversible: Dropping the four tables & single RPC cleanly reverts this migration
-- without touching accounting records or audit history.
-- ============================================================================

create table if not exists public.holoo_apex_trusted_devices (
  workspace_id text not null,
  device_id text not null check (device_id ~ '^[A-Za-z0-9_-]{6,64}$'),
  device_label text not null check (device_label in ('مهران', 'احسان', 'مغازه')),
  device_secret_hash text not null check (device_secret_hash ~ '^[a-f0-9]{64}$'),
  role text not null default 'admin' check (role = 'admin'),
  status text not null default 'active' check (status in ('active', 'revoked')),
  enrolled_ip text not null default '',
  enrolled_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (workspace_id, device_id)
);

create index if not exists idx_holoo_apex_trusted_devices_workspace_label
  on public.holoo_apex_trusted_devices (workspace_id, device_label, status);

alter table public.holoo_apex_trusted_devices enable row level security;
revoke all on table public.holoo_apex_trusted_devices from public, anon, authenticated;
grant all on table public.holoo_apex_trusted_devices to service_role;

create table if not exists public.holoo_apex_device_sessions (
  session_id uuid primary key,
  workspace_id text not null,
  device_id text not null,
  device_label text not null check (device_label in ('مهران', 'احسان', 'مغازه')),
  role text not null default 'admin' check (role = 'admin'),
  token_hash text not null check (token_hash ~ '^[a-f0-9]{64}$'),
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_used_at timestamptz not null default now(),
  revoked_at timestamptz,
  issued_ip text not null default '',
  constraint fk_holoo_device_session_trusted
    foreign key (workspace_id, device_id)
    references public.holoo_apex_trusted_devices (workspace_id, device_id)
    on delete cascade,
  check (expires_at > issued_at)
);

create index if not exists idx_holoo_apex_device_sessions_active
  on public.holoo_apex_device_sessions (workspace_id, device_id, expires_at desc)
  where revoked_at is null;

alter table public.holoo_apex_device_sessions enable row level security;
revoke all on table public.holoo_apex_device_sessions from public, anon, authenticated;
grant all on table public.holoo_apex_device_sessions to service_role;

create table if not exists public.holoo_apex_auth_rate_limits (
  rate_key text primary key,
  window_started_at timestamptz not null default now(),
  attempt_count integer not null default 1 check (attempt_count >= 0),
  blocked_until timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_holoo_apex_auth_rate_limits_updated
  on public.holoo_apex_auth_rate_limits (updated_at);

alter table public.holoo_apex_auth_rate_limits enable row level security;
revoke all on table public.holoo_apex_auth_rate_limits from public, anon, authenticated;
grant all on table public.holoo_apex_auth_rate_limits to service_role;

create or replace function public.holoo_check_and_increment_rate_limit(
  p_rate_key text,
  p_max_attempts integer default 10,
  p_window_seconds integer default 900
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_window interval := make_interval(secs => greatest(60, least(86400, coalesce(p_window_seconds, 900))));
  v_limit integer := greatest(1, least(500, coalesce(p_max_attempts, 10)));
  v_rec public.holoo_apex_auth_rate_limits%rowtype;
begin
  if p_rate_key is null or length(trim(p_rate_key)) < 3 or length(p_rate_key) > 200 then
    raise exception 'Invalid rate limit key' using errcode = '22023';
  end if;

  insert into public.holoo_apex_auth_rate_limits (
    rate_key, window_started_at, attempt_count, blocked_until, updated_at
  )
  values (p_rate_key, v_now, 0, null, v_now)
  on conflict (rate_key) do nothing;

  select * into v_rec
  from public.holoo_apex_auth_rate_limits
  where rate_key = p_rate_key
  for update;

  if v_rec.blocked_until is not null and v_rec.blocked_until > v_now then
    return jsonb_build_object(
      'allowed', false,
      'attempts', v_rec.attempt_count,
      'retryAfterSeconds', greatest(1, ceil(extract(epoch from (v_rec.blocked_until - v_now)))::integer)
    );
  end if;

  if v_rec.window_started_at + v_window <= v_now then
    update public.holoo_apex_auth_rate_limits
    set window_started_at = v_now,
        attempt_count = 1,
        blocked_until = null,
        updated_at = v_now
    where rate_key = p_rate_key;

    return jsonb_build_object('allowed', true, 'attempts', 1, 'retryAfterSeconds', 0);
  end if;

  if v_rec.attempt_count + 1 > v_limit then
    update public.holoo_apex_auth_rate_limits
    set attempt_count = v_rec.attempt_count + 1,
        blocked_until = v_rec.window_started_at + v_window,
        updated_at = v_now
    where rate_key = p_rate_key;

    return jsonb_build_object(
      'allowed', false,
      'attempts', v_rec.attempt_count + 1,
      'retryAfterSeconds', greatest(1, ceil(extract(epoch from ((v_rec.window_started_at + v_window) - v_now)))::integer)
    );
  end if;

  update public.holoo_apex_auth_rate_limits
  set attempt_count = v_rec.attempt_count + 1,
      updated_at = v_now
  where rate_key = p_rate_key;

  return jsonb_build_object('allowed', true, 'attempts', v_rec.attempt_count + 1, 'retryAfterSeconds', 0);
end;
$$;

revoke all on function public.holoo_check_and_increment_rate_limit(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.holoo_check_and_increment_rate_limit(text, integer, integer)
  to service_role;

create table if not exists public.holoo_apex_fiscal_periods (
  workspace_id text not null,
  fiscal_year text not null check (fiscal_year ~ '^[0-9]{4}$'),
  company_name text not null default '',
  status text not null default 'open' check (status in ('open', 'closed')),
  opening_voucher_id text,
  closing_voucher_id text,
  closed_at timestamptz,
  closed_by_device text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, fiscal_year)
);

alter table public.holoo_apex_fiscal_periods enable row level security;
revoke all on table public.holoo_apex_fiscal_periods from public, anon, authenticated;
grant all on table public.holoo_apex_fiscal_periods to service_role;
