-- =============================================================================
-- 20261215120300_policy_versions.sql
--
-- Purpose
--   Versioned, immutable promotion policy documents. A policy is data, never
--   code; the deterministic evaluator in src/lib/policy reads the `document`
--   whose SHA-256 checksum is computed and stored by the database.
--
-- Contracts
--   docs/policy-format.md  "Storage and versioning" (DDL, checksum rule,
--   activation uniqueness, audited activation)
--   docs/permissions-matrix.md  "policy_versions" rows
--   AGENTS.md invariant 2: every application stores the exact
--   policy_version_id it was judged against; no model output influences it.
--
-- Design notes
--   1. `checksum` is never accepted from a caller: a BEFORE INSERT trigger
--      overwrites it with sha256(document::text) so the stored value and the
--      document cannot disagree.
--   2. Content columns (id, institution_id, version, effective_date,
--      rank_transition, document, checksum, created_by, created_at) are frozen
--      by a BEFORE UPDATE trigger. Only `activated_at` may change, and only
--      through public.activate_policy_version() (the sole UPDATE owner path);
--      `authenticated` holds SELECT only.
--   3. "Exactly one version per (institution_id, rank_transition) has
--      activated_at set" is enforced by a partial unique index for the at-most
--      side; activate_policy_version() clears the previous active row and sets
--      the new one in the same transaction, so the pointer always moves as one
--      unit and emits policy_version.activated.
--   4. Validating the full policy document against the JSON Schema is the
--      application's job (Zod in src/lib/policy/schema.ts); the database only
--      enforces the structural invariants it owns: object shape, version
--      format, the column/document version agreement, and the fixed rank
--      transition for the MVP slice.
--
-- Rollback (not auto-executed; destructive, export policy rows first)
--   begin;
--   drop function if exists public.activate_policy_version(uuid);
--   drop function if exists public.create_policy_version(text, date, text, jsonb);
--   drop table if exists public.policy_versions;
--   drop function if exists public.policy_versions_compute_checksum();
--   drop function if exists public.policy_versions_guard_update();
--   commit;
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- policy_versions (docs/policy-format.md, "Storage and versioning")
-- ---------------------------------------------------------------------------
create table public.policy_versions (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id) on delete restrict,
  version text not null,
  effective_date date not null,
  rank_transition text not null,
  document jsonb not null,
  checksum char(64) not null,
  created_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  constraint policy_versions_id_institution_unique unique (id, institution_id),
  constraint policy_versions_unique_version unique (institution_id, version),
  constraint policy_versions_transition_check
    check (rank_transition = 'lecturer_to_senior_lecturer'),
  constraint policy_versions_version_format
    check (version ~ '^[a-z0-9][a-z0-9._-]{0,63}$'),
  constraint policy_versions_document_object
    check (jsonb_typeof(document) = 'object'),
  constraint policy_versions_document_version_matches
    check (document ->> 'policyVersion' = version),
  constraint policy_versions_checksum_hex
    check (checksum ~ '^[0-9a-f]{64}$')
);

comment on column public.policy_versions.checksum is
  'sha256(document::text), computed server-side on insert by policy_versions_compute_checksum(). Never accepted from a caller.';

-- At most one active version per institution and rank transition. The other
-- half ("exactly one") is activate_policy_version(); a partial unique index
-- cannot express "at least one" without a deferred constraint trigger.
create unique index policy_versions_one_active_per_transition
  on public.policy_versions (institution_id, rank_transition)
  where activated_at is not null;

create index policy_versions_institution_idx
  on public.policy_versions (institution_id);

-- ---------------------------------------------------------------------------
-- Checksum computation
--
-- sha256(document::text), where jsonb::text is Postgres's canonical, key-sorted,
-- whitespace-normalised rendering. That same text form is what a client
-- recomputes when verifying on load, so the stored value is deterministic.
-- ---------------------------------------------------------------------------
create or replace function public.policy_versions_compute_checksum()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  new.checksum := encode(
    extensions.digest(new.document::text, 'sha256'),
    'hex'
  );
  return new;
end;
$function$;

create trigger policy_versions_compute_checksum
  before insert on public.policy_versions
  for each row
  execute function public.policy_versions_compute_checksum();

-- ---------------------------------------------------------------------------
-- Immutability guard
--
-- Content never changes after insert. `activated_at` is the one mutable column
-- and moves only inside activate_policy_version(), which is the only UPDATE
-- path reachable by a user role. A direct UPDATE by any role that touches a
-- content column raises; a DELETE or TRUNCATE is refused at grant level and
-- blocked by the same trigger family for defence in depth.
-- ---------------------------------------------------------------------------
create or replace function public.policy_versions_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.id is distinct from old.id
     or new.institution_id is distinct from old.institution_id
     or new.version is distinct from old.version
     or new.effective_date is distinct from old.effective_date
     or new.rank_transition is distinct from old.rank_transition
     or new.document is distinct from old.document
     or new.checksum is distinct from old.checksum
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'policy_versions content is immutable; supersede with a new version'
      using errcode = '55000';
  end if;

  return new;
end;
$function$;

