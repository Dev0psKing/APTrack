-- =============================================================================
-- 20261215120600_extractions.sql
--
-- Purpose
--   AI extraction staging: `document_extractions` (advisory model output),
--   `document_extraction_cache` (worker-only content-addressed cache), and the
--   two SECURITY DEFINER functions through which a human verifies an
--   extraction and promotes verified values into the canonical staff record.
--
-- Contracts
--   docs/ai-extraction-contract.md  staging DDL, fields structure, verification
--   action and validation limits, error contract, caching, security table
--   docs/permissions-matrix.md  document_extractions rows, "Explicit denials"
--   docs/mvp-acceptance-criteria.md  steps 3 to 6 (queue, mismatch overlay,
--   override reason in audit, approval evidence gate)
--   docs/architecture-decisions.md  ADR-003 (audit action vocabulary)
--   AGENTS.md invariants 1 and 2: AI never writes canonical records; value is
--   never mutated, a human decision is additive in humanOverride.
--
-- Design notes
--   1. document_extractions has SELECT only for authenticated (Central Admin
--      policy). INSERT, UPDATE and DELETE remain with service_role only.
--   2. A BEFORE INSERT OR UPDATE trigger validates `fields` against the closed
--      field vocabulary and the stored shape accepted by
--      src/lib/extraction/schema.ts: strict keys, value types, confidence in
--      [0, 1], 1-based sourcePage, normalised bbox within the page, no
--      duplicate fieldName, optional humanOverride of the scalar type.
--   3. The update guard freezes identity columns. A processing row may move to
--      processing/flagged/unreadable without setting verified_by/verified_at.
--      Once flagged or unreadable, only verification updates are allowed:
--      only validationStatus and humanOverride may change per field, an
--      existing humanOverride cannot be removed, verified_by/verified_at must
--      be set, and the row may only end flagged or verified. A verified row
--      cannot be updated at all. Inserts may not start verified.
--   4. verify_document_extraction mirrors the contract step by step. Inputs
--      are validated before any mutation (invalid input raises 22023); a row
--      outside the caller's institution, a processing row and an already
--      verified row all return false with no mutation and no audit event.
--      `value` is preserved; overrides are written to `humanOverride`. Row
--      status becomes `verified` when no field remains mismatch or unreadable,
--      otherwise it stays/becomes `flagged`. One audit event is appended:
--      extraction.verified when overrides is empty, extraction.overridden
--      otherwise, carrying the top-level reason and every override with its
--      trimmed reason.
--   5. promote_extraction_to_staff is Central Admin only and requires
--      status = 'verified'. For each requested field it prefers humanOverride
--      when the key is present, otherwise value; a null effective value is
--      refused. Mapped fields: staff.full_name -> full_name, staff.staff_id ->
--      staff_number, appointment.rank -> current_rank, appointment.start_date
--      -> appointment_start_date, and the qualification trio
--      (qualification.award, qualification.institution, qualification.year)
--      -> a verified staff_qualifications row (all three must be requested
--      together). staff.date_of_birth, certificate.* and publication.* have no
--      canonical target in the schema and are refused as unmappable. The
--      function appends one staff_record.updated audit event.
--   6. document_extraction_cache has RLS enabled and no policies: only
--      service_role, which bypasses RLS, can read or write it. The cache key
--      includes institution_id so entries are never shared across tenants.
--
-- Rollback (not auto-executed; destructive, back up first)
--   begin;
--   drop table if exists public.document_extractions;
--   drop table if exists public.document_extraction_cache;
--   drop function if exists public.promote_extraction_to_staff(uuid, text[]);
--   drop function if exists public.verify_document_extraction(uuid, jsonb, text);
--   drop function if exists public.document_extractions_validate_shape();
--   drop function if exists public.document_extractions_guard_insert();
--   drop function if exists public.document_extractions_guard_update();
--   drop function if exists public.document_extractions_block_delete();
--   commit;
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- document_extractions (docs/ai-extraction-contract.md, "Staging table")
-- ---------------------------------------------------------------------------
create table public.document_extractions (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id) on delete restrict,
  document_id uuid not null,
  model text not null,
  prompt_version text not null,
  extracted_at timestamptz not null default now(),
  status text not null default 'processing'
    constraint document_extractions_status_check
    check (status in ('processing', 'verified', 'flagged', 'unreadable')),
  fields jsonb not null default '[]'::jsonb
    constraint document_extractions_fields_is_array
    check (jsonb_typeof(fields) = 'array'),
  verified_by uuid references auth.users (id) on delete restrict,
  verified_at timestamptz,
  constraint document_extractions_id_institution_unique unique (id, institution_id),
  constraint document_extractions_verified_pair
    check ((verified_by is null) = (verified_at is null)),
  constraint document_extractions_verified_requires_actor
    check (status <> 'verified' or verified_by is not null),
  constraint document_extractions_model_not_blank
    check (length(btrim(model)) > 0),
  constraint document_extractions_prompt_version_not_blank
    check (length(btrim(prompt_version)) > 0),
  constraint document_extractions_document_fk foreign key (document_id, institution_id)
    references public.documents (id, institution_id) on delete restrict
);

