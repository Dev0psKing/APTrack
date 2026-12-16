-- =============================================================================
-- supabase/tests/audit.test.sql
--
-- Purpose
--   Proves the tamper-evident audit log end to end against ADR-003:
--     * enumerated action vocabulary, schema shape, privileges and SECURITY
--       DEFINER/search_path configuration;
--     * sequential append, link and hash recomputation for two tenants;
--     * business verification appends exactly one event with the contract
--       content (top-level reason, trimmed override reasons);
--     * payload and prev_hash tampering are detected at the first invalid seq
--       by verify_audit_chain();
--     * verification guards (role and tenant) and the security_invoker view
--       scope reject foreign roles/tenants;
--     * BEFORE UPDATE/DELETE/TRUNCATE triggers block even the table owner.
--
-- Contracts
--   docs/architecture-decisions.md  ADR-003 (hash tuple, functions, triggers,
--     view semantics, tampering evidence)
--   docs/permissions-matrix.md  audit_events rows, cross-cutting rule 3
--   docs/ai-extraction-contract.md  verification audit content
--   docs/mvp-acceptance-criteria.md  tamper test (first_invalid_seq)
--
-- Notes
--   * Tampering is simulated by temporarily disabling the no-update trigger
--     and writing a single row, exactly the superuser/owner tamper the ADR says
--     is detectable rather than impossible. Each change is restored before the
--     next scenario and the whole transaction rolls back.
--   * The suite uses dedicated fixture tenants 3333... and 4444... so it stays
--     independent of seed data and of the RLS/permissions fixtures.
--   * Concurrency (two sessions serialising on audit_chain_heads FOR UPDATE) is
--     proven by supabase/tests/audit_concurrency.test.sql; it cannot be
--     exercised inside one pgTAP transaction.
--   * Run under real pgTAP:  supabase test db. Locally this repository runs
--     against the documented pgTAP-compatible shim because the pgtap extension
--     is unavailable here.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Local role/JWT probe helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create or replace function public.test_audit_verify(
  p_claims jsonb,
  p_institution_id uuid
)
returns table (
  result_valid boolean,
  result_first_invalid_seq bigint,
  result_checked bigint
)
language plpgsql
as $function$
declare
  v_valid boolean;
  v_first bigint;
  v_checked bigint;
begin
  perform set_config('request.jwt.claims', p_claims::text, true);
  execute 'set local role authenticated';

  begin
    select r.valid, r.first_invalid_seq, r.checked
      into v_valid, v_first, v_checked
    from public.verify_audit_chain(p_institution_id) r;
  exception when others then
    execute 'reset role';
    perform set_config('request.jwt.claims', '', true);
    raise;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);

  result_valid := v_valid;
  result_first_invalid_seq := v_first;
  result_checked := v_checked;
  return next;
end;
$function$;

create or replace function public.test_audit_verify_sqlstate(
  p_claims jsonb,
  p_institution_id uuid
)
returns text
language plpgsql
as $function$
declare
  v_state text := 'none';
begin
  perform set_config('request.jwt.claims', p_claims::text, true);
  execute 'set local role authenticated';

  begin
    perform 1 from public.verify_audit_chain(p_institution_id);
  exception when others then
    v_state := sqlstate;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_state;
end;
$function$;

create or replace function public.test_audit_count_as(
  p_claims jsonb,
  p_sql text
)
returns bigint
language plpgsql
as $function$
declare
  v_count bigint;
begin
  perform set_config('request.jwt.claims', p_claims::text, true);
  execute 'set local role authenticated';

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

create or replace function public.test_audit_bool_as(
  p_claims jsonb,
  p_sql text
)
returns boolean
language plpgsql
as $function$
declare
  v_result boolean;
begin
  perform set_config('request.jwt.claims', p_claims::text, true);
  execute 'set local role authenticated';

  begin
    execute p_sql into v_result;
  exception when others then
    execute 'reset role';
    perform set_config('request.jwt.claims', '', true);
    raise;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Dedicated audit test fixtures
