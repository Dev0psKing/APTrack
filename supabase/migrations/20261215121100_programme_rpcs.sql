-- =============================================================================
-- 20261215121100_programme_rpcs.sql
--
-- Purpose
--   The only write paths for programme intelligence, plus the readiness read
--   the accreditation dashboard calls.
--
-- Contracts
--   docs/permissions-matrix.md  programmes, staff_programme_assignments,
--     programme_benchmarks rows
--   docs/architecture-decisions.md  ADR-003 canonical content and immutability
--   docs/policy-format.md  "Qualification level (derived, not authoritative)"
--   AGENTS.md invariants 1, 2, 3 and 4.
--
-- Design notes
--   1. Every function is SECURITY DEFINER with `search_path = ''`. It therefore
--      bypasses RLS and must re-check role, institution and department inside
--      the body. institution_id always comes from
--      public.current_institution_id(), never from a caller argument.
--   2. `get_programme_readiness` accepts p_institution_id for transport only.
--      The value must equal the claim or the function raises TENANT_MISMATCH.
--      That guard uses IS DISTINCT FROM and an explicit null check, because
--      `NULL != NULL` is NULL and would let a token without an institution
--      through.
--   3. The denominator is COUNT(spa.id), not COUNT(*), so an empty programme
--      produces NULL percentages rather than 0/1. Ratio gaps are only emitted
--      when assignments exist; an empty programme emits STAFFING.EMPTY.
--   4. PhD counting is verified-only and level >= 3. An unverified or
--      long-form award has level NULL and cannot count.
--   5. `assign_staff_to_programme` upserts on (staff_id, programme_id, role).
--      A repeat call updates teaching_load and reopens an ended assignment.
--   6. Benchmarks are never updated. A change is a new version plus
--      `repoint_programme_benchmark`.
--
-- Rollback (not auto-executed; destructive, back up first)
--   begin;
--   drop function if exists public.get_programme_readiness(uuid);
--   drop function if exists public.repoint_programme_benchmark(uuid, uuid);
--   drop function if exists public.create_programme_benchmark(text, numeric, numeric, jsonb);
--   drop function if exists public.unassign_staff_from_programme(uuid, uuid, text, text);
--   drop function if exists public.assign_staff_to_programme(uuid, uuid, text, numeric);
--   commit;
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- assign_staff_to_programme
--
-- Caller: HoD or Central Admin. A HoD may act when the programme is in their
-- department, or when the staff member is in their department. The second
-- branch is what lets a CS HoD place their own lecturer on an adjunct
-- assignment in another department's programme.
-- ---------------------------------------------------------------------------
create or replace function public.assign_staff_to_programme(
  p_staff_id uuid,
  p_programme_id uuid,
  p_role text,
  p_teaching_load numeric default 0
)
returns public.staff_programme_assignments
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_department_id uuid := public.current_department_id();
  v_staff public.staff_records%rowtype;
  v_programme public.programmes%rowtype;
  v_row public.staff_programme_assignments%rowtype;