create index document_extractions_queue_idx
  on public.document_extractions (institution_id, status, extracted_at desc);

create index document_extractions_document_idx
  on public.document_extractions (document_id);

-- ---------------------------------------------------------------------------
-- Field-shape validation trigger
--
-- Runs for every INSERT and UPDATE, whatever the role (worker included). A
-- malformed model response is rejected before it can reach the verification
-- UI or be promoted.
-- ---------------------------------------------------------------------------
create or replace function public.document_extractions_validate_shape()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_expected_names text[] := array[
    'staff.full_name',
    'staff.staff_id',
    'staff.date_of_birth',
    'appointment.rank',
    'appointment.start_date',
    'qualification.award',
    'qualification.institution',
    'qualification.year',
    'certificate.issue_date',
    'certificate.serial',
    'publication.title',
    'publication.venue',
    'publication.year'
  ];
  v_coords text[] := array['x', 'y', 'w', 'h'];
  v_count integer;
  v_i integer;
  v_key text;
  v_key_count integer;
  v_coord text;
  v_field jsonb;
  v_bbox jsonb;
  v_name text;
  v_status text;
  v_seen text[] := array[]::text[];
  v_numeric numeric;
begin
  if new.fields is null or jsonb_typeof(new.fields) <> 'array' then
    raise exception 'document_extractions.fields must be a JSON array'
      using errcode = '22023';
  end if;

  v_count := jsonb_array_length(new.fields);

  for v_i in 0 .. v_count - 1 loop
    v_field := new.fields -> v_i;

    if jsonb_typeof(v_field) <> 'object' then
      raise exception 'each extraction field must be a JSON object'
        using errcode = '22023';
    end if;

    for v_key in select jsonb_object_keys(v_field) loop
      if v_key not in (
        'fieldName', 'value', 'confidence', 'validationStatus',
        'sourcePage', 'sourceBbox', 'humanOverride'
      ) then
        raise exception 'unexpected key % in extraction field', v_key
          using errcode = '22023';
      end if;
    end loop;

    if not (
      v_field ? 'fieldName'
      and v_field ? 'value'
      and v_field ? 'confidence'
      and v_field ? 'validationStatus'
      and v_field ? 'sourcePage'
      and v_field ? 'sourceBbox'
    ) then
      raise exception 'extraction field is missing a required key'
        using errcode = '22023';
    end if;

    if jsonb_typeof(v_field -> 'fieldName') <> 'string' then
      raise exception 'extraction fieldName must be a string'
        using errcode = '22023';
    end if;

    v_name := v_field ->> 'fieldName';

    if not (v_name = any(v_expected_names)) then
      raise exception 'unknown extraction fieldName: %', coalesce(v_name, '(null)')
        using errcode = '22023';
    end if;

    if v_name = any(v_seen) then
      raise exception 'duplicate extraction fieldName: %', v_name
        using errcode = '22023';
    end if;
    v_seen := array_append(v_seen, v_name);

    if jsonb_typeof(v_field -> 'value') not in ('string', 'number', 'null') then
      raise exception 'field % value must be a string, number or null', v_name
        using errcode = '22023';
    end if;

    if jsonb_typeof(v_field -> 'confidence') <> 'number' then
      raise exception 'field % confidence must be a number', v_name
        using errcode = '22023';
    end if;

    v_numeric := (v_field ->> 'confidence')::numeric;
    if v_numeric < 0 or v_numeric > 1 then
      raise exception 'field % confidence must be between 0 and 1', v_name
        using errcode = '22023';
    end if;

    if jsonb_typeof(v_field -> 'validationStatus') <> 'string' then
      raise exception 'field % validationStatus must be a string', v_name
        using errcode = '22023';
    end if;

    v_status := v_field ->> 'validationStatus';
    if v_status not in ('valid', 'low_confidence', 'unreadable', 'mismatch') then
      raise exception 'field % has unknown validationStatus: %', v_name, v_status
        using errcode = '22023';
    end if;

    if jsonb_typeof(v_field -> 'sourcePage') <> 'number' then
      raise exception 'field % sourcePage must be a number', v_name
        using errcode = '22023';
    end if;

    v_numeric := (v_field ->> 'sourcePage')::numeric;
    if v_numeric < 1 or v_numeric <> trunc(v_numeric) then
      raise exception 'field % sourcePage must be a whole number of at least 1', v_name
        using errcode = '22023';
    end if;

    if jsonb_typeof(v_field -> 'sourceBbox') <> 'object' then
      raise exception 'field % sourceBbox must be a JSON object', v_name
        using errcode = '22023';
    end if;

    v_bbox := v_field -> 'sourceBbox';

    select count(*) into v_key_count from jsonb_object_keys(v_bbox);

    if v_key_count <> 4
       or not (v_bbox ? 'x' and v_bbox ? 'y' and v_bbox ? 'w' and v_bbox ? 'h') then
      raise exception 'field % sourceBbox must contain exactly x, y, w and h', v_name
        using errcode = '22023';
    end if;

    foreach v_coord in array v_coords loop
      if jsonb_typeof(v_bbox -> v_coord) <> 'number' then
        raise exception 'field % sourceBbox.% must be a number', v_name, v_coord
          using errcode = '22023';
      end if;

      v_numeric := (v_bbox ->> v_coord)::numeric;
      if v_numeric < 0 or v_numeric > 1 then
        raise exception 'field % sourceBbox.% must be normalised to 0..1', v_name, v_coord
          using errcode = '22023';
      end if;
    end loop;

    if ((v_bbox ->> 'x')::numeric + (v_bbox ->> 'w')::numeric) > 1.000000001
       or ((v_bbox ->> 'y')::numeric + (v_bbox ->> 'h')::numeric) > 1.000000001 then
      raise exception 'field % sourceBbox exceeds the page bounds', v_name
        using errcode = '22023';
    end if;

    if v_field ? 'humanOverride'
       and jsonb_typeof(v_field -> 'humanOverride') not in ('string', 'number', 'null') then
      raise exception 'field % humanOverride must be a string, number or null', v_name
        using errcode = '22023';
    end if;
  end loop;

  return new;