-- ---------------------------------------------------------------------------
insert into public.institutions (id, slug, name, brand, theme_default) values
  ('33333333-3333-4333-8333-333333333333', 'audit-univ-a', 'AUDIT_UNIV_A',
   '{"primary":"#1F4E79","preset":null}'::jsonb, 'light'),
  ('44444444-4444-4444-8444-444444444444', 'audit-univ-b', 'AUDIT_UNIV_B',
   '{"primary":"#7A1F3D","preset":"Sovereign"}'::jsonb, 'dark');

insert into public.departments (id, institution_id, code, name) values
  ('c0000000-0000-4000-8000-000000000001',
   '33333333-3333-4333-8333-333333333333', 'CS', 'Computer Science');

insert into auth.users (id, email) values
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'admin@audit-a.test'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'admin@audit-b.test');

create temp table audit_tokens (
  token_name text primary key,
  claims jsonb not null
) on commit drop;

insert into audit_tokens (token_name, claims) values
  ('admin_a',
   '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","app_metadata":{"institution_id":"33333333-3333-4333-8333-333333333333","role":"central_admin"}}'::jsonb),
  ('admin_b',
   '{"sub":"dddddddd-dddd-4ddd-8ddd-dddddddddddd","app_metadata":{"institution_id":"44444444-4444-4444-8444-444444444444","role":"central_admin"}}'::jsonb),
  ('hod_a',
   '{"sub":"cccccccc-cccc-4ccc-8ccc-ccccccccccce","app_metadata":{"institution_id":"33333333-3333-4333-8333-333333333333","role":"hod","department_id":"c0000000-0000-4000-8000-000000000001"}}'::jsonb),
  ('faculty_a',
   '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccf","app_metadata":{"institution_id":"33333333-3333-4333-8333-333333333333","role":"faculty"}}'::jsonb);

insert into public.staff_records (
  id, institution_id, department_id, user_id, staff_number, full_name, email,
  current_rank, appointment_start_date
) values (
  'c2000000-0000-4000-8000-000000000001',
  '33333333-3333-4333-8333-333333333333',
  'c0000000-0000-4000-8000-000000000001',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'AUD-A-001', 'Synthetic Audit Staff', 'admin@audit-a.test',
  'Lecturer', '2020-01-01'
);

insert into public.policy_versions (
  id, institution_id, version, effective_date, rank_transition, document,
  checksum, created_by, activated_at
) values (
  'c5000000-0000-4000-8000-000000000001',
  '33333333-3333-4333-8333-333333333333',
  'audit-a-active', '2026-01-01', 'lecturer_to_senior_lecturer',
  '{"policyVersion":"audit-a-active","effectiveDate":"2026-01-01","criteria":[]}'::jsonb,
  repeat('0', 64), 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', now()
);

insert into public.promotion_applications (
  id, institution_id, reference, staff_id, policy_version_id,
  status, stage, submitted_at
) values (
  'c6000000-0000-4000-8000-000000000001',
  '33333333-3333-4333-8333-333333333333',
  'AUDIT-A-0001',
  'c2000000-0000-4000-8000-000000000001',
  'c5000000-0000-4000-8000-000000000001',
  'draft', 'draft', null
);

insert into public.documents (
  id, institution_id, application_id, uploaded_by, object_path,
  original_filename, mime_type, size_bytes, content_sha256
) values (
  'c7000000-0000-4000-8000-000000000001',
  '33333333-3333-4333-8333-333333333333',
  'c6000000-0000-4000-8000-000000000001',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  '33333333-3333-4333-8333-333333333333/c6000000-0000-4000-8000-000000000001/c7000000-0000-4000-8000-000000000001.pdf',
  'synthetic-audit.pdf', 'application/pdf', 1024, repeat('a', 64)
);

insert into public.document_extractions (
  id, institution_id, document_id, model, prompt_version, status, fields
) values (
  'c8000000-0000-4000-8000-000000000001',
  '33333333-3333-4333-8333-333333333333',
  'c7000000-0000-4000-8000-000000000001',
  'synthetic-audit-model', 'extract-v1', 'flagged',
  '[{"fieldName":"staff.full_name","value":"Wrong Extracted Name","confidence":0.42,"validationStatus":"mismatch","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}}]'::jsonb
);

-- ---------------------------------------------------------------------------
-- Plan (47 assertions)
-- ---------------------------------------------------------------------------
select plan(47);

