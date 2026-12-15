-- =============================================================================
-- supabase/tests/extraction.test.sql
--
-- Purpose
--   Proves the AI extraction staging contract end to end:
--     * user roles have SELECT only on document_extractions and no access to
--       document_extraction_cache; verify/promote are SECURITY DEFINER with
--       empty search_path; canonical staff tables have SELECT only;
--     * fields shape trigger rejects malformed payloads, insert guard refuses
--       rows born verified, update guard freezes identity/model values and
--       requires actor columns, retention triggers block DELETE/TRUNCATE;
--     * non-Central callers and cross-tenant callers cannot verify; processing
--       rows are a no-op; processing/flagged/verified state transitions;
--     * clean verification accepts low_confidence fields with an
--       extraction.verified audit event; override verification records trimmed
--       reasons and additive humanOverride without mutating value; partial
--       verification stays flagged and allows a second verification with a
--       null override; already verified rows return false with no new event;
--     * promote_extraction_to_staff refuses flagged rows, unmapped/absent/
--       partial-trio/null-effective fields, non-Central and cross-tenant
--       callers, and on success prefers humanOverride, inserts the verified
--       qualification trio and appends exactly one staff_record.updated event;
--     * cache is service_role-only with a tenant-scoped key, duplicate-key and
--       sha256 check constraints;
--     * every extraction lifecycle audit event lands in a valid hash chain.
--
-- Contracts
--   docs/ai-extraction-contract.md  staging DDL, fields, verification action,
--     validation limits, return/error contract, caching, security, tests
--   docs/permissions-matrix.md  document_extractions, cache, staff rows
--   AGENTS.md invariants 1 and 2
--
-- Notes
--   * Uses dedicated fixture tenants 6666... and 7777... so it stays
--     independent of seed data and the RLS/permissions/audit fixtures.
--   * All role/JWT probes run in helpers that restore role and JWT claims, so
--     assertions execute as postgres and see the whole fixture set.
--   * Run under real pgTAP:  supabase test db. Locally this repository runs
--     against the documented pgTAP-compatible shim because the pgtap extension
--     is unavailable here.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Local role/JWT probe helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create or replace function public.test_extract_verify(
  p_claims jsonb,
  p_extraction_id uuid,
  p_overrides jsonb,
  p_reason text
)
returns jsonb
language plpgsql
as $function$
declare
  v_result boolean;
  v_out jsonb;
begin
  perform set_config('request.jwt.claims', p_claims::text, true);
  execute 'set local role authenticated';

  begin
    v_result := public.verify_document_extraction(
      p_extraction_id, p_overrides, p_reason
    );
    v_out := jsonb_build_object('kind', 'value', 'value', v_result);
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

create or replace function public.test_extract_promote(
  p_claims jsonb,
  p_extraction_id uuid,
  p_field_names text[]
)
returns jsonb
language plpgsql
as $function$
declare
  v_row public.staff_records%rowtype;
  v_out jsonb;
begin
  perform set_config('request.jwt.claims', p_claims::text, true);
  execute 'set local role authenticated';

  begin
    v_row := public.promote_extraction_to_staff(p_extraction_id, p_field_names);
    v_out := jsonb_build_object('kind', 'value', 'value', to_jsonb(v_row));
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

create or replace function public.test_extract_count_as(
  p_role text,
  p_claims jsonb,
  p_sql text
)
returns jsonb
language plpgsql
as $function$
declare
  v_count bigint;
  v_out jsonb;
begin
  perform set_config(
    'request.jwt.claims',
    coalesce(p_claims::text, '{}'),
    true
  );
  execute format('set local role %I', p_role);

  begin
    execute p_sql into v_count;
    v_out := jsonb_build_object('kind', 'value', 'value', v_count);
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

