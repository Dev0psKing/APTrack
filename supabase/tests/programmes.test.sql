-- =============================================================================
-- supabase/tests/programmes.test.sql
--
-- Purpose
--   Proves the programme intelligence contract end to end:
--     * the three programme tables are tenant-owned, FORCE RLS and grant
--       SELECT only to authenticated; writes exist only through the five
--       SECURITY DEFINER functions with an empty search_path;
--     * `staff_qualifications.level` is a generated column with the documented
--       canonical-award mapping, and a long-form award stays NULL;
--     * a benchmark version is immutable: UPDATE and DELETE raise 55000, and
--       the synthetic source_ref label is enforced by the table check;
--     * the bounded seed exception produces exactly one verified PhD, one
--       staff_qualification.seed_verified audit event and an intact chain;
--     * HoD, Faculty and Central Admin reads follow docs/permissions-matrix.md,
--       including the department filter and the Faculty own-assignment rule;
--     * get_programme_readiness() returns NULL percentages plus STAFFING.EMPTY
--       for an unstaffed programme, counts only verified level >= 3 awards,
--       refuses Faculty, and raises TENANT_MISMATCH for a forged institution
--       argument (including NULL);
--     * the write RPCs enforce role, department and tenant, upsert on
--       (staff_id, programme_id, role), end rather than delete assignments,
--       keep benchmarks immutable, and append the exact ADR-003 audit payload.
--
-- Contracts
--   docs/permissions-matrix.md  programmes, staff_programme_assignments,
--     programme_benchmarks rows; cross-cutting rules 1 to 3
--   docs/architecture-decisions.md  ADR-003 canonical content and immutability,
--     programme readiness notes
--   docs/policy-format.md  "Qualification level (derived, not authoritative)"
--   docs/ai-extraction-contract.md  "Seed Data Verification Exception"
--   AGENTS.md invariants 1, 2, 3, 4 and 5
--
-- Design notes
--   * Seeded tenant A is used exactly as the contract requires for readiness:
--     docs/policy-format.md forbids a test from inserting a verified
--     qualification directly, so the verified PhD assertion reads the row the
--     seed exception created.
--   * Two dedicated tenants 8888.../8889... exercise cross-tenant and
--     department rules without touching the demo rows. Their qualifications
--     are unverified, so PhD counting there proves the verified-only rule.
--   * Role/JWT probes follow the helper pattern established by rls.test.sql
--     and extraction.test.sql: claims are set through request.jwt.claims, the
--     query runs as authenticated, and the role is reset before the assertion
--     is emitted. Everything rolls back.
--   * Run under real pgTAP:  supabase test db  (or pg_prove).
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Local role/JWT probe helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create or replace function public.test_programme_count_as(
  p_role text,
  p_claims jsonb,
  p_sql text
)
returns bigint
language plpgsql
as $function$
declare
  v_count bigint;
begin
  perform set_config('request.jwt.claims', coalesce(p_claims::text, '{}'), true);
  execute format('set local role %I', p_role);

  begin
    execute p_sql into v_count;
  exception when others then
    execute 'reset role';
    perform set_config('request.jwt.claims', '', true);
    raise;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_count;
end;
$function$;

-- Executes one statement as a role and returns 'ok' or 'err:<sqlstate>:<msg>'.
create or replace function public.test_programme_exec_as(
  p_role text,
  p_claims jsonb,
  p_sql text
)
returns text
language plpgsql
as $function$
declare
  v_out text;
begin
  perform set_config('request.jwt.claims', coalesce(p_claims::text, '{}'), true);
  execute format('set local role %I', p_role);

  begin
    execute p_sql;
    v_out := 'ok';
  exception when others then
    v_out := 'err:' || sqlstate || ':' || sqlerrm;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_out;
end;
$function$;

-- Executes one query expected to return a single jsonb value.
create or replace function public.test_programme_json_as(
  p_role text,
  p_claims jsonb,
  p_sql text
)
returns jsonb
language plpgsql
as $function$
declare
  v_value jsonb;
  v_out jsonb;
begin
  perform set_config('request.jwt.claims', coalesce(p_claims::text, '{}'), true);
  execute format('set local role %I', p_role);

  begin
    execute p_sql into v_value;
    v_out := jsonb_build_object('kind', 'value', 'value', v_value);
  exception when others then
    v_out := jsonb_build_object(
      'kind', 'error',
      'sqlstate', sqlstate,
      'message', sqlerrm
    );
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_out;
end;
$function$;

-- Calls get_programme_readiness() as authenticated and returns the array.
create or replace function public.test_programme_readiness_as(
  p_claims jsonb,
  p_institution_id uuid
)
returns jsonb
language plpgsql
as $function$
declare
  v_value jsonb;
  v_out jsonb;
begin
  perform set_config('request.jwt.claims', coalesce(p_claims::text, '{}'), true);
  execute 'set local role authenticated';

  begin
    select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
    into v_value
    from public.get_programme_readiness(p_institution_id) r;

    v_out := jsonb_build_object('kind', 'value', 'value', v_value);
  exception when others then
    v_out := jsonb_build_object(
      'kind', 'error',
      'sqlstate', sqlstate,
      'message', sqlerrm
    );
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_out;
end;
$function$;

-- One compact line per programme so an assertion reads as a contract.
create or replace function public.test_programme_summary(p_result jsonb)
returns text
language sql
immutable
as $function$
  select coalesce(string_agg(
    r.programme_code || ':' ||
    coalesce(r.phd_pct_actual::text, 'NULL') || '/' ||
    coalesce(r.phd_pct_required::text, 'NULL') || ':' ||
    coalesce(r.sl_ratio_actual::text, 'NULL') || '/' ||
    coalesce(r.sl_ratio_required::text, 'NULL') || ':' ||
    coalesce((
      select string_agg(g ->> 'type', '+' order by g ->> 'type')
      from jsonb_array_elements(r.gaps) g
    ), 'NONE'),
    ',' order by r.programme_code
  ))
  from jsonb_to_recordset(p_result) as r(
    programme_code text,
    phd_pct_actual double precision,
    phd_pct_required double precision,
    sl_ratio_actual double precision,
    sl_ratio_required double precision,
    gaps jsonb
  );
$function$;