-- ---------------------------------------------------------------------------
-- 1. Vocabulary, schema shape, function configuration and privileges
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from public.audit_action_types),
  20,
  'audit_action_types enumerates the 20 ADR-003 actions'
);

select is(
  (select string_agg(action, ',' order by action collate "C") from public.audit_action_types),
  'application.approved,application.created,application.draft_updated,application.hod_reviewed,application.returned,application.submitted,document.soft_deleted,document.uploaded,extraction.overridden,extraction.unreadable_confirmed,extraction.verified,institution_config.updated,policy_version.activated,programme.benchmark_repointed,programme_benchmark.created,staff_programme.assigned,staff_programme.unassigned,staff_qualification.seed_verified,staff_record.created,staff_record.updated',
  'audit_action_types exactly matches the enumerated ADR-003 vocabulary'
);

select is(
  (select count(*)::int
   from information_schema.columns
   where table_schema = 'public'
     and table_name = 'audit_events'
     and column_name = 'updated_at'),
  0,
  'audit_events has no updated_at column (append-only)'
);

select ok(
  exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'append_audit_event'
      and p.prosecdef
      and 'search_path=""' = any(coalesce(p.proconfig, array[]::text[]))
  )
  and exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'create_audit_chain_head'
      and p.prosecdef
      and 'search_path=""' = any(coalesce(p.proconfig, array[]::text[]))
  )
  and exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'audit_hash'
      and 'search_path=""' = any(coalesce(p.proconfig, array[]::text[]))
  ),
  'audit writers are SECURITY DEFINER with empty search_path and audit_hash pins empty search_path'
);

select ok(
  not exists (
    select 1
    from unnest(array['anon', 'authenticated']) as rl(role_name)
    cross join unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as pv(priv)
    where has_table_privilege(rl.role_name, 'public.audit_events', pv.priv)
  )
  and not has_function_privilege(
    'anon',
    'public.append_audit_event(uuid,uuid,text,text,uuid,jsonb)',
    'EXECUTE'
  )
  and not has_function_privilege(
    'authenticated',
    'public.append_audit_event(uuid,uuid,text,text,uuid,jsonb)',
    'EXECUTE'
  ),
  'audit_events mutation grants are revoked and anon/authenticated cannot execute append_audit_event'
);

select ok(
  not exists (
    select 1
    from unnest(array['anon', 'authenticated']) as rl(role_name)
    cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as pv(priv)
    where has_table_privilege(rl.role_name, 'public.audit_chain_heads', pv.priv)
  ),
  'audit_chain_heads has no privileges for anon or authenticated'
);

-- ---------------------------------------------------------------------------
-- 2. Chain heads start empty for both fixture tenants
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int
   from public.audit_chain_heads h
   where h.institution_id in (
       '33333333-3333-4333-8333-333333333333'::uuid,
       '44444444-4444-4444-8444-444444444444'::uuid
     )
     and h.last_seq = 0
     and h.last_hash = repeat('0', 64)),
  2,
  'both fixture tenants start with last_seq 0 and a 64-zero last_hash'
);

select is(
  (select count(*)::int
   from public.audit_events e
   where e.institution_id in (
       '33333333-3333-4333-8333-333333333333'::uuid,
       '44444444-4444-4444-8444-444444444444'::uuid
     )),
  0,
  'both fixture tenants start with no audit events'
);

-- ---------------------------------------------------------------------------
-- 3. Sequential append, unknown action FK and chain recomputation
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.append_audit_event(
      '33333333-3333-4333-8333-333333333333'::uuid,
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid,
      'application.not_a_real_action',
      'promotion_application',
      'c6000000-0000-4000-8000-000000000001'::uuid,
      '{"fixture":"unknown_action"}'::jsonb
    )$$,
  '23503',
  null,
  'append_audit_event rejects an action outside audit_action_types with SQLSTATE 23503'
);

select public.append_audit_event(
  '33333333-3333-4333-8333-333333333333'::uuid,
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid,
  'application.created',
  'promotion_application',
  'c6000000-0000-4000-8000-000000000001'::uuid,
  '{"fixture":"audit","order":1}'::jsonb
);

select public.append_audit_event(
  '33333333-3333-4333-8333-333333333333'::uuid,
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid,
  'application.submitted',
  'promotion_application',
  'c6000000-0000-4000-8000-000000000001'::uuid,
  '{"fixture":"audit","order":2}'::jsonb
);