end;
$function$;

create trigger document_extractions_fields_shape
  before insert or update on public.document_extractions
  for each row
  execute function public.document_extractions_validate_shape();

-- ---------------------------------------------------------------------------
-- Insert guard: verified_by / verified_at are set only by the verification
-- function, so a newly inserted row is never born verified.
-- ---------------------------------------------------------------------------
create or replace function public.document_extractions_guard_insert()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.status = 'verified' or new.verified_by is not null or new.verified_at is not null then
    raise exception 'a new extraction must be unverified; verification runs through verify_document_extraction()'
      using errcode = '55000';
  end if;

  return new;
end;
$function$;

create trigger document_extractions_guard_insert
  before insert on public.document_extractions
  for each row
  execute function public.document_extractions_guard_insert();

-- ---------------------------------------------------------------------------
-- Update guard
-- ---------------------------------------------------------------------------
create or replace function public.document_extractions_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_old_count integer := jsonb_array_length(old.fields);
  v_new_count integer := jsonb_array_length(new.fields);
  v_i integer;
  v_old_field jsonb;
  v_new_field jsonb;
begin
  if new.id is distinct from old.id
     or new.institution_id is distinct from old.institution_id
     or new.document_id is distinct from old.document_id
     or new.model is distinct from old.model
     or new.prompt_version is distinct from old.prompt_version
     or new.extracted_at is distinct from old.extracted_at then
    raise exception 'document_extraction identity columns are immutable'
      using errcode = '55000';
  end if;

  if old.status = 'verified' then
    raise exception 'verified extraction rows cannot be updated'
      using errcode = '55000';
  end if;

  if old.status = 'processing' then
    if new.verified_by is not null or new.verified_at is not null then
      raise exception 'verified_by and verified_at are set only by verify_document_extraction()'
        using errcode = '55000';
    end if;

    if new.status not in ('processing', 'flagged', 'unreadable') then
      raise exception 'a processing extraction cannot move to status %', new.status
        using errcode = '55000';
    end if;

    return new;
  end if;

  if old.status not in ('flagged', 'unreadable') then
    raise exception 'extraction status % cannot be updated', old.status
      using errcode = '55000';
  end if;

  if new.status not in ('flagged', 'verified') then
    raise exception 'verification cannot move extraction status % to %', old.status, new.status
      using errcode = '55000';
  end if;

  if new.verified_by is null or new.verified_at is null then
    raise exception 'verification must set verified_by and verified_at'
      using errcode = '55000';
  end if;

  if v_new_count <> v_old_count then
    raise exception 'verification cannot add or remove extraction fields'
      using errcode = '55000';
  end if;

  for v_i in 0 .. v_old_count - 1 loop
    v_old_field := old.fields -> v_i;
    v_new_field := new.fields -> v_i;

    if (v_old_field - 'humanOverride' - 'validationStatus')
       is distinct from (v_new_field - 'humanOverride' - 'validationStatus') then
      raise exception 'verification may change only validationStatus and humanOverride'
        using errcode = '55000';
    end if;

    if (v_old_field ? 'humanOverride') and not (v_new_field ? 'humanOverride') then
      raise exception 'verification cannot remove an existing humanOverride'
        using errcode = '55000';
    end if;
  end loop;

  return new;
