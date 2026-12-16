# Permissions Matrix

Authoritative authorisation contract for the APTrack MVP. Row Level Security policies, `SECURITY
DEFINER` function guards and pgTAP tests must implement this table exactly. Where this table and any
code disagree, this table wins and the code is a defect.

## Roles

| Role | Definition | Scope |
|---|---|---|
| **Faculty** | An academic staff member, and the applicant in a promotion case. | Own staff record and own applications only. |
| **HoD** | Head of Department. | Every staff record and application in the caller's department. |
| **Central Admin** | Institution-level administrator. | Every department in the caller's institution. |

`service_role` is **not** a user role. It exists for migrations, seed scripts and the extraction worker.
It is never used in a request path and never granted to a browser.

Claims are read from `auth.jwt() -> 'app_metadata'`:

- `institution_id` (uuid)
- `role` (`faculty`, `hod`, `central_admin`)
- `department_id` (uuid, required for `hod`)

Claims are written only by the Supabase custom access token hook. No client can set them.

## Legend

| Symbol | Meaning |
|---|---|
| `Yes (own)` | Only rows where `staff_records.user_id = public.current_user_id()`, the application belongs to the caller, or the document was uploaded by the caller. |
| `Yes (dept)` | Only rows where `department_id` equals the caller's `app_metadata.department_id`. |
| `Yes (inst)` | Only rows where `institution_id` equals the caller's `app_metadata.institution_id`. |
| `No` | Denied. No policy and no grant. Deny is the default for anything absent from this table. |

## Matrix

