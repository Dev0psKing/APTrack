-- =============================================================================
-- supabase/tests/storage.test.sql
--
-- Purpose
--   Proves the documents storage boundary:
--     * the `documents` bucket is private with the 20 MB limit and PDF/PNG/JPEG
--       allowlist;
--     * storage.objects has exactly the authenticated SELECT and INSERT
--       policies on bucket `documents`, and no UPDATE, DELETE or ALL policy;
--     * the documents table keeps SELECT only for authenticated;
--     * read visibility mirrors the documents rows: Faculty sees own uploads,
--       HoD sees own department, Central Admin sees own institution, and every
--       tenant B role reads zero tenant A paths while tenant B roles still
--       see their own object;
--     * upload succeeds only for the exact server-derived path of a matching
--       non-deleted documents row uploaded by the caller; foreign-institution
--       paths, arbitrary paths with no documents row and another user's path
--       are rejected;
--     * UPDATE attempts by an authenticated user affect zero rows and DELETE is
--       refused at the privilege layer (42501); either way the stored object is
--       unchanged.
--
-- Contracts
--   docs/permissions-matrix.md  documents rows, cross-cutting rules 6 and 8
--   docs/mvp-acceptance-criteria.md  step 2 (path shape, foreign path
--     rejected) and step 4 (signed URL scoped to the tenant)
--   docs/ai-extraction-contract.md  "Security" (private bucket, 5-minute
--     signed URLs)
--
-- Limits of SQL tests
--   * Signed URL expiry (5 minutes) is backend/Storage API behaviour, not a SQL
--     policy, and is not testable in this suite.
--   * The Storage API enforces the bucket file-size and MIME allowlist on the
--     byte stream. SQL proves the bucket row carries those exact limits; it
--     cannot upload an oversized or wrong-type binary through the shim.
--
-- Notes
--   * Uses dedicated tenants 9999... and 9a9a... so it stays independent of
--     seed data and the other suites.
--   * Role/JWT probes use local helpers that set request.jwt.claims, SET LOCAL
--     ROLE authenticated, execute one query and RESET ROLE; assertions run as
--     the migration role.
--   * Run under real pgTAP:  supabase test db. Locally this repository runs
--     against the documented pgTAP-compatible shim because the pgtap extension
--     is unavailable here.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Local role/JWT probe helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create or replace function public.test_storage_count_as(
  p_claims jsonb,
  p_sql text
)
returns text
language plpgsql
as $function$
declare
  v_count bigint;
  v_out text;
begin
  perform set_config('request.jwt.claims', p_claims::text, true);
  execute 'set local role authenticated';

  begin
    execute p_sql into v_count;
    v_out := v_count::text;
  exception when others then
    v_out := 'err:' || sqlstate;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_out;
end;
$function$;

create or replace function public.test_storage_dml_as(
  p_claims jsonb,
  p_sql text
)
returns text
language plpgsql
as $function$
declare
  v_count bigint;
  v_out text;
begin
  perform set_config('request.jwt.claims', p_claims::text, true);
  execute 'set local role authenticated';

  begin
    execute p_sql;
    get diagnostics v_count = row_count;
    v_out := 'rows:' || v_count;
  exception when others then
    v_out := 'err:' || sqlstate;
  end;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_out;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Plan (20 assertions)
-- ---------------------------------------------------------------------------
select plan(20);

-- ---------------------------------------------------------------------------
-- 1. Bucket configuration, storage policies and documents grants
-- ---------------------------------------------------------------------------
select ok(
  exists (
    select 1
    from storage.buckets b
    where b.id = 'documents'
      and b.name = 'documents'
      and b.public = false
      and b.file_size_limit = 20971520
      and array_length(b.allowed_mime_types, 1) = 3
      and b.allowed_mime_types @> array['application/pdf', 'image/png', 'image/jpeg']::text[]
      and b.allowed_mime_types <@ array['application/pdf', 'image/png', 'image/jpeg']::text[]
  ),
  'documents bucket is private with a 20 MB limit and the PDF/PNG/JPEG allowlist'
);

