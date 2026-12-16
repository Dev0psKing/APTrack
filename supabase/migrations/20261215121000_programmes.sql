-- =============================================================================
-- 20261215121000_programmes.sql
--
-- Purpose
--   Programme intelligence schema: versioned synthetic benchmarks, programmes
--   owned by a department, the staff-programme assignment linkage, and the
--   derived qualification level the readiness query counts.
--
-- Contracts
--   docs/permissions-matrix.md  programmes, staff_programme_assignments,
--     programme_benchmarks rows
--   docs/architecture-decisions.md  ADR-003 "Canonical content and immutability"
--   docs/policy-format.md  "Qualification level (derived, not authoritative)"
--   docs/ai-extraction-contract.md  "Seed Data Verification Exception"
--   AGENTS.md invariants 1, 2, 3, 4 and 5.
--
-- Design notes
--   1. `programme_benchmarks` is append-only. A trigger rejects UPDATE and
--      DELETE, so a threshold change is a new version plus an explicit
--      `repoint_programme_benchmark()` call. Historical readiness figures stay
--      tied to the version that produced them.
--   2. `staff_qualifications.level` is a generated column. No caller supplies
--      it, and no function writes it. `award` remains the source of truth.
--   3. Both programme tables are tenant-owned and FORCE RLS. `authenticated`
--      holds SELECT only; writes go through the SECURITY DEFINER functions in
--      20261215121100_programme_rpcs.sql.
--   4. The benchmark label is enforced in the table check, not only in the seed,
--      so a future agent cannot quietly introduce a real NUC threshold set.
--   5. The audit vocabulary grows by five actions. They are inserted here
--      because `audit_events.action` is a foreign key, and the RPCs in the next
--      migration cannot append an event until the row exists.
--
-- Rollback (not auto-executed; destructive, back up first)
--   begin;
--   drop function if exists public.programme_benchmarks_immutable();
--   drop table if exists public.staff_programme_assignments;
--   drop table if exists public.programmes;
--   drop table if exists public.programme_benchmarks;
--   alter table public.staff_qualifications
--     drop constraint if exists staff_qualifications_level_check,
--     drop constraint if exists staff_qualifications_verification_note_not_blank,
--     drop column if exists verification_note,
--     drop column if exists level;
--   delete from public.audit_action_types where action in (
--     'staff_programme.assigned',
--     'staff_programme.unassigned',
--     'programme_benchmark.created',
--     'programme.benchmark_repointed',
--     'staff_qualification.seed_verified'
--   );
--   commit;
--   Drop the RPCs from 20261215121100_programme_rpcs.sql first.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- programme_benchmarks
--
-- Versioned reference data. The thresholds are synthetic and the source_ref
-- label says so. No row is ever updated in place.
-- ---------------------------------------------------------------------------
create table public.programme_benchmarks (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id) on delete restrict,
  version text not null,
  phd_pct_min numeric(5,2) not null,
  senior_lecturer_ratio_min numeric(5,2) not null,
  source_ref jsonb not null,
  created_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint programme_benchmarks_id_institution_unique unique (id, institution_id),
  constraint programme_benchmarks_institution_version_unique unique (institution_id, version),
  constraint programme_benchmarks_version_not_blank check (length(btrim(version)) > 0),
  constraint programme_benchmarks_phd_range check (phd_pct_min between 0 and 100),
  constraint programme_benchmarks_sl_range check (senior_lecturer_ratio_min between 0 and 100),
  constraint programme_benchmarks_source_ref_shape check (
    jsonb_typeof(source_ref) = 'object'
    and source_ref ? 'document'
    and source_ref ? 'version'
    and source_ref ? 'section'
    and source_ref ->> 'document' = 'SYNTHETIC-MVP-2026-12 - NOT REAL NUC CRITERIA'
  )
);

create index programme_benchmarks_institution_idx
  on public.programme_benchmarks (institution_id);

comment on column public.programme_benchmarks.source_ref is
  'SYNTHETIC ONLY. The document label is enforced by programme_benchmarks_source_ref_shape and must never name NUC or a real institution as the author.';

