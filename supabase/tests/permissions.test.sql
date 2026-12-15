-- =============================================================================
-- supabase/tests/permissions.test.sql
--
-- Purpose
--   Drives docs/permissions-matrix.md as data: 40 resource/action rows unpivot
--   to 120 (role, resource, action, expected) triples, each executed with a
--   forged JWT for that role. Every triple runs inside a helper subtransaction
--   that always rolls back, so a permitted mutation cannot leak into the next
--   assertion or change the fixture counts. The suite also asserts scope probes
--   (own / department / institution) and two static privilege constants.
--
-- Contracts
--   docs/permissions-matrix.md  Matrix, Legend, Cross-cutting rules 1 to 9,
--     Explicit denials, Verification ("A missing policy and a missing test both
--     fail the suite")
--   docs/architecture-decisions.md  ADR-001, ADR-003 audit access rules
--
-- Known blocker (reported, not hidden)
--   The matrix row `promotion_applications Update (draft)` grants draft edits
--   to all three roles, but the schema has no draft-update RPC or writable
--   draft columns and `authenticated` holds SELECT only. That triple is
--   encoded with kind 'blocked' so its three expected-Yes assertions fail
--   honestly rather than being weakened. The contract wins over the code; a
--   contract decision or a new audited function is required.
--
-- Notes
--   * Helpers are created in this rolled-back transaction and never ship.
--   * Expected-No rows must produce a denial outcome (SQLSTATE 42501, zero
--     rows, or a false boolean), not an unrelated validation error.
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

create or replace function public.test_perm_outcome(
  p_role text,
  p_resource text,
  p_action text
)
returns text
language plpgsql
as $function$
declare
  v_claims jsonb;
  v_kind text;
  v_sql text;
  v_count bigint;
  v_bool boolean;
  v_outcome text;
begin
  select claims into v_claims
  from pg_temp.perm_tokens
  where role_name = p_role;

  if not found or v_claims is null then
    return 'blocked:no_role_token';
  end if;

  select h.kind,
         case p_role
           when 'hod' then coalesce(h.hod_sql, h.sql_text)
           when 'faculty' then coalesce(h.faculty_sql, h.sql_text)
           when 'central_admin' then coalesce(h.central_admin_sql, h.sql_text)
         end
    into v_kind, v_sql
  from pg_temp.perm_handlers h
  where h.resource = p_resource
    and h.action = p_action;

  if not found then
    return 'blocked:no_handler';
  end if;

  if v_kind = 'blocked' then
    return 'blocked:no_draft_update_path';
  end if;

  if v_sql is null then
    return 'blocked:no_sql';
  end if;

  begin
    perform set_config('request.jwt.claims', v_claims::text, true);
    execute 'set local role authenticated';

    if v_kind = 'count' then
      execute v_sql into v_count;
      v_outcome := case when v_count > 0 then 'allow' else 'deny:zero_rows' end;
    elsif v_kind = 'bool' then
      execute v_sql into v_bool;
      v_outcome := case when coalesce(v_bool, false) then 'allow' else 'deny:false' end;
    elsif v_kind = 'command' then
      execute v_sql;
      v_outcome := 'allow';
    else
      v_outcome := 'blocked:unknown_kind';
    end if;

    -- Force the implicit subtransaction to abort so a successful mutation and
    -- the SET LOCAL ROLE / JWT switch both roll back. The sentinel is caught
    -- below and treated as the successful outcome.
    raise exception using errcode = 'P0001', message = 'perm_success_sentinel';
  exception when others then
    if sqlstate = 'P0001' and sqlerrm = 'perm_success_sentinel' then
      null;
    else
      v_outcome := 'deny:' || sqlstate;
    end if;
  end;

  perform set_config('request.jwt.claims', '', true);
  return v_outcome;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Fixtures: dedicated permission tenants, distinct from the seed tenant ids
-- ---------------------------------------------------------------------------
insert into public.institutions (id, slug, name, brand, theme_default) values
  ('11111111-1111-4111-8111-111111111111', 'perm-univ-a', 'PERM_UNIV_A',
   '{"primary":"#1F4E79","preset":null}'::jsonb, 'light'),
  ('22222222-2222-4222-8222-222222222222', 'perm-univ-b', 'PERM_UNIV_B',
   '{"primary":"#7A1F3D","preset":"Sovereign"}'::jsonb, 'dark');

insert into public.departments (id, institution_id, code, name) values
  ('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'CS', 'Computer Science'),
  ('a0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'MTH', 'Mathematics'),
  ('b0000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'CS', 'Computer Science');

insert into auth.users (id, email) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin@perm-a.test'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab', 'hod@perm-a.test'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac', 'faculty@perm-a.test'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaad', 'faculty2@perm-a.test'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaae', 'target@perm-a.test'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaf', 'mth@perm-a.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'admin@perm-b.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc', 'hod@perm-b.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbd', 'faculty@perm-b.test');

insert into public.user_roles (institution_id, user_id, department_id, role) values
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', null, 'central_admin'),
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab', 'a0000000-0000-4000-8000-000000000001', 'hod'),
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac', 'a0000000-0000-4000-8000-000000000001', 'faculty'),
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaad', 'a0000000-0000-4000-8000-000000000001', 'faculty'),
  ('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', null, 'central_admin'),
  ('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc', 'b0000000-0000-4000-8000-000000000001', 'hod'),
  ('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbd', 'b0000000-0000-4000-8000-000000000001', 'faculty');

insert into public.staff_records (
  id, institution_id, department_id, user_id, staff_number, full_name, email,
  current_rank, appointment_start_date
) values
  ('a2000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'a0000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac',
   'A-FAC-001', 'Synthetic Faculty A', 'faculty@perm-a.test', 'Lecturer', '2020-01-01'),
  ('a2000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111',
   'a0000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaad',
   'A-FAC-002', 'Synthetic Faculty A2', 'faculty2@perm-a.test', 'Lecturer', '2021-01-01'),
  ('a2000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111',
   'a0000000-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaf',
   'A-MTH-001', 'Synthetic Mathematics A', 'mth@perm-a.test', 'Lecturer', '2019-01-01'),
  ('b2000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222',
   'b0000000-0000-4000-8000-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbd',
   'B-FAC-001', 'Synthetic Faculty B', 'faculty@perm-b.test', 'Lecturer', '2020-01-01');

insert into public.policy_versions (
  id, institution_id, version, effective_date, rank_transition, document,
  checksum, created_by, activated_at
) values
  ('a5000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'perm-a-active', '2026-01-01', 'lecturer_to_senior_lecturer',
   '{"policyVersion":"perm-a-active","effectiveDate":"2026-01-01","criteria":[]}'::jsonb,
   repeat('0', 64), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', now()),
  ('a5000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111',
   'perm-a-inactive', '2026-02-01', 'lecturer_to_senior_lecturer',
   '{"policyVersion":"perm-a-inactive","effectiveDate":"2026-02-01","criteria":[]}'::jsonb,
   repeat('0', 64), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', null),
  ('b5000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222',
   'perm-b-active', '2026-01-01', 'lecturer_to_senior_lecturer',
   '{"policyVersion":"perm-b-active","effectiveDate":"2026-01-01","criteria":[]}'::jsonb,
   repeat('0', 64), 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', now());

insert into public.promotion_applications (
  id, institution_id, reference, staff_id, policy_version_id, status, stage, submitted_at
) values
  ('a6000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'PERM-A-0001', 'a2000000-0000-4000-8000-000000000001',
   'a5000000-0000-4000-8000-000000000001', 'draft', 'draft', null),
  ('a6000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111',
   'PERM-A-0002', 'a2000000-0000-4000-8000-000000000001',
   'a5000000-0000-4000-8000-000000000001', 'submitted', 'hod_review', now()),
  ('a6000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111',
   'PERM-A-0003', 'a2000000-0000-4000-8000-000000000001',
   'a5000000-0000-4000-8000-000000000001', 'submitted', 'central_review', now()),
  ('a6000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111',
   'PERM-A-0004', 'a2000000-0000-4000-8000-000000000002',
   'a5000000-0000-4000-8000-000000000001', 'draft', 'draft', null),
  ('a6000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111',
   'PERM-A-0005', 'a2000000-0000-4000-8000-000000000003',
   'a5000000-0000-4000-8000-000000000001', 'draft', 'draft', null);

insert into public.documents (
  id, institution_id, application_id, uploaded_by, object_path,
  original_filename, mime_type, size_bytes, content_sha256
) values
  ('a7000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'a6000000-0000-4000-8000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac',
   '11111111-1111-4111-8111-111111111111/a6000000-0000-4000-8000-000000000003/a7000000-0000-4000-8000-000000000001.pdf',
   'ready.pdf', 'application/pdf', 1024, repeat('a', 64)),
  ('a7000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111',
   'a6000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab',
   '11111111-1111-4111-8111-111111111111/a6000000-0000-4000-8000-000000000001/a7000000-0000-4000-8000-000000000002.pdf',
   'hod.pdf', 'application/pdf', 1024, repeat('a', 64)),
  ('a7000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111',
   'a6000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac',
   '11111111-1111-4111-8111-111111111111/a6000000-0000-4000-8000-000000000001/a7000000-0000-4000-8000-000000000003.pdf',
   'faculty.pdf', 'application/pdf', 1024, repeat('a', 64)),
  ('a7000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111',
   'a6000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   '11111111-1111-4111-8111-111111111111/a6000000-0000-4000-8000-000000000001/a7000000-0000-4000-8000-000000000004.pdf',
   'admin.pdf', 'application/pdf', 1024, repeat('a', 64)),
  ('a7000000-0000-4000-8000-000000000006', '11111111-1111-4111-8111-111111111111',
   'a6000000-0000-4000-8000-000000000004', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaad',
   '11111111-1111-4111-8111-111111111111/a6000000-0000-4000-8000-000000000004/a7000000-0000-4000-8000-000000000006.pdf',
   'other.pdf', 'application/pdf', 1024, repeat('a', 64)),
  ('a7000000-0000-4000-8000-000000000007', '11111111-1111-4111-8111-111111111111',
   'a6000000-0000-4000-8000-000000000005', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaf',
   '11111111-1111-4111-8111-111111111111/a6000000-0000-4000-8000-000000000005/a7000000-0000-4000-8000-000000000007.pdf',
   'mth.pdf', 'application/pdf', 1024, repeat('a', 64));

insert into public.document_extractions (
  id, institution_id, document_id, model, prompt_version, status, fields
) values
  ('a8000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'a7000000-0000-4000-8000-000000000003', 'synthetic-model', 'extract-v1', 'flagged',
   '[{"fieldName":"staff.full_name","value":"Synthetic Faculty A","confidence":0.8,"validationStatus":"low_confidence","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}}]'::jsonb),
  ('a8000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111',
   'a7000000-0000-4000-8000-000000000001', 'synthetic-model', 'extract-v1', 'flagged',
   '[{"fieldName":"staff.full_name","value":"Synthetic Faculty A Verified","confidence":0.99,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.1,"w":0.4,"h":0.05}},{"fieldName":"appointment.rank","value":"Senior Lecturer","confidence":0.99,"validationStatus":"valid","sourcePage":1,"sourceBbox":{"x":0.1,"y":0.2,"w":0.4,"h":0.1}}]'::jsonb);

-- Fixture verified extraction: insert unverified then advance as the owner.
update public.document_extractions
set status = 'verified',
    verified_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac'::uuid,
    verified_at = now()
where id = 'a8000000-0000-4000-8000-000000000002'::uuid;

-- One audit event so the Central Admin read/verify probes have a row to read.
do $do$
begin
  perform public.append_audit_event(
    '11111111-1111-4111-8111-111111111111'::uuid,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
    'application.created',
    'promotion_application',
    'a6000000-0000-4000-8000-000000000001'::uuid,
    '{"fixture":"permissions"}'::jsonb
  );
end;
$do$;

-- ---------------------------------------------------------------------------
-- Role tokens for the permission tenants
-- ---------------------------------------------------------------------------
create temp table perm_tokens (
  role_name text primary key,
  claims jsonb not null
) on commit drop;

insert into perm_tokens (role_name, claims) values
  ('hod',
   '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab","app_metadata":{"institution_id":"11111111-1111-4111-8111-111111111111","role":"hod","department_id":"a0000000-0000-4000-8000-000000000001"}}'::jsonb),
  ('faculty',
   '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac","app_metadata":{"institution_id":"11111111-1111-4111-8111-111111111111","role":"faculty"}}'::jsonb),
  ('central_admin',
   '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","app_metadata":{"institution_id":"11111111-1111-4111-8111-111111111111","role":"central_admin"}}'::jsonb);

-- ---------------------------------------------------------------------------
-- Matrix as data: 40 pairs, each with expected HoD / Faculty / Central Admin
-- outcomes from docs/permissions-matrix.md.
-- ---------------------------------------------------------------------------
create temp table perm_pair_sources (
  resource text not null,
  action text not null,
  hod_expected boolean not null,
  faculty_expected boolean not null,
  central_admin_expected boolean not null
) on commit drop;

insert into perm_pair_sources (resource, action, hod_expected, faculty_expected, central_admin_expected) values
  ('staff_records', 'Read', true, true, true),
  ('staff_records', 'Create', true, false, true),
  ('staff_records', 'Update (contact)', true, true, true),
  ('staff_records', 'Update (administrative)', true, false, true),
  ('staff_records', 'Update (canonical)', false, false, true),
  ('staff_records', 'Delete', false, false, false),
  ('promotion_applications', 'Create', true, true, true),
  ('promotion_applications', 'Read', true, true, true),
  ('promotion_applications', 'Update (draft)', true, true, true),
  ('promotion_applications', 'Update (review)', true, false, true),
  ('promotion_applications', 'Submit', true, true, false),
  ('promotion_applications', 'Approve', false, false, true),
  ('promotion_applications', 'Return', true, false, true),
  ('documents', 'Upload', true, true, true),
  ('documents', 'Read', true, true, true),
  ('documents', 'Delete', true, true, false),
  ('document_extractions', 'Create', false, false, false),
  ('document_extractions', 'Read', false, false, true),
  ('document_extractions', 'Verify', false, false, true),
  ('document_extractions', 'Update', false, false, false),
  ('document_extractions', 'Delete', false, false, false),
  ('document_extraction_cache', 'Read', false, false, false),
  ('document_extraction_cache', 'Write', false, false, false),
  ('audit_events', 'Read', false, false, true),
  ('audit_events', 'Verify (chain)', false, false, true),
  ('audit_events', 'Insert', false, false, false),
  ('audit_events', 'Update', false, false, false),
  ('audit_events', 'Delete', false, false, false),
  ('audit_events', 'Truncate', false, false, false),
  ('institution_config', 'Read', true, true, true),
  ('institution_config', 'Update', false, false, true),
  ('policy_versions', 'Read', true, true, true),
  ('policy_versions', 'Create', false, false, true),
  ('policy_versions', 'Activate', false, false, true),
  ('policy_versions', 'Update', false, false, false),
  ('policy_versions', 'Delete', false, false, false),
  ('institutions', 'Read', true, true, true),
  ('institutions', 'Update', false, false, true),
  ('user_roles', 'Read', true, true, true),
  ('user_roles', 'Write', false, false, true);

create temp table perm_matrix on commit drop as
select s.resource, s.action, r.role_name, r.expected
from perm_pair_sources s
cross join lateral (values
  ('hod', s.hod_expected),
  ('faculty', s.faculty_expected),
  ('central_admin', s.central_admin_expected)
) as r(role_name, expected);

-- ---------------------------------------------------------------------------
-- Handlers: one concrete operation per matrix pair. Role-specific overrides
-- cover the only cases whose target row or path differs by caller.
-- ---------------------------------------------------------------------------
create temp table perm_handlers (
  resource text not null,
  action text not null,
  kind text not null,
  sql_text text,
  hod_sql text,
  faculty_sql text,
  central_admin_sql text
) on commit drop;

insert into perm_handlers (resource, action, kind, sql_text, hod_sql, faculty_sql, central_admin_sql) values
  ('staff_records', 'Read', 'count',
   $sql$select count(*) from public.staff_records where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$,
   null, null, null),
  ('staff_records', 'Create', 'command',
   $sql$select public.create_staff_record('a0000000-0000-4000-8000-000000000001'::uuid, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaae'::uuid, 'A-NEW-001', 'Synthetic New Staff', 'new.staff@perm-a.test', 'Lecturer', '2024-01-01'::date)$sql$,
   null, null, null),
  ('staff_records', 'Update (contact)', 'command',
   $sql$select public.update_staff_record_contact('a2000000-0000-4000-8000-000000000001'::uuid, '+2340000000000', 'Room 101', 'Synthetic biography', 'https://example.test/photo.png')$sql$,
   null, null, null),
  ('staff_records', 'Update (administrative)', 'command',
   $sql$select public.update_staff_record_admin('a2000000-0000-4000-8000-000000000001'::uuid, null::date, 'on_leave', null::uuid)$sql$,
   null, null, null),
  ('staff_records', 'Update (canonical)', 'command',
   $sql$select public.promote_extraction_to_staff('a8000000-0000-4000-8000-000000000002'::uuid, array['staff.full_name']::text[])$sql$,
   null, null, null),
  ('staff_records', 'Delete', 'command',
   $sql$delete from public.staff_records where id = 'a2000000-0000-4000-8000-000000000001'::uuid$sql$,
   null, null, null),
  ('promotion_applications', 'Create', 'command',
   $sql$select public.create_promotion_application('a2000000-0000-4000-8000-000000000001'::uuid)$sql$,
   null, null, null),
  ('promotion_applications', 'Read', 'count',
   $sql$select count(*) from public.promotion_applications where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$,
   null, null, null),
  ('promotion_applications', 'Update (draft)', 'blocked',
   null, null, null, null),
  ('promotion_applications', 'Update (review)', 'command',
   $sql$select public.record_hod_review('a6000000-0000-4000-8000-000000000002'::uuid, 'recommend', 'Synthetic review comment')$sql$,
   null, null,
   $sql$select public.return_promotion_application('a6000000-0000-4000-8000-000000000003'::uuid, 'Synthetic return reason')$sql$),
  ('promotion_applications', 'Submit', 'command',
   $sql$select public.submit_promotion_application('a6000000-0000-4000-8000-000000000001'::uuid)$sql$,
   null, null, null),
  ('promotion_applications', 'Approve', 'command',
   $sql$select public.approve_promotion_application('a6000000-0000-4000-8000-000000000003'::uuid, 'Synthetic approval comment')$sql$,
   null, null, null),
  ('promotion_applications', 'Return', 'command',
   $sql$select public.return_promotion_application('a6000000-0000-4000-8000-000000000003'::uuid, 'Synthetic return reason')$sql$,
   null, null, null),
  ('documents', 'Upload', 'command',
   $sql$select public.create_document('a6000000-0000-4000-8000-000000000001'::uuid, 'synthetic-upload.pdf', 'application/pdf', 1024::bigint, repeat('c', 64))$sql$,
   null, null, null),
  ('documents', 'Read', 'count',
   $sql$select count(*) from public.documents where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$,
   null, null, null),
  ('documents', 'Delete', 'command',
   $sql$select public.soft_delete_document('a7000000-0000-4000-8000-000000000004'::uuid)$sql$,
   $sql$select public.soft_delete_document('a7000000-0000-4000-8000-000000000002'::uuid)$sql$,
   $sql$select public.soft_delete_document('a7000000-0000-4000-8000-000000000003'::uuid)$sql$,
   null),
  ('document_extractions', 'Create', 'command',
   $sql$insert into public.document_extractions (institution_id, document_id, model, prompt_version, status, fields) values ('11111111-1111-4111-8111-111111111111'::uuid, 'a7000000-0000-4000-8000-000000000003'::uuid, 'synthetic-model', 'extract-v1', 'processing', '[]'::jsonb)$sql$,
   null, null, null),
  ('document_extractions', 'Read', 'count',
   $sql$select count(*) from public.document_extractions where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$,
   null, null, null),
  ('document_extractions', 'Verify', 'bool',
   $sql$select public.verify_document_extraction('a8000000-0000-4000-8000-000000000001'::uuid, '[]'::jsonb, 'Synthetic verification reason')$sql$,
   null, null, null),
  ('document_extractions', 'Update', 'command',
   $sql$update public.document_extractions set fields = fields where id = 'a8000000-0000-4000-8000-000000000001'::uuid$sql$,
   null, null, null),
  ('document_extractions', 'Delete', 'command',
   $sql$delete from public.document_extractions where id = 'a8000000-0000-4000-8000-000000000001'::uuid$sql$,
   null, null, null),
  ('document_extraction_cache', 'Read', 'count',
   $sql$select count(*) from public.document_extraction_cache where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$,
   null, null, null),
  ('document_extraction_cache', 'Write', 'command',
   $sql$insert into public.document_extraction_cache (institution_id, content_sha256, prompt_version, model, document_type, fields) values ('11111111-1111-4111-8111-111111111111'::uuid, repeat('e', 64), 'extract-v1', 'synthetic-model', 'phd_certificate', '[]'::jsonb)$sql$,
   null, null, null),
  ('audit_events', 'Read', 'count',
   $sql$select count(*) from public.audit_events where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$,
   null, null, null),
  ('audit_events', 'Verify (chain)', 'bool',
   $sql$select valid from public.verify_audit_chain('11111111-1111-4111-8111-111111111111'::uuid)$sql$,
   null, null, null),
  ('audit_events', 'Insert', 'command',
   $sql$insert into public.audit_events (institution_id, seq, prev_hash, hash, actor_id, action, entity_type, entity_id, content) values ('11111111-1111-4111-8111-111111111111'::uuid, 999::bigint, repeat('0', 64), repeat('0', 64), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid, 'application.created', 'promotion_application', 'a6000000-0000-4000-8000-000000000001'::uuid, '{"fixture":"matrix_insert_probe"}'::jsonb)$sql$,
   null, null, null),
  ('audit_events', 'Update', 'command',
   $sql$update public.audit_events set content = '{"tampered":true}'::jsonb where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$,
   null, null, null),
  ('audit_events', 'Delete', 'command',
   $sql$delete from public.audit_events where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$,
   null, null, null),
  ('audit_events', 'Truncate', 'command',
   $sql$truncate table public.audit_events$sql$,
   null, null, null),
  ('institution_config', 'Read', 'count',
   $sql$select count(*) from public.institution_config where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$,
   null, null, null),
  ('institution_config', 'Update', 'command',
   $sql$select public.update_institution_config('{"primary":"#123456","preset":"Synthetic"}'::jsonb, 'dark')$sql$,
   null, null, null),
  ('policy_versions', 'Read', 'count',
   $sql$select count(*) from public.policy_versions where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$,
   null, null, null),
  ('policy_versions', 'Create', 'command',
   $sql$select public.create_policy_version('perm-a-new', '2026-02-01'::date, 'lecturer_to_senior_lecturer', '{"policyVersion":"perm-a-new","effectiveDate":"2026-02-01","criteria":[]}'::jsonb)$sql$,
   null, null, null),
  ('policy_versions', 'Activate', 'command',
   $sql$select public.activate_policy_version('a5000000-0000-4000-8000-000000000002'::uuid)$sql$,
   null, null, null),
  ('policy_versions', 'Update', 'command',
   $sql$update public.policy_versions set activated_at = activated_at where id = 'a5000000-0000-4000-8000-000000000002'::uuid$sql$,
   null, null, null),
  ('policy_versions', 'Delete', 'command',
   $sql$delete from public.policy_versions where id = 'a5000000-0000-4000-8000-000000000002'::uuid$sql$,
   null, null, null),
  ('institutions', 'Read', 'count',
   $sql$select count(*) from public.institutions where id = '11111111-1111-4111-8111-111111111111'::uuid$sql$,
   null, null, null),
  ('institutions', 'Update', 'command',
   $sql$select public.update_institution_config('{"primary":"#123456","preset":"Synthetic"}'::jsonb, 'dark')$sql$,
   null, null, null),
  ('user_roles', 'Read', 'count',
   $sql$select count(*) from public.user_roles where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$,
   null, null, null),
  ('user_roles', 'Write', 'command',
   $sql$select public.assign_user_role('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaae'::uuid, 'faculty', null::uuid)$sql$,
   null, null, null);

-- ---------------------------------------------------------------------------
-- Protected relation map for every matrix resource
-- ---------------------------------------------------------------------------
create temp table perm_resources (
  resource text primary key,
  relation_name text not null,
  relation_kind text not null
) on commit drop;

insert into perm_resources (resource, relation_name, relation_kind) values
  ('staff_records', 'staff_records', 'user_table'),
  ('promotion_applications', 'promotion_applications', 'user_table'),
  ('documents', 'documents', 'user_table'),
  ('document_extractions', 'document_extractions', 'user_table'),
  ('document_extraction_cache', 'document_extraction_cache', 'service_only_table'),
  ('audit_events', 'audit_events', 'user_table'),
  ('institution_config', 'institution_config', 'security_invoker_view'),
  ('policy_versions', 'policy_versions', 'user_table'),
  ('institutions', 'institutions', 'user_table'),
  ('user_roles', 'user_roles', 'user_table');

-- ---------------------------------------------------------------------------
-- Scope probes: own / department / institution counts inside tenant A
-- ---------------------------------------------------------------------------
create temp table perm_scope_specs (
  resource text not null,
  role_name text not null,
  probe text not null,
  expected bigint not null,
  sql_text text not null
) on commit drop;

insert into perm_scope_specs (resource, role_name, probe, expected, sql_text) values
  ('staff_records', 'hod', 'institution A rows', 2,
   $sql$select count(*) from public.staff_records where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('staff_records', 'hod', 'other department row (SA3)', 0,
   $sql$select count(*) from public.staff_records where id = 'a2000000-0000-4000-8000-000000000003'::uuid$sql$),
  ('staff_records', 'faculty', 'institution A rows (own only)', 1,
   $sql$select count(*) from public.staff_records where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('staff_records', 'faculty', 'another staff row (SA2)', 0,
   $sql$select count(*) from public.staff_records where id = 'a2000000-0000-4000-8000-000000000002'::uuid$sql$),
  ('staff_records', 'central_admin', 'institution A rows', 3,
   $sql$select count(*) from public.staff_records where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('promotion_applications', 'hod', 'institution A rows', 4,
   $sql$select count(*) from public.promotion_applications where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('promotion_applications', 'hod', 'other department row (APP_MTH)', 0,
   $sql$select count(*) from public.promotion_applications where id = 'a6000000-0000-4000-8000-000000000005'::uuid$sql$),
  ('promotion_applications', 'faculty', 'institution A rows (own only)', 3,
   $sql$select count(*) from public.promotion_applications where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('promotion_applications', 'faculty', 'another applicant row (APP_OTHER)', 0,
   $sql$select count(*) from public.promotion_applications where id = 'a6000000-0000-4000-8000-000000000004'::uuid$sql$),
  ('promotion_applications', 'central_admin', 'institution A rows', 5,
   $sql$select count(*) from public.promotion_applications where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('documents', 'hod', 'institution A rows', 5,
   $sql$select count(*) from public.documents where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('documents', 'hod', 'other department row (DOC_MTH)', 0,
   $sql$select count(*) from public.documents where id = 'a7000000-0000-4000-8000-000000000007'::uuid$sql$),
  ('documents', 'faculty', 'institution A rows (own applications)', 4,
   $sql$select count(*) from public.documents where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('documents', 'faculty', 'another applicant row (DOC_OTHER)', 0,
   $sql$select count(*) from public.documents where id = 'a7000000-0000-4000-8000-000000000006'::uuid$sql$),
  ('documents', 'central_admin', 'institution A rows', 6,
   $sql$select count(*) from public.documents where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('document_extractions', 'hod', 'institution A rows', 0,
   $sql$select count(*) from public.document_extractions where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('document_extractions', 'faculty', 'institution A rows', 0,
   $sql$select count(*) from public.document_extractions where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('document_extractions', 'central_admin', 'institution A rows', 2,
   $sql$select count(*) from public.document_extractions where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('audit_events', 'hod', 'institution A rows', 0,
   $sql$select count(*) from public.audit_events where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('audit_events', 'faculty', 'institution A rows', 0,
   $sql$select count(*) from public.audit_events where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('audit_events', 'central_admin', 'institution A rows', 1,
   $sql$select count(*) from public.audit_events where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('user_roles', 'hod', 'institution A rows (own only)', 1,
   $sql$select count(*) from public.user_roles where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('user_roles', 'faculty', 'institution A rows (own only)', 1,
   $sql$select count(*) from public.user_roles where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('user_roles', 'central_admin', 'institution A rows', 4,
   $sql$select count(*) from public.user_roles where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('policy_versions', 'hod', 'institution A rows', 2,
   $sql$select count(*) from public.policy_versions where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('policy_versions', 'faculty', 'institution A rows', 2,
   $sql$select count(*) from public.policy_versions where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$),
  ('policy_versions', 'central_admin', 'institution A rows', 2,
   $sql$select count(*) from public.policy_versions where institution_id = '11111111-1111-4111-8111-111111111111'::uuid$sql$);

-- ---------------------------------------------------------------------------
-- Execute every matrix triple and scope probe before emitting assertions
-- ---------------------------------------------------------------------------
create temp table perm_results on commit drop as
select
  m.resource,
  m.action,
  m.role_name,
  m.expected,
  public.test_perm_outcome(m.role_name, m.resource, m.action) as outcome
from perm_matrix m;

create temp table perm_scope_results on commit drop as
select
  s.resource,
  s.role_name,
  s.probe,
  s.expected,
  public.test_count_as('authenticated', t.claims, s.sql_text) as actual
from perm_scope_specs s
join perm_tokens t on t.role_name = s.role_name;

-- ---------------------------------------------------------------------------
-- Plan: computed from the data tables so it cannot drift with the fixtures
-- ---------------------------------------------------------------------------
select plan(
  5
  + (select count(*)::int from perm_resources)
  + (select count(*)::int from perm_results)
  + (select count(*)::int from perm_scope_specs)
  + 2
);

-- ---------------------------------------------------------------------------
-- 1. Matrix completeness guards (5 assertions)
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from perm_pair_sources),
  40,
  'matrix source defines 40 resource/action pairs'
);

select is(
  (select count(*)::int from perm_matrix),
  120,
  'matrix unpivots to 120 role/resource/action/expected triples'
);

select ok(
  not exists (
    select 1
    from (
      select
        resource,
        action,
        count(*) as role_count,
        count(distinct role_name) as distinct_roles,
        string_agg(role_name, ',' order by role_name) as roles
      from perm_matrix
      group by resource, action
    ) g
    where g.role_count <> 3
       or g.distinct_roles <> 3
       or g.roles <> 'central_admin,faculty,hod'
  ),
  'every matrix pair has exactly the hod, faculty and central_admin rows'
);

select is(
  (
    (select count(*) from (
       select resource, action from perm_matrix
       except
       select resource, action from perm_handlers
     ) missing)
    +
    (select count(*) from (
       select resource, action from perm_handlers
       except
       select resource, action from perm_matrix
     ) extra)
  )::int,
  0,
  'handlers exist for exactly the matrix resource/action pairs'
);

select is(
  (select string_agg(distinct resource, ',' order by resource) from perm_matrix),
  (select string_agg(resource, ',' order by resource) from perm_resources),
  'matrix resources map exactly to the protected relation list'
);

-- ---------------------------------------------------------------------------
-- 2. Every matrix resource resolves to a protected relation
-- ---------------------------------------------------------------------------
select ok(
  case r.relation_kind
    when 'user_table' then
      exists (
        select 1
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = r.relation_name
          and c.relkind = 'r'
          and c.relrowsecurity
          and c.relforcerowsecurity
          and exists (
            select 1
            from pg_policies p
            where p.schemaname = 'public'
              and p.tablename = r.relation_name
          )
      )
    when 'service_only_table' then
      exists (
        select 1
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = r.relation_name
          and c.relkind = 'r'
          and c.relrowsecurity
      )
      and not exists (
        select 1
        from pg_policies p
        where p.schemaname = 'public'
          and p.tablename = r.relation_name
      )
      and not exists (
        select 1
        from unnest(array['anon', 'authenticated']) as rl(role_name)
        cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as pv(priv)
        where has_table_privilege(rl.role_name, format('public.%I', r.relation_name), pv.priv)
      )
    when 'security_invoker_view' then
      exists (
        select 1
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = r.relation_name
          and c.relkind = 'v'
          and 'security_invoker=true' = any(coalesce(c.reloptions, array[]::text[]))
      )
    else false
  end,
  format(
    'matrix resource %s resolves to a protected relation (%s)',
    r.resource,
    r.relation_kind
  )
)
from perm_resources r
order by r.resource;

-- ---------------------------------------------------------------------------
-- 3. The 120 matrix assertions
-- ---------------------------------------------------------------------------
select ok(
  case
    when m.expected then m.outcome = 'allow'
    else m.outcome in ('deny:42501', 'deny:zero_rows', 'deny:false')
  end,
  format(
    'matrix %s / %s as %s: expected %s, got %s',
    m.resource,
    m.action,
    m.role_name,
    case when m.expected then 'allow' else 'deny' end,
    m.outcome
  )
)
from perm_results m
order by
  m.resource,
  m.action,
  case m.role_name
    when 'hod' then 1
    when 'faculty' then 2
    else 3
  end;

-- ---------------------------------------------------------------------------
-- 4. Scope probes (27 assertions)
-- ---------------------------------------------------------------------------
select ok(
  s.actual = s.expected,
  format(
    'scope %s as %s: %s expected %s, got %s',
    s.resource,
    s.role_name,
    s.probe,
    s.expected,
    s.actual
  )
)
from perm_scope_results s
order by s.resource, s.role_name, s.probe;

-- ---------------------------------------------------------------------------
-- 5. Static privilege constants (2 assertions)
-- ---------------------------------------------------------------------------
select ok(
  not exists (
    select 1
    from unnest(array['anon', 'authenticated']) as rl(role_name)
    cross join unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as pv(priv)
    cross join unnest(array['staff_records', 'staff_qualifications', 'staff_appointments']) as t(table_name)
    where has_table_privilege(rl.role_name, format('public.%I', t.table_name), pv.priv)
  ),
  'anon and authenticated hold no INSERT/UPDATE/DELETE/TRUNCATE on staff domain tables'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.append_audit_event(uuid,uuid,text,text,uuid,jsonb)',
    'EXECUTE'
  )
  and not has_function_privilege(
    'authenticated',
    'public.append_audit_event(uuid,uuid,text,text,uuid,jsonb)',
    'EXECUTE'
  ),
  'append_audit_event EXECUTE is revoked from anon and authenticated'
);

select * from finish();
rollback;
