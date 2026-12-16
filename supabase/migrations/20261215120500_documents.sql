-- =============================================================================
-- 20261215120500_documents.sql
--
-- Purpose
--   Evidence documents attached to promotion applications, their private
--   storage bucket, storage object policies and the two SECURITY DEFINER
--   write functions (create_document, soft_delete_document).
--
-- Contracts
--   docs/permissions-matrix.md  "documents" rows, cross-cutting rules 6 and 8
--   docs/mvp-acceptance-criteria.md  step 2 (path shape, foreign path
--   rejected, document.uploaded) and step 4 (signed URL scoped to the tenant)
--   docs/ai-extraction-contract.md  "Security" (documents live in a private
--   bucket; 5-minute signed URLs issued after the table policy allows read)
--
-- Design notes
--   1. `object_path` is always server-derived as
--      {institution_id}/{application_id}/{document_id}.{ext} with ext one of
--      pdf, png, jpg. create_document() generates the document id and the path;
--      no caller supplies either. The client uploads bytes to the returned
--      path afterwards. A path naming another institution therefore has no
--      matching documents row, and the storage INSERT policy rejects it.
--   2. Allowed types are PDF, PNG and JPEG only; size is 1 byte to 20 MB
--      (20,971,520 bytes). The bucket repeats the same limits so storage
--      refuses an oversized or wrong-type upload before the table is touched.
--   3. Soft delete sets deleted_at and retains the object. Only the uploader
--      may delete, only for Faculty and HoD roles (never Central Admin), and
--      only while the application is draft or returned. Audited as
--      document.soft_deleted. There is no DELETE grant and no storage DELETE
--      policy.
--   4. Reads flow through RLS only. The documents SELECT policy inherits the
--      promotion_applications policy (and through it staff_records): own for
--      Faculty, department for HoD, institution for Central Admin. The storage
--      SELECT policy mirrors it by matching object_path to a visible documents
--      row and the first path segment to the caller's institution claim.
--      Signed URLs are issued by the backend with a 5-minute expiry (300 s)
--      only after that check; the storage API is never granted a policy that
--      lets a browser bypass the documents row.
--   5. The bucket id is `documents`, private (public = false).
--
-- Rollback (not auto-executed; destructive, back up first)
--   begin;
--   drop policy if exists storage_documents_read on storage.objects;
--   drop policy if exists storage_documents_insert on storage.objects;
--   drop function if exists public.soft_delete_document(uuid);
--   drop function if exists public.create_document(uuid, text, text, bigint, text);
--   drop table if exists public.documents;
--   delete from storage.buckets where id = 'documents';
--   commit;
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- documents
-- ---------------------------------------------------------------------------
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id) on delete restrict,
  application_id uuid not null,
  uploaded_by uuid not null references auth.users (id) on delete restrict,
  object_path text not null,
  original_filename text not null,
  mime_type text not null,
  size_bytes bigint not null,
  content_sha256 char(64) not null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint documents_id_institution_unique unique (id, institution_id),
  constraint documents_object_path_unique unique (object_path),
  constraint documents_application_fk foreign key (application_id, institution_id)
    references public.promotion_applications (id, institution_id) on delete restrict,
  constraint documents_mime_type_check
    check (mime_type in ('application/pdf', 'image/png', 'image/jpeg')),
  constraint documents_size_bytes_check
    check (size_bytes > 0 and size_bytes <= 20971520),
  constraint documents_original_filename_not_blank
    check (length(btrim(original_filename)) > 0),
  constraint documents_object_path_not_blank
    check (length(btrim(object_path)) > 0),
  constraint documents_object_path_own_institution
    check (object_path like institution_id::text || '/%'),
  constraint documents_content_sha256_hex
    check (content_sha256 ~ '^[0-9a-f]{64}$')
);

create index documents_institution_idx on public.documents (institution_id);
create index documents_application_idx
  on public.documents (institution_id, application_id) where deleted_at is null;
create index documents_uploaded_by_idx on public.documents (uploaded_by);

create trigger documents_set_updated_at
  before update on public.documents
  for each row
  execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.documents enable row level security;
alter table public.documents force row level security;

revoke all on public.documents from public, anon, authenticated;
grant select on public.documents to authenticated;

-- Scope inherits from promotion_applications (own for Faculty, department for
-- HoD, institution for Central Admin), itself scoped via staff_records.
create policy documents_read
  on public.documents
  for select
  to authenticated
  using (
    institution_id = public.current_institution_id()
    and exists (
      select 1
      from public.promotion_applications a
      where a.id = documents.application_id
        and a.institution_id = documents.institution_id
    )
  );

-- ---------------------------------------------------------------------------
-- create_document
--
-- Caller: Faculty (own staff record), HoD (own department), Central Admin (own
-- institution). Inserts the row and returns it; the caller uploads the bytes
-- to the returned object_path. Audited as document.uploaded.
-- ---------------------------------------------------------------------------
create or replace function public.create_document(
  p_application_id uuid,
  p_original_filename text,
  p_mime_type text,
  p_size_bytes bigint,
  p_content_sha256 text
)
returns public.documents
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_filename text := btrim(coalesce(p_original_filename, ''));
  v_sha256 text := lower(btrim(coalesce(p_content_sha256, '')));
  v_application public.promotion_applications%rowtype;
  v_staff public.staff_records%rowtype;
  v_document_id uuid := gen_random_uuid();
  v_ext text;
  v_path text;
  v_row public.documents%rowtype;