-- Executes SQL in a subtransaction that is always rolled back. Returns 'ok'
-- for a successful statement (it was rolled back via a sentinel) or
-- 'err:<sqlstate>' for a refused one.
create or replace function public.test_extract_reject_as(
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
  perform set_config(
    'request.jwt.claims',
    coalesce(p_claims::text, '{}'),
    true
  );
  execute format('set local role %I', p_role);

  begin
    execute p_sql;
    raise exception using
      errcode = 'P0001',
      message = 'extract_reject_sentinel';
  exception
    when sqlstate 'P0001' then
      if sqlerrm = 'extract_reject_sentinel' then
        v_out := 'ok';
      else
        v_out := 'err:P0001:' || sqlerrm;
      end if;
    when others then
      v_out := 'err:' || sqlstate;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_out;
end;
$function$;

create or replace function public.test_extract_exec_as(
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
  perform set_config(
    'request.jwt.claims',
    coalesce(p_claims::text, '{}'),
    true
  );
  execute format('set local role %I', p_role);

  begin
    execute p_sql;
    v_out := 'ok';
  exception when others then
    v_out := 'err:' || sqlstate;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_out;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Dedicated extraction test fixtures
-- ---------------------------------------------------------------------------
insert into public.institutions (id, slug, name, brand, theme_default) values
  ('66666666-6666-4666-8666-666666666666', 'extraction-univ-a', 'EXTRACTION_UNIV_A',
   '{"primary":"#1F4E79","preset":null}'::jsonb, 'light'),
  ('77777777-7777-4777-8777-777777777777', 'extraction-univ-b', 'EXTRACTION_UNIV_B',
   '{"primary":"#7A1F3D","preset":"Sovereign"}'::jsonb, 'dark');

insert into public.departments (id, institution_id, code, name) values
  ('66000000-0000-4000-8000-000000000001',
   '66666666-6666-4666-8666-666666666666', 'CS', 'Computer Science'),
  ('77000000-0000-4000-8000-000000000001',
   '77777777-7777-4777-8777-777777777777', 'CS', 'Computer Science');

insert into auth.users (id, email) values
  ('6a000000-0000-4000-8000-000000000001', 'admin@extract-a.test'),
  ('6a000000-0000-4000-8000-000000000002', 'hod@extract-a.test'),
  ('6a000000-0000-4000-8000-000000000003', 'faculty@extract-a.test'),
  ('6b000000-0000-4000-8000-000000000001', 'admin@extract-b.test');

create temp table extract_tokens (
  token_name text primary key,
  claims jsonb not null
) on commit drop;

insert into extract_tokens (token_name, claims) values
  ('admin_a',
   '{"sub":"6a000000-0000-4000-8000-000000000001","app_metadata":{"institution_id":"66666666-6666-4666-8666-666666666666","role":"central_admin"}}'::jsonb),
  ('hod_a',
   '{"sub":"6a000000-0000-4000-8000-000000000002","app_metadata":{"institution_id":"66666666-6666-4666-8666-666666666666","role":"hod","department_id":"66000000-0000-4000-8000-000000000001"}}'::jsonb),
  ('faculty_a',
   '{"sub":"6a000000-0000-4000-8000-000000000003","app_metadata":{"institution_id":"66666666-6666-4666-8666-666666666666","role":"faculty"}}'::jsonb),
  ('admin_b',
   '{"sub":"6b000000-0000-4000-8000-000000000001","app_metadata":{"institution_id":"77777777-7777-4777-8777-777777777777","role":"central_admin"}}'::jsonb),
  ('admin_a_no_subject',
   '{"app_metadata":{"institution_id":"66666666-6666-4666-8666-666666666666","role":"central_admin"}}'::jsonb),
  ('admin_no_institution',
   '{"sub":"6a000000-0000-4000-8000-000000000001","app_metadata":{"role":"central_admin"}}'::jsonb);

insert into public.staff_records (
  id, institution_id, department_id, user_id, staff_number, full_name, email,
  current_rank, appointment_start_date
) values (
  '66000000-0000-4000-8000-000000000020',
  '66666666-6666-4666-8666-666666666666',
  '66000000-0000-4000-8000-000000000001',
  '6a000000-0000-4000-8000-000000000001',
  'EXT-A-0001', 'Ada Extraction Faculty', 'admin@extract-a.test',
  'Lecturer', '2024-01-15'
);

insert into public.policy_versions (
  id, institution_id, version, effective_date, rank_transition, document,
  checksum, created_by, activated_at
) values (
  '66000000-0000-4000-8000-000000000010',
  '66666666-6666-4666-8666-666666666666',
  'extraction-a-active', '2026-01-01', 'lecturer_to_senior_lecturer',
  '{"policyVersion":"extraction-a-active","effectiveDate":"2026-01-01","criteria":[]}'::jsonb,
  repeat('0', 64), '6a000000-0000-4000-8000-000000000001', now()
);

insert into public.promotion_applications (
  id, institution_id, reference, staff_id, policy_version_id,
  status, stage, submitted_at
) values (
  '66000000-0000-4000-8000-000000000030',
  '66666666-6666-4666-8666-666666666666',
  'EXT-A-0001',
  '66000000-0000-4000-8000-000000000020',
  '66000000-0000-4000-8000-000000000010',
  'draft', 'draft', null
);

insert into public.documents (
  id, institution_id, application_id, uploaded_by, object_path,
  original_filename, mime_type, size_bytes, content_sha256
) values (
  '66000000-0000-4000-8000-000000000040',
  '66666666-6666-4666-8666-666666666666',
  '66000000-0000-4000-8000-000000000030',
  '6a000000-0000-4000-8000-000000000001',
  '66666666-6666-4666-8666-666666666666/66000000-0000-4000-8000-000000000030/66000000-0000-4000-8000-000000000040.pdf',
  'synthetic-extraction-fixture.pdf', 'application/pdf', 184320, repeat('ab', 32)
);

-- Worker inserts fixtures as service_role (proves table + trigger grants).
set local role service_role;

insert into public.document_extractions (
  id, institution_id, document_id, model, prompt_version, status, fields
) values
  (
    '68000000-0000-4000-8000-000000000001',
    '66666666-6666-4666-8666-666666666666',
    '66000000-0000-4000-8000-000000000040',
    'test-model', 'extract-v1', 'flagged',
    '[{"fieldName":"staff.full_name","value":"Ada Extraction Faculty","confidence":0.94,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}},
      {"fieldName":"qualification.year","value":2018,"confidence":0.62,"validationStatus":"low_confidence","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.2,"w":0.4,"h":0.05}}]'::jsonb
  ),
  (
    '68000000-0000-4000-8000-000000000002',
    '66666666-6666-4666-8666-666666666666',
    '66000000-0000-4000-8000-000000000040',
    'test-model', 'extract-v1', 'flagged',
    '[{"fieldName":"certificate.issue_date","value":"2019-11-14","confidence":0.91,"validationStatus":"mismatch","sourcePage":1,"sourceBbox":{"x":0.2,"y":0.3,"w":0.4,"h":0.05}},
      {"fieldName":"qualification.year","value":2018,"confidence":0.95,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.2,"y":0.4,"w":0.4,"h":0.05}},
      {"fieldName":"staff.full_name","value":"Ada Extraction Faculty","confidence":0.94,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.2,"y":0.5,"w":0.4,"h":0.05}},
      {"fieldName":"staff.staff_id","value":"EXT-A-0001","confidence":0.6,"validationStatus":"low_confidence","sourcePage":1,"sourceBbox":{"x":0.2,"y":0.6,"w":0.4,"h":0.05}}]'::jsonb
  ),
  (
    '68000000-0000-4000-8000-000000000003',
    '66666666-6666-4666-8666-666666666666',
    '66000000-0000-4000-8000-000000000040',
    'test-model', 'extract-v1', 'flagged',
    '[{"fieldName":"staff.staff_id","value":"X-9999","confidence":0.9,"validationStatus":"mismatch","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}},
      {"fieldName":"certificate.serial","value":null,"confidence":0,"validationStatus":"unreadable","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.2,"w":0.4,"h":0.05}}]'::jsonb
  ),
  (
    '68000000-0000-4000-8000-000000000004',
    '66666666-6666-4666-8666-666666666666',
    '66000000-0000-4000-8000-000000000040',
    'test-model', 'extract-v1', 'flagged',
    '[{"fieldName":"staff.full_name","value":"Ada Extraction Faculty","confidence":0.94,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}},
      {"fieldName":"staff.staff_id","value":"EXT-A-0001","confidence":0.95,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.15,"w":0.4,"h":0.05}},
      {"fieldName":"appointment.rank","value":"Senior Lecturer","confidence":0.93,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.2,"w":0.4,"h":0.05}},
      {"fieldName":"appointment.start_date","value":"2024-02-01","confidence":0.92,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.25,"w":0.4,"h":0.05}},
      {"fieldName":"qualification.award","value":"Doctor of Philosophy","confidence":0.9,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.3,"w":0.4,"h":0.05}},
      {"fieldName":"qualification.institution","value":"Demo University A","confidence":0.9,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.35,"w":0.4,"h":0.05}},
      {"fieldName":"qualification.year","value":2019,"confidence":0.9,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.4,"w":0.4,"h":0.05}},
      {"fieldName":"staff.date_of_birth","value":"1990-01-01","confidence":0.9,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.45,"w":0.4,"h":0.05}},
      {"fieldName":"certificate.issue_date","value":"2019-11-14","confidence":0.91,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.5,"w":0.4,"h":0.05}},
      {"fieldName":"publication.title","value":"A Synthetic Study","confidence":0.9,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.55,"w":0.4,"h":0.05}}]'::jsonb
  ),
  (
    '68000000-0000-4000-8000-000000000005',
    '66666666-6666-4666-8666-666666666666',
    '66000000-0000-4000-8000-000000000040',
    'test-model', 'extract-v1', 'flagged',
    '[{"fieldName":"staff.full_name","value":null,"confidence":0,"validationStatus":"unreadable","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}}]'::jsonb
  ),
  (
    '68000000-0000-4000-8000-000000000006',
    '66666666-6666-4666-8666-666666666666',
    '66000000-0000-4000-8000-000000000040',
    'test-model', 'extract-v1', 'processing', '[]'::jsonb
  );

reset role;

-- ---------------------------------------------------------------------------
-- Plan (84 assertions)
-- ---------------------------------------------------------------------------
select plan(84);

-- ---------------------------------------------------------------------------
-- 1. Table shape, privileges and function configuration
-- ---------------------------------------------------------------------------
select ok(
  has_table_privilege('authenticated', 'public.document_extractions', 'SELECT')
  and not exists (
    select 1
    from unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p(priv)
    where has_table_privilege('authenticated', 'public.document_extractions', p.priv)
  ),
  'authenticated has SELECT only on document_extractions'
);

select ok(
  not exists (
    select 1
    from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p(priv)
    where has_table_privilege('anon', 'public.document_extractions', p.priv)
  ),
  'anon has no privileges on document_extractions'
);

select ok(
  not exists (
    select 1
    from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p(priv)
    where has_table_privilege('authenticated', 'public.document_extraction_cache', p.priv)
  ),
  'authenticated has no privileges on document_extraction_cache'
);

select ok(
  not exists (
    select 1
    from unnest(array['staff_records', 'staff_qualifications', 'staff_appointments']) as t(table_name)
    cross join unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p(priv)
    where has_table_privilege('authenticated', format('public.%I', t.table_name), p.priv)
  )
  and not exists (
    select 1
    from unnest(array['staff_records', 'staff_qualifications', 'staff_appointments']) as t(table_name)
    where not has_table_privilege('authenticated', format('public.%I', t.table_name), 'SELECT')
  ),
  'authenticated has SELECT only on the canonical staff tables'
);