-- ---------------------------------------------------------------------------
-- Dedicated programme test fixtures: two tenants, two departments in A
-- ---------------------------------------------------------------------------
insert into public.institutions (id, slug, name, brand, theme_default) values
  ('88888888-8888-4888-8888-888888888888', 'programme-univ-a', 'PROGRAMME_UNIV_A',
   '{"primary":"#1F4E79","preset":null}'::jsonb, 'light'),
  ('88899999-8889-4889-8889-888999999999', 'programme-univ-b', 'PROGRAMME_UNIV_B',
   '{"primary":"#7A1F3D","preset":"Sovereign"}'::jsonb, 'dark');

insert into public.departments (id, institution_id, code, name) values
  ('88000000-0000-4000-8000-000000000001',
   '88888888-8888-4888-8888-888888888888', 'CS', 'Computer Science'),
  ('88000000-0000-4000-8000-000000000002',
   '88888888-8888-4888-8888-888888888888', 'MTH', 'Mathematics'),
  ('89000000-0000-4000-8000-000000000001',
   '88899999-8889-4889-8889-888999999999', 'CS', 'Computer Science');

insert into auth.users (id, email) values
  ('8a000000-0000-4000-8000-000000000001', 'admin@programme-a.test'),
  ('8a000000-0000-4000-8000-000000000002', 'hod.cs@programme-a.test'),
  ('8a000000-0000-4000-8000-000000000003', 'hod.mth@programme-a.test'),
  ('8a000000-0000-4000-8000-000000000004', 'faculty@programme-a.test'),
  ('8a000000-0000-4000-8000-000000000005', 'lecturer@programme-a.test'),
  ('8b000000-0000-4000-8000-000000000001', 'admin@programme-b.test'),
  ('8b000000-0000-4000-8000-000000000002', 'hod@programme-b.test'),
  ('8b000000-0000-4000-8000-000000000003', 'faculty@programme-b.test');

insert into public.staff_records (
  id, institution_id, department_id, user_id, staff_number, full_name, email,
  current_rank, appointment_start_date
) values
  ('8a200000-0000-4000-8000-000000000001',
   '88888888-8888-4888-8888-888888888888',
   '88000000-0000-4000-8000-000000000001',
   '8a000000-0000-4000-8000-000000000004',
   'P-A-001', 'Synthetic Senior Lecturer A', 'faculty@programme-a.test',
   'Senior Lecturer', '2014-01-01'),
  ('8a200000-0000-4000-8000-000000000002',
   '88888888-8888-4888-8888-888888888888',
   '88000000-0000-4000-8000-000000000001',
   '8a000000-0000-4000-8000-000000000005',
   'P-A-002', 'Synthetic Lecturer A', 'lecturer@programme-a.test',
   'Lecturer', '2019-01-01'),
  ('8b200000-0000-4000-8000-000000000001',
   '88899999-8889-4889-8889-888999999999',
   '89000000-0000-4000-8000-000000000001',
   '8b000000-0000-4000-8000-000000000003',
   'P-B-001', 'Synthetic Lecturer B', 'faculty@programme-b.test',
   'Lecturer', '2019-01-01');

insert into public.staff_qualifications (
  id, institution_id, staff_id, award, institution_name, year, verified
) values
  ('8a300000-0000-4000-8000-000000000001',
   '88888888-8888-4888-8888-888888888888',
   '8a200000-0000-4000-8000-000000000001', 'PhD',
   'Synthetic University A', 2013, false),
  ('8a300000-0000-4000-8000-000000000002',
   '88888888-8888-4888-8888-888888888888',
   '8a200000-0000-4000-8000-000000000002', 'MSc',
   'Synthetic University A', 2017, false),
  ('8b300000-0000-4000-8000-000000000001',
   '88899999-8889-4889-8889-888999999999',
   '8b200000-0000-4000-8000-000000000001', 'PhD',
   'Synthetic University B', 2018, false);

-- Canonical-award level mapping and the long-form NULL rule. All unverified,
-- so they cannot affect the readiness percentages below.
insert into public.staff_qualifications (
  id, institution_id, staff_id, award, institution_name, year, verified
) values
  ('8d000000-0000-4000-8000-000000000001',
   '88888888-8888-4888-8888-888888888888',
   '8a200000-0000-4000-8000-000000000002', 'BSc',
   'Synthetic University A', 2015, false),
  ('8d000000-0000-4000-8000-000000000002',
   '88888888-8888-4888-8888-888888888888',
   '8a200000-0000-4000-8000-000000000002', 'Diploma',
   'Synthetic Polytechnic A', 2012, false),
  ('8d000000-0000-4000-8000-000000000003',
   '88888888-8888-4888-8888-888888888888',
   '8a200000-0000-4000-8000-000000000002', 'MPhil',
   'Synthetic University A', 2017, false),
  ('8d000000-0000-4000-8000-000000000004',
   '88888888-8888-4888-8888-888888888888',
   '8a200000-0000-4000-8000-000000000002', 'DBA',
   'Synthetic Business School A', 2020, false),
  ('8d000000-0000-4000-8000-000000000005',
   '88888888-8888-4888-8888-888888888888',
   '8a200000-0000-4000-8000-000000000002', 'Doctor of Philosophy',
   'Synthetic University A', 2021, false);

insert into public.programme_benchmarks (
  id, institution_id, version, phd_pct_min, senior_lecturer_ratio_min,
  source_ref, created_by
) values
  ('8e000000-0000-4000-8000-000000000001',
   '88888888-8888-4888-8888-888888888888', 'prog-a-v1', 60.00, 50.00,
   '{"document":"SYNTHETIC-MVP-2026-12 - NOT REAL NUC CRITERIA","version":"prog-a-v1","section":"Programme fixture"}'::jsonb,
   '8a000000-0000-4000-8000-000000000001'),
  ('8e000000-0000-4000-8000-000000000002',
   '88899999-8889-4889-8889-888999999999', 'prog-b-v1', 50.00, 40.00,
   '{"document":"SYNTHETIC-MVP-2026-12 - NOT REAL NUC CRITERIA","version":"prog-b-v1","section":"Programme fixture"}'::jsonb,
   '8b000000-0000-4000-8000-000000000001');