begin
  if v_role is null or v_role not in ('faculty', 'hod', 'central_admin') then
    raise exception 'caller has no recognised role' using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  if public.current_user_id() is null then
    raise exception 'caller has no authenticated subject' using errcode = '42501';
  end if;

  if length(v_filename) = 0 or length(v_filename) > 255 then
    raise exception 'original filename must be between 1 and 255 characters'
      using errcode = '22023';
  end if;

  if p_mime_type is null or p_mime_type not in ('application/pdf', 'image/png', 'image/jpeg') then
    raise exception 'unsupported MIME type %', coalesce(p_mime_type, '(null)')
      using errcode = '22023';
  end if;

  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 20971520 then
    raise exception 'file size must be between 1 byte and 20 MB'
      using errcode = '22023';
  end if;

  if v_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'content sha256 must be 64 hex characters'
      using errcode = '22023';
  end if;

  select * into v_application
  from public.promotion_applications
  where id = p_application_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'application % not found in caller institution', p_application_id
      using errcode = '42501';
  end if;

  select * into v_staff
  from public.staff_records
  where id = v_application.staff_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'staff record for application % not found', p_application_id
      using errcode = '42501';
  end if;

  if v_role = 'faculty' and v_staff.user_id is distinct from public.current_user_id() then
    raise exception 'a faculty member may attach documents only to their own application'
      using errcode = '42501';
  end if;

  if v_role = 'hod'
     and v_staff.department_id is distinct from public.current_department_id() then
    raise exception 'a head of department may attach documents only to applications in their own department'
      using errcode = '42501';
  end if;

  v_ext := case p_mime_type
    when 'application/pdf' then 'pdf'
    when 'image/png' then 'png'
    else 'jpg'
  end;

  v_path := v_institution_id::text || '/' || v_application.id::text || '/'
            || v_document_id::text || '.' || v_ext;

  insert into public.documents (
    id, institution_id, application_id, uploaded_by, object_path,
    original_filename, mime_type, size_bytes, content_sha256
  ) values (
    v_document_id, v_institution_id, v_application.id, public.current_user_id(), v_path,
    v_filename, p_mime_type, p_size_bytes, v_sha256
  )
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'document.uploaded',
    'document',
    v_row.id,
    jsonb_build_object(
      'document_id', v_row.id,
      'application_id', v_row.application_id,
      'object_path', v_row.object_path,
      'filename', v_row.original_filename,
      'mime', v_row.mime_type,
      'bytes', v_row.size_bytes,
      'content_sha256', v_row.content_sha256
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- soft_delete_document
--
-- Caller: the uploader only, and only Faculty or HoD (Central Admin cannot
-- delete evidence). The application must be draft or returned. Sets
-- deleted_at; the stored object is retained. Repeat calls are a no-op with no
-- duplicate audit event. Audited as document.soft_deleted.
-- ---------------------------------------------------------------------------
create or replace function public.soft_delete_document(p_document_id uuid)
returns public.documents
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_doc public.documents%rowtype;
  v_app public.promotion_applications%rowtype;
  v_row public.documents%rowtype;
begin
  if v_role is null or v_role not in ('faculty', 'hod') then
    raise exception 'only the uploader with a faculty or hod role may soft-delete a document'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  if p_document_id is null then
    raise exception 'p_document_id is required' using errcode = '22023';
  end if;

  select * into v_doc
  from public.documents
  where id = p_document_id
    and institution_id = v_institution_id
  for update;

  if not found then
    raise exception 'document % not found in caller institution', p_document_id
      using errcode = '42501';
  end if;

  if v_doc.uploaded_by is distinct from public.current_user_id() then
    raise exception 'only the uploader may soft-delete a document'
      using errcode = '42501';
  end if;

  select * into v_app
  from public.promotion_applications
  where id = v_doc.application_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'application % for document % not found', v_doc.application_id, p_document_id
      using errcode = '42501';
  end if;

  if v_app.status not in ('draft', 'returned') then
    raise exception 'document % cannot be soft-deleted while application status is %',
      p_document_id, v_app.status
      using errcode = '55000';
  end if;

  if v_doc.deleted_at is not null then
    return v_doc;
  end if;

  update public.documents
  set deleted_at = now()
  where id = v_doc.id
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'document.soft_deleted',
    'document',
    v_row.id,
    jsonb_build_object(
      'document_id', v_row.id,
      'application_id', v_row.application_id,
      'object_path', v_row.object_path,
      'filename', v_row.original_filename,
      'deleted_at', v_row.deleted_at
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Private storage bucket and object policies
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'documents',
  'documents',
  false,
  20971520,
  array['application/pdf', 'image/png', 'image/jpeg']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Read: only objects whose path names the caller's institution (first folder)
-- and that have a visible documents row. The subquery is bounded by the
-- documents SELECT policy (own / department / institution scope).
create policy storage_documents_read
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = public.current_institution_id()::text
    and exists (
      select 1
      from public.documents d
      where d.object_path = storage.objects.name
        and d.institution_id = public.current_institution_id()
    )
  );

-- Upload: only to the exact path of a visible, non-deleted documents row the
-- caller created via create_document(). A path naming another institution
-- matches no row. No UPDATE or DELETE policy exists: objects are never
-- overwritten or removed by a user role.
create policy storage_documents_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = public.current_institution_id()::text
    and exists (
      select 1
      from public.documents d
      where d.object_path = storage.objects.name
        and d.institution_id = public.current_institution_id()
        and d.uploaded_by = public.current_user_id()
        and d.deleted_at is null
    )
  );

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke all on function public.create_document(uuid, text, text, bigint, text)
  from public, anon;
grant execute on function public.create_document(uuid, text, text, bigint, text)
  to authenticated;

revoke all on function public.soft_delete_document(uuid) from public, anon;
grant execute on function public.soft_delete_document(uuid) to authenticated;

commit;