select ok(
  (
    select count(*) = 2
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('verify_document_extraction', 'promote_extraction_to_staff')
      and p.prosecdef
      and 'search_path=""' = any(coalesce(p.proconfig, array[]::text[]))
  ),
  'verify_document_extraction and promote_extraction_to_staff are SECURITY DEFINER with empty search_path'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.verify_document_extraction(uuid,jsonb,text)',
    'EXECUTE'
  )
  and not has_function_privilege(
    'anon',
    'public.verify_document_extraction(uuid,jsonb,text)',
    'EXECUTE'
  ),
  'verify_document_extraction is executable by authenticated only, not anon'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.promote_extraction_to_staff(uuid,text[])',
    'EXECUTE'
  )
  and not has_function_privilege(
    'anon',
    'public.promote_extraction_to_staff(uuid,text[])',
    'EXECUTE'
  ),
  'promote_extraction_to_staff is executable by authenticated only, not anon'
);

select ok(
  not exists (
    select 1
    from unnest(array[
      'document_extractions_validate_shape()',
      'document_extractions_guard_insert()',
      'document_extractions_guard_update()',
      'document_extractions_block_delete()'
    ]) as f(signature)
    cross join unnest(array['anon', 'authenticated']) as rl(role_name)
    where has_function_privilege(
      rl.role_name,
      'public.' || f.signature,
      'EXECUTE'
    )
  ),
  'trigger functions are not executable by anon or authenticated'
);

select ok(
  (
    select c.relrowsecurity and c.relforcerowsecurity
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'document_extractions'
  )
  and (
    select count(*) = 1
    from pg_policies p
    where p.schemaname = 'public'
      and p.tablename = 'document_extractions'
      and p.cmd = 'SELECT'
      and p.roles = array['authenticated']::name[]
  ),
  'document_extractions has enabled and forced RLS with one central-admin SELECT policy'
);

select ok(
  (
    select c.relrowsecurity
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'document_extraction_cache'
  )
  and (
    select count(*) = 0
    from pg_policies p
    where p.schemaname = 'public'
      and p.tablename = 'document_extraction_cache'
  ),
  'document_extraction_cache has RLS enabled with no policies'
);

select is(
  (
    select count(*)::int
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'document_extractions'
      and column_name = 'updated_at'
  ),
  0,
  'document_extractions has no updated_at column'
);

-- ---------------------------------------------------------------------------
-- 2. Fixture baseline
-- ---------------------------------------------------------------------------
select is(
  (
    select count(*)::int
    from public.document_extractions
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  ),
  6,
  'service_role inserted six valid fixture extractions'
);

select is(
  (
    select count(*)::int
    from public.audit_events
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  ),
  0,
  'tenant A starts with no audit events before extraction workflows'
);

-- ---------------------------------------------------------------------------
-- 3. RLS reads and direct write denial
-- ---------------------------------------------------------------------------
select is(
  public.test_extract_count_as(
    'authenticated',
    (select claims from extract_tokens where token_name = 'hod_a'),
    'select count(*) from public.document_extractions'
  ) #>> '{value}',
  '0',
  'HoD A reads zero document_extractions rows'
);

select is(
  public.test_extract_count_as(
    'authenticated',
    (select claims from extract_tokens where token_name = 'faculty_a'),
    'select count(*) from public.document_extractions'
  ) #>> '{value}',
  '0',
  'Faculty A reads zero document_extractions rows'
);

select is(
  public.test_extract_count_as(
    'authenticated',
    (select claims from extract_tokens where token_name = 'admin_a'),
    'select count(*) from public.document_extractions'
  ) #>> '{value}',
  '6',
  'Central Admin A reads all six own-tenant document_extractions rows'
);

select is(
  public.test_extract_count_as(
    'authenticated',
    (select claims from extract_tokens where token_name = 'admin_b'),
    'select count(*) from public.document_extractions'
  ) #>> '{value}',
  '0',
  'Central Admin B reads zero foreign-tenant document_extractions rows'
);

select is(
  public.test_extract_count_as(
    'authenticated',
    (select claims from extract_tokens where token_name = 'admin_a'),
    'select count(*) from public.document_extraction_cache'
  ) ->> 'sqlstate',
  '42501',
  'Central Admin A cannot read document_extraction_cache'
);

select is(
  (
    select string_agg(
      public.test_extract_reject_as(
        'authenticated',
        (select claims from extract_tokens where token_name = 'admin_a'),
        q.sql
      ),
      '|' order by q.n
    )
    from (values
      (1, $sql$insert into public.document_extractions (institution_id, document_id, model, prompt_version) values ('66666666-6666-4666-8666-666666666666', '66000000-0000-4000-8000-000000000040', 'm', 'p')$sql$),
      (2, $sql$update public.document_extractions set status = 'flagged' where id = '68000000-0000-4000-8000-000000000001'$sql$),
      (3, $sql$delete from public.document_extractions where id = '68000000-0000-4000-8000-000000000001'$sql$)
    ) as q(n, sql)
  ),
  'err:42501|err:42501|err:42501',
  'authenticated cannot INSERT, UPDATE or DELETE document_extractions'
);

-- ---------------------------------------------------------------------------
-- 4. Shape trigger rejections, insert/update guards and retention triggers
-- ---------------------------------------------------------------------------
create temp table extract_shape_cases (
  case_name text primary key,
  fields jsonb not null
) on commit drop;

insert into extract_shape_cases (case_name, fields) values
  ('unknown field name',
   '[{"fieldName":"staff.nickname","value":"A","confidence":0.9,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}}]'::jsonb),
  ('duplicate field name',
   '[{"fieldName":"staff.full_name","value":"Ada","confidence":0.9,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}},{"fieldName":"staff.full_name","value":"Ada","confidence":0.9,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}}]'::jsonb),
  ('confidence over 1',
   '[{"fieldName":"staff.full_name","value":"Ada","confidence":1.1,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}}]'::jsonb),
  ('sourcePage zero',
   '[{"fieldName":"staff.full_name","value":"Ada","confidence":0.9,"validationStatus":"valid","sourcePage":0,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}}]'::jsonb),
  ('sourcePage fractional',
   '[{"fieldName":"staff.full_name","value":"Ada","confidence":0.9,"validationStatus":"valid","sourcePage":1.5,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}}]'::jsonb),
  ('bbox exceeds page',
   '[{"fieldName":"staff.full_name","value":"Ada","confidence":0.9,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.7,"y":0.1,"w":0.4,"h":0.05}}]'::jsonb),
  ('bbox extra key',
   '[{"fieldName":"staff.full_name","value":"Ada","confidence":0.9,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05,"z":0}}]'::jsonb),
  ('missing sourceBbox',
   '[{"fieldName":"staff.full_name","value":"Ada","confidence":0.9,"validationStatus":"valid","sourcePage":1}]'::jsonb),
  ('unexpected field key',
   '[{"fieldName":"staff.full_name","value":"Ada","confidence":0.9,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05},"note":"x"}]'::jsonb),
  ('object value',
   '[{"fieldName":"staff.full_name","value":{"a":1},"confidence":0.9,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}}]'::jsonb),
  ('unknown validationStatus',
   '[{"fieldName":"staff.full_name","value":"Ada","confidence":0.9,"validationStatus":"guessed","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}}]'::jsonb),
  ('object humanOverride',
   '[{"fieldName":"staff.full_name","value":"Ada","confidence":0.9,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05},"humanOverride":{"a":1}}]'::jsonb),
  ('fields not array',
   '{"fieldName":"staff.full_name"}'::jsonb);