select ok(
  (
    select c.relrowsecurity
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'storage'
      and c.relname = 'objects'
  )
  and (
    select count(*) = 2
      and string_agg(policyname, ',' order by policyname) = 'storage_documents_insert,storage_documents_read'
      and string_agg(cmd, ',' order by cmd) = 'INSERT,SELECT'
      and bool_and(roles = array['authenticated']::name[])
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
  )
  and not exists (
    select 1
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and cmd in ('UPDATE', 'DELETE', 'ALL')
  ),
  'storage.objects has RLS enabled with only the authenticated SELECT and INSERT documents policies'
);

select ok(
  has_table_privilege('authenticated', 'public.documents', 'SELECT')
  and not exists (
    select 1
    from unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p(priv)
    where has_table_privilege('authenticated', 'public.documents', p.priv)
  )
  and not exists (
    select 1
    from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p(priv)
    where has_table_privilege('anon', 'public.documents', p.priv)
  ),
  'authenticated has SELECT only and anon has no privileges on documents'
);

-- ---------------------------------------------------------------------------
-- 2. Dedicated storage fixtures: two tenants, three documents, three objects
-- ---------------------------------------------------------------------------
insert into public.institutions (id, slug, name, brand, theme_default) values
  ('99999999-9999-4999-8999-999999999999', 'storage-univ-a', 'STORAGE_UNIV_A',
   '{"primary":"#1F4E79","preset":null}'::jsonb, 'light'),
  ('9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a', 'storage-univ-b', 'STORAGE_UNIV_B',
   '{"primary":"#7A1F3D","preset":"Sovereign"}'::jsonb, 'dark');

insert into public.departments (id, institution_id, code, name) values
  ('9a000000-0000-4000-8000-000000000001', '99999999-9999-4999-8999-999999999999', 'CS', 'Computer Science'),
  ('9a000000-0000-4000-8000-000000000002', '99999999-9999-4999-8999-999999999999', 'MTH', 'Mathematics'),
  ('9b000000-0000-4000-8000-000000000001', '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a', 'CS', 'Computer Science');

insert into auth.users (id, email) values
  ('9c000000-0000-4000-8000-000000000001', 'admin@storage-a.test'),
  ('9c000000-0000-4000-8000-000000000002', 'hod@storage-a.test'),
  ('9c000000-0000-4000-8000-000000000003', 'faculty@storage-a.test'),
  ('9c000000-0000-4000-8000-000000000004', 'math@storage-a.test'),
  ('9d000000-0000-4000-8000-000000000001', 'admin@storage-b.test'),
  ('9d000000-0000-4000-8000-000000000002', 'hod@storage-b.test'),
  ('9d000000-0000-4000-8000-000000000003', 'faculty@storage-b.test');

create temp table storage_tokens (
  token_name text primary key,
  claims jsonb not null
) on commit drop;

insert into storage_tokens (token_name, claims) values
  ('admin_a',
   '{"sub":"9c000000-0000-4000-8000-000000000001","app_metadata":{"institution_id":"99999999-9999-4999-8999-999999999999","role":"central_admin"}}'::jsonb),
  ('hod_a',
   '{"sub":"9c000000-0000-4000-8000-000000000002","app_metadata":{"institution_id":"99999999-9999-4999-8999-999999999999","role":"hod","department_id":"9a000000-0000-4000-8000-000000000001"}}'::jsonb),
  ('faculty_a',
   '{"sub":"9c000000-0000-4000-8000-000000000003","app_metadata":{"institution_id":"99999999-9999-4999-8999-999999999999","role":"faculty","department_id":"9a000000-0000-4000-8000-000000000001"}}'::jsonb),
  ('admin_b',
   '{"sub":"9d000000-0000-4000-8000-000000000001","app_metadata":{"institution_id":"9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a","role":"central_admin"}}'::jsonb),
  ('hod_b',
   '{"sub":"9d000000-0000-4000-8000-000000000002","app_metadata":{"institution_id":"9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a","role":"hod","department_id":"9b000000-0000-4000-8000-000000000001"}}'::jsonb),
  ('faculty_b',
   '{"sub":"9d000000-0000-4000-8000-000000000003","app_metadata":{"institution_id":"9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a","role":"faculty","department_id":"9b000000-0000-4000-8000-000000000001"}}'::jsonb);

