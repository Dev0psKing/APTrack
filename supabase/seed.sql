-- =============================================================================
-- supabase/seed.sql
--
-- Purpose
--   Synthetic local demo data for two tenants, labelled DEMO_UNIV_A and
--   DEMO_UNIV_B in this file:
--     * Tenant A: slug demo-univ-a, Alheri University of Technology
--     * Tenant B: slug demo-univ-b, Bakare Institute of Technology
--   Both institutions, their departments, staff, policy versions, applications
--   and the flagged extraction fixture are entirely synthetic (AGENTS.md
--   invariant 5). No real staff record, real institutional document or real
--   policy criteria are included. The `.test` email domain and the
--   "Synthetic demonstration record" bio text make that unmistakable.
--
-- Demo accounts (not created here)
--   The seed NEVER inserts into auth.users. A controlled local development
--   script (docs/mvp-acceptance-criteria.md names pnpm db:seed) must first
--   provision the six synthetic auth accounts through the Supabase Admin API
--   or local auth flow:
--     admin@a.test, hod@a.test, faculty@a.test,
--     admin@b.test, hod@b.test, faculty@b.test
--   This file resolves those accounts by email and raises an explicit error
--   naming the missing address if any one of them is absent. It then links
--   fixed user_roles and staff_records rows to the resolved auth user ids.
--   Because staff_records.user_id is unique and references auth.users, only
--   the HoD and Faculty accounts of each tenant are seeded as staff records;
--   the Central Admin account is not an academic staff member.
--
-- What is seeded
--   * Two institutions with distinct synthetic brands. Tenant A uses
--     primary #1F4E79 with no preset; Tenant B uses the ADR-002 "sovereign"
--     demo preset, whose lowercase key and colour match DEMO_PRESETS in
--     src/lib/theme.ts. Light mode is the default for both.
--   * Departments, user_roles, staff_records, staff_qualifications and
--     staff_appointments. Every seeded qualification is unverified
--     (verified = false, verified_by = null) except the single bounded
--     exception below, because no human verification action occurred.
--   * One active policy version per tenant with different thresholds.
--     Tenant A stores the synthetic-demo-2026.1 document verbatim from
--     docs/policy-format.md / src/lib/policy/demo.ts. Tenant B stores
--     synthetic-demo-b-2026.1 with lower thresholds. The checksum column is a
--     placeholder overwritten by policy_versions_compute_checksum().
--   * One submitted application per tenant with fixed references
--     APP-2026-0001 (Tenant A) and APP-2026-0002 (Tenant B), then advances
--     promotion_application_reference_seq so the next generated reference
--     cannot collide.
--   * Tenant A's document row for fixtures/documents/phd-certificate-2019.pdf
--     and one flagged extraction built from
--     fixtures/extractions/phd-certificate-2019.messy.json, with server-
--     assigned validationStatus values matching src/lib/extraction/status.ts:
--     one mismatch (M2: certificate.issue_date 2019-11-14 vs qualification.year
--     2018), two low_confidence, four unreadable and six valid.
--   * One synthetic programme benchmark (SYNTHETIC-MVP-2026-12), two
--     programmes for Tenant A (CS in Computer Science, BA in Management) and
--     two staff-programme assignments. The thresholds are invented for the
--     demo, and source_ref states that they are not NUC criteria.
--   * No storage.objects metadata (the upload API owns object bytes and
--     metadata; inserting a fake row would not create a readable object) and
--     exactly one audit event: the staff_qualification.seed_verified row
--     required by docs/ai-extraction-contract.md. Every other audit event
--     records a real user action through the SECURITY DEFINER functions; the
--     institutions trigger creates the genesis chain head for each tenant.
--
-- Seed Data Verification Exception
--   docs/ai-extraction-contract.md permits at most three pre-verified
--   qualifications. This seed creates exactly one: a canonical 'PhD' for
--   Musa Bello, verified by the Tenant A Central Admin at the fixed timestamp
--   2026-12-15T00:00:00Z, labelled SYNTHETIC SEED - NOT REAL VERIFICATION and
--   audited as staff_qualification.seed_verified. The long-form source rows
--   stay unverified with level NULL.
--
-- Idempotency
--   Fixed UUIDs all use the 5eed... prefix, distinct from every test fixture
--   tenant/row id. Re-running the file updates the base configuration rows and
--   leaves immutable history rows (policies, applications, documents,
--   extractions, qualifications, appointments) unchanged. The seed exception
--   appends its audit event only when it inserts the qualification. Programme
--   benchmarks are immutable, so a re-run uses ON CONFLICT DO NOTHING rather
--   than DO UPDATE. The whole seed runs in one transaction.
-- =============================================================================

begin;

do $seed$
declare
  v_admin_a uuid;
  v_hod_a uuid;
  v_faculty_a uuid;
  v_admin_b uuid;
  v_hod_b uuid;
  v_faculty_b uuid;
  v_seed_qualification_id uuid;