create temp table extract_shape_results on commit drop as
select
  c.case_name,
  public.test_extract_reject_as(
    'service_role',
    null::jsonb,
    format(
      $f$insert into public.document_extractions (institution_id, document_id, model, prompt_version, status, fields) values ('66666666-6666-4666-8666-666666666666', '66000000-0000-4000-8000-000000000040', 'test-model', 'extract-v1', 'flagged', %L::jsonb)$f$,
      c.fields::text
    )
  ) as outcome
from extract_shape_cases c;

select is(
  (
    select format(
      '%s:%s',
      count(*),
      count(*) filter (where outcome is distinct from 'err:22023')
    )
    from extract_shape_results
  ),
  '13:0',
  'shape trigger rejects all 13 malformed field payloads with SQLSTATE 22023'
);

select throws_ok(
  $$insert into public.document_extractions (institution_id, document_id, model, prompt_version, status, verified_by, verified_at, fields)
    values ('66666666-6666-4666-8666-666666666666', '66000000-0000-4000-8000-000000000040', 'test-model', 'extract-v1', 'verified', '6a000000-0000-4000-8000-000000000001', now(), '[]'::jsonb)$$,
  '55000',
  'a new extraction must be unverified; verification runs through verify_document_extraction()',
  'insert guard refuses a row born verified with SQLSTATE 55000'
);

select throws_ok(
  $$update public.document_extractions
    set status = 'verified'
    where id = '68000000-0000-4000-8000-000000000006'$$,
  '55000',
  'a processing extraction cannot move to status verified',
  'update guard refuses a processing row moving directly to verified'
);

select throws_ok(
  $$update public.document_extractions
    set verified_at = now()
    where id = '68000000-0000-4000-8000-000000000006'$$,
  '55000',
  'verified_by and verified_at are set only by verify_document_extraction()',
  'update guard refuses actor columns on a processing row'
);

select throws_ok(
  $$update public.document_extractions
    set model = 'changed-model'
    where id = '68000000-0000-4000-8000-000000000001'$$,
  '55000',
  'document_extraction identity columns are immutable',
  'update guard freezes extraction identity columns'
);

select throws_ok(
  $$delete from public.document_extractions
    where id = '68000000-0000-4000-8000-000000000001'$$,
  '55000',
  'document_extractions rows are retained and cannot be deleted',
  'retention trigger refuses DELETE with SQLSTATE 55000'
);

select throws_ok(
  $$truncate table public.document_extractions$$,
  '55000',
  'document_extractions rows are retained and cannot be deleted',
  'retention trigger refuses TRUNCATE with SQLSTATE 55000'
);

-- ---------------------------------------------------------------------------
-- 5. Verification guards, invalid inputs and business no-ops
-- ---------------------------------------------------------------------------
create temp table extract_verify_calls (
  case_name text primary key,
  outcome jsonb not null
) on commit drop;

insert into extract_verify_calls (case_name, outcome) values
  ('hod_clean', public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'hod_a'),
    '68000000-0000-4000-8000-000000000001'::uuid,
    '[]'::jsonb,
    'Accept the clean extraction.'
  )),
  ('faculty_clean', public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'faculty_a'),
    '68000000-0000-4000-8000-000000000001'::uuid,
    '[]'::jsonb,
    'Accept the clean extraction.'
  )),
  ('admin_no_subject', public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'admin_a_no_subject'),
    '68000000-0000-4000-8000-000000000001'::uuid,
    '[]'::jsonb,
    'Accept the clean extraction.'
  )),
  ('admin_no_institution', public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'admin_no_institution'),
    '68000000-0000-4000-8000-000000000001'::uuid,
    '[]'::jsonb,
    'Accept the clean extraction.'
  )),
  ('admin_b_clean', public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'admin_b'),
    '68000000-0000-4000-8000-000000000001'::uuid,
    '[]'::jsonb,
    'Accept the clean extraction.'
  )),
  ('admin_a_processing', public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'admin_a'),
    '68000000-0000-4000-8000-000000000006'::uuid,
    '[]'::jsonb,
    'Accept the processing extraction.'
  ));

select is(
  (select outcome from extract_verify_calls where case_name = 'hod_clean'),
  jsonb_build_object(
    'kind', 'error',
    'sqlstate', '42501',
    'message', 'only a central admin may verify an extraction'
  ),
  'HoD A is refused verification with SQLSTATE 42501'
);

select is(
  (select outcome from extract_verify_calls where case_name = 'faculty_clean'),
  jsonb_build_object(
    'kind', 'error',
    'sqlstate', '42501',
    'message', 'only a central admin may verify an extraction'
  ),
  'Faculty A is refused verification with SQLSTATE 42501'
);

select is(
  (select outcome from extract_verify_calls where case_name = 'admin_no_subject'),
  jsonb_build_object(
    'kind', 'error',
    'sqlstate', '42501',
    'message', 'caller has no authenticated subject'
  ),
  'verify refuses a Central Admin token without an authenticated subject'
);

select is(
  (select outcome from extract_verify_calls where case_name = 'admin_no_institution'),
  jsonb_build_object(
    'kind', 'error',
    'sqlstate', '42501',
    'message', 'caller has no institution claim'
  ),
  'verify refuses a Central Admin token without an institution claim'
);

select is(
  (select outcome from extract_verify_calls where case_name = 'admin_b_clean'),
  jsonb_build_object('kind', 'value', 'value', false),
  'Central Admin B verifying a tenant A extraction returns false'
);

select ok(
  (
    select x.status = 'flagged'
       and x.verified_by is null
       and x.verified_at is null
       and x.fields = '[{"fieldName":"staff.full_name","value":"Ada Extraction Faculty","confidence":0.94,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}},{"fieldName":"qualification.year","value":2018,"confidence":0.62,"validationStatus":"low_confidence","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.2,"w":0.4,"h":0.05}}]'::jsonb
    from public.document_extractions x
    where x.id = '68000000-0000-4000-8000-000000000001'::uuid
  )
  and (
    select count(*) = 0
    from public.audit_events
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  ),
  'cross-tenant verify no-op leaves extraction unchanged and appends no audit event'
);

select is(
  (select outcome from extract_verify_calls where case_name = 'admin_a_processing'),
  jsonb_build_object('kind', 'value', 'value', false),
  'Central Admin A verifying a processing extraction returns false'
);

select ok(
  (
    select status = 'processing'
       and verified_by is null
       and verified_at is null
       and fields = '[]'::jsonb
       and model = 'test-model'
       and prompt_version = 'extract-v1'
    from public.document_extractions
    where id = '68000000-0000-4000-8000-000000000006'::uuid
  )
  and (
    select count(*) = 0
    from public.audit_events
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  ),
  'processing extraction no-op leaves the row untouched and appends no audit event'
);

create temp table extract_invalid_cases (
  case_name text primary key,
  extraction_id uuid,
  overrides jsonb,
  reason text
) on commit drop;