begin
  if v_role is null or v_role not in ('hod', 'central_admin') then
    raise exception 'only a head of department or central admin may assign staff to a programme'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  if public.current_user_id() is null then
    raise exception 'caller has no user identity' using errcode = '42501';
  end if;

  if p_role is null or p_role not in ('core', 'adjunct', 'visiting') then
    raise exception 'unknown assignment role %', coalesce(p_role, '(null)')
      using errcode = '22023';
  end if;

  if p_teaching_load is null or p_teaching_load < 0 then
    raise exception 'teaching_load must be zero or greater'
      using errcode = '22023';
  end if;

  select * into v_staff
  from public.staff_records
  where id = p_staff_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'staff record % not found in caller institution', p_staff_id
      using errcode = '42501';
  end if;

  select * into v_programme
  from public.programmes
  where id = p_programme_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'programme % not found in caller institution', p_programme_id
      using errcode = '42501';
  end if;

  if v_role = 'hod'
     and v_department_id is distinct from v_programme.department_id
     and v_department_id is distinct from v_staff.department_id then
    raise exception 'a head of department may assign only within their own department or their own staff'
      using errcode = '42501';
  end if;

  insert into public.staff_programme_assignments (
    institution_id, staff_id, programme_id, role, teaching_load, assigned_by
  ) values (
    v_institution_id, v_staff.id, v_programme.id, p_role, p_teaching_load, public.current_user_id()
  )
  on conflict (staff_id, programme_id, role) do update
    set teaching_load = excluded.teaching_load,
        assigned_at = now(),
        assigned_by = public.current_user_id(),
        ended_at = null,
        ended_by = null,
        end_reason = null
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'staff_programme.assigned',
    'staff_programme_assignment',
    v_row.id,
    jsonb_build_object(
      'staff_id', v_row.staff_id,
      'programme_id', v_row.programme_id,
      'role', v_row.role,
      'teaching_load', v_row.teaching_load,
      'assigned_by', public.current_user_id()
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- unassign_staff_from_programme
--
-- Ends an assignment. The row is retained so a historical readiness figure can
-- still resolve the staffing composition it was built from.
-- ---------------------------------------------------------------------------
create or replace function public.unassign_staff_from_programme(
  p_staff_id uuid,
  p_programme_id uuid,
  p_role text,
  p_reason text
)
returns public.staff_programme_assignments
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_department_id uuid := public.current_department_id();
  v_staff public.staff_records%rowtype;
  v_programme public.programmes%rowtype;
  v_row public.staff_programme_assignments%rowtype;
begin
  if v_role is null or v_role not in ('hod', 'central_admin') then
    raise exception 'only a head of department or central admin may end a programme assignment'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  if public.current_user_id() is null then
    raise exception 'caller has no user identity' using errcode = '42501';
  end if;

  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'an unassignment reason is required' using errcode = '22023';
  end if;

  select * into v_staff
  from public.staff_records
  where id = p_staff_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'staff record % not found in caller institution', p_staff_id
      using errcode = '42501';
  end if;

  select * into v_programme
  from public.programmes
  where id = p_programme_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'programme % not found in caller institution', p_programme_id
      using errcode = '42501';
  end if;

  if v_role = 'hod'
     and v_department_id is distinct from v_programme.department_id
     and v_department_id is distinct from v_staff.department_id then
    raise exception 'a head of department may end only assignments in their own department or for their own staff'
      using errcode = '42501';
  end if;

  select * into v_row
  from public.staff_programme_assignments
  where staff_id = p_staff_id
    and programme_id = p_programme_id
    and role = p_role
    and institution_id = v_institution_id
    and ended_at is null
  for update;

  if not found then
    raise exception 'active assignment not found for staff % on programme %', p_staff_id, p_programme_id
      using errcode = '42501';
  end if;

  update public.staff_programme_assignments
  set ended_at = now(),
      ended_by = public.current_user_id(),
      end_reason = btrim(p_reason)
  where id = v_row.id
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'staff_programme.unassigned',
    'staff_programme_assignment',
    v_row.id,
    jsonb_build_object(
      'staff_id', v_row.staff_id,
      'programme_id', v_row.programme_id,
      'role', v_row.role,
      'unassigned_by', public.current_user_id(),
      'reason', v_row.end_reason
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- create_programme_benchmark
--
-- Central Admin only. A version is immutable once inserted; the unique
-- (institution_id, version) constraint makes a duplicate a hard error, not a
-- silent overwrite.
-- ---------------------------------------------------------------------------
create or replace function public.create_programme_benchmark(
  p_version text,
  p_phd_pct_min numeric,
  p_senior_lecturer_ratio_min numeric,
  p_source_ref jsonb
)
returns public.programme_benchmarks
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_row public.programme_benchmarks%rowtype;
begin
  if v_role is distinct from 'central_admin' then
    raise exception 'only a central admin may create a programme benchmark'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  if public.current_user_id() is null then
    raise exception 'caller has no user identity' using errcode = '42501';
  end if;

  if p_version is null or length(btrim(p_version)) = 0 then
    raise exception 'a benchmark version is required' using errcode = '22023';
  end if;

  if p_phd_pct_min is null or p_phd_pct_min < 0 or p_phd_pct_min > 100 then
    raise exception 'phd_pct_min must be between 0 and 100'
      using errcode = '22023';
  end if;

  if p_senior_lecturer_ratio_min is null
     or p_senior_lecturer_ratio_min < 0
     or p_senior_lecturer_ratio_min > 100 then
    raise exception 'senior_lecturer_ratio_min must be between 0 and 100'
      using errcode = '22023';
  end if;

  insert into public.programme_benchmarks (
    institution_id, version, phd_pct_min, senior_lecturer_ratio_min,
    source_ref, created_by
  ) values (
    v_institution_id, btrim(p_version), p_phd_pct_min,
    p_senior_lecturer_ratio_min, p_source_ref, public.current_user_id()
  )
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'programme_benchmark.created',
    'programme_benchmark',
    v_row.id,
    jsonb_build_object(
      'institution_id', v_row.institution_id,
      'version', v_row.version,
      'phd_pct_min', v_row.phd_pct_min,
      'senior_lecturer_ratio_min', v_row.senior_lecturer_ratio_min,
      'source_ref', v_row.source_ref,
      'created_by', public.current_user_id()
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- repoint_programme_benchmark
--
-- Central Admin only. Moves one programme to a new benchmark version. The old
-- and new version strings are captured in the audit event so the change is
-- readable without joining historical rows.
-- ---------------------------------------------------------------------------
create or replace function public.repoint_programme_benchmark(
  p_programme_id uuid,
  p_benchmark_id uuid
)
returns public.programmes
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_programme public.programmes%rowtype;
  v_old public.programme_benchmarks%rowtype;
  v_new public.programme_benchmarks%rowtype;
begin
  if v_role is distinct from 'central_admin' then
    raise exception 'only a central admin may repoint a programme benchmark'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  if public.current_user_id() is null then
    raise exception 'caller has no user identity' using errcode = '42501';
  end if;

  select * into v_programme
  from public.programmes
  where id = p_programme_id
    and institution_id = v_institution_id
  for update;

  if not found then
    raise exception 'programme % not found in caller institution', p_programme_id
      using errcode = '42501';
  end if;

  select * into v_new
  from public.programme_benchmarks
  where id = p_benchmark_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'benchmark % not found in caller institution', p_benchmark_id
      using errcode = '42501';
  end if;

  if v_new.id = v_programme.current_benchmark_version_id then
    raise exception 'programme % already points to benchmark %', p_programme_id, p_benchmark_id
      using errcode = '22023';
  end if;

  select * into v_old
  from public.programme_benchmarks
  where id = v_programme.current_benchmark_version_id;

  update public.programmes
  set current_benchmark_version_id = v_new.id
  where id = v_programme.id
  returning * into v_programme;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'programme.benchmark_repointed',
    'programme',
    v_programme.id,
    jsonb_build_object(
      'programme_id', v_programme.id,
      'from_version', v_old.version,
      'to_version', v_new.version,
      'repointed_by', public.current_user_id()
    )
  );

  return v_programme;
end;
$function$;

-- ---------------------------------------------------------------------------
-- get_programme_readiness
--
-- Caller: HoD (own department) or Central Admin (institution). Faculty is
-- refused. The tenant argument is transport only and must match the claim.
--
-- Output column names are the integration contract with
-- apps/web/src/server/accreditation.ts. sl_ratio_* is the transport alias for
-- programme_benchmarks.senior_lecturer_ratio_min.
-- ---------------------------------------------------------------------------
create or replace function public.get_programme_readiness(
  p_institution_id uuid
)
returns table (
  programme_code text,
  phd_pct_actual double precision,
  phd_pct_required double precision,
  sl_ratio_actual double precision,
  sl_ratio_required double precision,
  gaps jsonb
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
begin
  if p_institution_id is null
     or v_institution_id is null
     or p_institution_id is distinct from v_institution_id then
    raise exception 'TENANT_MISMATCH' using errcode = '42501';
  end if;

  if v_role is null or v_role not in ('hod', 'central_admin') then
    raise exception 'only a head of department or central admin may read programme readiness'
      using errcode = '42501';
  end if;

  return query
  with active as (
    select
      p.id as programme_id,
      p.code as programme_code,
      p.department_id,
      p.current_benchmark_version_id,
      count(spa.id) as assignment_count,
      count(spa.id) filter (
        where exists (
          select 1
          from public.staff_qualifications sq
          where sq.staff_id = spa.staff_id
            and sq.institution_id = spa.institution_id
            and sq.verified = true
            and sq.level >= 3
        )
      ) as phd_count,
      count(spa.id) filter (
        where exists (
          select 1
          from public.staff_records sr
          where sr.id = spa.staff_id
            and sr.institution_id = spa.institution_id
            and sr.current_rank = 'Senior Lecturer'
        )
      ) as sl_count,
      b.phd_pct_min,
      b.senior_lecturer_ratio_min,
      b.source_ref
    from public.programmes p
    join public.programme_benchmarks b
      on b.id = p.current_benchmark_version_id
     and b.institution_id = p.institution_id
    left join public.staff_programme_assignments spa
      on spa.programme_id = p.id
     and spa.institution_id = p.institution_id
     and spa.ended_at is null
    where p.institution_id = p_institution_id
      and (
        v_role = 'central_admin'
        or (v_role = 'hod' and p.department_id = public.current_department_id())
      )
    group by
      p.id, p.code, p.department_id, p.current_benchmark_version_id,
      b.phd_pct_min, b.senior_lecturer_ratio_min, b.source_ref
  ),
  metrics as (
    select
      a.programme_id,
      a.programme_code,
      a.assignment_count,
      a.phd_count,
      a.sl_count,
      a.phd_pct_min,
      a.senior_lecturer_ratio_min,
      a.source_ref,
      case
        when a.assignment_count = 0 then null
        else (a.phd_count::double precision / a.assignment_count) * 100
      end as phd_pct_actual,
      case
        when a.assignment_count = 0 then null
        else (a.sl_count::double precision / a.assignment_count) * 100
      end as sl_ratio_actual
    from active a
  )
  select
    m.programme_code,
    m.phd_pct_actual,
    m.phd_pct_min::double precision,
    m.sl_ratio_actual,
    m.senior_lecturer_ratio_min::double precision,
    case
      when m.assignment_count = 0 then
        jsonb_build_array(
          jsonb_build_object(
            'type', 'STAFFING.EMPTY',
            'message', 'No core staff assigned',
            'sourceRef', m.source_ref
          )
        )
      else
        coalesce(
          (
            select jsonb_agg(g order by g ->> 'type')
            from (
              select jsonb_build_object(
                'type', 'PHD.RATIO',
                'message', format(
                  'PhD staffing is %s%%, below the required %s%%.',
                  round(m.phd_pct_actual::numeric, 2),
                  m.phd_pct_min
                ),
                'sourceRef', m.source_ref
              ) as g
              where m.phd_pct_actual < m.phd_pct_min
              union all
              select jsonb_build_object(
                'type', 'SL.RATIO',
                'message', format(
                  'Senior Lecturer ratio is %s%%, below the required %s%%.',
                  round(m.sl_ratio_actual::numeric, 2),
                  m.senior_lecturer_ratio_min
                ),
                'sourceRef', m.source_ref
              ) as g
              where m.sl_ratio_actual < m.senior_lecturer_ratio_min
            ) gaps
          ),
          '[]'::jsonb
        )
    end
  from metrics m
  order by m.programme_code;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function public.assign_staff_to_programme(uuid, uuid, text, numeric)
  from public, anon;
grant execute on function public.assign_staff_to_programme(uuid, uuid, text, numeric)
  to authenticated;

revoke all on function public.unassign_staff_from_programme(uuid, uuid, text, text)
  from public, anon;
grant execute on function public.unassign_staff_from_programme(uuid, uuid, text, text)
  to authenticated;

revoke all on function public.create_programme_benchmark(text, numeric, numeric, jsonb)
  from public, anon;
grant execute on function public.create_programme_benchmark(text, numeric, numeric, jsonb)
  to authenticated;

revoke all on function public.repoint_programme_benchmark(uuid, uuid)
  from public, anon;
grant execute on function public.repoint_programme_benchmark(uuid, uuid)
  to authenticated;

revoke all on function public.get_programme_readiness(uuid)
  from public, anon;
grant execute on function public.get_programme_readiness(uuid)
  to authenticated;

commit;