select public.append_audit_event(
  '33333333-3333-4333-8333-333333333333'::uuid,
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid,
  'document.uploaded',
  'document',
  'c7000000-0000-4000-8000-000000000001'::uuid,
  '{"fixture":"audit","order":3}'::jsonb
);

select public.append_audit_event(
  '44444444-4444-4444-8444-444444444444'::uuid,
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid,
  'application.created',
  'promotion_application',
  'd6000000-0000-4000-8000-000000000001'::uuid,
  '{"fixture":"audit","order":1}'::jsonb
);

select is(
  (select string_agg(e.seq::text, ',' order by e.seq)
   from public.audit_events e
   where e.institution_id = '33333333-3333-4333-8333-333333333333'::uuid),
  '1,2,3',
  'tenant A appends produce contiguous sequence numbers 1,2,3'
);

select is(
  (select string_agg(e.seq::text, ',' order by e.seq)
   from public.audit_events e
   where e.institution_id = '44444444-4444-4444-8444-444444444444'::uuid),
  '1',
  'tenant B has an independent chain starting at seq 1'
);

select is(
  (select count(*)::int
   from public.audit_events e
   where e.institution_id in (
       '33333333-3333-4333-8333-333333333333'::uuid,
       '44444444-4444-4444-8444-444444444444'::uuid
     )
     and e.prev_hash is distinct from coalesce(
       (select p.hash
        from public.audit_events p
        where p.institution_id = e.institution_id
          and p.seq = e.seq - 1),
       repeat('0', 64)
     )),
  0,
  'every event links to the previous event hash, with 64 zeros at seq 1'
);

select is(
  (select count(*)::int
   from public.audit_events e
   where e.institution_id in (
       '33333333-3333-4333-8333-333333333333'::uuid,
       '44444444-4444-4444-8444-444444444444'::uuid
     )
     and e.hash is distinct from public.audit_hash(
       e.institution_id, e.seq, e.id, e.prev_hash,
       e.actor_id, e.occurred_at, e.content
     )),
  0,
  'stored hash equals audit_hash recomputation for every appended event'
);

select is(
  (select count(*)::int
   from public.audit_chain_heads h
   where h.institution_id in (
       '33333333-3333-4333-8333-333333333333'::uuid,
       '44444444-4444-4444-8444-444444444444'::uuid
     )
     and h.last_seq = (
       select max(e.seq)
       from public.audit_events e
       where e.institution_id = h.institution_id
     )
     and h.last_hash = (
       select e.hash
       from public.audit_events e
       where e.institution_id = h.institution_id
       order by e.seq desc
       limit 1
     )),
  2,
  'both chain heads point at their latest event seq and hash'
);

select is(
  (select format(
     '%s:%s',
     count(*),
     count(*) filter (where not (v.hash_ok and v.link_ok and v.seq_ok))
   )
   from public.audit_chain_validity v
   where v.institution_id in (
     '33333333-3333-4333-8333-333333333333'::uuid,
     '44444444-4444-4444-8444-444444444444'::uuid
   )),
  '4:0',
  'audit_chain_validity returns four rows and every hash_ok, link_ok and seq_ok is true'
);

-- ---------------------------------------------------------------------------
-- 4. Business verification appends one audit event with contract content
-- ---------------------------------------------------------------------------
create temp table audit_extraction_call on commit drop as
select public.test_audit_bool_as(
  (select claims from audit_tokens where token_name = 'admin_a'),
  $sql$select public.verify_document_extraction(
    'c8000000-0000-4000-8000-000000000001'::uuid,
    '[{"fieldName":"staff.full_name","value":"Synthetic Audit Name","reason":"  Corrected against certificate  "}]'::jsonb,
    '  Synthetic verification reason  '
  )$sql$
) as applied;

select is(
  (select applied from audit_extraction_call),
  true,
  'verify_document_extraction with one override returns true'
);

select is(
  (select count(*)::int
   from public.audit_events e
   where e.institution_id = '33333333-3333-4333-8333-333333333333'::uuid),
  4,
  'verification appends exactly one event to tenant A (3 to 4)'
);

