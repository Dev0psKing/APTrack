-- =============================================================================
-- 20261215120400_promotion_applications.sql
--
-- Purpose
--   Promotion applications for the MVP's single academic transition
--   (Lecturer to Senior Lecturer). Each row pins the exact policy_version_id it
--   was judged against at creation, moves through the draft -> submitted ->
--   approved/returned status machine, and is written only through audited
--   SECURITY DEFINER functions.
--
-- Contracts
--   docs/permissions-matrix.md  "promotion_applications" rows, "Application
--   stages", cross-cutting rules 4 and 5
--   docs/mvp-acceptance-criteria.md  steps 2 and 6 (status, stage,
--   policy_version_id, decision_at, approval blocked while evidence is flagged)
--   docs/policy-format.md  PromotionApplication input type (fromRank, toRank,
--   policyVersion, submittedAt) and policy_version_id pinning
--   docs/architecture-decisions.md  ADR-003 enumerated actions
--
-- Design notes
--   1. `authenticated` receives SELECT only. Every write is a SECURITY DEFINER
--      function that re-checks role, institution and department, and appends
--      its own audit event in the same transaction.
--   2. policy_version_id is never accepted from a caller. create_promotion_
--      application() reads the institution's active policy version for the
--      transition and stores it. The row's identity columns (institution_id,
--      staff_id, policy_version_id, reference, ranks, created_at) are frozen
--      by a BEFORE UPDATE trigger so "the version judged against" cannot move.
--   3. Read scope reuses the staff_records policy through an EXISTS subquery:
--      Faculty see applications for their own staff record, HoD sees their
--      department, Central Admin sees the institution. The explicit
--      institution_id predicate is always present (cross-cutting rule 1).
--   4. `reference` is generated server-side from a sequence as
--      APP-<UTC year>-<zero-padded number>; callers never supply it.
--   5. Submit accepts a `draft` or a `returned` application (a return is
--      reversible by resubmission, reusing the same reference). A Faculty
--      submission enters `hod_review`; an HoD submission on the applicant's
--      behalf enters `central_review` directly (the MVP slice path).
--   6. Approval is Central Admin only, requires the application to be
--      submitted at `central_review`, requires a decision comment of at least
--      8 characters, and refuses while any non-deleted document on the
--      application has no verified extraction (or has any extraction not in
--      status 'verified'). The check reads public.documents and
--      public.document_extractions, created in the following migrations; the
--      function is only executable after those tables exist.
--
-- Rollback (not auto-executed; destructive, back up first)
--   begin;
--   drop function if exists public.approve_promotion_application(uuid, text);
--   drop function if exists public.return_promotion_application(uuid, text);
--   drop function if exists public.record_hod_review(uuid, text, text);
--   drop function if exists public.submit_promotion_application(uuid);
--   drop function if exists public.create_promotion_application(uuid);
--   drop trigger if exists promotion_applications_guard_identity on public.promotion_applications;
--   drop function if exists public.promotion_applications_guard_identity();
--   drop table if exists public.promotion_applications;
--   drop sequence if exists public.promotion_application_reference_seq;
--   commit;
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Server-generated application references
-- ---------------------------------------------------------------------------
create sequence public.promotion_application_reference_seq as bigint start 1;