insert into extract_invalid_cases (case_name, extraction_id, overrides, reason) values
  ('null reason', '68000000-0000-4000-8000-000000000002', '[]'::jsonb, null),
  ('short reason', '68000000-0000-4000-8000-000000000002', '[]'::jsonb, '  short  '),
  ('long reason', '68000000-0000-4000-8000-000000000002', '[]'::jsonb, repeat('r', 501)),
  ('null overrides', '68000000-0000-4000-8000-000000000002', null, 'Accept this extraction.'),
  ('object overrides', '68000000-0000-4000-8000-000000000002', '{}'::jsonb, 'Accept this extraction.'),
  ('non-object override', '68000000-0000-4000-8000-000000000002', '["x"]'::jsonb, 'Accept this extraction.'),
  ('unknown override field', '68000000-0000-4000-8000-000000000002', '[{"fieldName":"staff.nickname","value":"x","reason":"Because."}]'::jsonb, 'Accept this extraction.'),
  ('duplicate override field', '68000000-0000-4000-8000-000000000002', '[{"fieldName":"staff.full_name","value":"a","reason":"Because."},{"fieldName":"staff.full_name","value":"b","reason":"Because."}]'::jsonb, 'Accept this extraction.'),
  ('override reason short', '68000000-0000-4000-8000-000000000002', '[{"fieldName":"staff.full_name","value":"a","reason":"  x  "}]'::jsonb, 'Accept this extraction.'),
  ('override reason long', '68000000-0000-4000-8000-000000000002', ('[{"fieldName":"staff.full_name","value":"a","reason":"' || repeat('r', 301) || '"}]')::jsonb, 'Accept this extraction.'),
  ('numeric field string value', '68000000-0000-4000-8000-000000000002', '[{"fieldName":"qualification.year","value":"2018","reason":"Wrong type."}]'::jsonb, 'Accept this extraction.'),
  ('text field number value', '68000000-0000-4000-8000-000000000002', '[{"fieldName":"staff.full_name","value":42,"reason":"Wrong type."}]'::jsonb, 'Accept this extraction.'),
  ('override extra key', '68000000-0000-4000-8000-000000000002', '[{"fieldName":"staff.full_name","value":"a","reason":"Because.","extra":1}]'::jsonb, 'Accept this extraction.'),
  ('override missing key', '68000000-0000-4000-8000-000000000002', '[{"fieldName":"staff.full_name","value":"a"}]'::jsonb, 'Accept this extraction.'),
  ('override absent field', '68000000-0000-4000-8000-000000000002', '[{"fieldName":"publication.venue","value":"x","reason":"Because."}]'::jsonb, 'Accept this extraction.'),
  ('override array value', '68000000-0000-4000-8000-000000000002', '[{"fieldName":"staff.full_name","value":["a"],"reason":"Because."}]'::jsonb, 'Accept this extraction.'),
  ('null extraction id', null, '[]'::jsonb, 'Accept this extraction.');

insert into extract_invalid_cases (case_name, extraction_id, overrides, reason)
select
  'more than 50 overrides',
  '68000000-0000-4000-8000-000000000002'::uuid,
  jsonb_agg(
    jsonb_build_object(
      'fieldName', 'staff.full_name',
      'value', 'x',
      'reason', 'Because.'
    )
  ),
  'Accept this extraction.'
from generate_series(1, 51);

create temp table extract_invalid_results on commit drop as
select
  c.case_name,
  public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'admin_a'),
    c.extraction_id,
    c.overrides,
    c.reason
  ) as outcome
from extract_invalid_cases c;

select is(
  (
    select format(
      '%s:%s',
      count(*),
      count(*) filter (
        where outcome ->> 'kind' is distinct from 'error'
           or outcome ->> 'sqlstate' is distinct from '22023'
      )
    )
    from extract_invalid_results
  ),
  '18:0',
  'verify rejects all 18 invalid input cases with SQLSTATE 22023'
);

select ok(
  (
    select status = 'flagged'
       and verified_by is null
       and verified_at is null
       and fields -> 0 ->> 'validationStatus' = 'mismatch'
    from public.document_extractions
    where id = '68000000-0000-4000-8000-000000000002'::uuid
  )
  and (
    select count(*) = 0
    from public.audit_events
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  ),
  'rejected verify calls leave the extraction untouched and append no audit events'
);

-- ---------------------------------------------------------------------------
-- 6. Clean verification, additive override and partial verification
-- ---------------------------------------------------------------------------
insert into extract_verify_calls (case_name, outcome) values
  ('clean_verify', public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'admin_a'),
    '68000000-0000-4000-8000-000000000001'::uuid,
    '[]'::jsonb,
    '  Accept the clean extraction.  '
  )),
  ('clean_reverify', public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'admin_a'),
    '68000000-0000-4000-8000-000000000001'::uuid,
    '[]'::jsonb,
    'Repeat verification should be a no-op'
  ));

select is(
  (select outcome from extract_verify_calls where case_name = 'clean_verify'),
  jsonb_build_object('kind', 'value', 'value', true),
  'verify on a flagged clean extraction returns true'
);

select ok(
  (
    select status = 'verified'
       and verified_by = '6a000000-0000-4000-8000-000000000001'::uuid
       and verified_at is not null
       and fields -> 0 ->> 'validationStatus' = 'valid'
       and fields -> 1 ->> 'validationStatus' = 'valid'
       and not (fields -> 0 ? 'humanOverride')
       and not (fields -> 1 ? 'humanOverride')
    from public.document_extractions
    where id = '68000000-0000-4000-8000-000000000001'::uuid
  ),
  'clean verification marks the row verified, accepts low_confidence and adds no override'
);

select ok(
  (
    select count(*) = 1
       and bool_and(
         action = 'extraction.verified'
         and entity_type = 'document_extraction'
         and entity_id = '68000000-0000-4000-8000-000000000001'::uuid
         and content ->> 'extraction_id' = '68000000-0000-4000-8000-000000000001'
         and content ->> 'document_id' = '66000000-0000-4000-8000-000000000040'
         and content ->> 'reason' = 'Accept the clean extraction.'
         and content -> 'overrides' = '[]'::jsonb
         and content ->> 'status' = 'verified'
       )
    from public.audit_events
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  ),
  'clean verification appends one extraction.verified event with trimmed reason and empty overrides'
);

select is(
  (select outcome from extract_verify_calls where case_name = 'clean_reverify'),
  jsonb_build_object('kind', 'value', 'value', false),
  'repeat verification of an already verified extraction returns false'
);

select ok(
  (
    select status = 'verified'
       and verified_by = '6a000000-0000-4000-8000-000000000001'::uuid
       and verified_at is not null
    from public.document_extractions
    where id = '68000000-0000-4000-8000-000000000001'::uuid
  )
  and (
    select count(*) = 1
    from public.audit_events
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  ),
  'already-verified no-op appends no duplicate audit event'
);

select throws_ok(
  $$update public.document_extractions
    set status = 'flagged'
    where id = '68000000-0000-4000-8000-000000000001'$$,
  '55000',
  'verified extraction rows cannot be updated',
  'update guard blocks any update once an extraction is verified'
);

insert into extract_verify_calls (case_name, outcome) values
  ('mismatch_verify', public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'admin_a'),
    '68000000-0000-4000-8000-000000000002'::uuid,
    '[{"fieldName":"certificate.issue_date","value":"2018-11-14","reason":"  Certificate year matches qualification record.  "}]'::jsonb,
    '  Certificate issue year corrected to the validated year.  '
  ));

select is(
  (select outcome from extract_verify_calls where case_name = 'mismatch_verify'),
  jsonb_build_object('kind', 'value', 'value', true),
  'verify on a mismatch extraction with an override returns true'
);

select ok(
  (
    select status = 'verified'
       and verified_by = '6a000000-0000-4000-8000-000000000001'::uuid
       and verified_at is not null
       and fields -> 0 ->> 'value' = '2019-11-14'
       and fields -> 0 ->> 'humanOverride' = '2018-11-14'
       and fields -> 0 ->> 'validationStatus' = 'valid'
       and not (fields -> 1 ? 'humanOverride')
       and not (fields -> 2 ? 'humanOverride')
       and fields -> 3 ->> 'validationStatus' = 'valid'
       and not (fields -> 3 ? 'humanOverride')
    from public.document_extractions
    where id = '68000000-0000-4000-8000-000000000002'::uuid
  ),
  'override verification preserves model value, adds humanOverride and resolves low_confidence'
);