end;
$function$;

create trigger document_extractions_guard_update
  before update on public.document_extractions
  for each row
  execute function public.document_extractions_guard_update();

-- ---------------------------------------------------------------------------
-- Retention: extractions are retained for audit and the verification trail.
-- ---------------------------------------------------------------------------
create or replace function public.document_extractions_block_delete()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'document_extractions rows are retained and cannot be deleted'
    using errcode = '55000';
end;
$function$;

create trigger document_extractions_no_delete
  before delete on public.document_extractions
  for each row
  execute function public.document_extractions_block_delete();

create trigger document_extractions_no_truncate
  before truncate on public.document_extractions
  for each statement
  execute function public.document_extractions_block_delete();

-- ---------------------------------------------------------------------------
-- RLS (contract DDL)
-- ---------------------------------------------------------------------------
alter table public.document_extractions enable row level security;
alter table public.document_extractions force row level security;

revoke all on public.document_extractions from public, anon, authenticated;
grant select on public.document_extractions to authenticated;

create policy document_extractions_central_admin_read
  on public.document_extractions
  for select
  to authenticated
  using (
    institution_id = public.current_institution_id()
    and public.current_role() = 'central_admin'
  );

-- ---------------------------------------------------------------------------
-- Worker-only cache (contract DDL). RLS is enabled with no policies and no
-- user grants: only service_role reaches it, and only within an institution.
-- ---------------------------------------------------------------------------
create table public.document_extraction_cache (
  institution_id uuid not null references public.institutions (id) on delete cascade,
  content_sha256 char(64) not null,
  prompt_version text not null,
  model text not null,
  document_type text,
  fields jsonb not null,
  created_at timestamptz not null default now(),
  primary key (institution_id, content_sha256, prompt_version),
  constraint document_extraction_cache_sha256_hex
    check (content_sha256 ~ '^[0-9a-f]{64}$')
);