insert into public.programmes (
  id, institution_id, department_id, code, name, level,
  current_benchmark_version_id
) values
  ('8f000000-0000-4000-8000-000000000001',
   '88888888-8888-4888-8888-888888888888',
   '88000000-0000-4000-8000-000000000001', 'CS-P',
   'BSc Computer Science', 'undergraduate',
   '8e000000-0000-4000-8000-000000000001'),
  ('8f000000-0000-4000-8000-000000000002',
   '88888888-8888-4888-8888-888888888888',
   '88000000-0000-4000-8000-000000000002', 'MTH-P',
   'BSc Mathematics', 'undergraduate',
   '8e000000-0000-4000-8000-000000000001'),
  ('8f000000-0000-4000-8000-000000000003',
   '88899999-8889-4889-8889-888999999999',
   '89000000-0000-4000-8000-000000000001', 'B-CS-P',
   'BSc Computer Science', 'undergraduate',
   '8e000000-0000-4000-8000-000000000002');

insert into public.staff_programme_assignments (
  id, institution_id, staff_id, programme_id, role, teaching_load, assigned_by
) values
  ('8a400000-0000-4000-8000-000000000001',
   '88888888-8888-4888-8888-888888888888',
   '8a200000-0000-4000-8000-000000000001',
   '8f000000-0000-4000-8000-000000000001',
   'core', 12.00, '8a000000-0000-4000-8000-000000000001'),
  ('8a400000-0000-4000-8000-000000000002',
   '88888888-8888-4888-8888-888888888888',
   '8a200000-0000-4000-8000-000000000002',
   '8f000000-0000-4000-8000-000000000001',
   'core', 10.00, '8a000000-0000-4000-8000-000000000001'),
  ('8b400000-0000-4000-8000-000000000001',
   '88899999-8889-4889-8889-888999999999',
   '8b200000-0000-4000-8000-000000000001',
   '8f000000-0000-4000-8000-000000000003',
   'core', 12.00, '8b000000-0000-4000-8000-000000000001');

-- ---------------------------------------------------------------------------
-- Role/JWT tokens. Seed subjects resolve through auth.users by email, because
-- seed.sql never inserts those accounts; dedicated subjects are fixtures.
-- ---------------------------------------------------------------------------
create temp table programme_tokens (
  token_name text primary key,
  claims jsonb not null
) on commit drop;

insert into programme_tokens (token_name, claims)
select 'seed_admin',
  jsonb_build_object(
    'sub', (select id from auth.users where email = 'admin@a.test'),
    'app_metadata', jsonb_build_object(
      'institution_id', '5eed0000-0000-4000-8000-000000000001',
      'role', 'central_admin'
    )
  )
union all
select 'seed_hod_cs',
  jsonb_build_object(
    'sub', (select id from auth.users where email = 'hod@a.test'),
    'app_metadata', jsonb_build_object(
      'institution_id', '5eed0000-0000-4000-8000-000000000001',
      'role', 'hod',
      'department_id', '5eed0001-0000-4000-8000-000000000001'
    )
  )
union all
select 'seed_faculty',
  jsonb_build_object(
    'sub', (select id from auth.users where email = 'faculty@a.test'),
    'app_metadata', jsonb_build_object(
      'institution_id', '5eed0000-0000-4000-8000-000000000001',
      'role', 'faculty'
    )
  )
union all
select 'admin_a',
  jsonb_build_object(
    'sub', '8a000000-0000-4000-8000-000000000001',
    'app_metadata', jsonb_build_object(
      'institution_id', '88888888-8888-4888-8888-888888888888',
      'role', 'central_admin'
    )
  )
union all
select 'hod_cs_a',
  jsonb_build_object(
    'sub', '8a000000-0000-4000-8000-000000000002',
    'app_metadata', jsonb_build_object(
      'institution_id', '88888888-8888-4888-8888-888888888888',
      'role', 'hod',
      'department_id', '88000000-0000-4000-8000-000000000001'
    )
  )
union all
select 'hod_mth_a',
  jsonb_build_object(
    'sub', '8a000000-0000-4000-8000-000000000003',
    'app_metadata', jsonb_build_object(
      'institution_id', '88888888-8888-4888-8888-888888888888',
      'role', 'hod',
      'department_id', '88000000-0000-4000-8000-000000000002'
    )
  )
union all
select 'faculty_a',
  jsonb_build_object(
    'sub', '8a000000-0000-4000-8000-000000000004',
    'app_metadata', jsonb_build_object(
      'institution_id', '88888888-8888-4888-8888-888888888888',
      'role', 'faculty'
    )
  )
union all
select 'admin_b',
  jsonb_build_object(
    'sub', '8b000000-0000-4000-8000-000000000001',
    'app_metadata', jsonb_build_object(
      'institution_id', '88899999-8889-4889-8889-888999999999',
      'role', 'central_admin'
    )
  )
union all
select 'hod_b',
  jsonb_build_object(
    'sub', '8b000000-0000-4000-8000-000000000002',
    'app_metadata', jsonb_build_object(
      'institution_id', '88899999-8889-4889-8889-888999999999',
      'role', 'hod',
      'department_id', '89000000-0000-4000-8000-000000000001'
    )
  );

-- ---------------------------------------------------------------------------
-- Probe results computed before mutations
-- ---------------------------------------------------------------------------
create temp table programme_rls_probes on commit drop as
select
  t.token_name,
  public.test_programme_count_as(
    'authenticated', t.claims, 'select count(*) from public.programmes'
  ) as programmes,
  public.test_programme_count_as(
    'authenticated', t.claims, 'select count(*) from public.programme_benchmarks'
  ) as benchmarks,
  public.test_programme_count_as(
    'authenticated', t.claims, 'select count(*) from public.staff_programme_assignments'
  ) as assignments
from programme_tokens t
where t.token_name in (
  'admin_a', 'hod_cs_a', 'hod_mth_a', 'faculty_a', 'admin_b', 'hod_b'
);

create temp table programme_foreign_probes on commit drop as
select
  p.probe,
  format('%s/%s/%s', p.programmes, p.benchmarks, p.assignments) as counts