select ok(
  exists (
    select 1
    from public.audit_events e
    where e.institution_id = '66666666-6666-4666-8666-666666666666'::uuid
      and e.action = 'extraction.overridden'
      and e.entity_id = '68000000-0000-4000-8000-000000000002'::uuid
      and e.content ->> 'extraction_id' = '68000000-0000-4000-8000-000000000002'
      and e.content ->> 'document_id' = '66000000-0000-4000-8000-000000000040'
      and e.content ->> 'reason' = 'Certificate issue year corrected to the validated year.'
      and jsonb_array_length(e.content -> 'overrides') = 1
      and e.content -> 'overrides' -> 0 ->> 'fieldName' = 'certificate.issue_date'
      and e.content -> 'overrides' -> 0 ->> 'value' = '2018-11-14'
      and e.content -> 'overrides' -> 0 ->> 'reason' = 'Certificate year matches qualification record.'
  ),
  'override verification audits one extraction.overridden event with trimmed reasons and override value'
);

insert into extract_verify_calls (case_name, outcome) values
  ('partial_verify_1', public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'admin_a'),
    '68000000-0000-4000-8000-000000000003'::uuid,
    '[{"fieldName":"staff.staff_id","value":"EXT-A-0001","reason":"Matches registry record."}]'::jsonb,
    'Resolve staff id now; serial still unreadable.'
  ));

select is(
  (select outcome from extract_verify_calls where case_name = 'partial_verify_1'),
  jsonb_build_object('kind', 'value', 'value', true),
  'first verification of a partially readable extraction returns true'
);

select ok(
  (
    select status = 'flagged'
       and verified_by = '6a000000-0000-4000-8000-000000000001'::uuid
       and verified_at is not null
       and fields -> 0 ->> 'value' = 'X-9999'
       and fields -> 0 ->> 'humanOverride' = 'EXT-A-0001'
       and fields -> 0 ->> 'validationStatus' = 'valid'
       and fields -> 1 ->> 'validationStatus' = 'unreadable'
       and fields -> 1 ? 'value'
       and not (fields -> 1 ? 'humanOverride')
    from public.document_extractions
    where id = '68000000-0000-4000-8000-000000000003'::uuid
  ),
  'partial verification stays flagged while an unreadable field remains and records the actor'
);

select ok(
  (
    select count(*) = 1
    from public.audit_events
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
      and action = 'extraction.overridden'
      and entity_id = '68000000-0000-4000-8000-000000000003'::uuid
  ),
  'partial verification appends one extraction.overridden event'
);

select throws_ok(
  $$update public.document_extractions
    set fields = jsonb_set(fields, '{0,value}', '"HACKED"'::jsonb, false)
    where id = '68000000-0000-4000-8000-000000000003'$$,
  '55000',
  'verification may change only validationStatus and humanOverride',
  'update guard blocks changing a model value during verification'
);

select throws_ok(
  $$update public.document_extractions
    set fields = jsonb_set(fields, '{0}', (fields -> 0) - 'humanOverride', false)
    where id = '68000000-0000-4000-8000-000000000003'$$,
  '55000',
  'verification cannot remove an existing humanOverride',
  'update guard blocks removing an existing humanOverride'
);

select throws_ok(
  $$update public.document_extractions
    set fields = fields - 1
    where id = '68000000-0000-4000-8000-000000000003'$$,
  '55000',
  'verification cannot add or remove extraction fields',
  'update guard blocks adding or removing extraction fields'
);

select throws_ok(
  $$update public.document_extractions
    set status = 'verified', verified_by = null, verified_at = null
    where id = '68000000-0000-4000-8000-000000000003'$$,
  '55000',
  'verification must set verified_by and verified_at',
  'update guard requires verified_by and verified_at on a verification update'
);

insert into extract_verify_calls (case_name, outcome) values
  ('partial_verify_2', public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'admin_a'),
    '68000000-0000-4000-8000-000000000003'::uuid,
    '[{"fieldName":"certificate.serial","value":null,"reason":"Reject unreadable serial."}]'::jsonb,
    'Reject the unreadable serial suggestion.'
  ));

select is(
  (select outcome from extract_verify_calls where case_name = 'partial_verify_2'),
  jsonb_build_object('kind', 'value', 'value', true),
  'second verification of a flagged partial extraction returns true'
);

select ok(
  (
    select status = 'verified'
       and verified_by = '6a000000-0000-4000-8000-000000000001'::uuid
       and fields -> 0 ->> 'humanOverride' = 'EXT-A-0001'
       and fields -> 1 ? 'humanOverride'
       and jsonb_typeof(fields -> 1 -> 'humanOverride') = 'null'
       and fields -> 1 ->> 'validationStatus' = 'valid'
       and fields -> 1 ->> 'value' is null
    from public.document_extractions
    where id = '68000000-0000-4000-8000-000000000003'::uuid
  ),
  'second verification keeps the first override, adds a null override and marks the row verified'
);

select ok(
  (
    select count(*) = 2
    from public.audit_events
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
      and action = 'extraction.overridden'
      and entity_id = '68000000-0000-4000-8000-000000000003'::uuid
  ),
  'partial extraction has two extraction.overridden audit events after its second verification'
);

insert into extract_verify_calls (case_name, outcome) values
  ('promote_fixture_verify', public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'admin_a'),
    '68000000-0000-4000-8000-000000000004'::uuid,
    '[{"fieldName":"staff.full_name","value":"Ada L. Faculty","reason":"Name as printed on certificate."},
      {"fieldName":"staff.staff_id","value":"EXT-A-0101","reason":"Registry renumbered."}]'::jsonb,
    'Confirm corrected identity fields before promotion.'
  )),
  ('null_verify', public.test_extract_verify(
    (select claims from extract_tokens where token_name = 'admin_a'),
    '68000000-0000-4000-8000-000000000005'::uuid,
    '[{"fieldName":"staff.full_name","value":null,"reason":"Reject unreadable suggestion."}]'::jsonb,
    'Reject the unreadable name suggestion.'
  ));

select is(
  (select outcome from extract_verify_calls where case_name = 'promote_fixture_verify'),
  jsonb_build_object('kind', 'value', 'value', true),
  'verification of the promotion fixture returns true'
);

select ok(
  (
    select status = 'verified'
       and fields -> 0 ->> 'humanOverride' = 'Ada L. Faculty'
       and fields -> 1 ->> 'humanOverride' = 'EXT-A-0101'
       and fields -> 2 ->> 'validationStatus' = 'valid'
       and not (fields -> 2 ? 'humanOverride')
    from public.document_extractions
    where id = '68000000-0000-4000-8000-000000000004'::uuid
  ),
  'promotion fixture is verified with two additive overrides and one unchanged model field'
);

select is(
  (select outcome from extract_verify_calls where case_name = 'null_verify'),
  jsonb_build_object('kind', 'value', 'value', true),
  'verification with a null override returns true'
);

select ok(
  (
    select status = 'verified'
       and fields -> 0 ? 'humanOverride'
       and jsonb_typeof(fields -> 0 -> 'humanOverride') = 'null'
       and fields -> 0 ->> 'validationStatus' = 'valid'
       and fields -> 0 -> 'value' = 'null'::jsonb
    from public.document_extractions
    where id = '68000000-0000-4000-8000-000000000005'::uuid
  ),
  'null override is additive and marks the previously unreadable field valid'
);

select is(
  (
    select format(
      '%s:%s:%s',
      count(*) filter (where action = 'extraction.verified'),
      count(*) filter (where action = 'extraction.overridden'),
      count(*) filter (where action = 'staff_record.updated')
    )
    from public.audit_events
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  ),
  '1:5:0',
  'pre-promotion audit totals are one verified, five overridden and zero staff updates'
);

-- ---------------------------------------------------------------------------
-- 7. Promotion guards, validation and successful canonical promotion
-- ---------------------------------------------------------------------------
create temp table extract_promote_calls (
  case_name text primary key,
  outcome jsonb not null
) on commit drop;