create trigger policy_versions_guard_update
  before update on public.policy_versions
  for each row
  execute function public.policy_versions_guard_update();

create or replace function public.policy_versions_block_delete()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'policy_versions rows are retained and cannot be deleted'
    using errcode = '55000';
end;
$function$;

create trigger policy_versions_no_delete
  before delete on public.policy_versions
  for each row
  execute function public.policy_versions_block_delete();

create trigger policy_versions_no_truncate
  before truncate on public.policy_versions
  for each statement
  execute function public.policy_versions_block_delete();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.policy_versions enable row level security;
alter table public.policy_versions force row level security;

revoke all on public.policy_versions from public, anon, authenticated;
grant select on public.policy_versions to authenticated;

-- Matrix: Read Yes (inst) for all three roles. Applicants must see the active
-- criteria before starting (acceptance beat 1).
create policy policy_versions_read_own_institution
  on public.policy_versions
  for select
  to authenticated
  using (institution_id = public.current_institution_id());

-- ---------------------------------------------------------------------------
-- create_policy_version
--
-- Caller: Central Admin, own institution only. A new row per version; never an
-- in-place edit. Not audited: the enumerated vocabulary has no creation action
-- and activation is the audited lifecycle event.
-- ---------------------------------------------------------------------------
create or replace function public.create_policy_version(
  p_version text,
  p_effective_date date,
  p_rank_transition text,
  p_document jsonb
)
returns public.policy_versions
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_row public.policy_versions%rowtype;
begin
  if v_role is distinct from 'central_admin' then
    raise exception 'only a central admin may create a policy version'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  if public.current_user_id() is null then
    raise exception 'caller has no authenticated subject' using errcode = '42501';
  end if;

  if p_version is null or p_version !~ '^[a-z0-9][a-z0-9._-]{0,63}$' then
    raise exception 'invalid policy version %', coalesce(p_version, '(null)')
      using errcode = '22023';
  end if;

  if p_rank_transition is distinct from 'lecturer_to_senior_lecturer' then
    raise exception 'unsupported rank transition %', coalesce(p_rank_transition, '(null)')
      using errcode = '22023';
  end if;

  if p_document is null or jsonb_typeof(p_document) <> 'object' then
    raise exception 'policy document must be a JSON object'
      using errcode = '22023';
  end if;

  -- The row's version is what the evaluator receives as policyVersion. Refuse
  -- a document whose own policyVersion disagrees before the check constraint
  -- turns it into a generic violation.
  if p_document ->> 'policyVersion' is distinct from p_version then
    raise exception 'document.policyVersion must equal p_version'
      using errcode = '22023';
  end if;

  insert into public.policy_versions (
    institution_id, version, effective_date, rank_transition, document, created_by
  ) values (
    v_institution_id, p_version, p_effective_date, p_rank_transition, p_document, public.current_user_id()
  )
  returning * into v_row;

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- activate_policy_version
--
-- Caller: Central Admin, own institution only. Clears the previous active row
-- for the same (institution_id, rank_transition) and marks the target active in
-- one transaction. Audited as policy_version.activated with the version,
-- transition, effective date and checksum fixed at judgement time.
--
-- Activating the already-active version is a no-op: no state change, no audit
-- event, so a retried request cannot duplicate the policy_version.activated
-- row.
-- ---------------------------------------------------------------------------
create or replace function public.activate_policy_version(p_policy_version_id uuid)
returns public.policy_versions
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_target public.policy_versions%rowtype;
  v_row public.policy_versions%rowtype;
begin
  if v_role is distinct from 'central_admin' then
    raise exception 'only a central admin may activate a policy version'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  if p_policy_version_id is null then
    raise exception 'p_policy_version_id is required' using errcode = '22023';
  end if;

  select * into v_target
  from public.policy_versions
  where id = p_policy_version_id
    and institution_id = v_institution_id
  for update;

  if not found then
    raise exception 'policy version % not found in caller institution', p_policy_version_id
      using errcode = '42501';
  end if;

  if v_target.activated_at is not null then
    return v_target;
  end if;

  update public.policy_versions
  set activated_at = null
  where institution_id = v_institution_id
    and rank_transition = v_target.rank_transition
    and activated_at is not null
    and id <> v_target.id;

  update public.policy_versions
  set activated_at = now()
  where id = v_target.id
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'policy_version.activated',
    'policy_version',
    v_row.id,
    jsonb_build_object(
      'policy_version_id', v_row.id,
      'version', v_row.version,
      'rank_transition', v_row.rank_transition,
      'effective_date', v_row.effective_date,
      'checksum', v_row.checksum
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke all on function public.policy_versions_compute_checksum() from public, anon, authenticated;
revoke all on function public.policy_versions_guard_update() from public, anon, authenticated;
revoke all on function public.policy_versions_block_delete() from public, anon, authenticated;

revoke all on function public.create_policy_version(text, date, text, jsonb)
  from public, anon;
grant execute on function public.create_policy_version(text, date, text, jsonb)
  to authenticated;

revoke all on function public.activate_policy_version(uuid) from public, anon;
grant execute on function public.activate_policy_version(uuid) to authenticated;

commit;