from (
  select
    'admin_a_foreign_b' as probe,
    public.test_programme_count_as('authenticated',
      (select claims from programme_tokens where token_name = 'admin_a'),
      'select count(*) from public.programmes where institution_id = ''88899999-8889-4889-8889-888999999999''') as programmes,
    public.test_programme_count_as('authenticated',
      (select claims from programme_tokens where token_name = 'admin_a'),
      'select count(*) from public.programme_benchmarks where institution_id = ''88899999-8889-4889-8889-888999999999''') as benchmarks,
    public.test_programme_count_as('authenticated',
      (select claims from programme_tokens where token_name = 'admin_a'),
      'select count(*) from public.staff_programme_assignments where institution_id = ''88899999-8889-4889-8889-888999999999''') as assignments
  union all
  select
    'admin_b_foreign_a',
    public.test_programme_count_as('authenticated',
      (select claims from programme_tokens where token_name = 'admin_b'),
      'select count(*) from public.programmes where institution_id = ''88888888-8888-4888-8888-888888888888'''),
    public.test_programme_count_as('authenticated',
      (select claims from programme_tokens where token_name = 'admin_b'),
      'select count(*) from public.programme_benchmarks where institution_id = ''88888888-8888-4888-8888-888888888888'''),
    public.test_programme_count_as('authenticated',
      (select claims from programme_tokens where token_name = 'admin_b'),
      'select count(*) from public.staff_programme_assignments where institution_id = ''88888888-8888-4888-8888-888888888888''')
) p;

create temp table programme_bad_claims_probe on commit drop as
select format('%s/%s/%s',
  public.test_programme_count_as('authenticated', '{}'::jsonb,
    'select count(*) from public.programmes'),
  public.test_programme_count_as('authenticated', '{}'::jsonb,
    'select count(*) from public.programme_benchmarks'),
  public.test_programme_count_as('authenticated', '{}'::jsonb,
    'select count(*) from public.staff_programme_assignments')
) as counts;

create temp table programme_readiness_probes on commit drop as
select 'seed_admin' as probe,
  public.test_programme_readiness_as(
    (select claims from programme_tokens where token_name = 'seed_admin'),
    '5eed0000-0000-4000-8000-000000000001'::uuid
  ) as result
union all
select 'seed_hod_cs',
  public.test_programme_readiness_as(
    (select claims from programme_tokens where token_name = 'seed_hod_cs'),
    '5eed0000-0000-4000-8000-000000000001'::uuid
  )
union all
select 'seed_faculty',
  public.test_programme_readiness_as(
    (select claims from programme_tokens where token_name = 'seed_faculty'),
    '5eed0000-0000-4000-8000-000000000001'::uuid
  )
union all
select 'admin_a',
  public.test_programme_readiness_as(
    (select claims from programme_tokens where token_name = 'admin_a'),
    '88888888-8888-4888-8888-888888888888'::uuid
  )
union all
select 'hod_cs_a',
  public.test_programme_readiness_as(
    (select claims from programme_tokens where token_name = 'hod_cs_a'),
    '88888888-8888-4888-8888-888888888888'::uuid
  )
union all
select 'hod_mth_a',
  public.test_programme_readiness_as(
    (select claims from programme_tokens where token_name = 'hod_mth_a'),
    '88888888-8888-4888-8888-888888888888'::uuid
  )
union all
select 'faculty_a',
  public.test_programme_readiness_as(
    (select claims from programme_tokens where token_name = 'faculty_a'),
    '88888888-8888-4888-8888-888888888888'::uuid
  )
union all
select 'admin_b',
  public.test_programme_readiness_as(
    (select claims from programme_tokens where token_name = 'admin_b'),
    '88899999-8889-4889-8889-888999999999'::uuid
  )
union all
select 'mismatch_wrong_tenant',
  public.test_programme_readiness_as(
    (select claims from programme_tokens where token_name = 'admin_a'),
    '88899999-8889-4889-8889-888999999999'::uuid
  )
union all
select 'mismatch_null_tenant',
  public.test_programme_readiness_as(
    (select claims from programme_tokens where token_name = 'admin_a'),
    null
  );

-- ---------------------------------------------------------------------------
-- Plan (64 assertions)
-- ---------------------------------------------------------------------------
select plan(64);

-- ---------------------------------------------------------------------------
-- 1. Schema, privileges and function configuration
-- ---------------------------------------------------------------------------
select ok(
  not exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in (
        'programme_benchmarks', 'programmes', 'staff_programme_assignments'
      )
      and (not c.relrowsecurity or not c.relforcerowsecurity)
  ),
  'the three programme tables have RLS enabled and forced'
);

select ok(
  not exists (
    select 1
    from unnest(array[
      'programme_benchmarks', 'programmes', 'staff_programme_assignments'
    ]) as t(table_name)
    cross join unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p(priv)
    where has_table_privilege('authenticated', format('public.%I', t.table_name), p.priv)
  )
  and not exists (
    select 1
    from unnest(array[
      'programme_benchmarks', 'programmes', 'staff_programme_assignments'
    ]) as t(table_name)
    where not has_table_privilege('authenticated', format('public.%I', t.table_name), 'SELECT')
  )
  and not exists (
    select 1
    from unnest(array[
      'programme_benchmarks', 'programmes', 'staff_programme_assignments'
    ]) as t(table_name)
    cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p(priv)
    where has_table_privilege('anon', format('public.%I', t.table_name), p.priv)
  ),
  'programme tables grant SELECT only to authenticated and nothing to anon'
);

select ok(
  exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'staff_qualifications'
      and column_name = 'level'
      and data_type = 'integer'
      and is_generated = 'ALWAYS'
  ),
  'staff_qualifications.level is a generated integer column'
);

select ok(
  (
    select count(*)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'assign_staff_to_programme',
        'unassign_staff_from_programme',
        'create_programme_benchmark',
        'repoint_programme_benchmark',
        'get_programme_readiness'
      )
      and p.prosecdef
      and 'search_path=""' = any(coalesce(p.proconfig, array[]::text[]))
  ) = 5,
  'all five programme functions are SECURITY DEFINER with empty search_path'
);

select ok(
  not exists (
    select 1
    from unnest(array[
      'public.assign_staff_to_programme(uuid,uuid,text,numeric)',
      'public.unassign_staff_from_programme(uuid,uuid,text,text)',
      'public.create_programme_benchmark(text,numeric,numeric,jsonb)',
      'public.repoint_programme_benchmark(uuid,uuid)',
      'public.get_programme_readiness(uuid)'
    ]) as f(signature)
    where has_function_privilege('anon', f.signature, 'EXECUTE')
       or not has_function_privilege('authenticated', f.signature, 'EXECUTE')
  ),
  'programme functions are executable by authenticated and not by anon'
);

