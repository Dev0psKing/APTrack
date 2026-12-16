-- =============================================================================
-- 20261215120200_staff_domain.sql
--
-- Purpose
--   The staff domain: staff_records, staff_qualifications, staff_appointments,
--   their read policies, and the three SECURITY DEFINER write functions the
--   permissions matrix routes canonical and administrative writes through.
--
-- Contracts
--   docs/permissions-matrix.md  "staff_records" rows, cross-cutting rules 4 and 5
--   docs/ai-extraction-contract.md  "Security" (staff domain revokes and grants)
--   AGENTS.md invariant 1: a human writes canonical values, never a model.
--
-- Design notes
--   1. `authenticated` holds SELECT only. INSERT, UPDATE and DELETE are revoked
--      from every user role, so the functions below are the only write path.
--   2. The functions are SECURITY DEFINER and therefore bypass RLS. Each one
--      re-checks the caller's role, institution and department inside its body.
--      institution_id always comes from public.current_institution_id(), never
--      from an argument.
--   3. No role has DELETE. A record is closed with end_date, never removed.
--   4. `staff_qualifications.verified` is only true when a human actor is
--      recorded: verified, verified_by and verified_at cannot disagree.
--   5. Contact fields (phone, office, bio, photo_url) are not canonical, so
--      update_staff_record_contact emits no audit event. The enumerated action
--      vocabulary has no action for it; canonical changes emit
--      staff_record.updated.
--
-- Rollback (not auto-executed; destructive, back up first)
--   begin;
--   drop function if exists public.update_staff_record_admin(uuid, date, text, uuid);
--   drop function if exists public.update_staff_record_contact(uuid, text, text, text, text);
--   drop function if exists public.create_staff_record(uuid, uuid, text, text, text, text, date);
--   drop table if exists public.staff_appointments;
--   drop table if exists public.staff_qualifications;
--   drop table if exists public.staff_records;
--   commit;
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- staff_records
-- ---------------------------------------------------------------------------
create table public.staff_records (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id) on delete restrict,
  department_id uuid not null,
  user_id uuid not null references auth.users (id) on delete restrict,
  staff_number text not null,
  full_name text not null,
  email text not null,
  phone text,
  office text,
  bio text,
  photo_url text,
  current_rank text not null default 'Lecturer',
  appointment_start_date date not null,
  end_date date,
  status text not null default 'active',
  supervisor_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint staff_records_id_institution_unique unique (id, institution_id),
  constraint staff_records_staff_number_unique unique (institution_id, staff_number),
  constraint staff_records_user_unique unique (user_id),
  constraint staff_records_rank_check check (current_rank in ('Lecturer', 'Senior Lecturer')),
  constraint staff_records_status_check check (status in ('active', 'on_leave', 'retired', 'terminated')),
  constraint staff_records_staff_number_not_blank check (length(btrim(staff_number)) > 0),
  constraint staff_records_full_name_not_blank check (length(btrim(full_name)) > 0),
  constraint staff_records_email_not_blank check (length(btrim(email)) > 0),
  constraint staff_records_end_after_start check (end_date is null or end_date >= appointment_start_date),
  constraint staff_records_department_fk foreign key (department_id, institution_id)
    references public.departments (id, institution_id),
  constraint staff_records_supervisor_fk foreign key (supervisor_id, institution_id)
    references public.staff_records (id, institution_id),
  constraint staff_records_supervisor_not_self check (supervisor_id is null or supervisor_id <> id)
);

create index staff_records_institution_idx on public.staff_records (institution_id);
create index staff_records_department_idx on public.staff_records (department_id);
create index staff_records_supervisor_idx on public.staff_records (supervisor_id);

create trigger staff_records_set_updated_at
  before update on public.staff_records
  for each row
  execute function public.set_updated_at();

alter table public.staff_records enable row level security;
alter table public.staff_records force row level security;

revoke all on public.staff_records from public, anon, authenticated;
grant select on public.staff_records to authenticated;

-- Matrix: Read Yes (dept) for HoD, Yes (own) for Faculty, Yes (inst) for
-- Central Admin. The institution predicate is always present, even for the
-- central_admin branch, so a token with a role and no institution reads nothing.
create policy staff_records_read
  on public.staff_records
  for select
  to authenticated
  using (
    institution_id = public.current_institution_id()
    and (
      (public.current_role() = 'faculty' and user_id = public.current_user_id())
      or (public.current_role() = 'hod' and department_id = public.current_department_id())
      or public.current_role() = 'central_admin'
    )
  );