| Resource | Action | HoD | Faculty | Central Admin | Notes |
|---|---|---|---|---|---|
| `staff_records` | Read | Yes (dept) | Yes (own) | Yes (inst) | Faculty cannot view other faculty records. HoD cannot read another department. |
| `staff_records` | Create | Yes (dept) | No | Yes (inst) | Faculty cannot create a record. This blocks self-asserted qualifications. HoD creates only inside own department. |
| `staff_records` | Update (contact) | Yes (dept) | Yes (own) | Yes (inst) | Contact fields only: `phone`, `office`, `bio`, `photo_url`. Enforced by `update_staff_record_contact()`. |
| `staff_records` | Update (administrative) | Yes (dept) | No | Yes (inst) | `end_date`, `status` and `supervisor_id` only. Enforced by `update_staff_record_admin()`. |
| `staff_records` | Update (canonical) | No | No | Yes (inst) | Rank, qualifications, appointments. Only the Central Admin, and only from a verified extraction via `promote_extraction_to_staff()`. HoD never edits canonical fields. |
| `staff_records` | Delete | No | No | No | No role has DELETE. A record is closed with `end_date`, never removed. |
| `programmes` | Read | Yes (dept) | No | Yes (inst) | Seeded reference data. HoD reads only programmes in their own department. No user write path. |
| `staff_programme_assignments` | Read | Yes (inst) | Yes (own) | Yes (inst) | HoD reads every assignment in the institution. Faculty reads only their own, resolved through `staff_records.user_id = public.current_user_id()`, never `staff_programme_assignments.staff_id = public.current_user_id()`. |
| `staff_programme_assignments` | Create / Update | Yes (dept) | No | Yes (inst) | RPC only. HoD may assign within their own department, or assign their own department's staff to any programme. A repeat call upserts on `(staff_id, programme_id, role)` and updates `teaching_load`. Tenant and actor come from claims, never arguments. Audited as `staff_programme.assigned`. |
| `staff_programme_assignments` | Delete | No | No | No | No hard delete. End an assignment with `unassign_staff_from_programme()`, audited as `staff_programme.unassigned`. |
| `programme_benchmarks` | Read | Yes (inst) | No | Yes (inst) | Versioned reference data. Immutable once created. |
| `programme_benchmarks` | Create | No | No | Yes (inst) | New row per version, never updated in place. Tenant comes from `current_institution_id()`, never a parameter. Repoint a programme with `repoint_programme_benchmark()`, audited as `programme.benchmark_repointed`. |
| `promotion_applications` | Create | Yes (dept) | Yes (own) | Yes (inst) | Faculty creates own application. HoD creates on behalf of department staff. |
| `promotion_applications` | Read | Yes (dept) | Yes (own) | Yes (inst) | Faculty cannot read another applicant's case. |
| `promotion_applications` | Update (draft) | Yes (dept) | Yes (own) | Yes (inst) | Only while `status = 'draft'`. Calls `update_promotion_draft()` to replace the `data` JSON object. Audited as `application.draft_updated`. Submitted applications are immutable except review fields. |
| `promotion_applications` | Update (review) | Yes (dept) | No | Yes (inst) | Only `decision`, `comment`, `stage`. HoD only while `status = 'submitted'` and `stage = 'hod_review'`. In the MVP slice the HoD submission advances the stage to `central_review`. |
| `promotion_applications` | Submit | Yes (dept) | Yes (own) | No | Central Admin approves; it does not submit. Audited as `application.submitted`. |
| `promotion_applications` | Approve | No | No | Yes (inst) | Terminal decision. Calls `approve_promotion_application()`. Audited as `application.approved`. |
| `promotion_applications` | Return | Yes (dept) | No | Yes (inst) | Requires a comment of at least 8 characters. Audited as `application.returned`. |
| `documents` | Upload | Yes (dept) | Yes (own) | Yes (inst) | PDF, PNG or JPEG, maximum 20 MB. Storage path is `{institution_id}/{application_id}/{document_id}.{ext}`. |
| `documents` | Read | Yes (dept) | Yes (own) | Yes (inst) | Signed URLs only, 5-minute expiry. Bucket policy mirrors this row. |
| `documents` | Delete | Yes (own uploads) | Yes (own) | No | Soft delete only (`deleted_at`), and only while the application is `draft` or `returned`. Uploader only. The object is retained. Audited as `document.soft_deleted`. Central Admin cannot delete evidence. |
| `document_extractions` | Create | No | No | No | System only: the extraction worker using `service_role`. Never a user role. |
| `document_extractions` | Read | No | No | Yes (inst) | The extraction queue is a Central Admin surface. HoD sees the derived `evidence_status` on the application, never raw model output. |
| `document_extractions` | Verify | No | No | Yes (inst) | Accept, correct or reject. Calls `verify_document_extraction()`. Audited as `extraction.verified` or `extraction.overridden`. |
| `document_extractions` | Update | No | No | No | `value` is never mutated. A human decision is additive, in `humanOverride`. |
| `document_extractions` | Delete | No | No | No | Retained for audit and for the verification trail. |
| `document_extraction_cache` | Read / Write | No | No | No | Worker only, via `service_role`. Never shared across institutions. |
| `audit_events` | Read | No | No | Yes (inst) | Central Admin surface only. HoD and Faculty see the application timeline, derived from application rows, not the audit table. |
| `audit_events` | Verify (chain) | No | No | Yes (inst) | Read-only recomputation via `verify_audit_chain()`. A scoped reader would compute `lag()` over a partial sequence and report false mismatches. |
| `audit_events` | Insert | No | No | No | Only `append_audit_event()` inside a business RPC. Execute is revoked from `authenticated` and `anon`. |
| `audit_events` | Update / Delete / Truncate | No | No | No | Revoked at grant level. The mutation trigger raises even for the table owner. |
| `institution_config` | Read | Yes (inst) | Yes (inst) | Yes (inst) | Read view over the configurable columns of `institutions`: brand colours, theme defaults and department list. |
| `institution_config` | Update | No | No | Yes (inst) | Writes go through `update_institution_config()`. Audited as `institution_config.updated`. |
| `policy_versions` | Read | Yes (inst) | Yes (inst) | Yes (inst) | Applicants must see the criteria before starting (demo beat 1). |
| `policy_versions` | Create | No | No | Yes (inst) | A new row per version. Never edited in place. |
| `policy_versions` | Activate | No | No | Yes (inst) | Exactly one active version per institution and rank transition. Audited as `policy_version.activated`. |
| `policy_versions` | Update | No | No | No | Immutable once created. Supersede with a new version. |
| `policy_versions` | Delete | No | No | No | Retained. Applications reference `policy_version_id`. |
| `institutions` | Read | Yes (inst) | Yes (inst) | Yes (inst) | A user reads only the institution named in their claims. |
| `institutions` | Update | No | No | Yes (inst) | Branding and configuration. Audited. |
| `user_roles` | Read | Yes (own) | Yes (own) | Yes (inst) | A user can read their own role assignment. |
| `user_roles` | Write | No | No | Yes (inst) | `user_roles` is the admin-facing source. The access-token hook copies `role`, `institution_id` and `department_id` into `app_metadata`. No self-escalation. |