alter table public.programme_benchmarks enable row level security;
alter table public.programme_benchmarks force row level security;

revoke all on public.programme_benchmarks from public, anon, authenticated;
grant select on public.programme_benchmarks to authenticated;

-- Matrix: Read Yes (inst) for HoD and Central Admin, No for Faculty.
create policy programme_benchmarks_read
  on public.programme_benchmarks
  for select
  to authenticated
  using (
    institution_id = public.current_institution_id()
    and public.current_role() in ('hod', 'central_admin')
  );

-- Append-only defence in depth. The grant already denies UPDATE and DELETE to
-- every user role; this trigger also stops the table owner from editing a
-- version that readiness figures already reference.
create or replace function public.programme_benchmarks_immutable()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'programme_benchmarks is immutable; create a new version and repoint the programme'
    using errcode = '55000';
end;
$function$;

revoke all on function public.programme_benchmarks_immutable()
  from public, anon, authenticated;

create trigger programme_benchmarks_no_update
  before update or delete on public.programme_benchmarks
  for each row
  execute function public.programme_benchmarks_immutable();

-- ---------------------------------------------------------------------------
-- programmes
-- ---------------------------------------------------------------------------
create table public.programmes (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id) on delete restrict,
  department_id uuid not null,
  code text not null,
  name text not null,
  level text not null,
  current_benchmark_version_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint programmes_id_institution_unique unique (id, institution_id),
  constraint programmes_institution_department_code_unique
    unique (institution_id, department_id, code),
  constraint programmes_code_not_blank check (length(btrim(code)) > 0),
  constraint programmes_name_not_blank check (length(btrim(name)) > 0),
  constraint programmes_level_check check (level in ('undergraduate', 'postgraduate')),
  constraint programmes_department_fk foreign key (department_id, institution_id)
    references public.departments (id, institution_id),
  constraint programmes_benchmark_fk foreign key (current_benchmark_version_id, institution_id)
    references public.programme_benchmarks (id, institution_id)
);

create index programmes_institution_idx on public.programmes (institution_id);
create index programmes_department_idx on public.programmes (department_id);
create index programmes_benchmark_idx on public.programmes (current_benchmark_version_id);

create trigger programmes_set_updated_at
  before update on public.programmes
  for each row
  execute function public.set_updated_at();

alter table public.programmes enable row level security;
alter table public.programmes force row level security;

revoke all on public.programmes from public, anon, authenticated;
grant select on public.programmes to authenticated;

-- Matrix: Read Yes (dept) for HoD, No for Faculty, Yes (inst) for Central Admin.
-- The institution predicate is present in both branches, so a token with a role
-- and no institution reads nothing.
create policy programmes_read
  on public.programmes
  for select
  to authenticated
  using (
    institution_id = public.current_institution_id()
    and (
      public.current_role() = 'central_admin'
      or (
        public.current_role() = 'hod'
        and department_id = public.current_department_id()
      )
    )
  );

-- ---------------------------------------------------------------------------
-- staff_programme_assignments
--
-- The assignment is ended, never deleted: ended_at, ended_by and end_reason
-- preserve the staffing composition a historical report was built from.
-- ---------------------------------------------------------------------------
create table public.staff_programme_assignments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id) on delete restrict,
  staff_id uuid not null,
  programme_id uuid not null,
  role text not null,
  teaching_load numeric(4,2) not null default 0,
  assigned_at timestamptz not null default now(),
  assigned_by uuid not null references auth.users (id) on delete restrict,
  ended_at timestamptz,
  ended_by uuid references auth.users (id) on delete restrict,
  end_reason text,
  constraint staff_programme_assignments_id_institution_unique unique (id, institution_id),
  constraint staff_programme_assignments_unique unique (staff_id, programme_id, role),
  constraint staff_programme_assignments_role_check check (role in ('core', 'adjunct', 'visiting')),
  constraint staff_programme_assignments_load_check check (teaching_load >= 0),
  constraint staff_programme_assignments_end_pair
    check ((ended_at is null) = (ended_by is null)),
  constraint staff_programme_assignments_end_reason
    check (ended_at is null or (end_reason is not null and length(btrim(end_reason)) > 0)),
  constraint staff_programme_assignments_staff_fk foreign key (staff_id, institution_id)
    references public.staff_records (id, institution_id),
  constraint staff_programme_assignments_programme_fk foreign key (programme_id, institution_id)
    references public.programmes (id, institution_id)
);