-- ---------------------------------------------------------------------------
-- staff_qualifications
--
-- Append-only in practice: no UPDATE or DELETE grant. Verification is a human
-- action recorded through the extraction flow, never a direct write.
-- ---------------------------------------------------------------------------
create table public.staff_qualifications (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id) on delete restrict,
  staff_id uuid not null,
  award text not null,
  institution_name text not null,
  year integer not null,
  verified boolean not null default false,
  verified_by uuid references auth.users (id) on delete restrict,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  constraint staff_qualifications_id_institution_unique unique (id, institution_id),
  constraint staff_qualifications_award_not_blank check (length(btrim(award)) > 0),
  constraint staff_qualifications_institution_not_blank check (length(btrim(institution_name)) > 0),
  constraint staff_qualifications_year_check check (year between 1950 and 2100),
  constraint staff_qualifications_verified_pair
    check ((verified_by is null) = (verified_at is null)),
  constraint staff_qualifications_verified_requires_actor
    check (verified = (verified_by is not null)),
  constraint staff_qualifications_staff_fk foreign key (staff_id, institution_id)
    references public.staff_records (id, institution_id)
);

create index staff_qualifications_staff_idx on public.staff_qualifications (staff_id);
create index staff_qualifications_institution_idx on public.staff_qualifications (institution_id);

alter table public.staff_qualifications enable row level security;
alter table public.staff_qualifications force row level security;

revoke all on public.staff_qualifications from public, anon, authenticated;
grant select on public.staff_qualifications to authenticated;

-- The EXISTS subquery is itself subject to the staff_records policy, so a
-- qualification is visible exactly when its staff record is visible.
create policy staff_qualifications_read
  on public.staff_qualifications
  for select
  to authenticated
  using (exists (
    select 1
    from public.staff_records s
    where s.id = staff_id
  ));

-- ---------------------------------------------------------------------------
-- staff_appointments
-- ---------------------------------------------------------------------------
create table public.staff_appointments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id) on delete restrict,
  staff_id uuid not null,
  rank text not null,
  started_on date not null,
  ended_on date,
  created_at timestamptz not null default now(),
  constraint staff_appointments_id_institution_unique unique (id, institution_id),
  constraint staff_appointments_rank_check check (rank in ('Lecturer', 'Senior Lecturer')),
  constraint staff_appointments_period_check check (ended_on is null or ended_on >= started_on),
  constraint staff_appointments_staff_fk foreign key (staff_id, institution_id)
    references public.staff_records (id, institution_id)
);

create index staff_appointments_staff_idx on public.staff_appointments (staff_id);
create index staff_appointments_institution_idx on public.staff_appointments (institution_id);

alter table public.staff_appointments enable row level security;
alter table public.staff_appointments force row level security;

revoke all on public.staff_appointments from public, anon, authenticated;
grant select on public.staff_appointments to authenticated;

create policy staff_appointments_read
  on public.staff_appointments
  for select
  to authenticated
  using (exists (
    select 1
    from public.staff_records s
    where s.id = staff_id
  ));