insert into extract_promote_calls (case_name, outcome) values
  ('hod_clean', public.test_extract_promote(
    (select claims from extract_tokens where token_name = 'hod_a'),
    '68000000-0000-4000-8000-000000000001'::uuid,
    array['staff.full_name']
  )),
  ('faculty_clean', public.test_extract_promote(
    (select claims from extract_tokens where token_name = 'faculty_a'),
    '68000000-0000-4000-8000-000000000001'::uuid,
    array['staff.full_name']
  )),
  ('admin_b_clean', public.test_extract_promote(
    (select claims from extract_tokens where token_name = 'admin_b'),
    '68000000-0000-4000-8000-000000000001'::uuid,
    array['staff.full_name']
  )),
  ('processing_promote', public.test_extract_promote(
    (select claims from extract_tokens where token_name = 'admin_a'),
    '68000000-0000-4000-8000-000000000006'::uuid,
    array['staff.full_name']
  )),
  ('no_subject_promote', public.test_extract_promote(
    (select claims from extract_tokens where token_name = 'admin_a_no_subject'),
    '68000000-0000-4000-8000-000000000001'::uuid,
    array['staff.full_name']
  )),
  ('no_institution_promote', public.test_extract_promote(
    (select claims from extract_tokens where token_name = 'admin_no_institution'),
    '68000000-0000-4000-8000-000000000001'::uuid,
    array['staff.full_name']
  ));

select is(
  (select outcome from extract_promote_calls where case_name = 'hod_clean'),
  jsonb_build_object(
    'kind', 'error',
    'sqlstate', '42501',
    'message', 'only a central admin may promote an extraction to a staff record'
  ),
  'HoD A is refused promotion with SQLSTATE 42501'
);

select is(
  (select outcome from extract_promote_calls where case_name = 'faculty_clean'),
  jsonb_build_object(
    'kind', 'error',
    'sqlstate', '42501',
    'message', 'only a central admin may promote an extraction to a staff record'
  ),
  'Faculty A is refused promotion with SQLSTATE 42501'
);

select is(
  (select outcome from extract_promote_calls where case_name = 'admin_b_clean'),
  jsonb_build_object(
    'kind', 'error',
    'sqlstate', '42501',
    'message', 'extraction 68000000-0000-4000-8000-000000000001 not found in caller institution'
  ),
  'Central Admin B cannot promote a tenant A extraction'
);

select is(
  (select outcome from extract_promote_calls where case_name = 'processing_promote'),
  jsonb_build_object(
    'kind', 'error',
    'sqlstate', '55000',
    'message', 'extraction 68000000-0000-4000-8000-000000000006 must be verified before promotion (status processing)'
  ),
  'promote refuses an extraction that is not yet verified'
);

select is(
  (select outcome from extract_promote_calls where case_name = 'no_subject_promote'),
  jsonb_build_object(
    'kind', 'error',
    'sqlstate', '42501',
    'message', 'caller has no authenticated subject'
  ),
  'promote refuses a Central Admin token without an authenticated subject'
);

select is(
  (select outcome from extract_promote_calls where case_name = 'no_institution_promote'),
  jsonb_build_object(
    'kind', 'error',
    'sqlstate', '42501',
    'message', 'caller has no institution claim'
  ),
  'promote refuses a Central Admin token without an institution claim'
);

create temp table extract_promote_invalid_cases (
  case_name text primary key,
  extraction_id uuid,
  field_names text[],
  expected_message text
) on commit drop;

insert into extract_promote_invalid_cases (
  case_name, extraction_id, field_names, expected_message
) values
  ('null field list', '68000000-0000-4000-8000-000000000004', null,
   'p_field_names must be a one-dimensional array with at least one field'),
  ('empty field list', '68000000-0000-4000-8000-000000000004', '{}'::text[],
   'p_field_names must be a one-dimensional array with at least one field'),
  ('two-dimensional field list', '68000000-0000-4000-8000-000000000004',
   array[array['staff.full_name']],
   'p_field_names must be a one-dimensional array with at least one field'),
  ('duplicate field name', '68000000-0000-4000-8000-000000000004',
   array['staff.full_name', 'staff.full_name'],
   'duplicate field name in promotion request: staff.full_name'),
  ('blank field name', '68000000-0000-4000-8000-000000000004',
   array['staff.full_name', '   '],
   'field name cannot be null or blank'),
  ('null field element', '68000000-0000-4000-8000-000000000004',
   array['staff.full_name', null]::text[],
   'field name cannot be null or blank'),
  ('unmapped date of birth', '68000000-0000-4000-8000-000000000004',
   array['staff.date_of_birth'],
   'field staff.date_of_birth cannot be promoted to a staff record'),
  ('unmapped certificate field', '68000000-0000-4000-8000-000000000004',
   array['certificate.issue_date'],
   'field certificate.issue_date cannot be promoted to a staff record'),
  ('unmapped publication field', '68000000-0000-4000-8000-000000000004',
   array['publication.title'],
   'field publication.title cannot be promoted to a staff record'),
  ('absent mapped field', '68000000-0000-4000-8000-000000000001',
   array['appointment.rank'],
   'field appointment.rank is not present in extraction 68000000-0000-4000-8000-000000000001'),
  ('partial qualification trio', '68000000-0000-4000-8000-000000000004',
   array['qualification.award', 'qualification.institution'],
   'qualification promotion requires qualification.award, qualification.institution and qualification.year together'),
  ('null effective value', '68000000-0000-4000-8000-000000000005',
   array['staff.full_name'],
   'field staff.full_name has no effective value to promote');

create temp table extract_promote_invalid_results on commit drop as
select
  c.case_name,
  c.expected_message,
  public.test_extract_promote(
    (select claims from extract_tokens where token_name = 'admin_a'),
    c.extraction_id,
    c.field_names
  ) as outcome
from extract_promote_invalid_cases c;

select is(
  (
    select format(
      '%s:%s',
      count(*),
      count(*) filter (
        where outcome ->> 'kind' is distinct from 'error'
           or outcome ->> 'sqlstate' is distinct from '22023'
           or outcome ->> 'message' is distinct from expected_message
      )
    )
    from extract_promote_invalid_results
  ),
  '12:0',
  'promote rejects all 12 invalid field-list and value cases with SQLSTATE 22023 and contract messages'
);

select ok(
  (
    select count(*) = 0
    from public.staff_qualifications
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  )
  and (
    select full_name = 'Ada Extraction Faculty'
       and staff_number = 'EXT-A-0001'
       and current_rank = 'Lecturer'
       and appointment_start_date = '2024-01-15'
    from public.staff_records
    where id = '66000000-0000-4000-8000-000000000020'::uuid
  )
  and (
    select count(*) = 0
    from public.audit_events
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
      and action = 'staff_record.updated'
  ),
  'refused promotions leave staff records, qualifications and audit trail untouched'
);

insert into extract_promote_calls (case_name, outcome) values
  ('successful_promotion', public.test_extract_promote(
    (select claims from extract_tokens where token_name = 'admin_a'),
    '68000000-0000-4000-8000-000000000004'::uuid,
    array[
      'staff.full_name',
      'staff.staff_id',
      'appointment.rank',
      'appointment.start_date',
      'qualification.award',
      'qualification.institution',
      'qualification.year'
    ]
  ));

select ok(
  (select outcome ->> 'kind' = 'value'
      and outcome -> 'value' ->> 'full_name' = 'Ada L. Faculty'
      and outcome -> 'value' ->> 'staff_number' = 'EXT-A-0101'
      and outcome -> 'value' ->> 'current_rank' = 'Senior Lecturer'
      and outcome -> 'value' ->> 'appointment_start_date' = '2024-02-01'
   from extract_promote_calls
   where case_name = 'successful_promotion'),
  'promote returns the updated staff row using humanOverride values and accepted model fields'
);

