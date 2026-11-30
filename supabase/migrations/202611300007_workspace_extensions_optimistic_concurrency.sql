-- Compare-and-swap writes prevent one device from silently overwriting
-- another device's workspace extension changes.
create or replace function public.holoo_save_workspace_extensions(
  p_workspace_id text,
  p_device_id text,
  p_payload jsonb,
  p_expected_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_revision bigint; v_updated_at timestamptz;
begin
  if p_workspace_id is null or p_workspace_id !~ '^[A-Za-z0-9_-]{3,48}$'
     or p_device_id is null or length(trim(p_device_id)) = 0
     or p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or pg_column_size(p_payload) > 1048576
     or p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'Invalid workspace extension payload' using errcode = '22023';
  end if;
  if p_expected_revision = 0 then
    insert into public.holoo_apex_workspace_extensions (
      workspace_id, payload, revision, updated_by_device, updated_at
    ) values (p_workspace_id, p_payload, 1, left(p_device_id, 64), now())
    on conflict (workspace_id) do nothing
    returning revision, updated_at into v_revision, v_updated_at;
  else
    update public.holoo_apex_workspace_extensions
    set payload = p_payload, revision = revision + 1,
        updated_by_device = left(p_device_id, 64), updated_at = now()
    where workspace_id = p_workspace_id and revision = p_expected_revision
    returning revision, updated_at into v_revision, v_updated_at;
  end if;
  if v_revision is null then
    select revision, updated_at into v_revision, v_updated_at
    from public.holoo_apex_workspace_extensions where workspace_id = p_workspace_id;
    return jsonb_build_object('ok', false, 'code', 'REVISION_CONFLICT',
      'revision', coalesce(v_revision, 0), 'updatedAt', v_updated_at);
  end if;
  return jsonb_build_object('ok', true, 'revision', v_revision, 'updatedAt', v_updated_at);
end;
$$;
revoke all on function public.holoo_save_workspace_extensions(text, text, jsonb, bigint)
  from public, anon, authenticated;
grant execute on function public.holoo_save_workspace_extensions(text, text, jsonb, bigint)
  to service_role;