create index staff_programme_assignments_institution_idx
  on public.staff_programme_assignments (institution_id);
create index staff_programme_assignments_staff_idx
  on public.staff_programme_assignments (staff_id);
create index staff_programme_assignments_programme_idx
  on public.staff_programme_assignments (programme_id);

alter table public.staff_programme_assignments enable row level security;
alter table public.staff_programme_assignments force row level security;

revoke all on public.staff_programme_assignments from public, anon, authenticated;
grant select on public.staff_programme_assignments to authenticated;

-- Matrix: Read Yes (inst) for HoD, Yes (own) for Faculty, Yes (inst) for
-- Central Admin. The Faculty branch resolves staff_records.user_id, never
-- staff_programme_assignments.staff_id, which is a staff record id.
-- The EXISTS subquery is itself subject to staff_records RLS, so a Faculty
-- token can only match its own staff row.
create policy staff_programme_assignments_read
  on public.staff_programme_assignments
  for select
  to authenticated
  using (
    institution_id = public.current_institution_id()
    and (
      public.current_role() in ('hod', 'central_admin')
      or exists (
        select 1
        from public.staff_records s
        where s.id = staff_id
          and s.user_id = public.current_user_id()
      )
    )
  );

-- ---------------------------------------------------------------------------
-- staff_qualifications.level and verification_note
--
-- Level is derived, not authoritative. The generated column makes the rule
-- impossible to bypass: no INSERT or UPDATE can supply a value, and an award
-- outside the canonical vocabulary stays NULL and cannot count toward
-- readiness.
-- ---------------------------------------------------------------------------
alter table public.staff_qualifications
  add column level integer
    generated always as (
      case lower(btrim(award))
        when 'certificate' then 0
        when 'diploma' then 0
        when 'bsc' then 1
        when 'beng' then 1
        when 'btech' then 1
        when 'ba' then 1
        when 'msc' then 2
        when 'meng' then 2
        when 'ma' then 2
        when 'mba' then 2
        when 'mphil' then 2
        when 'phd' then 3
        when 'dsc' then 3
        when 'dba' then 3
        when 'edd' then 3
        else null
      end
    ) stored,
  add column verification_note text;

alter table public.staff_qualifications
  add constraint staff_qualifications_level_check check (level between 0 and 3),
  add constraint staff_qualifications_verification_note_not_blank
    check (verification_note is null or length(btrim(verification_note)) > 0);

comment on column public.staff_qualifications.level is
  'Derived from award by a generated column. 0 Certificate/Diploma, 1 BSc group, 2 MSc group, 3 PhD group. Never supplied by a caller.';
comment on column public.staff_qualifications.verification_note is
  'Only the bounded demo seed exception sets a note. Every live verification path leaves it NULL.';

-- ---------------------------------------------------------------------------
-- Audit vocabulary
--
-- ADR-003 requires a migration and a contract change per action. Both landed
-- before this file. Descriptions are kept in sync with the ADR table.
-- ---------------------------------------------------------------------------
insert into public.audit_action_types (action, description) values
  ('staff_programme.assigned',
   'A staff member is assigned to a programme.'),
  ('staff_programme.unassigned',
   'A staff member''s programme assignment ends.'),
  ('programme_benchmark.created',
   'A new programme benchmark version is created.'),
  ('programme.benchmark_repointed',
   'A programme is moved to a different benchmark version.'),
  ('staff_qualification.seed_verified',
   'The demo seed marks a qualification verified under the bounded seed exception.')
on conflict (action) do update
  set description = excluded.description;

commit;