select ok(
  (
    select full_name = 'Ada L. Faculty'
       and staff_number = 'EXT-A-0101'
       and current_rank = 'Senior Lecturer'
       and appointment_start_date = '2024-02-01'
       and email = 'admin@extract-a.test'
       and department_id = '66000000-0000-4000-8000-000000000001'::uuid
       and user_id = '6a000000-0000-4000-8000-000000000001'::uuid
    from public.staff_records
    where id = '66000000-0000-4000-8000-000000000020'::uuid
  ),
  'promoted values persist on the canonical staff record without changing identity columns'
);

select is(
  (
    select format(
      '%s|%s|%s|%s|%s|%s|%s',
      count(*),
      min(award),
      min(institution_name),
      min(year),
      bool_and(verified)::text,
      min(verified_by::text),
      bool_and(verified_at is not null)::text
    )
    from public.staff_qualifications
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
      and staff_id = '66000000-0000-4000-8000-000000000020'::uuid
  ),
  '1|Doctor of Philosophy|Demo University A|2019|true|6a000000-0000-4000-8000-000000000001|true',
  'successful promotion inserts one verified qualification from the extraction trio'
);

select ok(
  (
    select count(*) = 1
       and bool_and(
         entity_type = 'staff_record'
         and entity_id = '66000000-0000-4000-8000-000000000020'::uuid
         and content ->> 'staff_record_id' = '66000000-0000-4000-8000-000000000020'
         and content ->> 'extraction_id' = '68000000-0000-4000-8000-000000000004'
         and content ->> 'document_id' = '66000000-0000-4000-8000-000000000040'
         and content ->> 'application_id' = '66000000-0000-4000-8000-000000000030'
         and content -> 'fields' = '["staff.full_name","staff.staff_id","appointment.rank","appointment.start_date","qualification.award","qualification.institution","qualification.year"]'::jsonb
         and content -> 'promoted' = '{"staff.full_name":"Ada L. Faculty","staff.staff_id":"EXT-A-0101","appointment.rank":"Senior Lecturer","appointment.start_date":"2024-02-01","qualification.award":"Doctor of Philosophy","qualification.institution":"Demo University A","qualification.year":2019}'::jsonb
         and content ->> 'qualification_added' = 'true'
       )
    from public.audit_events
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
      and action = 'staff_record.updated'
  ),
  'successful promotion appends one staff_record.updated event with fields, promoted values and qualification_added'
);

-- ---------------------------------------------------------------------------
-- 8. Worker-only cache: service_role access, tenant-scoped key and constraints
-- ---------------------------------------------------------------------------
create temp table extract_cache_calls (
  case_name text primary key,
  outcome text not null
) on commit drop;

insert into extract_cache_calls (case_name, outcome) values
  ('valid_tenant_a', public.test_extract_exec_as(
    'service_role',
    null::jsonb,
    $sql$insert into public.document_extraction_cache (
            institution_id, content_sha256, prompt_version, model, document_type, fields
          ) values (
            '66666666-6666-4666-8666-666666666666', repeat('ab', 32), 'extract-v1',
            'test-model', 'certificate',
            '[{"fieldName":"staff.full_name","value":"Ada Extraction Faculty","confidence":0.94,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}}]'::jsonb
          )$sql$
  )),
  ('duplicate_tenant_a', public.test_extract_exec_as(
    'service_role',
    null::jsonb,
    $sql$insert into public.document_extraction_cache (
            institution_id, content_sha256, prompt_version, model, fields
          ) values (
            '66666666-6666-4666-8666-666666666666', repeat('ab', 32), 'extract-v1',
            'test-model', '[]'::jsonb
          )$sql$
  )),
  ('invalid_sha256', public.test_extract_exec_as(
    'service_role',
    null::jsonb,
    $sql$insert into public.document_extraction_cache (
            institution_id, content_sha256, prompt_version, model, fields
          ) values (
            '66666666-6666-4666-8666-666666666666', repeat('zz', 32), 'extract-v1',
            'test-model', '[]'::jsonb
          )$sql$
  )),
  ('same_key_tenant_b', public.test_extract_exec_as(
    'service_role',
    null::jsonb,
    $sql$insert into public.document_extraction_cache (
            institution_id, content_sha256, prompt_version, model, fields
          ) values (
            '77777777-7777-4777-8777-777777777777', repeat('ab', 32), 'extract-v1',
            'test-model', '[]'::jsonb
          )$sql$
  ));

select is(
  (select outcome from extract_cache_calls where case_name = 'valid_tenant_a'),
  'ok',
  'service_role can insert a tenant A extraction cache entry'
);

select is(
  (select outcome from extract_cache_calls where case_name = 'duplicate_tenant_a'),
  'err:23505',
  'duplicate (institution_id, content_sha256, prompt_version) cache key is refused with SQLSTATE 23505'
);

select is(
  (select outcome from extract_cache_calls where case_name = 'invalid_sha256'),
  'err:23514',
  'non-hex content_sha256 is refused by the check constraint with SQLSTATE 23514'
);

select is(
  (select outcome from extract_cache_calls where case_name = 'same_key_tenant_b'),
  'ok',
  'the same content hash and prompt version is allowed for a different institution'
);

select is(
  (
    select format(
      '%s:%s',
      count(*) filter (where institution_id = '66666666-6666-4666-8666-666666666666'::uuid),
      count(*) filter (where institution_id = '77777777-7777-4777-8777-777777777777'::uuid)
    )
    from public.document_extraction_cache
    where content_sha256 = repeat('ab', 32)
      and prompt_version = 'extract-v1'
  ),
  '1:1',
  'cache entries remain separated per institution for an identical hash and prompt version'
);

select is(
  public.test_extract_count_as(
    'service_role',
    null::jsonb,
    'select count(*) from public.document_extraction_cache'
  ) #>> '{value}',
  '2',
  'service_role can read both tenant-scoped cache entries'
);

-- ---------------------------------------------------------------------------
-- 9. Final audit totals, chain validity and retained extraction state
-- ---------------------------------------------------------------------------
select is(
  (
    select format(
      '%s:%s:%s:%s',
      count(*) filter (where action = 'extraction.verified'),
      count(*) filter (where action = 'extraction.overridden'),
      count(*) filter (where action = 'staff_record.updated'),
      count(*) filter (where action = 'extraction.unreadable_confirmed')
    )
    from public.audit_events
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  ),
  '1:5:1:0',
  'extraction lifecycle action totals are one verified, five overridden, one staff update and zero unreadable confirmations'
);

select is(
  (
    select count(*)::int
    from public.audit_events
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  ),
  7,
  'tenant A has exactly seven audit events after the extraction workflow'
);

select is(
  (
    select format(
      '%s:%s',
      count(*),
      count(*) filter (where not (hash_ok and link_ok and seq_ok))
    )
    from public.audit_chain_validity
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  ),
  '7:0',
  'all seven tenant A audit events form a valid hash chain'
);

select ok(
  (
    select h.last_seq = 7
       and h.last_hash = (
         select e.hash
         from public.audit_events e
         where e.institution_id = h.institution_id
         order by e.seq desc
         limit 1
       )
    from public.audit_chain_heads h
    where h.institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  ),
  'tenant A audit chain head points at seq 7 and its latest event hash'
);

select is(
  (
    select count(*)::int
    from public.audit_events
    where institution_id = '77777777-7777-4777-8777-777777777777'::uuid
  ),
  0,
  'tenant B has no audit events from the cross-tenant no-op attempts'
);

select is(
  (
    select format(
      '%s:%s:%s',
      count(*),
      count(*) filter (where status = 'verified'),
      count(*) filter (where status = 'processing')
    )
    from public.document_extractions
    where institution_id = '66666666-6666-4666-8666-666666666666'::uuid
  ),
  '6:5:1',
  'all six extractions persist with five verified and one still processing'
);

-- SENTINEL_END
select * from finish();
rollback;