begin
  -- -------------------------------------------------------------------------
  -- Resolve the six demo auth accounts. Fail loudly if the local dev account
  -- provisioner has not created them; never insert into auth.users here.
  -- -------------------------------------------------------------------------
  select id into v_admin_a from auth.users where email = 'admin@a.test';
  if v_admin_a is null then
    raise exception 'seed requires demo auth account admin@a.test; provision the six synthetic demo accounts with the controlled local dev script before seeding';
  end if;

  select id into v_hod_a from auth.users where email = 'hod@a.test';
  if v_hod_a is null then
    raise exception 'seed requires demo auth account hod@a.test; provision the six synthetic demo accounts with the controlled local dev script before seeding';
  end if;

  select id into v_faculty_a from auth.users where email = 'faculty@a.test';
  if v_faculty_a is null then
    raise exception 'seed requires demo auth account faculty@a.test; provision the six synthetic demo accounts with the controlled local dev script before seeding';
  end if;

  select id into v_admin_b from auth.users where email = 'admin@b.test';
  if v_admin_b is null then
    raise exception 'seed requires demo auth account admin@b.test; provision the six synthetic demo accounts with the controlled local dev script before seeding';
  end if;

  select id into v_hod_b from auth.users where email = 'hod@b.test';
  if v_hod_b is null then
    raise exception 'seed requires demo auth account hod@b.test; provision the six synthetic demo accounts with the controlled local dev script before seeding';
  end if;

  select id into v_faculty_b from auth.users where email = 'faculty@b.test';
  if v_faculty_b is null then
    raise exception 'seed requires demo auth account faculty@b.test; provision the six synthetic demo accounts with the controlled local dev script before seeding';
  end if;

  -- -------------------------------------------------------------------------
  -- Institutions (DEMO_UNIV_A, DEMO_UNIV_B)
  --
  -- Brand shape follows ADR-002: { "primary": "#RRGGBB", "preset": string | null }.
  -- Hex literals are permitted here and in src/lib/theme.ts only (ADR-002
  -- enforcement note). Tenant B's preset key is lowercase "sovereign" so it
  -- indexes DEMO_PRESETS in src/lib/theme.ts.
  -- -------------------------------------------------------------------------
  insert into public.institutions (id, slug, name, brand, theme_default)
  values
    (
      '5eed0000-0000-4000-8000-000000000001',
      'demo-univ-a',
      'Alheri University of Technology',
      '{"primary": "#1F4E79", "preset": null}'::jsonb,
      'light'
    ),
    (
      '5eed0000-0000-4000-8000-000000000002',
      'demo-univ-b',
      'Bakare Institute of Technology',
      '{"primary": "#0F4C3A", "preset": "sovereign"}'::jsonb,
      'light'
    )
  on conflict (id) do update
    set slug = excluded.slug,
        name = excluded.name,
        brand = excluded.brand,
        theme_default = excluded.theme_default;

  -- -------------------------------------------------------------------------
  -- Departments
  -- -------------------------------------------------------------------------
  insert into public.departments (id, institution_id, code, name)
  values
    ('5eed0001-0000-4000-8000-000000000001', '5eed0000-0000-4000-8000-000000000001', 'CS', 'Computer Science'),
    ('5eed0001-0000-4000-8000-000000000002', '5eed0000-0000-4000-8000-000000000001', 'ME', 'Mechanical Engineering'),
    ('5eed0001-0000-4000-8000-000000000003', '5eed0000-0000-4000-8000-000000000001', 'EC', 'Economics'),
    ('5eed0001-0000-4000-8000-000000000004', '5eed0000-0000-4000-8000-000000000001', 'MGT', 'Management'),
    ('5eed0002-0000-4000-8000-000000000001', '5eed0000-0000-4000-8000-000000000002', 'CS', 'Computer Science'),
    ('5eed0002-0000-4000-8000-000000000002', '5eed0000-0000-4000-8000-000000000002', 'IS', 'Information Systems')
  on conflict (id) do update
    set institution_id = excluded.institution_id,
        code = excluded.code,
        name = excluded.name;

  -- -------------------------------------------------------------------------
  -- User roles for the six demo auth accounts
  -- -------------------------------------------------------------------------
  insert into public.user_roles (id, institution_id, user_id, department_id, role)
  values
    (
      '5eed0003-0000-4000-8000-000000000001',
      '5eed0000-0000-4000-8000-000000000001',
      v_admin_a,
      null,
      'central_admin'
    ),
    (
      '5eed0003-0000-4000-8000-000000000002',
      '5eed0000-0000-4000-8000-000000000001',
      v_hod_a,
      '5eed0001-0000-4000-8000-000000000001',
      'hod'
    ),
    (
      '5eed0003-0000-4000-8000-000000000003',
      '5eed0000-0000-4000-8000-000000000001',
      v_faculty_a,
      null,
      'faculty'
    ),
    (
      '5eed0004-0000-4000-8000-000000000001',
      '5eed0000-0000-4000-8000-000000000002',
      v_admin_b,
      null,
      'central_admin'
    ),
    (
      '5eed0004-0000-4000-8000-000000000002',
      '5eed0000-0000-4000-8000-000000000002',
      v_hod_b,
      '5eed0002-0000-4000-8000-000000000001',
      'hod'
    ),
    (
      '5eed0004-0000-4000-8000-000000000003',
      '5eed0000-0000-4000-8000-000000000002',
      v_faculty_b,
      null,
      'faculty'
    )
  on conflict (id) do update
    set institution_id = excluded.institution_id,
        user_id = excluded.user_id,
        department_id = excluded.department_id,
        role = excluded.role;

  -- -------------------------------------------------------------------------
  -- Staff records
  --
  -- Two per tenant: the HoD (Senior Lecturer, Computer Science) and the
  -- Faculty applicant (Lecturer, Computer Science). Tenant A's applicant
  -- matches the synthetic identity in fixtures/README.md and the PDF fixture.
  -- -------------------------------------------------------------------------
  insert into public.staff_records (
    id, institution_id, department_id, user_id, staff_number, full_name,
    email, phone, office, bio, photo_url, current_rank,
    appointment_start_date, end_date, status, supervisor_id
  )
  values (
    '5eed0005-0000-4000-8000-000000000001',
    '5eed0000-0000-4000-8000-000000000001',
    '5eed0001-0000-4000-8000-000000000001',
    v_hod_a,
    'AUT/CS/0087',
    'Musa Bello',
    'hod@a.test',
    '+234 000 000 0101',
    'Block B, Room 201',
    'Synthetic demonstration record. Head of Department, Computer Science.',
    null,
    'Senior Lecturer',
    '2013-01-14',
    null,
    'active',
    null
  )
  on conflict (id) do update
    set institution_id = excluded.institution_id,
        department_id = excluded.department_id,
        user_id = excluded.user_id,
        staff_number = excluded.staff_number,
        full_name = excluded.full_name,
        email = excluded.email,
        phone = excluded.phone,
        office = excluded.office,
        bio = excluded.bio,
        photo_url = excluded.photo_url,
        current_rank = excluded.current_rank,
        appointment_start_date = excluded.appointment_start_date,
        end_date = excluded.end_date,
        status = excluded.status,
        supervisor_id = excluded.supervisor_id;

  insert into public.staff_records (
    id, institution_id, department_id, user_id, staff_number, full_name,
    email, phone, office, bio, photo_url, current_rank,
    appointment_start_date, end_date, status, supervisor_id
  )
  values (
    '5eed0005-0000-4000-8000-000000000002',
    '5eed0000-0000-4000-8000-000000000001',
    '5eed0001-0000-4000-8000-000000000001',
    v_faculty_a,
    'AUT/CS/0194',
    'Chiamaka Eze',
    'faculty@a.test',
    '+234 000 000 0011',
    'Block B, Room 214',
    'Synthetic demonstration record. Research interests are illustrative only.',
    null,
    'Lecturer',
    '2019-09-02',
    null,
    'active',
    '5eed0005-0000-4000-8000-000000000001'
  )
  on conflict (id) do update
    set institution_id = excluded.institution_id,
        department_id = excluded.department_id,
        user_id = excluded.user_id,
        staff_number = excluded.staff_number,
        full_name = excluded.full_name,
        email = excluded.email,
        phone = excluded.phone,
        office = excluded.office,
        bio = excluded.bio,
        photo_url = excluded.photo_url,
        current_rank = excluded.current_rank,
        appointment_start_date = excluded.appointment_start_date,
        end_date = excluded.end_date,
        status = excluded.status,
        supervisor_id = excluded.supervisor_id;

  insert into public.staff_records (
    id, institution_id, department_id, user_id, staff_number, full_name,
    email, phone, office, bio, photo_url, current_rank,
    appointment_start_date, end_date, status, supervisor_id
  )
  values (
    '5eed0006-0000-4000-8000-000000000001',
    '5eed0000-0000-4000-8000-000000000002',
    '5eed0002-0000-4000-8000-000000000001',
    v_hod_b,
    'BIT/CS/0102',
    'Amina Sani',
    'hod@b.test',
    '+234 000 000 0201',
    'Science Block, Room 112',
    'Synthetic demonstration record. Head of Department, Computer Science.',
    null,
    'Senior Lecturer',
    '2014-02-03',
    null,
    'active',
    null
  )
  on conflict (id) do update
    set institution_id = excluded.institution_id,
        department_id = excluded.department_id,
        user_id = excluded.user_id,
        staff_number = excluded.staff_number,
        full_name = excluded.full_name,
        email = excluded.email,
        phone = excluded.phone,
        office = excluded.office,
        bio = excluded.bio,
        photo_url = excluded.photo_url,
        current_rank = excluded.current_rank,
        appointment_start_date = excluded.appointment_start_date,
        end_date = excluded.end_date,
        status = excluded.status,
        supervisor_id = excluded.supervisor_id;

  insert into public.staff_records (
    id, institution_id, department_id, user_id, staff_number, full_name,
    email, phone, office, bio, photo_url, current_rank,
    appointment_start_date, end_date, status, supervisor_id
  )
  values (
    '5eed0006-0000-4000-8000-000000000002',
    '5eed0000-0000-4000-8000-000000000002',
    '5eed0002-0000-4000-8000-000000000001',
    v_faculty_b,
    'BIT/CS/0215',
    'Daniel Okafor',
    'faculty@b.test',
    '+234 000 000 0215',
    'Science Block, Room 208',
    'Synthetic demonstration record. Research interests are illustrative only.',
    null,
    'Lecturer',
    '2018-10-01',
    null,
    'active',
    '5eed0006-0000-4000-8000-000000000001'
  )
  on conflict (id) do update
    set institution_id = excluded.institution_id,
        department_id = excluded.department_id,
        user_id = excluded.user_id,
        staff_number = excluded.staff_number,
        full_name = excluded.full_name,
        email = excluded.email,
        phone = excluded.phone,
        office = excluded.office,
        bio = excluded.bio,
        photo_url = excluded.photo_url,
        current_rank = excluded.current_rank,
        appointment_start_date = excluded.appointment_start_date,
        end_date = excluded.end_date,
        status = excluded.status,
        supervisor_id = excluded.supervisor_id;

  -- -------------------------------------------------------------------------
  -- Qualifications (unverified: no human verification action occurred)
  -- -------------------------------------------------------------------------
  insert into public.staff_qualifications (
    id, institution_id, staff_id, award, institution_name, year,
    verified, verified_by, verified_at
  )
  values
    (
      '5eed0007-0000-4000-8000-000000000001',
      '5eed0000-0000-4000-8000-000000000001',
      '5eed0005-0000-4000-8000-000000000001',
      'Doctor of Philosophy, Software Engineering',
      'Alheri University of Technology',
      2011,
      false, null, null
    ),
    (
      '5eed0007-0000-4000-8000-000000000002',
      '5eed0000-0000-4000-8000-000000000001',
      '5eed0005-0000-4000-8000-000000000002',
      'Master of Science, Computer Science',
      'Alheri University of Technology',
      2014,
      false, null, null
    ),
    (
      '5eed0007-0000-4000-8000-000000000003',
      '5eed0000-0000-4000-8000-000000000001',
      '5eed0005-0000-4000-8000-000000000002',
      'Doctor of Philosophy, Computer Science',
      'Alheri University of Technology',
      2018,
      false, null, null
    ),
    (
      '5eed0008-0000-4000-8000-000000000001',
      '5eed0000-0000-4000-8000-000000000002',
      '5eed0006-0000-4000-8000-000000000001',
      'Doctor of Philosophy, Information Systems',
      'Bakare Institute of Technology',
      2012,
      false, null, null
    ),
    (
      '5eed0008-0000-4000-8000-000000000002',
      '5eed0000-0000-4000-8000-000000000002',
      '5eed0006-0000-4000-8000-000000000002',
      'Master of Science, Computer Science',
      'Bakare Institute of Technology',
      2012,
      false, null, null
    ),
    (
      '5eed0008-0000-4000-8000-000000000003',
      '5eed0000-0000-4000-8000-000000000002',
      '5eed0006-0000-4000-8000-000000000002',
      'Doctor of Philosophy, Computer Science',
      'Bakare Institute of Technology',
      2017,
      false, null, null
    )
  on conflict (id) do nothing;

  -- -------------------------------------------------------------------------
  -- Seed Data Verification Exception (docs/ai-extraction-contract.md)
  --
  -- Exactly one qualification is created pre-verified: a canonical PhD for
  -- Musa Bello, so the accreditation dashboard has a countable doctorate.
  -- verified_at is fixed, the label is unmistakable, and the actor is the
  -- Tenant A Central Admin because canonical qualification writes are Central
  -- Admin only. The audit event is appended only when this insert creates the
  -- row, so a re-run neither duplicates the qualification nor the event.
  -- -------------------------------------------------------------------------
  insert into public.staff_qualifications (
    id, institution_id, staff_id, award, institution_name, year,
    verified, verified_by, verified_at, verification_note
  )
  values (
    '5eed0007-0000-4000-8000-000000000004',
    '5eed0000-0000-4000-8000-000000000001',
    '5eed0005-0000-4000-8000-000000000001',
    'PhD',
    'Alheri University of Technology',
    2011,
    true,
    v_admin_a,
    '2026-12-15T00:00:00Z'::timestamptz,
    'SYNTHETIC SEED - NOT REAL VERIFICATION'
  )
  on conflict (id) do nothing
  returning id into v_seed_qualification_id;

  if v_seed_qualification_id is not null then
    perform public.append_audit_event(
      '5eed0000-0000-4000-8000-000000000001',
      v_admin_a,
      'staff_qualification.seed_verified',
      'staff_qualification',
      v_seed_qualification_id,
      jsonb_build_object(
        'staff_id', '5eed0005-0000-4000-8000-000000000001',
        'qualification_id', v_seed_qualification_id,
        'award', 'PhD',
        'level', 3,
        'verified_by', v_admin_a,
        'verification_note', 'SYNTHETIC SEED - NOT REAL VERIFICATION'
      )
    );
  end if;

  -- -------------------------------------------------------------------------
  -- Programme intelligence (synthetic reference data)
  --
  -- The version and every threshold are invented for the demo. The source_ref
  -- document label is enforced by programme_benchmarks_source_ref_shape and
  -- states that these are not NUC criteria. Benchmarks are immutable, so the
  -- conflict action is DO NOTHING: an existing version is never rewritten.
  -- -------------------------------------------------------------------------
  insert into public.programme_benchmarks (
    id, institution_id, version, phd_pct_min, senior_lecturer_ratio_min,
    source_ref, created_by
  )
  values (
    '5eed000f-0000-4000-8000-000000000001',
    '5eed0000-0000-4000-8000-000000000001',
    'SYNTHETIC-MVP-2026-12',
    60.00,
    50.00,
    jsonb_build_object(
      'document', 'SYNTHETIC-MVP-2026-12 - NOT REAL NUC CRITERIA',
      'version', 'SYNTHETIC-MVP-2026-12',
      'section', 'Synthetic programme staffing thresholds'
    ),
    v_admin_a
  )
  on conflict do nothing;

  insert into public.programmes (
    id, institution_id, department_id, code, name, level,
    current_benchmark_version_id
  )
  values
    (
      '5eed0010-0000-4000-8000-000000000001',
      '5eed0000-0000-4000-8000-000000000001',
      '5eed0001-0000-4000-8000-000000000001',
      'CS',
      'BSc Computer Science',
      'undergraduate',
      '5eed000f-0000-4000-8000-000000000001'
    ),
    (
      '5eed0010-0000-4000-8000-000000000002',
      '5eed0000-0000-4000-8000-000000000001',
      '5eed0001-0000-4000-8000-000000000004',
      'BA',
      'BA Management',
      'undergraduate',
      '5eed000f-0000-4000-8000-000000000001'
    )
  on conflict (id) do update
    set institution_id = excluded.institution_id,
        department_id = excluded.department_id,
        code = excluded.code,
        name = excluded.name,
        level = excluded.level,
        current_benchmark_version_id = excluded.current_benchmark_version_id;

  insert into public.staff_programme_assignments (
    id, institution_id, staff_id, programme_id, role, teaching_load,
    assigned_by
  )
  values
    (
      '5eed0011-0000-4000-8000-000000000001',
      '5eed0000-0000-4000-8000-000000000001',
      '5eed0005-0000-4000-8000-000000000001',
      '5eed0010-0000-4000-8000-000000000001',
      'core',
      12.00,
      v_hod_a
    ),
    (
      '5eed0011-0000-4000-8000-000000000002',
      '5eed0000-0000-4000-8000-000000000001',
      '5eed0005-0000-4000-8000-000000000002',
      '5eed0010-0000-4000-8000-000000000002',
      'adjunct',
      6.00,
      v_admin_a
    )
  on conflict (staff_id, programme_id, role) do update
    set teaching_load = excluded.teaching_load,
        assigned_by = excluded.assigned_by,
        ended_at = null,
        ended_by = null,
        end_reason = null;

  -- -------------------------------------------------------------------------
  -- Appointments
  -- -------------------------------------------------------------------------
  insert into public.staff_appointments (
    id, institution_id, staff_id, rank, started_on, ended_on
  )
  values
    (
      '5eed0009-0000-4000-8000-000000000001',
      '5eed0000-0000-4000-8000-000000000001',
      '5eed0005-0000-4000-8000-000000000001',
      'Senior Lecturer',
      '2016-01-11',
      null
    ),
    (
      '5eed0009-0000-4000-8000-000000000002',
      '5eed0000-0000-4000-8000-000000000001',
      '5eed0005-0000-4000-8000-000000000002',
      'Lecturer',
      '2019-09-02',
      null
    ),
    (
      '5eed000a-0000-4000-8000-000000000001',
      '5eed0000-0000-4000-8000-000000000002',
      '5eed0006-0000-4000-8000-000000000001',
      'Senior Lecturer',
      '2017-01-09',
      null
    ),
    (
      '5eed000a-0000-4000-8000-000000000002',
      '5eed0000-0000-4000-8000-000000000002',
      '5eed0006-0000-4000-8000-000000000002',
      'Lecturer',
      '2018-10-01',
      null
    )
  on conflict (id) do nothing;

  -- -------------------------------------------------------------------------
  -- Policy versions: one active per tenant
  --
  -- Tenant A is the worked synthetic policy from docs/policy-format.md,
  -- verbatim. Tenant B uses a different threshold set with the same criterion
  -- shapes so the two tenants produce different eligibility outcomes.
  -- checksum is a placeholder overwritten by policy_versions_compute_checksum().
  -- -------------------------------------------------------------------------
  insert into public.policy_versions (
    id, institution_id, version, effective_date, rank_transition,
    document, checksum, created_by, activated_at
  )
  values (
    '5eed000b-0000-4000-8000-000000000001',
    '5eed0000-0000-4000-8000-000000000001',
    'synthetic-demo-2026.1',
    '2026-01-01',
    'lecturer_to_senior_lecturer',
    $policy_a${
      "policyVersion": "synthetic-demo-2026.1",
      "effectiveDate": "2026-01-01",
      "criteria": [
        {
          "id": "years-in-rank",
          "name": "Minimum years in current rank",
          "description": "At least three years of continuous service as Lecturer, counted from the appointment start date to the evaluation date.",
          "type": "years_in_rank",
          "requiredValue": 3,
          "weight": 0.2,
          "sourceRef": {
            "document": "SYNTHETIC DEMO Academic Staff Regulations",
            "version": "2026.1-demo",
            "section": "4.2.1",
            "page": "17"
          }
        },
        {
          "id": "doctorate",
          "name": "Doctoral qualification",
          "description": "A PhD or equivalent doctoral degree in a discipline relevant to the applicant's teaching area.",
          "type": "qualification",
          "requiredValue": "PhD",
          "weight": 0.3,
          "sourceRef": {
            "document": "SYNTHETIC DEMO Academic Staff Regulations",
            "version": "2026.1-demo",
            "section": "4.2.2",
            "page": "18"
          }
        },
        {
          "id": "indexed-publications",
          "name": "Indexed publications",
          "description": "Three human-verified publications in indexed venues, published on or before the evaluation date.",
          "type": "publication",
          "requiredValue": 3,
          "weight": 0.25,
          "sourceRef": {
            "document": "SYNTHETIC DEMO Academic Staff Regulations",
            "version": "2026.1-demo",
            "section": "4.3.1",
            "page": "21"
          }
        },
        {
          "id": "teaching-load",
          "name": "Minimum teaching load",
          "description": "At least eight load units of teaching across face-to-face and digital modes in the twelve months before the evaluation date.",
          "type": "teaching_load",
          "requiredValue": 8,
          "weight": 0.15,
          "sourceRef": {
            "document": "SYNTHETIC DEMO Academic Staff Regulations",
            "version": "2026.1-demo",
            "section": "4.4.2",
            "page": "24"
          }
        },
        {
          "id": "hybrid-delivery",
          "name": "Hybrid delivery contribution",
          "description": "Weighted hybrid load score of at least 6.0, with face-to-face load weighted 0.6 and digital load weighted 0.4.",
          "type": "hybrid_load",
          "requiredValue": 6.0,
          "weight": 0.1,
          "modeWeight": 0.6,
          "digitalWeight": 0.4,
          "sourceRef": {
            "document": "SYNTHETIC DEMO Academic Staff Regulations",
            "version": "2026.1-demo",
            "section": "4.4.4",
            "page": "25"
          }
        }
      ]
    }$policy_a$::jsonb,
    repeat('0', 64),
    v_admin_a,
    '2026-01-01T00:00:00+00'::timestamptz
  )
  on conflict (id) do nothing;

  insert into public.policy_versions (
    id, institution_id, version, effective_date, rank_transition,
    document, checksum, created_by, activated_at
  )
  values (
    '5eed000b-0000-4000-8000-000000000002',
    '5eed0000-0000-4000-8000-000000000002',
    'synthetic-demo-b-2026.1',
    '2026-01-01',
    'lecturer_to_senior_lecturer',
    $policy_b${
      "policyVersion": "synthetic-demo-b-2026.1",
      "effectiveDate": "2026-01-01",
      "criteria": [
        {
          "id": "years-in-rank",
          "name": "Minimum years in current rank",
          "description": "At least two years of continuous service as Lecturer, counted from the appointment start date to the evaluation date.",
          "type": "years_in_rank",
          "requiredValue": 2,
          "weight": 0.2,
          "sourceRef": {
            "document": "SYNTHETIC DEMO Academic Staff Regulations (Tenant B)",
            "version": "2026.1b-demo",
            "section": "5.2.1",
            "page": "12"
          }
        },
        {
          "id": "doctorate",
          "name": "Doctoral qualification",
          "description": "A PhD or equivalent doctoral degree in a discipline relevant to the applicant's teaching area.",
          "type": "qualification",
          "requiredValue": "PhD",
          "weight": 0.3,
          "sourceRef": {
            "document": "SYNTHETIC DEMO Academic Staff Regulations (Tenant B)",
            "version": "2026.1b-demo",
            "section": "5.2.2",
            "page": "13"
          }
        },
        {
          "id": "indexed-publications",
          "name": "Indexed publications",
          "description": "Two human-verified publications in indexed venues, published on or before the evaluation date.",
          "type": "publication",
          "requiredValue": 2,
          "weight": 0.25,
          "sourceRef": {
            "document": "SYNTHETIC DEMO Academic Staff Regulations (Tenant B)",
            "version": "2026.1b-demo",
            "section": "5.3.1",
            "page": "15"
          }
        },
        {
          "id": "teaching-load",
          "name": "Minimum teaching load",
          "description": "At least six load units of teaching across face-to-face and digital modes in the twelve months before the evaluation date.",
          "type": "teaching_load",
          "requiredValue": 6,
          "weight": 0.15,
          "sourceRef": {
            "document": "SYNTHETIC DEMO Academic Staff Regulations (Tenant B)",
            "version": "2026.1b-demo",
            "section": "5.4.2",
            "page": "18"
          }
        },
        {
          "id": "hybrid-delivery",
          "name": "Hybrid delivery contribution",
          "description": "Weighted hybrid load score of at least 5.0, with face-to-face load weighted 0.5 and digital load weighted 0.5.",
          "type": "hybrid_load",
          "requiredValue": 5.0,
          "weight": 0.1,
          "modeWeight": 0.5,
          "digitalWeight": 0.5,
          "sourceRef": {
            "document": "SYNTHETIC DEMO Academic Staff Regulations (Tenant B)",
            "version": "2026.1b-demo",
            "section": "5.4.4",
            "page": "19"
          }
        }
      ]
    }$policy_b$::jsonb,
    repeat('0', 64),
    v_admin_b,
    '2026-01-01T00:00:00+00'::timestamptz
  )
  on conflict (id) do nothing;

  -- -------------------------------------------------------------------------
  -- Promotion applications: one submitted application per tenant.
  --
  -- Explicit references APP-2026-0001 and APP-2026-0002 are used so the
  -- seeded rows do not depend on the sequence; the sequence is advanced below
  -- so the next generated reference starts at APP-2026-0003 or higher.
  -- -------------------------------------------------------------------------
  insert into public.promotion_applications (
    id, institution_id, reference, staff_id, policy_version_id,
    from_rank, to_rank, status, stage, submitted_at,
    created_at, updated_at
  )
  values (
    '5eed000c-0000-4000-8000-000000000001',
    '5eed0000-0000-4000-8000-000000000001',
    'APP-2026-0001',
    '5eed0005-0000-4000-8000-000000000002',
    '5eed000b-0000-4000-8000-000000000001',
    'Lecturer',
    'Senior Lecturer',
    'submitted',
    'central_review',
    '2026-11-28T10:31:00+00'::timestamptz,
    '2026-11-28T10:09:00+00'::timestamptz,
    '2026-11-28T10:31:00+00'::timestamptz
  )
  on conflict (id) do nothing;

  insert into public.promotion_applications (
    id, institution_id, reference, staff_id, policy_version_id,
    from_rank, to_rank, status, stage, submitted_at,
    created_at, updated_at
  )
  values (
    '5eed000c-0000-4000-8000-000000000002',
    '5eed0000-0000-4000-8000-000000000002',
    'APP-2026-0002',
    '5eed0006-0000-4000-8000-000000000002',
    '5eed000b-0000-4000-8000-000000000002',
    'Lecturer',
    'Senior Lecturer',
    'submitted',
    'central_review',
    '2026-12-01T09:20:00+00'::timestamptz,
    '2026-12-01T09:00:00+00'::timestamptz,
    '2026-12-01T09:20:00+00'::timestamptz
  )
  on conflict (id) do nothing;

  -- -------------------------------------------------------------------------
  -- Tenant A evidence document metadata for fixtures/documents/
  -- phd-certificate-2019.pdf (1,138 bytes; SHA-256 of the raw fixture bytes).
  -- No storage.objects row is inserted: object creation belongs to Storage.
  -- -------------------------------------------------------------------------
  insert into public.documents (
    id, institution_id, application_id, uploaded_by, object_path,
    original_filename, mime_type, size_bytes, content_sha256, deleted_at
  )
  values (
    '5eed000d-0000-4000-8000-000000000001',
    '5eed0000-0000-4000-8000-000000000001',
    '5eed000c-0000-4000-8000-000000000001',
    v_hod_a,
    '5eed0000-0000-4000-8000-000000000001/5eed000c-0000-4000-8000-000000000001/5eed000d-0000-4000-8000-000000000001.pdf',
    'phd-certificate-2019.pdf',
    'application/pdf',
    1138,
    'b00a0a728257463526355340aeab06c8c0d0ff8caa49b39b105047ec8a0858bf',
    null
  )
  on conflict (id) do nothing;

  -- -------------------------------------------------------------------------
  -- Tenant A flagged extraction from
  -- fixtures/extractions/phd-certificate-2019.messy.json with the server-
  -- assigned validationStatus values required by the shape trigger:
  --   mismatch:       certificate.issue_date (M2, 2019 vs 2018)
  --   low_confidence: qualification.year, certificate.serial
  --   unreadable:     staff.date_of_birth, publication.title/venue/year
  --   valid:          the remaining six fields
  -- Row status is flagged. verified_by/verified_at stay null; no human has
  -- verified this extraction.
  -- -------------------------------------------------------------------------
  insert into public.document_extractions (
    id, institution_id, document_id, model, prompt_version,
    extracted_at, status, fields, verified_by, verified_at
  )
  values (
    '5eed000e-0000-4000-8000-000000000001',
    '5eed0000-0000-4000-8000-000000000001',
    '5eed000d-0000-4000-8000-000000000001',
    'fixture-extract-v1',
    'extract-v1',
    '2026-11-28T10:22:00+00'::timestamptz,
    'flagged',
    $fields$[
      {
        "fieldName": "staff.full_name",
        "value": "Chiamaka Eze",
        "confidence": 0.98,
        "validationStatus": "valid",
        "sourcePage": 1,
        "sourceBbox": { "x": 0.21, "y": 0.2, "w": 0.34, "h": 0.04 }
      },
      {
        "fieldName": "staff.staff_id",
        "value": "AUT/CS/0194",
        "confidence": 0.95,
        "validationStatus": "valid",
        "sourcePage": 1,
        "sourceBbox": { "x": 0.21, "y": 0.25, "w": 0.26, "h": 0.035 }
      },
      {
        "fieldName": "staff.date_of_birth",
        "value": null,
        "confidence": 0,
        "validationStatus": "unreadable",
        "sourcePage": 1,
        "sourceBbox": { "x": 0.21, "y": 0.295, "w": 0.2, "h": 0.03 }
      },
      {
        "fieldName": "appointment.rank",
        "value": "Lecturer",
        "confidence": 0.91,
        "validationStatus": "valid",
        "sourcePage": 1,
        "sourceBbox": { "x": 0.21, "y": 0.33, "w": 0.24, "h": 0.035 }
      },
      {
        "fieldName": "appointment.start_date",
        "value": "2019-09-02",
        "confidence": 0.88,
        "validationStatus": "valid",
        "sourcePage": 1,
        "sourceBbox": { "x": 0.21, "y": 0.37, "w": 0.24, "h": 0.035 }
      },
      {
        "fieldName": "qualification.award",
        "value": "Doctor of Philosophy",
        "confidence": 0.94,
        "validationStatus": "valid",
        "sourcePage": 1,
        "sourceBbox": { "x": 0.21, "y": 0.41, "w": 0.42, "h": 0.045 }
      },
      {
        "fieldName": "qualification.institution",
        "value": "Alheri University of Technology",
        "confidence": 0.88,
        "validationStatus": "valid",
        "sourcePage": 1,
        "sourceBbox": { "x": 0.21, "y": 0.46, "w": 0.5, "h": 0.04 }
      },
      {
        "fieldName": "qualification.year",
        "value": 2018,
        "confidence": 0.66,
        "validationStatus": "low_confidence",
        "sourcePage": 1,
        "sourceBbox": { "x": 0.62, "y": 0.46, "w": 0.11, "h": 0.035 }
      },
      {
        "fieldName": "certificate.issue_date",
        "value": "2019-11-14",
        "confidence": 0.93,
        "validationStatus": "mismatch",
        "sourcePage": 1,
        "sourceBbox": { "x": 0.22, "y": 0.58, "w": 0.22, "h": 0.035 }
      },
      {
        "fieldName": "certificate.serial",
        "value": "AUT/PhD/2019/0417",
        "confidence": 0.58,
        "validationStatus": "low_confidence",
        "sourcePage": 1,
        "sourceBbox": { "x": 0.62, "y": 0.58, "w": 0.26, "h": 0.035 }
      },
      {
        "fieldName": "publication.title",
        "value": null,
        "confidence": 0,
        "validationStatus": "unreadable",
        "sourcePage": 1,
        "sourceBbox": { "x": 0.21, "y": 0.67, "w": 0.56, "h": 0.04 }
      },
      {
        "fieldName": "publication.venue",
        "value": null,
        "confidence": 0,
        "validationStatus": "unreadable",
        "sourcePage": 1,
        "sourceBbox": { "x": 0.21, "y": 0.72, "w": 0.46, "h": 0.035 }
      },
      {
        "fieldName": "publication.year",
        "value": null,
        "confidence": 0,
        "validationStatus": "unreadable",
        "sourcePage": 1,
        "sourceBbox": { "x": 0.62, "y": 0.72, "w": 0.11, "h": 0.03 }
      }
    ]$fields$::jsonb,
    null,
    null
  )
  on conflict (id) do nothing;

  -- Advance the reference sequence past the two explicit references, without
  -- moving it backwards if the local database already issued later numbers.
  perform setval(
    'public.promotion_application_reference_seq',
    greatest(
      2,
      (select last_value from public.promotion_application_reference_seq)
    ),
    true
  );
end;
$seed$;

commit;