## Application stages

`draft` → `hod_review` → `central_review` → terminal `approved` or `returned`.

The MVP slice starts at `draft`. The HoD creates and submits, which advances the application to
`central_review`, and the Central Admin records the terminal decision. `hod_review` exists for the full
workflow, where a different HoD reviews an application the applicant submitted.

## Helper functions

Policies never parse raw claims inline. They call four stable helpers, which return `null` when a claim
is absent **or malformed**, so a bad claim matches no row instead of raising a cast error:

```sql
create or replace function public.try_uuid(p_value text) returns uuid
language sql immutable
as $$
  select case
    when p_value ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    then p_value::uuid
  end
$$;

create or replace function public.current_institution_id() returns uuid
language sql stable
as $$ select public.try_uuid(auth.jwt() -> 'app_metadata' ->> 'institution_id') $$;

create or replace function public.current_role() returns text
language sql stable
as $$ select nullif(auth.jwt() -> 'app_metadata' ->> 'role', '') $$;

create or replace function public.current_department_id() returns uuid
language sql stable
as $$ select public.try_uuid(auth.jwt() -> 'app_metadata' ->> 'department_id') $$;

create or replace function public.current_user_id() returns uuid
language sql stable
as $$ select public.try_uuid(
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    auth.jwt() ->> 'sub'
  )
) $$;
```

`current_user_id()` exists because Supabase's `auth.uid()` casts `request.jwt.claim.sub` to `uuid`
without a guard, so a malformed subject raises 22P02 instead of matching no row. The helper mirrors
`auth.uid()`'s precedence and routes the subject through `try_uuid`. Policies and `SECURITY DEFINER`
functions read the caller through it, never through `auth.uid()` directly.

They are `security invoker` (the default), read only the JWT, and never query a table, so they cannot
leak data or recurse into RLS.

## Cross-cutting rules

1. Every policy predicate includes `institution_id = public.current_institution_id()`.
2. Deny by default. No tenant-scoped user policy may use `USING (true)`. The single exception is the
   owner-only INSERT policy on `audit_events` in ADR-003, which admits only the `SECURITY DEFINER` writer.
3. Every tenant-owned table that a user role can read uses `ENABLE ROW LEVEL SECURITY` **and**
   `FORCE ROW LEVEL SECURITY`. Tables reachable only by a `SECURITY DEFINER` function or
   `service_role` (`audit_chain_heads`, `document_extraction_cache`) use `ENABLE ROW LEVEL SECURITY`
   plus a full revoke, so no user role can reach them with or without a policy.
4. `authenticated` holds `SELECT` on the staff domain and no write grant. Canonical writes go through
   `SECURITY DEFINER` functions that re-check role, institution and department inside the function body.
5. A `SECURITY DEFINER` function sets `search_path = ''` and fully qualifies every identifier.
6. Storage bucket policies mirror the `documents` rows. A signed URL is issued only after the table
   policy allows the read.
7. No role can grant itself another role, change its own `institution_id`, or change its own
   `department_id`.
8. Soft delete only. `documents.deleted_at` and `staff_records.end_date` replace DELETE.
9. Cross-tenant access must fail at the database even if an API route is wrong. A route that forgets a
   filter still returns zero rows.

## Explicit denials

- No role has `DELETE` on `audit_events` or `staff_records`.
- HoD and Faculty cannot read `audit_events`; the log is a Central Admin surface.
- Faculty cannot read another faculty member's record or application.
- Faculty cannot edit rank, qualifications or appointments.
- HoD cannot read or write outside own department.
- Central Admin cannot delete evidence or mutate a verified extraction.
- No user role can insert an audit event directly.

## Verification

`supabase/tests/permissions.test.sql` drives this matrix as data: one row per
`(role, resource, action, expected)` triple, executed with a forged JWT per role. A missing policy and a
missing test both fail the suite. The RLS suite in `supabase/tests/rls.test.sql` additionally asserts
that every table carrying `institution_id` has RLS enabled and at least one policy.

## Open item

This matrix defines three user roles. The MVP vertical slice therefore runs **applicant (Faculty) →
HoD → Central Admin**. The Faculty Committee reviewer stage described in `docs/mvp-plan.md` has no role
in this contract and is out of scope for the slice. Adding it is a contract change: a fourth column, a
fourth claim value, new policies and new tests. It must be approved by the Team Lead before any agent
builds against it.
