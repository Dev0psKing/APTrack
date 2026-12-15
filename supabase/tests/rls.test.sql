-- =============================================================================
-- supabase/tests/rls.test.sql
--
-- Purpose
--   Proves the tenant boundary at the database: every table carrying
--   `institution_id` is enumerated from the catalog (so a new untested table
--   fails the suite), every such table has RLS enabled, every user-reachable
--   table has FORCE RLS and at least one policy, the service-only tables have
--   RLS plus zero policies and no user grants, no tenant-scoped policy uses
--   `true`, every user policy predicate carries the institution claim, and a
--   forged token for tenant A reads zero rows belonging to tenant B (and the
--   reverse) for every role.
--
-- Contracts
--   docs/architecture-decisions.md  ADR-001 items 5 to 7 and Enforcement
--     ("every table with an institution_id column has RLS enabled and at least
--     one policy; a token for tenant A returns zero rows from every such table
--     for tenant B; the table list is read from information_schema")
--   docs/permissions-matrix.md  Roles, Helper functions, Cross-cutting rules 1
--     to 3, Verification
--   AGENTS.md invariant 4
--
-- Notes
--   * The RLS check on `audit_chain_heads` / `document_extraction_cache`
--     follows cross-cutting rule 3: ENABLE RLS plus a full revoke with no
--     policies (the ADR-001 summary "at least one policy" is read as applying
--     to user-reachable tables; service-only tables deliberately have none).
--   * Fixtures are inserted as the migration role. Token queries run through a
--     local test helper that sets request.jwt.claims, SET LOCAL ROLE
--     authenticated, executes one dynamic query, then RESET ROLE so every
--     assertion is emitted as the migration role. The helper is created inside
--     this rolled-back transaction and never ships.
--   * Run under real pgTAP:  supabase test db  (or pg_prove). Locally this
--     repository uses a pgTAP-compatible shim because the pgtap extension is
--     unavailable here; see the delivery report.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Local role/JWT probe helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create or replace function public.test_count_as(
  p_role text,
  p_claims jsonb,
  p_sql text
)
returns bigint
language plpgsql
set search_path = ''
as $function$
declare
  v_count bigint;
begin
  perform set_config('request.jwt.claims', p_claims::text, true);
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

create or replace function public.test_count_sql(p_sql text)
returns bigint
language plpgsql
set search_path = ''
as $function$
declare
  v_count bigint;
begin
  execute p_sql into v_count;
  return v_count;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Fixtures: two tenants with at least one row in every tenant-owned table
-- ---------------------------------------------------------------------------
insert into public.institutions (id, slug, name, brand, theme_default) values
  ('11111111-1111-4111-8111-111111111111', 'rls-univ-a', 'DEMO_UNIV_A',
   '{"primary":"#1F4E79","preset":null}'::jsonb, 'light'),
  ('22222222-2222-4222-8222-222222222222', 'rls-univ-b', 'DEMO_UNIV_B',
   '{"primary":"#7A1F3D","preset":"Sovereign"}'::jsonb, 'dark');

insert into public.departments (id, institution_id, code, name) values
  ('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'CS', 'Computer Science'),
  ('a0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'MTH', 'Mathematics'),
  ('b0000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'CS', 'Computer Science');

insert into auth.users (id, email) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin@rls-a.test'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab', 'hod@rls-a.test'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac', 'faculty@rls-a.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'admin@rls-b.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc', 'hod@rls-b.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbd', 'faculty@rls-b.test');

insert into public.user_roles (institution_id, user_id, department_id, role) values
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', null, 'central_admin'),
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab', 'a0000000-0000-4000-8000-000000000001', 'hod'),
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac', 'a0000000-0000-4000-8000-000000000001', 'faculty'),
  ('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', null, 'central_admin'),
  ('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc', 'b0000000-0000-4000-8000-000000000001', 'hod'),
  ('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbd', 'b0000000-0000-4000-8000-000000000001', 'faculty');

insert into public.staff_records (
  id, institution_id, department_id, user_id, staff_number, full_name, email,
  current_rank, appointment_start_date
) values
  ('a2000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'a0000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac',
   'A-FAC-001', 'Synthetic Faculty A', 'faculty@rls-a.test', 'Lecturer', '2020-01-01'),
  ('b2000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222',
   'b0000000-0000-4000-8000-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbd',
   'B-FAC-001', 'Synthetic Faculty B', 'faculty@rls-b.test', 'Lecturer', '2020-01-01');

insert into public.staff_qualifications (
  id, institution_id, staff_id, award, institution_name, year
) values
  ('a3000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'a2000000-0000-4000-8000-000000000001', 'PhD', 'Synthetic University A', 2019),
  ('b3000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222',
   'b2000000-0000-4000-8000-000000000001', 'PhD', 'Synthetic University B', 2018);

insert into public.staff_appointments (
  id, institution_id, staff_id, rank, started_on
) values
  ('a4000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'a2000000-0000-4000-8000-000000000001', 'Lecturer', '2020-01-01'),
  ('b4000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222',
   'b2000000-0000-4000-8000-000000000001', 'Lecturer', '2020-01-01');

insert into public.programme_benchmarks (
  id, institution_id, version, phd_pct_min, senior_lecturer_ratio_min,
  source_ref, created_by
) values
  ('a9000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'rls-a-v1', 60.00, 50.00,
   '{"document":"SYNTHETIC-MVP-2026-12 - NOT REAL NUC CRITERIA","version":"rls-a-v1","section":"RLS fixture"}'::jsonb,
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('b9000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222',
   'rls-b-v1', 60.00, 50.00,
   '{"document":"SYNTHETIC-MVP-2026-12 - NOT REAL NUC CRITERIA","version":"rls-b-v1","section":"RLS fixture"}'::jsonb,
   'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

insert into public.programmes (
  id, institution_id, department_id, code, name, level,
  current_benchmark_version_id
) values
  ('aa000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'a0000000-0000-4000-8000-000000000001', 'CS', 'BSc Computer Science',
   'undergraduate', 'a9000000-0000-4000-8000-000000000001'),
  ('ba000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222',
   'b0000000-0000-4000-8000-000000000001', 'CS', 'BSc Computer Science',
   'undergraduate', 'b9000000-0000-4000-8000-000000000001');

insert into public.staff_programme_assignments (
  id, institution_id, staff_id, programme_id, role, teaching_load, assigned_by
) values
  ('ac000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'a2000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000001',
   'core', 12.00, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('bc000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222',
   'b2000000-0000-4000-8000-000000000001', 'ba000000-0000-4000-8000-000000000001',
   'core', 12.00, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

insert into public.policy_versions (
  id, institution_id, version, effective_date, rank_transition, document, checksum, created_by
) values
  ('a5000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'test-a-v1', '2026-01-01', 'lecturer_to_senior_lecturer',
   '{"policyVersion":"test-a-v1","effectiveDate":"2026-01-01","criteria":[]}'::jsonb,
   repeat('0', 64), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('b5000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222',
   'test-b-v1', '2026-01-01', 'lecturer_to_senior_lecturer',
   '{"policyVersion":"test-b-v1","effectiveDate":"2026-01-01","criteria":[]}'::jsonb,
   repeat('0', 64), 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

insert into public.promotion_applications (
  id, institution_id, reference, staff_id, policy_version_id
) values
  ('a6000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'APP-TEST-A-0001', 'a2000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000001'),
  ('b6000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222',
   'APP-TEST-B-0001', 'b2000000-0000-4000-8000-000000000001', 'b5000000-0000-4000-8000-000000000001');

insert into public.documents (
  id, institution_id, application_id, uploaded_by, object_path,
  original_filename, mime_type, size_bytes, content_sha256
) values
  ('a7000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'a6000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac',
   '11111111-1111-4111-8111-111111111111/a6000000-0000-4000-8000-000000000001/a7000000-0000-4000-8000-000000000001.pdf',
   'phd-certificate-2019.pdf', 'application/pdf', 1024, repeat('a', 64)),
  ('b7000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222',
   'b6000000-0000-4000-8000-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbd',
   '22222222-2222-4222-8222-222222222222/b6000000-0000-4000-8000-000000000001/b7000000-0000-4000-8000-000000000001.pdf',
   'phd-certificate-2019.pdf', 'application/pdf', 1024, repeat('b', 64));

insert into public.document_extractions (
  id, institution_id, document_id, model, prompt_version, status, fields
) values
  ('a8000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'a7000000-0000-4000-8000-000000000001', 'synthetic-model', 'extract-v1', 'flagged', '[]'::jsonb),
  ('b8000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222',
   'b7000000-0000-4000-8000-000000000001', 'synthetic-model', 'extract-v1', 'flagged', '[]'::jsonb);

insert into public.document_extraction_cache (
  institution_id, content_sha256, prompt_version, model, document_type, fields
) values
  ('11111111-1111-4111-8111-111111111111', repeat('a', 64), 'extract-v1',
   'synthetic-model', 'phd_certificate', '[]'::jsonb),
  ('22222222-2222-4222-8222-222222222222', repeat('b', 64), 'extract-v1',
   'synthetic-model', 'phd_certificate', '[]'::jsonb);

do $do$
begin
  perform public.append_audit_event(
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'application.created', 'promotion_application',
    'a6000000-0000-4000-8000-000000000001', '{"fixture":"rls-a"}'::jsonb
  );
  perform public.append_audit_event(
    '22222222-2222-4222-8222-222222222222',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'application.created', 'promotion_application',
    'b6000000-0000-4000-8000-000000000001', '{"fixture":"rls-b"}'::jsonb
  );
end;
$do$;

-- ---------------------------------------------------------------------------
-- Catalog enumeration: every public base table and every institution_id table
-- ---------------------------------------------------------------------------
create temp table rls_public_tables on commit drop as
select c.relname::text as table_name
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r';

create temp table rls_tenant_tables on commit drop as
select
  c.relname::text as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as force_rls,
  (c.relname in ('audit_chain_heads', 'document_extraction_cache')) as service_only
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
  and exists (
    select 1
    from information_schema.columns col
    where col.table_schema = 'public'
      and col.table_name = c.relname
      and col.column_name = 'institution_id'
  );

create temp table rls_tokens on commit drop as
select *
from (values
  ('a_admin', 'authenticated',
   '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","app_metadata":{"institution_id":"11111111-1111-4111-8111-111111111111","role":"central_admin"}}'::jsonb,
   '11111111-1111-4111-8111-111111111111'::uuid, '22222222-2222-4222-8222-222222222222'::uuid),
  ('a_hod', 'authenticated',
   '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab","app_metadata":{"institution_id":"11111111-1111-4111-8111-111111111111","role":"hod","department_id":"a0000000-0000-4000-8000-000000000001"}}'::jsonb,
   '11111111-1111-4111-8111-111111111111'::uuid, '22222222-2222-4222-8222-222222222222'::uuid),
  ('a_faculty', 'authenticated',
   '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac","app_metadata":{"institution_id":"11111111-1111-4111-8111-111111111111","role":"faculty"}}'::jsonb,
   '11111111-1111-4111-8111-111111111111'::uuid, '22222222-2222-4222-8222-222222222222'::uuid),
  ('b_admin', 'authenticated',
   '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","app_metadata":{"institution_id":"22222222-2222-4222-8222-222222222222","role":"central_admin"}}'::jsonb,
   '22222222-2222-4222-8222-222222222222'::uuid, '11111111-1111-4111-8111-111111111111'::uuid),
  ('b_hod', 'authenticated',
   '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc","app_metadata":{"institution_id":"22222222-2222-4222-8222-222222222222","role":"hod","department_id":"b0000000-0000-4000-8000-000000000001"}}'::jsonb,
   '22222222-2222-4222-8222-222222222222'::uuid, '11111111-1111-4111-8111-111111111111'::uuid),
  ('b_faculty', 'authenticated',
   '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbd","app_metadata":{"institution_id":"22222222-2222-4222-8222-222222222222","role":"faculty"}}'::jsonb,
   '22222222-2222-4222-8222-222222222222'::uuid, '11111111-1111-4111-8111-111111111111'::uuid)
) as v(label, role_name, claims, institution_id, foreign_institution_id);

create temp table rls_bad_tokens on commit drop as
select *
from (values
  ('no_claims', '{}'::jsonb),
  ('malformed_claims',
   '{"sub":"not-a-uuid","app_metadata":{"institution_id":"not-a-uuid","role":"central_admin","department_id":"not-a-uuid"}}'::jsonb),
  ('missing_institution',
   '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","app_metadata":{"role":"central_admin"}}'::jsonb)
) as v(label, claims);

-- ---------------------------------------------------------------------------
-- Probe results computed before any assertion is emitted
-- ---------------------------------------------------------------------------
create temp table rls_fixture_coverage on commit drop as
select
  t.table_name,
  public.test_count_sql(format(
    'select count(*) from public.%I where institution_id = %L',
    t.table_name, '11111111-1111-4111-8111-111111111111'
  ))::int as a_rows,
  public.test_count_sql(format(
    'select count(*) from public.%I where institution_id = %L',
    t.table_name, '22222222-2222-4222-8222-222222222222'
  ))::int as b_rows
from rls_tenant_tables t;

create temp table rls_foreign_probe on commit drop as
select
  t.table_name,
  tok.label,
  public.test_count_as(
    tok.role_name,
    tok.claims,
    format(
      'select count(*) from public.%I where institution_id = %L',
      t.table_name, tok.foreign_institution_id
    )
  ) as foreign_rows
from rls_tenant_tables t
cross join rls_tokens tok
where not t.service_only;

create temp table rls_bad_probes on commit drop as
select
  format('%s/%s', b.label, t.table_name) as probe,
  public.test_count_as(
    'authenticated',
    b.claims,
    format('select count(*) from public.%I', t.table_name)
  ) as seen
from rls_bad_tokens b
cross join rls_tenant_tables t
where not t.service_only
union all
select
  format('%s/%s', b.label, o.object_name) as probe,
  public.test_count_as('authenticated', b.claims, o.sql_text) as seen
from rls_bad_tokens b
cross join (values
  ('institutions', 'select count(*) from public.institutions'),
  ('institution_config', 'select count(*) from public.institution_config')
) as o(object_name, sql_text);

create temp table rls_own_probes on commit drop as
select
  tok.label,
  obj.object_name,
  public.test_count_as(tok.role_name, tok.claims, obj.sql_text) as result
from rls_tokens tok
cross join lateral (values
  ('institutions', format(
    'select (count(*) = 1 and count(*) filter (where id = %L) = 1)::int from public.institutions',
    tok.institution_id
  )),
  ('institution_config', format(
    'select (count(*) = 1 and count(*) filter (where institution_id = %L) = 1)::int from public.institution_config',
    tok.institution_id
  ))
) as obj(object_name, sql_text);

-- ---------------------------------------------------------------------------
-- Plan: computed from the enumerated tables and probe rows so it cannot drift
-- ---------------------------------------------------------------------------
select plan(
  2
  + (select count(*)::int from rls_tenant_tables)
  + 2 * (select count(*)::int from rls_tenant_tables where not service_only)
  + 2 * (select count(*)::int from rls_tenant_tables where service_only)
  + 3
  + (select count(*)::int from rls_fixture_coverage)
  + (select count(*)::int from rls_foreign_probe)
  + (select count(*)::int from rls_bad_probes)
  + (select count(*)::int from rls_own_probes)
  + 3
);

-- ---------------------------------------------------------------------------
-- 1. Catalog completeness
-- ---------------------------------------------------------------------------
select is(
  (select string_agg(table_name, ',' order by table_name) from rls_public_tables),
  'audit_action_types,audit_chain_heads,audit_events,departments,document_extraction_cache,document_extractions,documents,institutions,policy_versions,programme_benchmarks,programmes,promotion_applications,staff_appointments,staff_programme_assignments,staff_qualifications,staff_records,user_roles',
  'public base table list matches the reviewed schema (new table requires a fixture and review)'
);

select is(
  (select string_agg(table_name, ',' order by table_name) from rls_tenant_tables),
  'audit_chain_heads,audit_events,departments,document_extraction_cache,document_extractions,documents,policy_versions,programme_benchmarks,programmes,promotion_applications,staff_appointments,staff_programme_assignments,staff_qualifications,staff_records,user_roles',
  'institution_id table list matches every tenant-owned table'
);

-- ---------------------------------------------------------------------------
-- 2. RLS enabled per enumerated table; FORCE + policy for user-reachable tables
-- ---------------------------------------------------------------------------
select ok(
  rls_enabled,
  format('RLS is enabled on public.%s', table_name)
)
from rls_tenant_tables;

select ok(
  force_rls,
  format('FORCE RLS is enabled on user-reachable table public.%s', table_name)
)
from rls_tenant_tables
where not service_only;

select ok(
  (select count(*) from pg_policies p
   where p.schemaname = 'public' and p.tablename = t.table_name) >= 1,
  format('user-reachable table public.%s has at least one policy', t.table_name)
)
from rls_tenant_tables t
where not t.service_only;

select ok(
  (select count(*) from pg_policies p
   where p.schemaname = 'public' and p.tablename = t.table_name) = 0,
  format('service-only table public.%s has zero policies', t.table_name)
)
from rls_tenant_tables t
where t.service_only;

select ok(
  not exists (
    select 1
    from unnest(array['anon', 'authenticated']) as r(role_name)
    cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as p(priv)
    where has_table_privilege(r.role_name, format('public.%I', t.table_name), p.priv)
  ),
  format('service-only table public.%s has no table privilege for anon or authenticated', t.table_name)
)
from rls_tenant_tables t
where t.service_only;

-- ---------------------------------------------------------------------------
-- 3. Static policy rules: roles, no true predicate, institution predicate
-- ---------------------------------------------------------------------------
select ok(
  not exists (
    select 1
    from pg_policies p
    where p.schemaname = 'public'
      and exists (
        select 1
        from unnest(p.roles) r
        where r not in ('authenticated', 'postgres')
      )
  ),
  'no policy is granted to anon or PUBLIC'
);

select ok(
  not exists (
    select 1
    from pg_policies p
    where p.schemaname = 'public'
      and (btrim(coalesce(p.qual, '')) = 'true'
           or btrim(coalesce(p.with_check, '')) = 'true')
      and not (
        p.tablename = 'audit_events'
        and p.policyname = 'audit_events_owner_append'
        and p.roles = array['postgres']::name[]
        and p.cmd = 'INSERT'
        and p.qual is null
      )
  ),
  'no policy uses USING (true) / WITH CHECK (true) except the ADR-003 owner append policy'
);

select ok(
  not exists (
    select 1
    from pg_policies p
    join rls_tenant_tables t on t.table_name = p.tablename
    where p.schemaname = 'public'
      and not t.service_only
      and not (p.tablename = 'audit_events' and p.policyname = 'audit_events_owner_append')
      and position('current_institution_id' in
            coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) = 0
  ),
  'every user policy predicate includes current_institution_id()'
);

-- ---------------------------------------------------------------------------
-- 4. Fixtures exist in both tenants for every tenant-owned table
-- ---------------------------------------------------------------------------
select ok(
  a_rows > 0 and b_rows > 0,
  format('fixtures exist in both tenants for public.%s (a=%s, b=%s)', table_name, a_rows, b_rows)
)
from rls_fixture_coverage;

-- ---------------------------------------------------------------------------
-- 5. Foreign-tenant token reads zero rows per table and role
-- ---------------------------------------------------------------------------
select ok(
  foreign_rows = 0,
  format('token %s sees 0 foreign-tenant rows in public.%s', label, table_name)
)
from rls_foreign_probe;

-- ---------------------------------------------------------------------------
-- 6. Empty, malformed or incomplete claims see zero rows
-- ---------------------------------------------------------------------------
select ok(
  seen = 0,
  format('bad claims %s see 0 rows', probe)
)
from rls_bad_probes;

-- ---------------------------------------------------------------------------
-- 7. Tokens see only their own row in institutions and institution_config
-- ---------------------------------------------------------------------------
select ok(
  result = 1,
  format('token %s sees only its own row in %s', label, object_name)
)
from rls_own_probes;

-- ---------------------------------------------------------------------------
-- 8. View security_invoker flags
-- ---------------------------------------------------------------------------
select ok(
  exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'institution_config'
      and c.relkind = 'v'
      and 'security_invoker=true' = any(coalesce(c.reloptions, array[]::text[]))
  ),
  'institution_config is a security_invoker view'
);

select ok(
  exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'audit_chain_verification'
      and c.relkind = 'v'
      and 'security_invoker=true' = any(coalesce(c.reloptions, array[]::text[]))
  ),
  'audit_chain_verification is a security_invoker view'
);

select ok(
  exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'audit_chain_validity'
      and c.relkind = 'v'
      and 'security_invoker=true' = any(coalesce(c.reloptions, array[]::text[]))
  ),
  'audit_chain_validity is a security_invoker view'
);

select * from finish();
rollback;