insert into public.staff_records (
  id, institution_id, department_id, user_id, staff_number, full_name, email,
  current_rank, appointment_start_date
) values
  ('9a200000-0000-4000-8000-000000000001', '99999999-9999-4999-8999-999999999999',
   '9a000000-0000-4000-8000-000000000001', '9c000000-0000-4000-8000-000000000003',
   'STOR-A-CS-001', 'Synthetic Storage Faculty CS', 'faculty@storage-a.test',
   'Lecturer', '2020-01-01'),
  ('9a200000-0000-4000-8000-000000000002', '99999999-9999-4999-8999-999999999999',
   '9a000000-0000-4000-8000-000000000002', '9c000000-0000-4000-8000-000000000004',
   'STOR-A-MTH-001', 'Synthetic Storage Faculty Math', 'math@storage-a.test',
   'Lecturer', '2020-01-01'),
  ('9b200000-0000-4000-8000-000000000001', '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a',
   '9b000000-0000-4000-8000-000000000001', '9d000000-0000-4000-8000-000000000003',
   'STOR-B-CS-001', 'Synthetic Storage Faculty B', 'faculty@storage-b.test',
   'Lecturer', '2020-01-01');

insert into public.policy_versions (
  id, institution_id, version, effective_date, rank_transition, document,
  checksum, created_by
) values
  ('9a500000-0000-4000-8000-000000000001', '99999999-9999-4999-8999-999999999999',
   'storage-a-v1', '2026-01-01', 'lecturer_to_senior_lecturer',
   '{"policyVersion":"storage-a-v1","effectiveDate":"2026-01-01","criteria":[]}'::jsonb,
   repeat('0', 64), '9c000000-0000-4000-8000-000000000001'),
  ('9b500000-0000-4000-8000-000000000001', '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a',
   'storage-b-v1', '2026-01-01', 'lecturer_to_senior_lecturer',
   '{"policyVersion":"storage-b-v1","effectiveDate":"2026-01-01","criteria":[]}'::jsonb,
   repeat('0', 64), '9d000000-0000-4000-8000-000000000001');

insert into public.promotion_applications (
  id, institution_id, reference, staff_id, policy_version_id
) values
  ('9a600000-0000-4000-8000-000000000001', '99999999-9999-4999-8999-999999999999',
   'STOR-APP-A-CS-0001', '9a200000-0000-4000-8000-000000000001',
   '9a500000-0000-4000-8000-000000000001'),
  ('9a600000-0000-4000-8000-000000000002', '99999999-9999-4999-8999-999999999999',
   'STOR-APP-A-MTH-0001', '9a200000-0000-4000-8000-000000000002',
   '9a500000-0000-4000-8000-000000000001'),
  ('9b600000-0000-4000-8000-000000000001', '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a',
   'STOR-APP-B-CS-0001', '9b200000-0000-4000-8000-000000000001',
   '9b500000-0000-4000-8000-000000000001');

insert into public.documents (
  id, institution_id, application_id, uploaded_by, object_path,
  original_filename, mime_type, size_bytes, content_sha256
) values
  ('9a700000-0000-4000-8000-000000000001', '99999999-9999-4999-8999-999999999999',
   '9a600000-0000-4000-8000-000000000001', '9c000000-0000-4000-8000-000000000003',
   '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/9a700000-0000-4000-8000-000000000001.pdf',
   'storage-a-cs.pdf', 'application/pdf', 1024, repeat('a', 64)),
  ('9a700000-0000-4000-8000-000000000002', '99999999-9999-4999-8999-999999999999',
   '9a600000-0000-4000-8000-000000000002', '9c000000-0000-4000-8000-000000000004',
   '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000002/9a700000-0000-4000-8000-000000000002.pdf',
   'storage-a-math.pdf', 'application/pdf', 1024, repeat('b', 64)),
  ('9a700000-0000-4000-8000-000000000003', '99999999-9999-4999-8999-999999999999',
   '9a600000-0000-4000-8000-000000000001', '9c000000-0000-4000-8000-000000000003',
   '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/9a700000-0000-4000-8000-000000000003.pdf',
   'storage-a-upload-target.pdf', 'application/pdf', 2048, repeat('c', 64)),
  ('9b700000-0000-4000-8000-000000000001', '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a',
   '9b600000-0000-4000-8000-000000000001', '9d000000-0000-4000-8000-000000000003',
   '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a/9b600000-0000-4000-8000-000000000001/9b700000-0000-4000-8000-000000000001.pdf',
   'storage-b.pdf', 'application/pdf', 1024, repeat('d', 64));