alter table public.document_extraction_cache enable row level security;
revoke all on public.document_extraction_cache from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- verify_document_extraction
--
-- Contract: "Verification action", "Validation limits", "Return and error
-- contract". Returns true when the verification was applied (one audit
-- event), false for a business no-op (not in caller's institution, still
-- processing, already verified). Invalid input raises 22023.
-- ---------------------------------------------------------------------------
create or replace function public.verify_document_extraction(
  p_extraction_id uuid,
  p_overrides jsonb,
  p_reason text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_row public.document_extractions%rowtype;
  v_reason text;
  v_overrides_count integer;
  v_override jsonb;
  v_key text;
  v_field_name text;
  v_value jsonb;
  v_override_reason text;
  v_seen text[] := array[]::text[];
  v_overrides_audit jsonb := '[]'::jsonb;
  v_known_names text[] := array[
    'staff.full_name',
    'staff.staff_id',
    'staff.date_of_birth',
    'appointment.rank',
    'appointment.start_date',
    'qualification.award',
    'qualification.institution',
    'qualification.year',
    'certificate.issue_date',
    'certificate.serial',
    'publication.title',
    'publication.venue',
    'publication.year'
  ];
  v_fields_count integer;
  v_i integer;
  v_j integer;
  v_field jsonb;
  v_new_field jsonb;
  v_new_fields jsonb := '[]'::jsonb;
  v_match jsonb;
  v_field_found boolean;
  v_remaining_blocked boolean;
  v_new_status text;
  v_audit_action text;
begin
  if v_role is distinct from 'central_admin' then
    raise exception 'only a central admin may verify an extraction'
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

  -- Input validation.
  if p_extraction_id is null then
    raise exception 'p_extraction_id is required'
      using errcode = '22023';
  end if;

  v_reason := btrim(coalesce(p_reason, ''));
  if length(v_reason) < 8 or length(v_reason) > 500 then
    raise exception 'reason must be between 8 and 500 characters after trimming'
      using errcode = '22023';
  end if;

  if p_overrides is null or jsonb_typeof(p_overrides) <> 'array' then
    raise exception 'overrides must be a JSON array'
      using errcode = '22023';
  end if;

  v_overrides_count := jsonb_array_length(p_overrides);
  if v_overrides_count > 50 then
    raise exception 'at most 50 overrides are allowed per verification'
      using errcode = '22023';
  end if;

  for v_i in 0 .. v_overrides_count - 1 loop
    v_override := p_overrides -> v_i;

    if jsonb_typeof(v_override) <> 'object' then
      raise exception 'each override must be a JSON object'
        using errcode = '22023';
    end if;

    for v_key in select jsonb_object_keys(v_override) loop
      if v_key not in ('fieldName', 'value', 'reason') then
        raise exception 'unexpected key % in override', v_key
          using errcode = '22023';
      end if;
    end loop;

    if not (v_override ? 'fieldName' and v_override ? 'value' and v_override ? 'reason') then
      raise exception 'each override requires fieldName, value and reason'
        using errcode = '22023';
    end if;

    if jsonb_typeof(v_override -> 'fieldName') <> 'string' then
      raise exception 'override fieldName must be a string'
        using errcode = '22023';
    end if;

    v_field_name := v_override ->> 'fieldName';
    if not (v_field_name = any(v_known_names)) then
      raise exception 'unknown fieldName in override: %', v_field_name
        using errcode = '22023';
    end if;

    if v_field_name = any(v_seen) then
      raise exception 'duplicate override for field %', v_field_name
        using errcode = '22023';
    end if;
    v_seen := array_append(v_seen, v_field_name);

    if jsonb_typeof(v_override -> 'reason') <> 'string' then
      raise exception 'override reason must be a string'
        using errcode = '22023';
    end if;

    v_override_reason := btrim(v_override ->> 'reason');
    if length(v_override_reason) < 4 or length(v_override_reason) > 300 then
      raise exception 'override reason for % must be between 4 and 300 characters after trimming', v_field_name
        using errcode = '22023';
    end if;

    v_value := v_override -> 'value';
    if jsonb_typeof(v_value) = 'null' then
      -- null means "reject this suggestion" and is valid for every field.
      null;
    elsif v_field_name in ('qualification.year', 'publication.year') then
      if jsonb_typeof(v_value) <> 'number' then
        raise exception 'override for % must be a number or null', v_field_name
          using errcode = '22023';
      end if;
    else
      if jsonb_typeof(v_value) <> 'string' then
        raise exception 'override for % must be a string or null', v_field_name
          using errcode = '22023';
      end if;
    end if;

    v_overrides_audit := v_overrides_audit || jsonb_build_array(
      jsonb_build_object(
        'fieldName', v_field_name,
        'value', v_value,
        'reason', v_override_reason
      )
    );
  end loop;

  -- Lock the extraction row, scoped to the caller's institution.
  select * into v_row
  from public.document_extractions
  where id = p_extraction_id
    and institution_id = v_institution_id
  for update;

  if not found then
    return false;
  end if;

  if v_row.status in ('processing', 'verified') then
    return false;
  end if;

  -- Every override must name a field present in the stored extraction, so an
  -- override can never silently disappear.
  for v_i in 0 .. v_overrides_count - 1 loop
    v_field_name := (p_overrides -> v_i) ->> 'fieldName';
    v_field_found := false;
    for v_j in 0 .. jsonb_array_length(v_row.fields) - 1 loop
      if (v_row.fields -> v_j) ->> 'fieldName' = v_field_name then
        v_field_found := true;
        exit;
      end if;
    end loop;

    if not v_field_found then
      raise exception 'override names field % which is not present in the extraction', v_field_name
        using errcode = '22023';
    end if;
  end loop;

  -- Recompute per-field status. An override marks the field valid and sets
  -- humanOverride; the model's value is never touched. An unoverridden
  -- low_confidence field is accepted as valid too. mismatch and unreadable
  -- never resolve passively.
  v_fields_count := jsonb_array_length(v_row.fields);

  for v_i in 0 .. v_fields_count - 1 loop
    v_field := v_row.fields -> v_i;
    v_field_name := v_field ->> 'fieldName';
    v_new_field := v_field;

    v_match := null;
    for v_j in 0 .. v_overrides_count - 1 loop
      if (p_overrides -> v_j) ->> 'fieldName' = v_field_name then
        v_match := p_overrides -> v_j;
        exit;
      end if;
    end loop;

    if v_match is not null then
      v_new_field := jsonb_set(v_new_field, '{humanOverride}', v_match -> 'value', true);
      v_new_field := jsonb_set(v_new_field, '{validationStatus}', to_jsonb('valid'::text), true);
    elsif (v_field ->> 'validationStatus') = 'low_confidence' then
      v_new_field := jsonb_set(v_new_field, '{validationStatus}', to_jsonb('valid'::text), true);
    end if;

    v_new_fields := v_new_fields || jsonb_build_array(v_new_field);
  end loop;

  select exists (
    select 1
    from jsonb_array_elements(v_new_fields) as f(elem)
    where f.elem ->> 'validationStatus' in ('mismatch', 'unreadable')
  ) into v_remaining_blocked;

  v_new_status := case when v_remaining_blocked then 'flagged' else 'verified' end;

  update public.document_extractions
  set fields = v_new_fields,
      status = v_new_status,
      verified_by = public.current_user_id(),
      verified_at = now()
  where id = v_row.id
  returning * into v_row;

  if v_overrides_count = 0 then
    v_audit_action := 'extraction.verified';
  else
    v_audit_action := 'extraction.overridden';
  end if;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    v_audit_action,
    'document_extraction',
    v_row.id,
    jsonb_build_object(
      'extraction_id', v_row.id,
      'document_id', v_row.document_id,
      'reason', v_reason,
      'overrides', v_overrides_audit,
      'status', v_new_status
    )
  );

  return true;