select is(
  (
    select string_agg(action, ',' order by action collate "C")
    from public.audit_action_types
    where action in (
      'staff_programme.assigned',
      'staff_programme.unassigned',
      'programme_benchmark.created',
      'programme.benchmark_repointed',
      'staff_qualification.seed_verified'
    )
  ),
  'programme.benchmark_repointed,programme_benchmark.created,staff_programme.assigned,staff_programme.unassigned,staff_qualification.seed_verified',
  'the five programme audit actions are enumerated'
);

select is(
  (
    select string_agg(award || ':' || coalesce(level::text, 'NULL'), ',' order by award)
    from public.staff_qualifications
    where staff_id = '8a200000-0000-4000-8000-000000000002'
  ),
  'BSc:1,DBA:3,Diploma:0,Doctor of Philosophy:NULL,MPhil:2,MSc:2',
  'level maps canonical awards and leaves a long-form award NULL'
);

select throws_ok(
  $$update public.programme_benchmarks
    set phd_pct_min = 10
    where id = '8e000000-0000-4000-8000-000000000001'$$,
  '55000',
  'programme_benchmarks is immutable; create a new version and repoint the programme',
  'a benchmark version rejects UPDATE with SQLSTATE 55000'
);

select throws_ok(
  $$delete from public.programme_benchmarks
    where id = '8e000000-0000-4000-8000-000000000001'$$,
  '55000',
  'programme_benchmarks is immutable; create a new version and repoint the programme',
  'a benchmark version rejects DELETE with SQLSTATE 55000'
);

select throws_ok(
  $$insert into public.programme_benchmarks (
      institution_id, version, phd_pct_min, senior_lecturer_ratio_min,
      source_ref, created_by
    ) values (
      '88888888-8888-4888-8888-888888888888', 'bad-source-ref', 60, 50,
      '{"document":"NUC CCMAS","version":"bad-source-ref","section":"Fake"}'::jsonb,
      '8a000000-0000-4000-8000-000000000001'
    )$$,
  '23514',
  null,
  'the benchmark source_ref check rejects a non-synthetic document label'
);

select throws_ok(
  $$insert into public.staff_programme_assignments (
      institution_id, staff_id, programme_id, role, teaching_load, assigned_by
    ) values (
      '88888888-8888-4888-8888-888888888888',
      '8a200000-0000-4000-8000-000000000001',
      '8f000000-0000-4000-8000-000000000001',
      'invalid', 1, '8a000000-0000-4000-8000-000000000001'
    )$$,
  '23514',
  null,
  'the assignment role check rejects an unknown role'
);

-- ---------------------------------------------------------------------------
-- 2. Bounded seed verification exception
-- ---------------------------------------------------------------------------
select is(
  (
    select count(*)::int
    from public.staff_qualifications
    where institution_id = '5eed0000-0000-4000-8000-000000000001'
      and verified
  ),
  1,
  'seeded tenant A has exactly one verified qualification'
);

select is(
  (
    select concat_ws('|',
      award,
      level,
      verified,
      verified_by = (select id from auth.users where email = 'admin@a.test'),
      to_char(verified_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      verification_note
    )
    from public.staff_qualifications
    where id = '5eed0007-0000-4000-8000-000000000004'
  ),
  'PhD|3|t|t|2026-12-15T00:00:00Z|SYNTHETIC SEED - NOT REAL VERIFICATION',
  'the seed exception is a canonical PhD verified by the Central Admin at the fixed timestamp'
);

select ok(
  (
    select level is null and not verified
    from public.staff_qualifications
    where id = '5eed0007-0000-4000-8000-000000000001'
  ),
  'the seeded long-form doctorate stays unverified with level NULL'
);

select is(
  (
    select count(*)::int
    from public.audit_events
    where institution_id = '5eed0000-0000-4000-8000-000000000001'
      and action = 'staff_qualification.seed_verified'
  ),
  1,
  'the seed exception appends exactly one seed_verified audit event'
);

select ok(
  exists (
    select 1
    from public.audit_events e
    where e.institution_id = '5eed0000-0000-4000-8000-000000000001'
      and e.action = 'staff_qualification.seed_verified'
      and e.entity_type = 'staff_qualification'
      and e.entity_id = '5eed0007-0000-4000-8000-000000000004'
      and e.actor_id = (select id from auth.users where email = 'admin@a.test')
      and e.content = jsonb_build_object(
        'staff_id', '5eed0005-0000-4000-8000-000000000001'::uuid,
        'qualification_id', '5eed0007-0000-4000-8000-000000000004'::uuid,
        'award', 'PhD',
        'level', 3,
        'verified_by', (select id from auth.users where email = 'admin@a.test'),
        'verification_note', 'SYNTHETIC SEED - NOT REAL VERIFICATION'
      )
  ),
  'the seed_verified audit event records the canonical payload and actor'
);

select ok(
  (
    select (result #>> '{value,valid}')::boolean
       and (result #>> '{value,checked}')::bigint >= 1
    from (
      select public.test_programme_json_as(
        'authenticated',
        (select claims from programme_tokens where token_name = 'seed_admin'),
        $$select to_jsonb(v)
          from public.verify_audit_chain('5eed0000-0000-4000-8000-000000000001') v$$
      ) as result
    ) p
  ),
  'the seeded tenant A audit chain verifies after the seed exception append'
);

-- ---------------------------------------------------------------------------
-- 3. RLS reads and direct write denial
-- ---------------------------------------------------------------------------
select is(
  (
    select format('%s/%s/%s', programmes, benchmarks, assignments)
    from programme_rls_probes
    where token_name = 'admin_a'
  ),
  '2/1/2',
  'Central Admin A reads both programmes, the benchmark and both assignments'
);

select is(
  (
    select format('%s/%s/%s', programmes, benchmarks, assignments)
    from programme_rls_probes
    where token_name = 'hod_cs_a'
  ),
  '1/1/2',
  'the CS HoD reads only the CS programme but every institution assignment and benchmark'
);

select is(
  (
    select format('%s/%s/%s', programmes, benchmarks, assignments)
    from programme_rls_probes
    where token_name = 'hod_mth_a'
  ),
  '1/1/2',
  'the Mathematics HoD reads only the Mathematics programme'
);

select is(
  (
    select format('%s/%s/%s', programmes, benchmarks, assignments)
    from programme_rls_probes
    where token_name = 'faculty_a'
  ),
  '0/0/1',
  'Faculty reads no programmes or benchmarks and only its own assignment'
);

select is(
  (
    select format('%s/%s/%s', programmes, benchmarks, assignments)
    from programme_rls_probes
    where token_name = 'admin_b'
  ),
  '1/1/1',
  'Central Admin B reads only its own programme, benchmark and assignment'
);

select is(
  (
    select format('%s/%s/%s', programmes, benchmarks, assignments)
    from programme_rls_probes
    where token_name = 'hod_b'
  ),
  '1/1/1',
  'the Tenant B HoD reads only its own programme, benchmark and assignment'
);

select is(
  (
    select counts from programme_foreign_probes
    where probe = 'admin_a_foreign_b'
  ),
  '0/0/0',
  'a Tenant A admin token sees zero Tenant B programme rows'
);

select is(
  (
    select counts from programme_foreign_probes
    where probe = 'admin_b_foreign_a'
  ),
  '0/0/0',
  'a Tenant B admin token sees zero Tenant A programme rows'
);

select is(
  (select counts from programme_bad_claims_probe),
  '0/0/0',
  'empty claims see zero rows in all three programme tables'
);

select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'admin_a'),
    $$insert into public.programmes (
        institution_id, department_id, code, name, level,
        current_benchmark_version_id
      ) values (
        '88888888-8888-4888-8888-888888888888',
        '88000000-0000-4000-8000-000000000001', 'DENIED',
        'Denied Programme', 'undergraduate',
        '8e000000-0000-4000-8000-000000000001'
      )$$
  ), 10),
  'err:42501:',
  'authenticated cannot insert a programme directly'
);