-- Existing objects for the read-visibility fixtures. The upload target document
-- has no object yet; it is used by the successful INSERT policy probe.
insert into storage.objects (bucket_id, name) values
  ('documents',
   '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/9a700000-0000-4000-8000-000000000001.pdf'),
  ('documents',
   '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000002/9a700000-0000-4000-8000-000000000002.pdf'),
  ('documents',
   '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a/9b600000-0000-4000-8000-000000000001/9b700000-0000-4000-8000-000000000001.pdf');

-- ---------------------------------------------------------------------------
-- 3. Read visibility: own, department, institution and tenant boundary
-- ---------------------------------------------------------------------------
select is(
  public.test_storage_count_as(
    (select claims from storage_tokens where token_name = 'faculty_a'),
    'select count(*) from storage.objects'
  ),
  '1',
  'Faculty A reads only their own uploaded storage object'
);

select is(
  public.test_storage_count_as(
    (select claims from storage_tokens where token_name = 'hod_a'),
    'select count(*) from storage.objects'
  ),
  '1',
  'HoD A reads only the storage object in their own department'
);

select is(
  public.test_storage_count_as(
    (select claims from storage_tokens where token_name = 'admin_a'),
    'select count(*) from storage.objects'
  ),
  '2',
  'Central Admin A reads both tenant A storage objects, including the other department'
);

select is(
  (
    select format(
      '%s:%s:%s',
      public.test_storage_count_as(
        (select claims from storage_tokens where token_name = 'admin_a'),
        $sql$select count(*) from storage.objects where name = '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a/9b600000-0000-4000-8000-000000000001/9b700000-0000-4000-8000-000000000001.pdf'$sql$
      ),
      public.test_storage_count_as(
        (select claims from storage_tokens where token_name = 'hod_a'),
        $sql$select count(*) from storage.objects where name = '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a/9b600000-0000-4000-8000-000000000001/9b700000-0000-4000-8000-000000000001.pdf'$sql$
      ),
      public.test_storage_count_as(
        (select claims from storage_tokens where token_name = 'faculty_a'),
        $sql$select count(*) from storage.objects where name = '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a/9b600000-0000-4000-8000-000000000001/9b700000-0000-4000-8000-000000000001.pdf'$sql$
      )
    )
  ),
  '0:0:0',
  'every tenant A role reads zero rows for a tenant B storage path'
);

select is(
  public.test_storage_count_as(
    (select claims from storage_tokens where token_name = 'faculty_b'),
    $sql$select count(*) from storage.objects where name like '99999999-9999-4999-8999-999999999999/%'$sql$
  ),
  '0',
  'Faculty B reads zero tenant A storage rows'
);

select is(
  public.test_storage_count_as(
    (select claims from storage_tokens where token_name = 'hod_b'),
    $sql$select count(*) from storage.objects where name like '99999999-9999-4999-8999-999999999999/%'$sql$
  ),
  '0',
  'HoD B reads zero tenant A storage rows'
);

select is(
  public.test_storage_count_as(
    (select claims from storage_tokens where token_name = 'admin_b'),
    $sql$select count(*) from storage.objects where name like '99999999-9999-4999-8999-999999999999/%'$sql$
  ),
  '0',
  'Central Admin B reads zero tenant A storage rows'
);

select is(
  (
    select format(
      '%s:%s:%s',
      public.test_storage_count_as(
        (select claims from storage_tokens where token_name = 'admin_b'),
        'select count(*) from storage.objects'
      ),
      public.test_storage_count_as(
        (select claims from storage_tokens where token_name = 'hod_b'),
        'select count(*) from storage.objects'
      ),
      public.test_storage_count_as(
        (select claims from storage_tokens where token_name = 'faculty_b'),
        'select count(*) from storage.objects'
      )
    )
  ),
  '1:1:1',
  'all tenant B roles still read their own tenant B storage object'
);

-- ---------------------------------------------------------------------------
-- 4. Upload policy: exact server-derived path of caller-owned document only
-- ---------------------------------------------------------------------------
select is(
  public.test_storage_dml_as(
    (select claims from storage_tokens where token_name = 'faculty_a'),
    $sql$insert into storage.objects (bucket_id, name)
         values ('documents', '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/9a700000-0000-4000-8000-000000000003.pdf')$sql$
  ),
  'rows:1',
  'Faculty A can upload to the exact server-derived path of their own documents row'
);