end;
$function$;

-- ---------------------------------------------------------------------------
-- promote_extraction_to_staff
--
-- Contract: "Security", canonical write table. Central Admin only. Requires
-- status = 'verified'; writes humanOverride when the key is present,
-- otherwise value; appends one staff_record.updated audit event. AI output
-- becomes canonical only through this human-triggered promotion.
-- ---------------------------------------------------------------------------
create or replace function public.promote_extraction_to_staff(
  p_extraction_id uuid,
  p_field_names text[]
)
returns public.staff_records
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_ext public.document_extractions%rowtype;
  v_doc public.documents%rowtype;
  v_app public.promotion_applications%rowtype;
  v_staff public.staff_records%rowtype;
  v_row public.staff_records%rowtype;
  v_mapped_names text[] := array[
    'staff.full_name',
    'staff.staff_id',
    'appointment.rank',
    'appointment.start_date',
    'qualification.award',
    'qualification.institution',
    'qualification.year'
  ];
  v_count integer;
  v_i integer;
  v_j integer;
  v_name text;
  v_field jsonb;
  v_effective jsonb;
  v_effective_text text;
  v_found boolean;
  v_promoted jsonb := '{}'::jsonb;
  v_want_qualification boolean := false;
  v_has_award boolean := false;
  v_has_qual_institution boolean := false;
  v_has_qual_year boolean := false;
  v_any_staff_column boolean := false;
  v_full_name text;
  v_staff_number text;
  v_rank text;
  v_start_date date;
  v_award text;
  v_qual_institution text;
  v_qual_year integer;
  v_qual_year_numeric numeric;
