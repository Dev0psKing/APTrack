# MVP Acceptance Criteria

One vertical slice. If this slice passes, the MVP is demonstrable. Nothing outside this document counts
as done.

**Title: MVP Vertical Slice: Promotion Workflow with Tamper-Evident Audit**

Scope: synthetic data only. Two seeded tenants with different policy criteria. One complete programme
and one deliberately incomplete programme. Academic promotion only, Lecturer to Senior Lecturer.

## Preconditions

| Item | Value |
|---|---|
| Tenants | Tenant A and Tenant B, seeded by `pnpm db:seed` |
| Users | `faculty@a.test`, `hod@a.test`, `admin@a.test`, and the Tenant B equivalents |
| Policy | `synthetic-demo-2026.1` active for Tenant A, a different threshold set active for Tenant B |
| Fixtures | `fixtures/documents/phd-certificate-2019.pdf` (synthetic), `fixtures/extractions/*.json` |
| Prompt version | `extract-v1` |
| Runtime | Local Supabase (`supabase start`), seeded, no live provider required |

The mismatch fixture is synthetic: the certificate states an issue date of `2019-11-14` while the staff
profile records the qualification year as `2018`.

## Steps

| # | Actor | Action | Expected result | RLS assertion | Audit event |
|---|---|---|---|---|---|
| 1 | HoD | Logs in and opens the staff registry. | Only staff in the caller's department are listed. Tenant B names never appear. The department filter is server-applied, not client-applied. | A direct query with the HoD token returns zero rows from the other department and zero rows from Tenant B. | None |
| 2 | HoD | Creates a synthetic staff profile, uploads `phd-certificate-2019.pdf`, and submits the application on the staff member's behalf. | Staff row and application row are created with the HoD's `institution_id`. The document lands at `{institution_id}/{application_id}/{document_id}.pdf` in a private bucket. The application moves `draft` to `submitted` at `stage = 'central_review'`; the HoD submission is the departmental stage for this slice. | The upload path is rejected if it names another institution. The application cannot reference a staff record outside the department. | `staff_record.created`, `document.uploaded`, `application.created`, `application.submitted` |
| 3 | Central Admin | Opens the extraction queue. | One extraction row with `status = 'flagged'`, `prompt_version = 'extract-v1'`, and every requested field present. Each field shows a confidence between 0 and 1 and a source page and bbox. The demo run uses the cached fixture, not a live provider call. | HoD and Faculty tokens read zero rows from `document_extractions`. | None |
| 4 | Central Admin | Opens the flagged extraction. | `certificate.issue_date` has `validationStatus = 'mismatch'` because its year differs from `qualification.year`. The UI shows page 1 and an overlay rectangle at the fixture's normalised bbox. Clicking the field opens the page image with the rectangle visible. | The document is readable only through a signed URL scoped to Tenant A. | None |
| 5 | Central Admin | Confirms the correct value with a written reason. | Verification is blocked until the reason is at least 8 characters. After submission, `status = 'verified'`, `verified_by` is the Central Admin, `verified_at` is set, `humanOverride` holds the corrected value, and the model's original `value` is unchanged. | Faculty and HoD cannot execute `verify_document_extraction`. | `extraction.overridden`, containing the reason and every override reason |
| 6 | Central Admin | Approves the promotion. | `promotion_applications.status = 'approved'`, `decision_at` is set, and `policy_version_id` still points at the version the application was judged against. The approval cannot proceed if the extraction is still `flagged`. | The approval function rejects a caller from another institution. | `application.approved`, containing the policy version and the decision comment |
| 7 | Central Admin | Opens the Tamper-Evident Audit Log. | Events are ordered by `seq` with no gaps from 1 to N. Each row's `prev_hash` equals the previous row's `hash`. The tooltip shows the stored hash, the recomputed hash and a Verified state. `verify_audit_chain(institution_id)` returns `valid = true`. | HoD and Faculty tokens read zero rows from `audit_events`; they use the application timeline instead. | None (read-only) |
| 8 | Any role | Toggles light and dark mode with a half-filled form on screen. | `data-theme` flips, the cookie persists across reload, and the form values and scroll position survive. Body text contrast is at least 4.5:1 and the focus ring at least 3:1 in both modes. There is no flash of the wrong theme on reload. | No data is refetched or re-scoped by the toggle. | None |

## Pass criteria

1. All 8 steps complete without an uncaught error and with zero console errors.
2. RLS prevents cross-tenant access at each step. The pgTAP suite is green, and every response in the
   run contains only the caller's institution.
3. The audit chain validates end to end for both tenants. `verify_audit_chain` returns `valid = true`,
   and the tamper test in `supabase/tests/audit.test.sql` reports the correct `first_invalid_seq` after
   an in-transaction mutation.
4. Field-level confidence correctly reflects extraction quality. The messy fixture yields at least one
   `low_confidence` field and one `mismatch`; the clean fixture yields all `valid`.
5. The override reason is recorded in the audit trail. The exact string submitted in step 5 appears in
   the `extraction.overridden` event content.
6. The Playwright test `e2e/vertical-slice.spec.ts` covers all 8 steps and passes in CI against a seeded
   local Supabase.

## Fail criteria

1. Any step requires manual database intervention.
2. Cross-tenant data is visible at any step.
3. The audit chain is broken, unverifiable, or can be mutated by a user role.
4. Offline caching is attempted. It is out of scope.
5. Any test is skipped, marked `.only`, or excluded from CI.
6. The demo run requires a live AI provider call.

## Evidence to capture

- Playwright trace and video for the full run.
- pgTAP output for `rls.test.sql`, `permissions.test.sql` and `audit.test.sql`.
- `verify_audit_chain` output for Tenant A and Tenant B.
- Screenshot of the mismatch overlay with the source page and bbox.
- The `extraction.overridden` audit event JSON, showing the reason.
- `resolveTheme` unit test output for both tenants in both modes.

## Test mapping

| Step | Playwright | pgTAP | Unit |
|---|---|---|---|
| 1 | `e2e/vertical-slice.spec.ts` registry scope | `rls.test.sql` cross-department read | none |
| 2 | create, upload, submit | `permissions.test.sql` create scope | storage path builder |
| 3 | extraction queue render | `permissions.test.sql` extraction read | threshold mapping, status derivation |
| 4 | mismatch overlay | none | cross-field rules M1 to M4 |
| 5 | override form, reason validation | `audit.test.sql` one event per verification | override validation |
| 6 | approval | `permissions.test.sql` approve scope | policy version pinning |
| 7 | chain table and tooltip | `audit.test.sql` tamper detection | none |
| 8 | theme toggle, state retention | none | `theme.test.ts` contrast vectors |

## Scope notes

- This slice runs **applicant (Faculty) → HoD → Central Admin**. The Faculty Committee reviewer stage in
  `docs/mvp-plan.md` has no role in the permissions contract and is deferred. Adding it is a contract
  change requiring a fourth role, new policies and new tests.
- Print CSS for the accreditation report is a Week 5 deliverable and is not part of this slice.
- Server-side PDF generation, email, billing and tenant provisioning are out of scope.

## Definition of done

- All six pass criteria hold on a clean clone with `pnpm install --frozen-lockfile && pnpm db:migrate &&
  pnpm db:seed && pnpm test && pnpm test:db && pnpm test:e2e`.
- A manual walkthrough by the Integration Owner reproduces the eight steps without a database console.
- No file outside the ownership map in `AGENTS.md` was changed to make the slice pass.