select is(
  (
    select count(*)::int
    from storage.objects
    where bucket_id = 'documents'
      and name = '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/9a700000-0000-4000-8000-000000000003.pdf'
  ),
  1,
  'the successful upload row persists in bucket documents'
);

select is(
  public.test_storage_dml_as(
    (select claims from storage_tokens where token_name = 'admin_a'),
    $sql$insert into storage.objects (bucket_id, name)
         values ('documents', '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a/9b600000-0000-4000-8000-000000000001/fake-upload.pdf')$sql$
  ),
  'err:42501',
  'a tenant A upload path naming tenant B is rejected by the storage INSERT policy'
);

select is(
  public.test_storage_dml_as(
    (select claims from storage_tokens where token_name = 'admin_a'),
    $sql$insert into storage.objects (bucket_id, name)
         values ('documents', '99999999-9999-4999-8999-999999999999/arbitrary-path/no-documents-row.pdf')$sql$
  ),
  'err:42501',
  'an own-prefix path with no matching documents row is rejected by the storage INSERT policy'
);

select is(
  public.test_storage_dml_as(
    (select claims from storage_tokens where token_name = 'admin_a'),
    $sql$insert into storage.objects (bucket_id, name)
         values ('documents', '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/9a700000-0000-4000-8000-000000000001.pdf')$sql$
  ),
  'err:42501',
  'Central Admin A cannot upload to a path whose documents row was uploaded by someone else'
);

select is(
  public.test_storage_dml_as(
    (select claims from storage_tokens where token_name = 'hod_a'),
    $sql$insert into storage.objects (bucket_id, name)
         values ('documents', '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/9a700000-0000-4000-8000-000000000001.pdf')$sql$
  ),
  'err:42501',
  'HoD A cannot upload to a path whose documents row was uploaded by someone else'
);

-- ---------------------------------------------------------------------------
-- 5. No UPDATE or DELETE policy: overwrite and delete affect zero rows
-- ---------------------------------------------------------------------------
-- UPDATE is refused by the absent policy (authenticated holds the privilege).
-- DELETE is refused one layer earlier: the storage service withholds the
-- privilege on storage.objects from authenticated, so the attempt raises 42501
-- instead of matching zero rows. Both outcomes prove a user role cannot remove
-- evidence; which one applies is a property of the platform's grants, not of
-- this repository's policies, so the assertion accepts either.
select is(
  (
    select format(
      '%s:%s',
      public.test_storage_dml_as(
        (select claims from storage_tokens where token_name = 'admin_a'),
        $sql$update storage.objects
            set name = '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/overwritten.pdf'
            where name = '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/9a700000-0000-4000-8000-000000000001.pdf'$sql$
      ),
      public.test_storage_dml_as(
        (select claims from storage_tokens where token_name = 'faculty_a'),
        $sql$update storage.objects
            set name = '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/overwritten.pdf'
            where name = '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/9a700000-0000-4000-8000-000000000001.pdf'$sql$
      )
    )
  ),
  'rows:0:rows:0',
  'authenticated UPDATE attempts by Central Admin or Faculty affect zero storage objects'
);

select ok(
  (
    select format(
      '%s:%s',
      public.test_storage_dml_as(
        (select claims from storage_tokens where token_name = 'admin_a'),
        $sql$delete from storage.objects
            where name = '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/9a700000-0000-4000-8000-000000000001.pdf'$sql$
      ),
      public.test_storage_dml_as(
        (select claims from storage_tokens where token_name = 'faculty_a'),
        $sql$delete from storage.objects
            where name = '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/9a700000-0000-4000-8000-000000000001.pdf'$sql$
      )
    )
  ) in ('rows:0:rows:0', 'err:42501:err:42501'),
  'authenticated DELETE attempts by Central Admin or Faculty remove zero storage objects'
);

select is(
  (
    select count(*)::int
    from storage.objects
    where bucket_id = 'documents'
      and name = '99999999-9999-4999-8999-999999999999/9a600000-0000-4000-8000-000000000001/9a700000-0000-4000-8000-000000000001.pdf'
  ),
  1,
  'the original storage object remains unchanged after overwrite and delete attempts'
);

select * from finish();
rollback;