select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'admin_a'),
    $$update public.programme_benchmarks
      set phd_pct_min = 10
      where id = '8e000000-0000-4000-8000-000000000001'$$
  ), 10),
  'err:42501:',
  'authenticated cannot update a benchmark directly'
);

select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'admin_a'),
    $$insert into public.staff_programme_assignments (
        institution_id, staff_id, programme_id, role, teaching_load, assigned_by
      ) values (
        '88888888-8888-4888-8888-888888888888',
        '8a200000-0000-4000-8000-000000000002',
        '8f000000-0000-4000-8000-000000000002',
        'core', 1, '8a000000-0000-4000-8000-000000000001'
      )$$
  ), 10),
  'err:42501:',
  'authenticated cannot insert an assignment directly'
);

select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'admin_a'),
    $$delete from public.programmes
      where id = '8f000000-0000-4000-8000-000000000001'$$
  ), 10),
  'err:42501:',
  'authenticated cannot delete a programme directly'
);

-- ---------------------------------------------------------------------------
-- 4. Seeded readiness output
-- ---------------------------------------------------------------------------
select is(
  public.test_programme_summary(
    (select result -> 'value' from programme_readiness_probes where probe = 'seed_admin')
  ),
  'BA:0/60:0/50:PHD.RATIO+SL.RATIO,CS:100/60:100/50:NONE',
  'seeded Tenant A readiness: CS is complete and the BA programme reports both ratio gaps'
);

select is(
  public.test_programme_summary(
    (select result -> 'value' from programme_readiness_probes where probe = 'seed_hod_cs')
  ),
  'CS:100/60:100/50:NONE',
  'the seeded CS HoD sees only the CS programme'
);

select is(
  concat_ws('|',
    (select result ->> 'kind' from programme_readiness_probes where probe = 'seed_faculty'),
    (select result ->> 'sqlstate' from programme_readiness_probes where probe = 'seed_faculty')
  ),
  'error|42501',
  'Faculty cannot read programme readiness'
);

select is(
  (select result #>> '{value,0,gaps,0,message}'
   from programme_readiness_probes where probe = 'seed_admin'),
  'PhD staffing is 0.00%, below the required 60.00%.',
  'the PhD gap message includes the actual and required percentages'
);

select is(
  concat_ws('|',
    (select result #>> '{value,0,gaps,0,sourceRef,document}'
     from programme_readiness_probes where probe = 'seed_admin'),
    (select result #>> '{value,0,gaps,0,sourceRef,version}'
     from programme_readiness_probes where probe = 'seed_admin')
  ),
  'SYNTHETIC-MVP-2026-12 - NOT REAL NUC CRITERIA|SYNTHETIC-MVP-2026-12',
  'each gap carries the synthetic benchmark source_ref'
);

-- ---------------------------------------------------------------------------
-- 5. Dedicated readiness: empty programme, verified-only counting, tenant guard
-- ---------------------------------------------------------------------------
select is(
  public.test_programme_summary(
    (select result -> 'value' from programme_readiness_probes where probe = 'admin_a')
  ),
  'CS-P:0/60:50/50:PHD.RATIO,MTH-P:NULL/60:NULL/50:STAFFING.EMPTY',
  'an unstaffed programme returns NULL percentages and STAFFING.EMPTY, and unverified PhDs do not count'
);

select is(
  public.test_programme_summary(
    (select result -> 'value' from programme_readiness_probes where probe = 'hod_cs_a')
  ),
  'CS-P:0/60:50/50:PHD.RATIO',
  'the CS HoD readiness query is department-filtered'
);

select is(
  public.test_programme_summary(
    (select result -> 'value' from programme_readiness_probes where probe = 'hod_mth_a')
  ),
  'MTH-P:NULL/60:NULL/50:STAFFING.EMPTY',
  'the Mathematics HoD sees only the unstaffed Mathematics programme'
);

select is(
  concat_ws('|',
    (select result ->> 'kind' from programme_readiness_probes where probe = 'faculty_a'),
    (select result ->> 'sqlstate' from programme_readiness_probes where probe = 'faculty_a')
  ),
  'error|42501',
  'Faculty cannot call the readiness RPC'
);

select is(
  public.test_programme_summary(
    (select result -> 'value' from programme_readiness_probes where probe = 'admin_b')
  ),
  'B-CS-P:0/50:0/40:PHD.RATIO+SL.RATIO',
  'Tenant B readiness counts only its own unverified staff and benchmark'
);

select is(
  concat_ws('|',
    (select result ->> 'kind' from programme_readiness_probes where probe = 'mismatch_wrong_tenant'),
    (select result ->> 'sqlstate' from programme_readiness_probes where probe = 'mismatch_wrong_tenant'),
    (select result ->> 'message' from programme_readiness_probes where probe = 'mismatch_wrong_tenant')
  ),
  'error|42501|TENANT_MISMATCH',
  'a forged institution argument raises TENANT_MISMATCH'
);