begin
  if v_role is distinct from 'central_admin' then
    raise exception 'only a central admin may promote an extraction to a staff record'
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

  if p_extraction_id is null then
    raise exception 'p_extraction_id is required'
      using errcode = '22023';
  end if;

  if p_field_names is null
     or coalesce(array_ndims(p_field_names), 0) <> 1
     or coalesce(array_length(p_field_names, 1), 0) = 0 then
    raise exception 'p_field_names must be a one-dimensional array with at least one field'
      using errcode = '22023';
  end if;

  v_count := array_length(p_field_names, 1);

  for v_i in 1 .. v_count loop
    v_name := p_field_names[v_i];

    if v_name is null or length(btrim(v_name)) = 0 then
      raise exception 'field name cannot be null or blank'
        using errcode = '22023';
    end if;

    if not (v_name = any(v_mapped_names)) then
      raise exception 'field % cannot be promoted to a staff record', v_name
        using errcode = '22023';
    end if;

    for v_j in 1 .. v_i - 1 loop
      if p_field_names[v_j] = v_name then
        raise exception 'duplicate field name in promotion request: %', v_name
          using errcode = '22023';
      end if;
    end loop;
  end loop;

  select * into v_ext
  from public.document_extractions
  where id = p_extraction_id
    and institution_id = v_institution_id
  for update;

  if not found then
    raise exception 'extraction % not found in caller institution', p_extraction_id
      using errcode = '42501';
  end if;

  if v_ext.status <> 'verified' then
    raise exception 'extraction % must be verified before promotion (status %)', p_extraction_id, v_ext.status
      using errcode = '55000';
  end if;

  for v_i in 1 .. v_count loop
    v_name := p_field_names[v_i];
    v_field := null;
    v_found := false;

    for v_j in 0 .. jsonb_array_length(v_ext.fields) - 1 loop
      if (v_ext.fields -> v_j) ->> 'fieldName' = v_name then
        v_field := v_ext.fields -> v_j;
        v_found := true;
        exit;
      end if;
    end loop;

    if not v_found then
      raise exception 'field % is not present in extraction %', v_name, p_extraction_id
        using errcode = '22023';
    end if;

    if v_field ? 'humanOverride' then
      v_effective := v_field -> 'humanOverride';
    else
      v_effective := v_field -> 'value';
    end if;

    if jsonb_typeof(v_effective) = 'null' then
      raise exception 'field % has no effective value to promote', v_name
        using errcode = '22023';
    end if;

    if v_name = 'qualification.year' then
      if jsonb_typeof(v_effective) <> 'number' then
        raise exception 'qualification.year must hold a number to promote'
          using errcode = '22023';
      end if;

      v_qual_year_numeric := (v_effective #>> '{}')::numeric;
      if v_qual_year_numeric <> trunc(v_qual_year_numeric)
         or v_qual_year_numeric < 1950
         or v_qual_year_numeric > 2100 then
        raise exception 'qualification.year must be a whole year between 1950 and 2100'
          using errcode = '22023';
      end if;

      v_qual_year := v_qual_year_numeric::integer;
      v_want_qualification := true;
      v_has_qual_year := true;
    else
      if jsonb_typeof(v_effective) <> 'string' then
        raise exception 'field % must hold a string to promote', v_name
          using errcode = '22023';
      end if;

      v_effective_text := v_effective #>> '{}';

      if v_name = 'staff.full_name' then
        v_full_name := btrim(v_effective_text);
        if length(v_full_name) = 0 then
          raise exception 'staff.full_name cannot be blank' using errcode = '22023';
        end if;
        v_any_staff_column := true;
      elsif v_name = 'staff.staff_id' then
        v_staff_number := btrim(v_effective_text);
        if length(v_staff_number) = 0 then
          raise exception 'staff.staff_id cannot be blank' using errcode = '22023';
        end if;
        v_any_staff_column := true;
      elsif v_name = 'appointment.rank' then
        if v_effective_text not in ('Lecturer', 'Senior Lecturer') then
          raise exception 'appointment.rank must be Lecturer or Senior Lecturer'
            using errcode = '22023';
        end if;
        v_rank := v_effective_text;
        v_any_staff_column := true;
      elsif v_name = 'appointment.start_date' then
        if v_effective_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
          raise exception 'appointment.start_date must be a YYYY-MM-DD date'
            using errcode = '22023';
        end if;
        begin
          v_start_date := v_effective_text::date;
        exception when others then
          raise exception 'appointment.start_date must be a valid YYYY-MM-DD date'
            using errcode = '22023';
        end;
        v_any_staff_column := true;
      elsif v_name = 'qualification.award' then
        v_award := btrim(v_effective_text);
        if length(v_award) = 0 then
          raise exception 'qualification.award cannot be blank' using errcode = '22023';
        end if;
        v_want_qualification := true;
        v_has_award := true;
      elsif v_name = 'qualification.institution' then
        v_qual_institution := btrim(v_effective_text);
        if length(v_qual_institution) = 0 then
          raise exception 'qualification.institution cannot be blank' using errcode = '22023';
        end if;
        v_want_qualification := true;
        v_has_qual_institution := true;
      end if;
    end if;

    v_promoted := v_promoted || jsonb_build_object(v_name, v_effective);
  end loop;

  if v_want_qualification
     and not (v_has_award and v_has_qual_institution and v_has_qual_year) then
    raise exception 'qualification promotion requires qualification.award, qualification.institution and qualification.year together'
      using errcode = '22023';
  end if;

  select * into v_doc
  from public.documents
  where id = v_ext.document_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'document % for extraction % not found in caller institution', v_ext.document_id, p_extraction_id
      using errcode = '42501';
  end if;

  select * into v_app
  from public.promotion_applications
  where id = v_doc.application_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'application % for document % not found in caller institution', v_doc.application_id, v_doc.id
      using errcode = '42501';
  end if;

  select * into v_staff
  from public.staff_records
  where id = v_app.staff_id
    and institution_id = v_institution_id
  for update;

  if not found then
    raise exception 'staff record % for application % not found in caller institution', v_app.staff_id, v_app.id
      using errcode = '42501';
  end if;

  if v_want_qualification then
    insert into public.staff_qualifications (
      institution_id, staff_id, award, institution_name, year,
      verified, verified_by, verified_at
    ) values (
      v_institution_id, v_staff.id, v_award, v_qual_institution, v_qual_year,
      true, public.current_user_id(), now()
    );
  end if;

  if v_any_staff_column then
    update public.staff_records
    set full_name = coalesce(v_full_name, full_name),
        staff_number = coalesce(v_staff_number, staff_number),
        current_rank = coalesce(v_rank, current_rank),
        appointment_start_date = coalesce(v_start_date, appointment_start_date)
    where id = v_staff.id
    returning * into v_row;
  else
    v_row := v_staff;
  end if;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'staff_record.updated',
    'staff_record',
    v_row.id,
    jsonb_build_object(
      'staff_record_id', v_row.id,
      'extraction_id', v_ext.id,
      'document_id', v_ext.document_id,
      'application_id', v_app.id,
      'fields', to_jsonb(p_field_names),
      'promoted', v_promoted,
      'qualification_added', v_want_qualification
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke all on function public.document_extractions_validate_shape()
  from public, anon, authenticated;
revoke all on function public.document_extractions_guard_insert()
  from public, anon, authenticated;
revoke all on function public.document_extractions_guard_update()
  from public, anon, authenticated;
revoke all on function public.document_extractions_block_delete()
  from public, anon, authenticated;

revoke all on function public.verify_document_extraction(uuid, jsonb, text)
  from public, anon;
grant execute on function public.verify_document_extraction(uuid, jsonb, text)
  to authenticated;

revoke all on function public.promote_extraction_to_staff(uuid, text[])
  from public, anon;
grant execute on function public.promote_extraction_to_staff(uuid, text[])
  to authenticated;

commit;