select is(
  (select count(*)::int
   from public.audit_events e
   where e.institution_id = '33333333-3333-4333-8333-333333333333'::uuid
     and e.entity_type = 'document_extraction'
     and e.entity_id = 'c8000000-0000-4000-8000-000000000001'::uuid),
  1,
  'verification creates exactly one document_extraction audit event'
);

select is(
  (select e.action
   from public.audit_events e
   where e.institution_id = '33333333-3333-4333-8333-333333333333'::uuid
     and e.entity_type = 'document_extraction'
     and e.entity_id = 'c8000000-0000-4000-8000-000000000001'::uuid),
  'extraction.overridden',
  'an override verification is audited as extraction.overridden'
);

select is(
  (select e.content ->> 'reason'
   from public.audit_events e
   where e.institution_id = '33333333-3333-4333-8333-333333333333'::uuid
     and e.entity_type = 'document_extraction'
     and e.entity_id = 'c8000000-0000-4000-8000-000000000001'::uuid),
  'Synthetic verification reason',
  'extraction audit event records the trimmed top-level reason'
);

select is(
  (select e.content -> 'overrides' -> 0 ->> 'reason'
   from public.audit_events e
   where e.institution_id = '33333333-3333-4333-8333-333333333333'::uuid
     and e.entity_type = 'document_extraction'
     and e.entity_id = 'c8000000-0000-4000-8000-000000000001'::uuid),
  'Corrected against certificate',
  'extraction audit event records the trimmed override reason at content->overrides->0'
);

select is(
  (select e.content -> 'overrides'
   from public.audit_events e
   where e.institution_id = '33333333-3333-4333-8333-333333333333'::uuid
     and e.entity_type = 'document_extraction'
     and e.entity_id = 'c8000000-0000-4000-8000-000000000001'::uuid),
  '[{"fieldName":"staff.full_name","value":"Synthetic Audit Name","reason":"Corrected against certificate"}]'::jsonb,
  'extraction audit overrides array carries fieldName, value and trimmed reason'
);

select is(
  (select count(*)::int
   from public.audit_events e
   where e.institution_id = '33333333-3333-4333-8333-333333333333'::uuid
     and e.entity_type = 'document_extraction'
     and e.entity_id = 'c8000000-0000-4000-8000-000000000001'::uuid
     and e.action = 'extraction.overridden'
     and e.content ->> 'extraction_id' = 'c8000000-0000-4000-8000-000000000001'
     and e.content ->> 'document_id' = 'c7000000-0000-4000-8000-000000000001'
     and e.content ->> 'status' = 'verified'),
  1,
  'extraction audit content records extraction_id, document_id and verified status'
);

select is(
  (select count(*)::int
   from public.document_extractions x
   where x.id = 'c8000000-0000-4000-8000-000000000001'::uuid
     and x.institution_id = '33333333-3333-4333-8333-333333333333'::uuid
     and x.status = 'verified'
     and x.verified_by = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid
     and x.verified_at is not null
     and x.fields -> 0 ->> 'validationStatus' = 'valid'
     and x.fields -> 0 ->> 'humanOverride' = 'Synthetic Audit Name'
     and x.fields -> 0 ->> 'value' = 'Wrong Extracted Name'),
  1,
  'verification marks the extraction verified, records humanOverride and preserves the model value'
);

create temp table audit_reverify_call on commit drop as
select public.test_audit_bool_as(
  (select claims from audit_tokens where token_name = 'admin_a'),
  $sql$select public.verify_document_extraction(
    'c8000000-0000-4000-8000-000000000001'::uuid,
    '[]'::jsonb,
    'Repeat verification should be a no-op'
  )$sql$
) as applied;

select is(
  (select applied from audit_reverify_call),
  false,
  'repeat verification of an already verified extraction returns false'
);

select is(
  (select format(
     '%s:%s',
     (select count(*)
      from public.audit_events e
      where e.institution_id = '33333333-3333-4333-8333-333333333333'::uuid),
     (select count(*)
      from public.audit_events e
      where e.institution_id = '33333333-3333-4333-8333-333333333333'::uuid
        and e.entity_type = 'document_extraction'
        and e.entity_id = 'c8000000-0000-4000-8000-000000000001'::uuid)
   )),
  '4:1',
  'repeat verification appends no duplicate audit event'
);

