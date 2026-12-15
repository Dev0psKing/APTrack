-- =============================================================================
-- 20261215_120800_staff_read_policy_hardening.sql
--
-- Purpose
--   Restore the literal cross-cutting predicate required by the permissions
--   matrix on the two child staff tables. 20261215_120200_staff_domain.sql
--   scoped staff_qualifications_read and staff_appointments_read only through an
--   EXISTS subquery over staff_records. That was safe in practice because the
--   subquery is itself subject to staff_records RLS, but docs/permissions-
--   matrix.md cross-cutting rule 1 requires every policy predicate to include
--   `institution_id = public.current_institution_id()` explicitly.
--
-- Contracts
--   docs/permissions-matrix.md  "Cross-cutting rules" item 1, staff_records
--     Read row; the matrix wins where code disagrees, so the prior policies are
--     corrected here without editing the applied migration.
--
-- Design notes
--   1. The policy names and the read semantics are unchanged: a qualification
--      or appointment is visible exactly when its institution matches the
--      caller's claim and its staff_records row is visible under that table's
--      policy (Faculty own, HoD own department, Central Admin own institution,
--      all scoped by institution_id).
--   2. No schema, column, grant or trigger changes. The migration only drops
--      and recreates the two SELECT policies inside one transaction.
--
-- Rollback (not auto-executed; restores the 20261215_120200 definitions)
--   begin;
--   drop policy if exists staff_qualifications_read on public.staff_qualifications;
--   create policy staff_qualifications_read
--     on public.staff_qualifications
--     for select
--     to authenticated
--     using (exists (
--       select 1 from public.staff_records s where s.id = staff_id
--     ));
--   drop policy if exists staff_appointments_read on public.staff_appointments;
--   create policy staff_appointments_read
--     on public.staff_appointments
--     for select
--     to authenticated
--     using (exists (
--       select 1 from public.staff_records s where s.id = staff_id
--     ));
--   commit;
-- =============================================================================

begin;

drop policy if exists staff_qualifications_read on public.staff_qualifications;

create policy staff_qualifications_read
  on public.staff_qualifications
  for select
  to authenticated
  using (
    institution_id = public.current_institution_id()
    and exists (
      select 1
      from public.staff_records s
      where s.id = staff_id
        and s.institution_id = staff_qualifications.institution_id
    )
  );

drop policy if exists staff_appointments_read on public.staff_appointments;

create policy staff_appointments_read
  on public.staff_appointments
  for select
  to authenticated
  using (
    institution_id = public.current_institution_id()
    and exists (
      select 1
      from public.staff_records s
      where s.id = staff_id
        and s.institution_id = staff_appointments.institution_id
    )
  );

commit;