revoke all on sequence public.promotion_application_reference_seq from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- promotion_applications
-- ---------------------------------------------------------------------------
create table public.promotion_applications (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id) on delete restrict,
  reference text not null default (
    'APP-' || extract(year from now())::int::text || '-' ||
    lpad(nextval('public.promotion_application_reference_seq'::regclass)::text, 4, '0')
  ),
  staff_id uuid not null,
  policy_version_id uuid not null,
  from_rank text not null default 'Lecturer',
  to_rank text not null default 'Senior Lecturer',
  status text not null default 'draft',
  stage text not null default 'draft',
  submitted_at timestamptz,
  decision text,
  comment text,
  decision_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint promotion_applications_id_institution_unique unique (id, institution_id),
  constraint promotion_applications_reference_unique unique (institution_id, reference),
  constraint promotion_applications_reference_not_blank
    check (length(btrim(reference)) > 0),
  constraint promotion_applications_from_rank_check
    check (from_rank in ('Lecturer', 'Senior Lecturer')),
  constraint promotion_applications_to_rank_check
    check (to_rank in ('Lecturer', 'Senior Lecturer')),
  constraint promotion_applications_transition_check
    check (from_rank = 'Lecturer' and to_rank = 'Senior Lecturer'),
  constraint promotion_applications_status_check
    check (status in ('draft', 'submitted', 'approved', 'returned')),
  constraint promotion_applications_stage_check
    check (stage in ('draft', 'hod_review', 'central_review')),
  constraint promotion_applications_decision_not_blank
    check (decision is null or length(btrim(decision)) > 0),
  constraint promotion_applications_comment_not_blank
    check (comment is null or length(btrim(comment)) > 0),
  constraint promotion_applications_staff_fk foreign key (staff_id, institution_id)
    references public.staff_records (id, institution_id),
  constraint promotion_applications_policy_version_fk
    foreign key (policy_version_id, institution_id)
    references public.policy_versions (id, institution_id)
);

create index promotion_applications_institution_idx
  on public.promotion_applications (institution_id, status, stage);
create index promotion_applications_staff_idx
  on public.promotion_applications (staff_id);
create index promotion_applications_policy_version_idx
  on public.promotion_applications (policy_version_id);
create index promotion_applications_submitted_idx
  on public.promotion_applications (institution_id, submitted_at desc nulls last);

create trigger promotion_applications_set_updated_at
  before update on public.promotion_applications
  for each row
  execute function public.set_updated_at();

-- The judged-against identity never moves after creation.
create or replace function public.promotion_applications_guard_identity()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.id is distinct from old.id
     or new.institution_id is distinct from old.institution_id
     or new.reference is distinct from old.reference
     or new.staff_id is distinct from old.staff_id
     or new.policy_version_id is distinct from old.policy_version_id
     or new.from_rank is distinct from old.from_rank
     or new.to_rank is distinct from old.to_rank
     or new.created_at is distinct from old.created_at then
    raise exception 'promotion application identity and policy version are immutable'
      using errcode = '55000';
  end if;

  return new;
end;
$function$;

create trigger promotion_applications_guard_identity
  before update on public.promotion_applications
  for each row
  execute function public.promotion_applications_guard_identity();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.promotion_applications enable row level security;
alter table public.promotion_applications force row level security;

revoke all on public.promotion_applications from public, anon, authenticated;
grant select on public.promotion_applications to authenticated;

-- The EXISTS subquery is governed by the staff_records policy, so an
-- application is visible exactly when its staff record is visible: Faculty
-- own, HoD own department, Central Admin own institution.
create policy promotion_applications_read
  on public.promotion_applications
  for select
  to authenticated
  using (
    institution_id = public.current_institution_id()
    and exists (
      select 1
      from public.staff_records s
      where s.id = promotion_applications.staff_id
        and s.institution_id = promotion_applications.institution_id
    )
  );