-- ---------------------------------------------------------------------------
-- 5. Tamper detection with first_invalid_seq
-- ---------------------------------------------------------------------------
create temp table audit_original_events on commit drop as
select e.institution_id, e.seq, e.content, e.prev_hash
from public.audit_events e
where e.institution_id = '33333333-3333-4333-8333-333333333333'::uuid
  and e.seq in (2, 3);

create temp table audit_verify_results (
  scenario text primary key,
  valid boolean,
  first_invalid_seq bigint,
  checked bigint
) on commit drop;

-- Scenario 1: rewrite content at seq 2, the way a superuser/owner would.
alter table public.audit_events disable trigger audit_events_no_update;
update public.audit_events
set content = jsonb_set(content, '{tampered}', 'true'::jsonb, true)
where institution_id = '33333333-3333-4333-8333-333333333333'::uuid
  and seq = 2;
alter table public.audit_events enable trigger audit_events_no_update;

insert into audit_verify_results (scenario, valid, first_invalid_seq, checked)
select 'a_payload_tampered',
       f.result_valid,
       f.result_first_invalid_seq,
       f.result_checked
from public.test_audit_verify(
  (select claims from audit_tokens where token_name = 'admin_a'),
  '33333333-3333-4333-8333-333333333333'::uuid
) f;

alter table public.audit_events disable trigger audit_events_no_update;
update public.audit_events e
set content = o.content
from audit_original_events o
where e.institution_id = o.institution_id
  and e.seq = o.seq
  and e.institution_id = '33333333-3333-4333-8333-333333333333'::uuid
  and e.seq = 2;
alter table public.audit_events enable trigger audit_events_no_update;

-- Scenario 2: rewrite prev_hash at seq 3.
alter table public.audit_events disable trigger audit_events_no_update;
update public.audit_events
set prev_hash = repeat('f', 64)
where institution_id = '33333333-3333-4333-8333-333333333333'::uuid
  and seq = 3;
alter table public.audit_events enable trigger audit_events_no_update;

insert into audit_verify_results (scenario, valid, first_invalid_seq, checked)
select 'a_prev_tampered',
       f.result_valid,
       f.result_first_invalid_seq,
       f.result_checked
from public.test_audit_verify(
  (select claims from audit_tokens where token_name = 'admin_a'),
  '33333333-3333-4333-8333-333333333333'::uuid
) f;

alter table public.audit_events disable trigger audit_events_no_update;
update public.audit_events e
set prev_hash = o.prev_hash
from audit_original_events o
where e.institution_id = o.institution_id
  and e.seq = o.seq
  and e.institution_id = '33333333-3333-4333-8333-333333333333'::uuid
  and e.seq = 3;
alter table public.audit_events enable trigger audit_events_no_update;

-- Scenario 3: after both restores tenant A verifies cleanly.
insert into audit_verify_results (scenario, valid, first_invalid_seq, checked)
select 'a_valid',
       f.result_valid,
       f.result_first_invalid_seq,
       f.result_checked
from public.test_audit_verify(
  (select claims from audit_tokens where token_name = 'admin_a'),
  '33333333-3333-4333-8333-333333333333'::uuid
) f;

-- Scenario 4: tenant B chain is independently valid.
insert into audit_verify_results (scenario, valid, first_invalid_seq, checked)
select 'b_valid',
       f.result_valid,
       f.result_first_invalid_seq,
       f.result_checked
from public.test_audit_verify(
  (select claims from audit_tokens where token_name = 'admin_b'),
  '44444444-4444-4444-8444-444444444444'::uuid
) f;

select is(
  (select valid from audit_verify_results where scenario = 'a_payload_tampered'),
  false,
  'tampered payload at seq 2 makes verify_audit_chain report invalid'
);

select is(
  (select first_invalid_seq from audit_verify_results where scenario = 'a_payload_tampered'),
  2::bigint,
  'tampered payload first_invalid_seq is 2'
);

select is(
  (select checked from audit_verify_results where scenario = 'a_payload_tampered'),
  4::bigint,
  'tampered payload verification checks all four tenant A events'
);

select is(
  (select valid from audit_verify_results where scenario = 'a_prev_tampered'),
  false,
  'tampered prev_hash at seq 3 makes verify_audit_chain report invalid'
);