-- ---------------------------------------------------------------------------
-- create_staff_record
--
-- Caller: HoD (own department) or Central Admin (own institution). Faculty is
-- refused: a self-asserted qualification or appointment is exactly what the
-- matrix forbids.
-- ---------------------------------------------------------------------------
create or replace function public.create_staff_record(
  p_department_id uuid,
  p_user_id uuid,
  p_staff_number text,
  p_full_name text,
  p_email text,
  p_rank text,
  p_appointment_start_date date
)
returns public.staff_records
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_row public.staff_records%rowtype;
begin
  if v_role is null or v_role not in ('hod', 'central_admin') then
    raise exception 'only a head of department or central admin may create a staff record'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  if v_role = 'hod' and p_department_id is distinct from public.current_department_id() then
    raise exception 'a head of department may create staff only inside their own department'
      using errcode = '42501';
  end if;

  perform 1
  from public.departments
  where id = p_department_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'department % does not belong to the caller institution', p_department_id
      using errcode = '42501';
  end if;

  if p_rank not in ('Lecturer', 'Senior Lecturer') then
    raise exception 'unknown rank %', coalesce(p_rank, '(null)')
      using errcode = '22023';
  end if;

  insert into public.staff_records (
    institution_id, department_id, user_id, staff_number, full_name, email,
    current_rank, appointment_start_date
  ) values (
    v_institution_id, p_department_id, p_user_id, btrim(p_staff_number), btrim(p_full_name),
    btrim(p_email), p_rank, p_appointment_start_date
  )
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'staff_record.created',
    'staff_record',
    v_row.id,
    jsonb_build_object(
      'staff_record_id', v_row.id,
      'staff_number', v_row.staff_number,
      'department_id', v_row.department_id,
      'rank', v_row.current_rank,
      'appointment_start_date', v_row.appointment_start_date
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- update_staff_record_contact
--
-- Caller: Faculty (own record), HoD (own department), Central Admin (own
-- institution). Writes the four contact columns and nothing else; the
-- signature has no parameter for a canonical field, so the function cannot be
-- talked into changing one.
-- ---------------------------------------------------------------------------
create or replace function public.update_staff_record_contact(
  p_staff_id uuid,
  p_phone text,
  p_office text,
  p_bio text,
  p_photo_url text
)
returns public.staff_records
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_existing public.staff_records%rowtype;
  v_row public.staff_records%rowtype;
begin
  if v_role is null or v_role not in ('faculty', 'hod', 'central_admin') then
    raise exception 'caller has no recognised role' using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  select * into v_existing
  from public.staff_records
  where id = p_staff_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'staff record % not found in caller institution', p_staff_id
      using errcode = '42501';
  end if;

  if v_role = 'faculty' and v_existing.user_id is distinct from public.current_user_id() then
    raise exception 'a faculty member may update only their own contact details'
      using errcode = '42501';
  end if;

  if v_role = 'hod' and v_existing.department_id is distinct from public.current_department_id() then
    raise exception 'a head of department may update only staff in their own department'
      using errcode = '42501';
  end if;

  update public.staff_records
  set phone = p_phone,
      office = p_office,
      bio = p_bio,
      photo_url = p_photo_url
  where id = p_staff_id
  returning * into v_row;

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- update_staff_record_admin
--
-- Caller: HoD (own department) or Central Admin (own institution). Writes
-- end_date, status and supervisor_id only. Audited as staff_record.updated.
-- ---------------------------------------------------------------------------
create or replace function public.update_staff_record_admin(
  p_staff_id uuid,
  p_end_date date,
  p_status text,
  p_supervisor_id uuid
)
returns public.staff_records
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_existing public.staff_records%rowtype;
  v_row public.staff_records%rowtype;
begin
  if v_role is null or v_role not in ('hod', 'central_admin') then
    raise exception 'only a head of department or central admin may update administrative staff fields'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  select * into v_existing
  from public.staff_records
  where id = p_staff_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'staff record % not found in caller institution', p_staff_id
      using errcode = '42501';
  end if;

  if v_role = 'hod' and v_existing.department_id is distinct from public.current_department_id() then
    raise exception 'a head of department may update only staff in their own department'
      using errcode = '42501';
  end if;

  if p_status not in ('active', 'on_leave', 'retired', 'terminated') then
    raise exception 'unknown staff status %', coalesce(p_status, '(null)')
      using errcode = '22023';
  end if;

  if p_supervisor_id is not null then
    perform 1
    from public.staff_records
    where id = p_supervisor_id
      and institution_id = v_institution_id;

    if not found then
      raise exception 'supervisor % does not belong to the caller institution', p_supervisor_id
        using errcode = '42501';
    end if;
  end if;

  update public.staff_records
  set end_date = p_end_date,
      status = p_status,
      supervisor_id = p_supervisor_id
  where id = p_staff_id
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'staff_record.updated',
    'staff_record',
    v_row.id,
    jsonb_build_object(
      'staff_record_id', v_row.id,
      'end_date', v_row.end_date,
      'status', v_row.status,
      'supervisor_id', v_row.supervisor_id
    )
  );

  return v_row;
end;
$function$;

revoke all on function public.create_staff_record(uuid, uuid, text, text, text, text, date)
  from public, anon;
grant execute on function public.create_staff_record(uuid, uuid, text, text, text, text, date)
  to authenticated;

revoke all on function public.update_staff_record_contact(uuid, text, text, text, text)
  from public, anon;
grant execute on function public.update_staff_record_contact(uuid, text, text, text, text)
  to authenticated;

revoke all on function public.update_staff_record_admin(uuid, date, text, uuid)
  from public, anon;
grant execute on function public.update_staff_record_admin(uuid, date, text, uuid)
  to authenticated;

commit;