-- ---------------------------------------------------------------------------
-- create_promotion_application
--
-- Caller: Faculty (own staff record), HoD (own department), Central Admin (own
-- institution). The active policy version for the institution is read inside
-- the function; the caller cannot choose one. Audited as application.created.
-- ---------------------------------------------------------------------------
create or replace function public.create_promotion_application(p_staff_id uuid)
returns public.promotion_applications
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_staff public.staff_records%rowtype;
  v_policy public.policy_versions%rowtype;
  v_row public.promotion_applications%rowtype;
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

  if p_staff_id is null then
    raise exception 'p_staff_id is required' using errcode = '22023';
  end if;

  select * into v_staff
  from public.staff_records
  where id = p_staff_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'staff record % not found in caller institution', p_staff_id
      using errcode = '42501';
  end if;

  if v_role = 'faculty' and v_staff.user_id is distinct from public.current_user_id() then
    raise exception 'a faculty member may create only their own application'
      using errcode = '42501';
  end if;

  if v_role = 'hod'
     and v_staff.department_id is distinct from public.current_department_id() then
    raise exception 'a head of department may create applications only for their own department'
      using errcode = '42501';
  end if;

  select * into v_policy
  from public.policy_versions
  where institution_id = v_institution_id
    and rank_transition = 'lecturer_to_senior_lecturer'
    and activated_at is not null;

  if not found then
    raise exception 'no active policy version for institution %', v_institution_id
      using errcode = 'P0002';
  end if;

  insert into public.promotion_applications (
    institution_id, staff_id, policy_version_id
  ) values (
    v_institution_id, p_staff_id, v_policy.id
  )
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'application.created',
    'promotion_application',
    v_row.id,
    jsonb_build_object(
      'application_id', v_row.id,
      'reference', v_row.reference,
      'staff_id', v_row.staff_id,
      'policy_version_id', v_row.policy_version_id,
      'policy_version', v_policy.version,
      'from_rank', v_row.from_rank,
      'to_rank', v_row.to_rank,
      'stage', v_row.stage,
      'status', v_row.status
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- submit_promotion_application
--
-- Caller: Faculty (own staff record) or HoD (own department). Central Admin is
-- refused: it approves, it does not submit. A draft or returned application
-- moves to submitted. Faculty submission enters hod_review; HoD submission on
-- the applicant's behalf enters central_review (the MVP slice path). Audited
-- as application.submitted.
-- ---------------------------------------------------------------------------
create or replace function public.submit_promotion_application(p_application_id uuid)
returns public.promotion_applications
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_app public.promotion_applications%rowtype;
  v_staff public.staff_records%rowtype;
  v_row public.promotion_applications%rowtype;
  v_next_stage text;
begin
  if v_role is null or v_role not in ('faculty', 'hod') then
    raise exception 'only faculty or a head of department may submit an application'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  select * into v_app
  from public.promotion_applications
  where id = p_application_id
    and institution_id = v_institution_id
  for update;

  if not found then
    raise exception 'application % not found in caller institution', p_application_id
      using errcode = '42501';
  end if;

  select * into v_staff
  from public.staff_records
  where id = v_app.staff_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'staff record for application % not found', p_application_id
      using errcode = '42501';
  end if;

  if v_role = 'faculty' and v_staff.user_id is distinct from public.current_user_id() then
    raise exception 'a faculty member may submit only their own application'
      using errcode = '42501';
  end if;

  if v_role = 'hod'
     and v_staff.department_id is distinct from public.current_department_id() then
    raise exception 'a head of department may submit only applications in their own department'
      using errcode = '42501';
  end if;

  if v_app.status not in ('draft', 'returned') then
    raise exception 'application % cannot be submitted from status %', p_application_id, v_app.status
      using errcode = '55000';
  end if;

  v_next_stage := case when v_role = 'hod' then 'central_review' else 'hod_review' end;

  update public.promotion_applications
  set status = 'submitted',
      stage = v_next_stage,
      submitted_at = now(),
      decision = null,
      comment = null,
      decision_at = null
  where id = v_app.id
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'application.submitted',
    'promotion_application',
    v_row.id,
    jsonb_build_object(
      'application_id', v_row.id,
      'reference', v_row.reference,
      'staff_id', v_row.staff_id,
      'policy_version_id', v_row.policy_version_id,
      'from_rank', v_row.from_rank,
      'to_rank', v_row.to_rank,
      'stage', v_row.stage,
      'submitted_at', v_row.submitted_at
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- record_hod_review
--
-- Caller: HoD, own department, while the application is submitted at
-- hod_review. Records the review decision and comment (optional; when given
-- they must be non-blank) and advances the stage to central_review. Audited as
-- application.hod_reviewed.
-- ---------------------------------------------------------------------------
create or replace function public.record_hod_review(
  p_application_id uuid,
  p_decision text default null,
  p_comment text default null
)
returns public.promotion_applications
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_app public.promotion_applications%rowtype;
  v_staff public.staff_records%rowtype;
  v_row public.promotion_applications%rowtype;
begin
  if v_role is distinct from 'hod' then
    raise exception 'only a head of department may record a hod review'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  if p_decision is not null and length(btrim(p_decision)) = 0 then
    raise exception 'review decision cannot be blank' using errcode = '22023';
  end if;

  if p_comment is not null and length(btrim(p_comment)) = 0 then
    raise exception 'review comment cannot be blank' using errcode = '22023';
  end if;

  select * into v_app
  from public.promotion_applications
  where id = p_application_id
    and institution_id = v_institution_id
  for update;

  if not found then
    raise exception 'application % not found in caller institution', p_application_id
      using errcode = '42501';
  end if;

  select * into v_staff
  from public.staff_records
  where id = v_app.staff_id
    and institution_id = v_institution_id;

  if not found or v_staff.department_id is distinct from public.current_department_id() then
    raise exception 'a head of department may review only applications in their own department'
      using errcode = '42501';
  end if;

  if v_app.status <> 'submitted' or v_app.stage <> 'hod_review' then
    raise exception 'application % is not awaiting hod review (status %, stage %)',
      p_application_id, v_app.status, v_app.stage
      using errcode = '55000';
  end if;

  update public.promotion_applications
  set decision = coalesce(btrim(p_decision), decision),
      comment = coalesce(btrim(p_comment), comment),
      stage = 'central_review'
  where id = v_app.id
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'application.hod_reviewed',
    'promotion_application',
    v_row.id,
    jsonb_build_object(
      'application_id', v_row.id,
      'reference', v_row.reference,
      'decision', v_row.decision,
      'comment', v_row.comment,
      'stage', v_row.stage
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- return_promotion_application
--
-- Caller: HoD (own department) or Central Admin (own institution). Only a
-- submitted application can be returned. The comment must be at least 8
-- characters after trimming. Audited as application.returned.
-- ---------------------------------------------------------------------------
create or replace function public.return_promotion_application(
  p_application_id uuid,
  p_comment text
)
returns public.promotion_applications
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_app public.promotion_applications%rowtype;
  v_staff public.staff_records%rowtype;
  v_comment text := btrim(coalesce(p_comment, ''));
  v_row public.promotion_applications%rowtype;
begin
  if v_role is null or v_role not in ('hod', 'central_admin') then
    raise exception 'only a head of department or central admin may return an application'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  if length(v_comment) < 8 then
    raise exception 'a return comment of at least 8 characters is required'
      using errcode = '22023';
  end if;

  select * into v_app
  from public.promotion_applications
  where id = p_application_id
    and institution_id = v_institution_id
  for update;

  if not found then
    raise exception 'application % not found in caller institution', p_application_id
      using errcode = '42501';
  end if;

  select * into v_staff
  from public.staff_records
  where id = v_app.staff_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'staff record for application % not found', p_application_id
      using errcode = '42501';
  end if;

  if v_role = 'hod'
     and v_staff.department_id is distinct from public.current_department_id() then
    raise exception 'a head of department may return only applications in their own department'
      using errcode = '42501';
  end if;

  if v_app.status <> 'submitted' then
    raise exception 'application % cannot be returned from status %', p_application_id, v_app.status
      using errcode = '55000';
  end if;

  update public.promotion_applications
  set status = 'returned',
      decision = 'returned',
      comment = v_comment,
      decision_at = now()
  where id = v_app.id
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'application.returned',
    'promotion_application',
    v_row.id,
    jsonb_build_object(
      'application_id', v_row.id,
      'reference', v_row.reference,
      'staff_id', v_row.staff_id,
      'decision', v_row.decision,
      'comment', v_row.comment,
      'stage', v_row.stage,
      'decision_at', v_row.decision_at
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- approve_promotion_application
--
-- Caller: Central Admin, own institution only. Terminal decision from
-- submitted at central_review. Requires a decision comment of at least 8
-- characters after trimming. Refuses while any non-deleted document on the
-- application has no extraction or has an extraction not in status 'verified',
-- or when no non-deleted document is attached. Audited as application.approved,
-- with the policy version pinned at creation and the decision comment.
-- ---------------------------------------------------------------------------
create or replace function public.approve_promotion_application(
  p_application_id uuid,
  p_comment text
)
returns public.promotion_applications
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_app public.promotion_applications%rowtype;
  v_policy public.policy_versions%rowtype;
  v_comment text := btrim(coalesce(p_comment, ''));
  v_document_count integer;
  v_unverified_documents integer;
  v_unverified_extractions integer;
  v_row public.promotion_applications%rowtype;
begin
  if v_role is distinct from 'central_admin' then
    raise exception 'only a central admin may approve an application'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  if length(v_comment) < 8 then
    raise exception 'an approval comment of at least 8 characters is required'
      using errcode = '22023';
  end if;

  select * into v_app
  from public.promotion_applications
  where id = p_application_id
    and institution_id = v_institution_id
  for update;

  if not found then
    raise exception 'application % not found in caller institution', p_application_id
      using errcode = '42501';
  end if;

  if v_app.status <> 'submitted' or v_app.stage <> 'central_review' then
    raise exception 'application % is not awaiting central approval (status %, stage %)',
      p_application_id, v_app.status, v_app.stage
      using errcode = '55000';
  end if;

  -- Every live document needs at least one verified extraction. A document
  -- whose latest/any extraction is flagged, unreadable or still processing
  -- blocks approval; the acceptance slice requires the flagged certificate to
  -- be human-verified first.
  select count(*) into v_document_count
  from public.documents d
  where d.application_id = v_app.id
    and d.institution_id = v_institution_id
    and d.deleted_at is null;

  if v_document_count = 0 then
    raise exception 'evidence is outstanding: no document is attached to application %', p_application_id
      using errcode = '55000';
  end if;

  select count(*) into v_unverified_documents
  from public.documents d
  where d.application_id = v_app.id
    and d.institution_id = v_institution_id
    and d.deleted_at is null
    and not exists (
      select 1
      from public.document_extractions e
      where e.document_id = d.id
        and e.institution_id = v_institution_id
    );

  if v_unverified_documents > 0 then
    raise exception 'evidence is outstanding: % document(s) have no extraction', v_unverified_documents
      using errcode = '55000';
  end if;

  select count(*) into v_unverified_extractions
  from public.document_extractions e
  join public.documents d
    on d.id = e.document_id
   and d.institution_id = e.institution_id
  where d.application_id = v_app.id
    and d.institution_id = v_institution_id
    and d.deleted_at is null
    and e.status <> 'verified';

  if v_unverified_extractions > 0 then
    raise exception 'approval blocked: % extraction(s) for this application are not verified', v_unverified_extractions
      using errcode = '55000';
  end if;

  select * into v_policy
  from public.policy_versions
  where id = v_app.policy_version_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'policy version % for application % not found', v_app.policy_version_id, p_application_id
      using errcode = '42501';
  end if;

  update public.promotion_applications
  set status = 'approved',
      decision = 'approved',
      comment = v_comment,
      decision_at = now()
  where id = v_app.id
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'application.approved',
    'promotion_application',
    v_row.id,
    jsonb_build_object(
      'application_id', v_row.id,
      'reference', v_row.reference,
      'staff_id', v_row.staff_id,
      'policy_version_id', v_row.policy_version_id,
      'policy_version', v_policy.version,
      'decision', v_row.decision,
      'comment', v_row.comment,
      'stage', v_row.stage,
      'decision_at', v_row.decision_at
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke all on function public.promotion_applications_guard_identity()
  from public, anon, authenticated;

revoke all on function public.create_promotion_application(uuid) from public, anon;
grant execute on function public.create_promotion_application(uuid) to authenticated;

revoke all on function public.submit_promotion_application(uuid) from public, anon;
grant execute on function public.submit_promotion_application(uuid) to authenticated;

revoke all on function public.record_hod_review(uuid, text, text) from public, anon;
grant execute on function public.record_hod_review(uuid, text, text) to authenticated;

revoke all on function public.return_promotion_application(uuid, text) from public, anon;
grant execute on function public.return_promotion_application(uuid, text) to authenticated;

revoke all on function public.approve_promotion_application(uuid, text) from public, anon;
grant execute on function public.approve_promotion_application(uuid, text) to authenticated;

commit;