select is(
  (select first_invalid_seq from audit_verify_results where scenario = 'a_prev_tampered'),
  3::bigint,
  'tampered prev_hash first_invalid_seq is 3'
);

select is(
  (select checked from audit_verify_results where scenario = 'a_prev_tampered'),
  4::bigint,
  'tampered prev_hash verification checks all four tenant A events'
);

select is(
  (select valid from audit_verify_results where scenario = 'a_valid'),
  true,
  'after restoring the chain tenant A verifies as valid'
);

select ok(
  (select first_invalid_seq is null from audit_verify_results where scenario = 'a_valid'),
  'valid tenant A chain has no first_invalid_seq'
);

select is(
  (select checked from audit_verify_results where scenario = 'a_valid'),
  4::bigint,
  'valid tenant A verification checked four events'
);

select is(
  (select valid from audit_verify_results where scenario = 'b_valid'),
  true,
  'tenant B chain verifies as valid under its own Central Admin'
);

select ok(
  (select first_invalid_seq is null from audit_verify_results where scenario = 'b_valid'),
  'valid tenant B chain has no first_invalid_seq'
);

select is(
  (select checked from audit_verify_results where scenario = 'b_valid'),
  1::bigint,
  'valid tenant B verification checked one event'
);

-- ---------------------------------------------------------------------------
-- 6. Guard rejections and security_invoker view scope
-- ---------------------------------------------------------------------------
select is(
  public.test_audit_verify_sqlstate(
    (select claims from audit_tokens where token_name = 'hod_a'),
    '33333333-3333-4333-8333-333333333333'::uuid
  ),
  '42501',
  'verify_audit_chain rejects a HoD token for tenant A with SQLSTATE 42501'
);

select is(
  public.test_audit_verify_sqlstate(
    (select claims from audit_tokens where token_name = 'faculty_a'),
    '33333333-3333-4333-8333-333333333333'::uuid
  ),
  '42501',
  'verify_audit_chain rejects a Faculty token for tenant A with SQLSTATE 42501'
);

select is(
  public.test_audit_verify_sqlstate(
    (select claims from audit_tokens where token_name = 'admin_b'),
    '33333333-3333-4333-8333-333333333333'::uuid
  ),
  '42501',
  'verify_audit_chain rejects Central Admin B verifying tenant A with SQLSTATE 42501'
);

select is(
  public.test_audit_verify_sqlstate(
    (select claims from audit_tokens where token_name = 'admin_a'),
    '44444444-4444-4444-8444-444444444444'::uuid
  ),
  '42501',
  'verify_audit_chain rejects Central Admin A verifying tenant B with SQLSTATE 42501'
);

select is(
  public.test_audit_count_as(
    (select claims from audit_tokens where token_name = 'admin_a'),
    $sql$select count(*) from public.audit_chain_validity
         where hash_ok and link_ok and seq_ok$sql$
  ),
  4::bigint,
  'Central Admin A sees exactly the four valid rows of own chain through audit_chain_validity'
);

select is(
  public.test_audit_count_as(
    (select claims from audit_tokens where token_name = 'hod_a'),
    $sql$select count(*) from public.audit_chain_validity$sql$
  ),
  0::bigint,
  'HoD A sees zero rows through the security_invoker audit_chain_validity view'
);

-- ---------------------------------------------------------------------------
-- 7. Mutation triggers block even the table owner
-- ---------------------------------------------------------------------------
select throws_ok(
  $$update public.audit_events
    set content = '{"owner_tamper":true}'::jsonb
    where institution_id = '33333333-3333-4333-8333-333333333333'
      and seq = 1$$,
  '55000',
  'audit_events is append-only',
  'BEFORE UPDATE trigger blocks the table owner with 55000 append-only error'
);

select throws_ok(
  $$delete from public.audit_events
    where institution_id = '33333333-3333-4333-8333-333333333333'
      and seq = 1$$,
  '55000',
  'audit_events is append-only',
  'BEFORE DELETE trigger blocks the table owner with 55000 append-only error'
);

select throws_ok(
  $$truncate table public.audit_events$$,
  '55000',
  'audit_events is append-only',
  'BEFORE TRUNCATE trigger blocks the table owner with 55000 append-only error'
);

select * from finish();
rollback;
