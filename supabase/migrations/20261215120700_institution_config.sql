-- =============================================================================
-- 20261215120700_institution_config.sql
--
-- Purpose
--   Tenant configuration surface for branding, default theme and the
--   department list. `institution_config` is a read-only, invoker-rights view
--   over the configurable columns of `institutions` plus the tenant's
--   departments; `update_institution_config()` is the sole write path for the
--   configurable institution columns (brand, theme_default).
--
-- Contracts
--   docs/permissions-matrix.md  "institution_config" rows: Read Yes (inst) for
--     all three roles, Update Central Admin only, audited as
--     institution_config.updated
--   docs/architecture-decisions.md  ADR-002 decision 2 (brand shape
--     `{ "primary": "#RRGGBB", "preset": string | null }`, tenant brand comes
--     from `institutions` at runtime, writes through the function, name and
--     slug are not configurable); ADR-001 (views use `security_invoker = true`);
--     ADR-003 (enumerated audit action `institution_config.updated`)
--
-- Design notes
--   1. The view is created WITH (security_invoker = true), so PostgreSQL
--      evaluates the underlying `institutions` and `departments` RLS policies
--      as the calling role. A user with no institution claim sees zero rows; a
--      user in tenant B sees tenant B's row only, never tenant A's.
--   2. Columns: institution_id, brand, theme_default and departments (a JSON
--      array of {id, code, name} ordered by code). Name and slug are
--      deliberately omitted: they are not configurable, and callers that need
--      display metadata read `institutions` directly under its own policy.
--   3. `update_institution_config()` is SECURITY DEFINER, sets
--      `search_path = ''`, and checks role = 'central_admin', a non-null
--      institution claim and an authenticated subject before touching a row.
--   4. p_brand is null to leave the brand unchanged, or a strict object:
--      allowed keys are `primary` (required, `#RRGGBB`) and `preset` (string or
--      null). The stored brand is normalised to always carry both keys so it
--      matches the BrandConfig shape `src/lib/theme.ts` expects. p_theme_default
--      is null to leave the theme unchanged, or 'light'/'dark'.
--   5. Both arguments null raises 22023. When the requested values already
--      match the stored row the function returns the row without writing or
--      auditing, mirroring the idempotent no-op of activate_policy_version().
--      Otherwise it updates the row and appends exactly one
--      `institution_config.updated` event with the changed keys and before and
--      after values, in the same transaction.
--   6. `authenticated` holds SELECT on the view only. The base tables already
--      grant SELECT only, so a direct UPDATE of `institutions` is denied at the
--      grant level.
--
-- Rollback (not auto-executed)
--   begin;
--   drop function if exists public.update_institution_config(jsonb, text);
--   drop view if exists public.institution_config;
--   commit;
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- institution_config view
-- ---------------------------------------------------------------------------
create view public.institution_config
with (security_invoker = true)
as
select
  i.id as institution_id,
  i.brand,
  i.theme_default,
  coalesce(
    (
      select jsonb_agg(
        jsonb_build_object('id', d.id, 'code', d.code, 'name', d.name)
        order by d.code
      )
      from public.departments d
      where d.institution_id = i.id
    ),
    '[]'::jsonb
  ) as departments
from public.institutions i;

comment on view public.institution_config is
  'Invoker-rights read view of tenant configuration: brand, theme_default and departments. Writes go through update_institution_config().';

revoke all on public.institution_config from public, anon, authenticated;
grant select on public.institution_config to authenticated;

-- ---------------------------------------------------------------------------
-- update_institution_config
-- ---------------------------------------------------------------------------
create or replace function public.update_institution_config(
  p_brand jsonb,
  p_theme_default text
)
returns public.institutions
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_row public.institutions%rowtype;
  v_previous_brand jsonb;
  v_previous_theme_default text;
  v_new_brand jsonb := null;
  v_primary text;
  v_preset text;
  v_preset_json jsonb;
  v_key text;
  v_changed text[] := array[]::text[];
begin
  if v_role is distinct from 'central_admin' then
    raise exception 'only a central admin may update institution configuration'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim'
      using errcode = '42501';
  end if;

  if public.current_user_id() is null then
    raise exception 'caller has no authenticated subject'
      using errcode = '42501';
  end if;

  if p_brand is null and p_theme_default is null then
    raise exception 'at least one of p_brand or p_theme_default is required'
      using errcode = '22023';
  end if;

  -- Validate and normalise brand before locking or mutating anything.
  if p_brand is not null then
    if jsonb_typeof(p_brand) <> 'object' then
      raise exception 'brand must be a JSON object'
        using errcode = '22023';
    end if;

    for v_key in select jsonb_object_keys(p_brand) loop
      if v_key not in ('primary', 'preset') then
        raise exception 'unknown brand key: %', v_key
          using errcode = '22023';
      end if;
    end loop;

    if not (p_brand ? 'primary')
       or jsonb_typeof(p_brand -> 'primary') <> 'string' then
      raise exception 'brand.primary is required and must be a string'
        using errcode = '22023';
    end if;

    v_primary := p_brand ->> 'primary';
    if v_primary !~ '^#[0-9A-Fa-f]{6}$' then
      raise exception 'brand.primary must be a #RRGGBB hex colour'
        using errcode = '22023';
    end if;

    v_preset_json := 'null'::jsonb;

    if p_brand ? 'preset' then
      if jsonb_typeof(p_brand -> 'preset') = 'string' then
        v_preset := btrim(p_brand ->> 'preset');
        if length(v_preset) = 0 then
          raise exception 'brand.preset cannot be blank'
            using errcode = '22023';
        end if;
        v_preset_json := to_jsonb(v_preset);
      elsif jsonb_typeof(p_brand -> 'preset') <> 'null' then
        raise exception 'brand.preset must be a string or null'
          using errcode = '22023';
      end if;
    end if;

    v_new_brand := jsonb_build_object(
      'primary', v_primary,
      'preset', v_preset_json
    );
  end if;

  if p_theme_default is not null
     and p_theme_default not in ('light', 'dark') then
    raise exception 'theme_default must be light or dark'
      using errcode = '22023';
  end if;

  select * into v_row
  from public.institutions
  where id = v_institution_id
  for update;

  if not found then
    raise exception 'institution % not found', v_institution_id
      using errcode = '42501';
  end if;

  if v_new_brand is not null and v_new_brand is distinct from v_row.brand then
    v_changed := array_append(v_changed, 'brand');
  end if;

  if p_theme_default is not null
     and p_theme_default is distinct from v_row.theme_default then
    v_changed := array_append(v_changed, 'theme_default');
  end if;

  if coalesce(array_length(v_changed, 1), 0) = 0 then
    return v_row;
  end if;

  v_previous_brand := v_row.brand;
  v_previous_theme_default := v_row.theme_default;

  update public.institutions
  set brand = coalesce(v_new_brand, brand),
      theme_default = coalesce(p_theme_default, theme_default)
  where id = v_institution_id
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'institution_config.updated',
    'institution',
    v_institution_id,
    jsonb_build_object(
      'institution_id', v_institution_id,
      'changed', to_jsonb(v_changed),
      'brand', v_row.brand,
      'theme_default', v_row.theme_default,
      'previous_brand', v_previous_brand,
      'previous_theme_default', v_previous_theme_default
    )
  );

  return v_row;
end;
$function$;

revoke all on function public.update_institution_config(jsonb, text)
  from public, anon;
grant execute on function public.update_institution_config(jsonb, text)
  to authenticated;

commit;