select is(
  concat_ws('|',
    (select result ->> 'kind' from programme_readiness_probes where probe = 'mismatch_null_tenant'),
    (select result ->> 'sqlstate' from programme_readiness_probes where probe = 'mismatch_null_tenant'),
    (select result ->> 'message' from programme_readiness_probes where probe = 'mismatch_null_tenant')
  ),
  'error|42501|TENANT_MISMATCH',
  'a NULL institution argument raises TENANT_MISMATCH rather than passing a null comparison'
);

-- ---------------------------------------------------------------------------
-- 6. Write RPCs: role, department, upsert, unassign, benchmark lifecycle
-- ---------------------------------------------------------------------------
select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'faculty_a'),
    $$select public.assign_staff_to_programme(
        '8a200000-0000-4000-8000-000000000002',
        '8f000000-0000-4000-8000-000000000002',
        'core', 5
      )$$
  ), 10),
  'err:42501:',
  'Faculty cannot assign staff to a programme'
);

select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'hod_mth_a'),
    $$select public.assign_staff_to_programme(
        '8a200000-0000-4000-8000-000000000002',
        '8f000000-0000-4000-8000-000000000001',
        'visiting', 5
      )$$
  ), 10),
  'err:42501:',
  'a HoD cannot assign staff from another department to another department programme'
);

create temp table programme_rpc (
  step text primary key,
  result jsonb not null
) on commit drop;

insert into programme_rpc (step, result) values (
  'assign_mth',
  public.test_programme_json_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'hod_cs_a'),
    $$select to_jsonb(a)
      from public.assign_staff_to_programme(
        '8a200000-0000-4000-8000-000000000002',
        '8f000000-0000-4000-8000-000000000002',
        'core', 8.00
      ) a$$
  )
);

select is(
  (
    select concat_ws('|',
      result #>> '{value,staff_id}',
      result #>> '{value,programme_id}',
      result #>> '{value,role}',
      result #>> '{value,teaching_load}'
    )
    from programme_rpc
    where step = 'assign_mth'
  ),
  '8a200000-0000-4000-8000-000000000002|8f000000-0000-4000-8000-000000000002|core|8.00',
  'a HoD may place their own department staff on another department programme'
);

select is(
  (
    select count(*)::int
    from public.staff_programme_assignments
    where institution_id = '88888888-8888-4888-8888-888888888888'
      and staff_id = '8a200000-0000-4000-8000-000000000002'
      and programme_id = '8f000000-0000-4000-8000-000000000002'
      and role = 'core'
  ),
  1,
  'the assignment RPC persists exactly one row for the staff/programme/role key'
);

select ok(
  exists (
    select 1
    from public.audit_events e
    where e.institution_id = '88888888-8888-4888-8888-888888888888'
      and e.action = 'staff_programme.assigned'
      and e.actor_id = '8a000000-0000-4000-8000-000000000002'
      and e.entity_id = (
        select (result #>> '{value,id}')::uuid
        from programme_rpc where step = 'assign_mth'
      )
      and e.content = jsonb_build_object(
        'staff_id', '8a200000-0000-4000-8000-000000000002'::uuid,
        'programme_id', '8f000000-0000-4000-8000-000000000002'::uuid,
        'role', 'core',
        'teaching_load', 8.00::numeric,
        'assigned_by', '8a000000-0000-4000-8000-000000000002'::uuid
      )
  ),
  'the assignment audit event records the canonical ADR-003 payload'
);

insert into programme_rpc (step, result) values (
  'assign_mth_again',
  public.test_programme_json_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'hod_cs_a'),
    $$select to_jsonb(a)
      from public.assign_staff_to_programme(
        '8a200000-0000-4000-8000-000000000002',
        '8f000000-0000-4000-8000-000000000002',
        'core', 9.00
      ) a$$
  )
);

select is(
  (
    select format('%s/%s', count(*), max(teaching_load))
    from public.staff_programme_assignments
    where institution_id = '88888888-8888-4888-8888-888888888888'
      and staff_id = '8a200000-0000-4000-8000-000000000002'
      and programme_id = '8f000000-0000-4000-8000-000000000002'
      and role = 'core'
  ),
  '1/9.00',
  'a repeat assignment upserts the teaching load instead of creating a second row'
);

select is(
  (
    select count(*)::int
    from public.audit_events
    where institution_id = '88888888-8888-4888-8888-888888888888'
      and action = 'staff_programme.assigned'
      and entity_id = (
        select (result #>> '{value,id}')::uuid
        from programme_rpc where step = 'assign_mth'
      )
  ),
  2,
  'each assignment call appends an audit event, including the upsert'
);

insert into programme_rpc (step, result) values (
  'unassign_mth',
  public.test_programme_json_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'hod_mth_a'),
    $$select to_jsonb(a)
      from public.unassign_staff_from_programme(
        '8a200000-0000-4000-8000-000000000002',
        '8f000000-0000-4000-8000-000000000002',
        'core', '  fixture end  '
      ) a$$
  )
);

select is(
  (
    select format('%s|%s|%s',
      (result #>> '{value,ended_at}') is not null,
      result #>> '{value,ended_by}',
      result #>> '{value,end_reason}'
    )
    from programme_rpc
    where step = 'unassign_mth'
  ),
  't|8a000000-0000-4000-8000-000000000003|fixture end',
  'unassign ends the row, records the actor and trims the reason'
);

select ok(
  exists (
    select 1
    from public.audit_events e
    where e.institution_id = '88888888-8888-4888-8888-888888888888'
      and e.action = 'staff_programme.unassigned'
      and e.actor_id = '8a000000-0000-4000-8000-000000000003'
      and e.entity_id = (
        select (result #>> '{value,id}')::uuid
        from programme_rpc where step = 'unassign_mth'
      )
      and e.content = jsonb_build_object(
        'staff_id', '8a200000-0000-4000-8000-000000000002'::uuid,
        'programme_id', '8f000000-0000-4000-8000-000000000002'::uuid,
        'role', 'core',
        'unassigned_by', '8a000000-0000-4000-8000-000000000003'::uuid,
        'reason', 'fixture end'
      )
  ),
  'the unassignment audit event records the canonical ADR-003 payload'
);

select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'faculty_a'),
    $$select public.unassign_staff_from_programme(
        '8a200000-0000-4000-8000-000000000001',
        '8f000000-0000-4000-8000-000000000001',
        'core', 'faculty attempt'
      )$$
  ), 10),
  'err:42501:',
  'Faculty cannot end a programme assignment'
);

select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'hod_mth_a'),
    $$select public.unassign_staff_from_programme(
        '8a200000-0000-4000-8000-000000000002',
        '8f000000-0000-4000-8000-000000000002',
        'core', 'second attempt'
      )$$
  ), 10),
  'err:42501:',
  'an already-ended assignment cannot be unassigned twice'
);

select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'hod_cs_a'),
    $$select public.create_programme_benchmark(
        'prog-a-v2', 80, 75,
        '{"document":"SYNTHETIC-MVP-2026-12 - NOT REAL NUC CRITERIA","version":"prog-a-v2","section":"Programme fixture"}'::jsonb
      )$$
  ), 10),
  'err:42501:',
  'a HoD cannot create a programme benchmark'
);

insert into programme_rpc (step, result) values (
  'benchmark_v2',
  public.test_programme_json_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'admin_a'),
    $$select to_jsonb(b)
      from public.create_programme_benchmark(
        'prog-a-v2', 80, 75,
        '{"document":"SYNTHETIC-MVP-2026-12 - NOT REAL NUC CRITERIA","version":"prog-a-v2","section":"Programme fixture"}'::jsonb
      ) b$$
  )
);

select is(
  (
    select concat_ws('|',
      result #>> '{value,version}',
      result #>> '{value,phd_pct_min}',
      result #>> '{value,senior_lecturer_ratio_min}',
      result #>> '{value,created_by}'
    )
    from programme_rpc
    where step = 'benchmark_v2'
  ),
  'prog-a-v2|80.00|75.00|8a000000-0000-4000-8000-000000000001',
  'Central Admin creates a new immutable benchmark version'
);

select ok(
  exists (
    select 1
    from public.audit_events e
    where e.institution_id = '88888888-8888-4888-8888-888888888888'
      and e.action = 'programme_benchmark.created'
      and e.actor_id = '8a000000-0000-4000-8000-000000000001'
      and e.entity_id = (
        select (result #>> '{value,id}')::uuid
        from programme_rpc where step = 'benchmark_v2'
      )
      and e.content = jsonb_build_object(
        'institution_id', '88888888-8888-4888-8888-888888888888'::uuid,
        'version', 'prog-a-v2',
        'phd_pct_min', 80.00::numeric,
        'senior_lecturer_ratio_min', 75.00::numeric,
        'source_ref', '{"document":"SYNTHETIC-MVP-2026-12 - NOT REAL NUC CRITERIA","version":"prog-a-v2","section":"Programme fixture"}'::jsonb,
        'created_by', '8a000000-0000-4000-8000-000000000001'::uuid
      )
  ),
  'the benchmark creation audit event records the canonical ADR-003 payload'
);

select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'admin_a'),
    $$select public.create_programme_benchmark(
        'prog-a-v2', 10, 10,
        '{"document":"SYNTHETIC-MVP-2026-12 - NOT REAL NUC CRITERIA","version":"prog-a-v2","section":"Duplicate"}'::jsonb
      )$$
  ), 10),
  'err:23505:',
  'a duplicate benchmark version is a hard unique violation, never an overwrite'
);

select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'hod_cs_a'),
    $$select public.repoint_programme_benchmark(
        '8f000000-0000-4000-8000-000000000001',
        (select id from public.programme_benchmarks where version = 'prog-a-v2')
      )$$
  ), 10),
  'err:42501:',
  'a HoD cannot repoint a programme benchmark'
);

insert into programme_rpc (step, result) values (
  'repoint',
  public.test_programme_json_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'admin_a'),
    $$select to_jsonb(p)
      from public.repoint_programme_benchmark(
        '8f000000-0000-4000-8000-000000000001',
        (select id from public.programme_benchmarks where version = 'prog-a-v2')
      ) p$$
  )
);

select is(
  (
    select result #>> '{value,current_benchmark_version_id}'
    from programme_rpc
    where step = 'repoint'
  ),
  (
    select id::text
    from public.programme_benchmarks
    where version = 'prog-a-v2'
  ),
  'repoint moves the programme to the new benchmark version'
);

select ok(
  exists (
    select 1
    from public.audit_events e
    where e.institution_id = '88888888-8888-4888-8888-888888888888'
      and e.action = 'programme.benchmark_repointed'
      and e.actor_id = '8a000000-0000-4000-8000-000000000001'
      and e.entity_id = '8f000000-0000-4000-8000-000000000001'
      and e.content = jsonb_build_object(
        'programme_id', '8f000000-0000-4000-8000-000000000001'::uuid,
        'from_version', 'prog-a-v1',
        'to_version', 'prog-a-v2',
        'repointed_by', '8a000000-0000-4000-8000-000000000001'::uuid
      )
  ),
  'the repoint audit event captures the old and new version strings'
);

select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'admin_a'),
    $$select public.repoint_programme_benchmark(
        '8f000000-0000-4000-8000-000000000001',
        (select id from public.programme_benchmarks where version = 'prog-a-v2')
      )$$
  ), 10),
  'err:22023:',
  'repointing to the version already in use is rejected'
);

select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'admin_a'),
    $$select public.assign_staff_to_programme(
        '8b200000-0000-4000-8000-000000000001',
        '8f000000-0000-4000-8000-000000000003',
        'core', 5
      )$$
  ), 10),
  'err:42501:',
  'a cross-tenant staff/programme assignment is refused'
);

select is(
  left(public.test_programme_exec_as(
    'authenticated',
    (select claims from programme_tokens where token_name = 'admin_a'),
    $$select public.repoint_programme_benchmark(
        '8f000000-0000-4000-8000-000000000001',
        '8e000000-0000-4000-8000-000000000002'
      )$$
  ), 10),
  'err:42501:',
  'a cross-tenant benchmark repoint is refused'
);

select is(
  (
    select concat_ws('/', result #>> '{value,valid}', result #>> '{value,checked}')
    from (
      select public.test_programme_json_as(
        'authenticated',
        (select claims from programme_tokens where token_name = 'admin_a'),
        $$select to_jsonb(v)
          from public.verify_audit_chain('88888888-8888-4888-8888-888888888888') v$$
      ) as result
    ) p
  ),
  'true/5',
  'the dedicated Tenant A chain verifies with the five RPC audit events'
);

select * from finish();
rollback;
