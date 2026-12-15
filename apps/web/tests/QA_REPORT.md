# APTrack QA and Integration Test Report

- **Date:** 2026-12-15
- **Owner:** QA & Integration Test Engineer
- **Scope:** MVP vertical slice, contracts in `docs/**`, and the QA-owned test assets in
  `supabase/tests/**` (validated, owned by DB Agent), `apps/web/fixtures/**`, `apps/web/tests/**`,
  `apps/web/e2e/**`, `apps/web/playwright.config.ts`, and `apps/web/vitest.config.ts`.
- **Layout note:** The Next.js app and QA assets live in `apps/web`. Paths such as `src/...`,
  `tests/...`, `e2e/...` and app config files below are relative to `apps/web` unless prefixed with
  `supabase/` or `docs/`. Root `pnpm` commands delegate to `@aptrack/web`.

## Verdict

The repository currently proves the SQL schema and RLS contract at the database level, the
deterministic policy evaluator, the extraction scoring/cache/verification libraries, theme contrast,
and the UI vertical slice **against synthetic demo data**. It does **not** yet prove the MVP vertical
slice end to end.

The request path has no authentication/session middleware, API route handlers, mutation Server
Actions, extraction client, or signed-URL handler. All app pages read
`src/lib/ui/demo-data.ts` and report missing handlers instead of writing. Database-backed acceptance
criteria are therefore blocked, not passed. The draft-update gap in
`supabase/tests/permissions.test.sql` is resolved by
`supabase/migrations/20261215_120900_promotion_draft_update.sql`, and all six SQL suites pass under
local psql validation with the pgTAP-compatible shim; the local `pnpm test:db` command has still not
been run because a Docker/Supabase stack is unavailable in this environment.

## Gate results

| Gate | Command | Result | Notes |
|---|---|---|---|
| Typecheck | `pnpm typecheck` (`tsc --noEmit`, TypeScript 7.0.2) | **Pass** | Exit 0. |
| Lint | `pnpm lint` (`oxlint --nextjs-plugin --deny-warnings .`, oxlint 1.98.0) | **Pass** | Passed on the final working tree; see "Gate log" below. |
| Unit and contract tests | `pnpm test` (Vitest 5.1.2) | **Pass** | 12 files, **266 tests passed**, 0 failed, 0 pending. |
| Policy evaluator coverage | `node apps/web/tests/coverage/run-policy-coverage.mjs` | **Pass** | 8 tests, **100.00% line / branch / function** for `src/lib/policy/evaluate.ts` and `src/lib/policy/internal.ts` only. |
| Production build | `pnpm build` (Next.js 16.5.1) | **Pass** | `.next` produced; E2E runs against `next start -p 3123`. |
| Playwright vertical slice | `pnpm test:e2e` | **Pass against demo data** | 15 tests passed on the final run, 0 failed, 0 skipped. This is a demo-data run, not a seeded-DB run. |
| SQL validation, disposable Postgres | Local PG 18.4 cluster on port 55432 with a temporary pgTAP shim | **Pass under local shim** | `rls` 164/164, `permissions` 164/164, `audit` 47/47, `extraction` 84/84, `storage` 20/20, `audit_concurrency` 10/10 structural; 0 failed assertions. |
| Supabase pgTAP command | `pnpm test:db` (`supabase test db`) | **Not run** | Docker/local Supabase stack is absent. The CI proposal runs this on a disposable local Supabase stack. |
| Database-backed E2E | Playwright against seeded local Supabase | **Blocked** | No auth/session, API, or Server Action request paths exist yet; seed SQL and Drizzle config exist at the DB layer only. |
| Failure video | Playwright `video` | **Environment-limited** | Bundled ffmpeg is not installed locally. Screenshots/traces are retained on failure; `APTRACK_E2E_VIDEO=1` turns on failure video after ffmpeg is provisioned (CI proposal sets it). |

### Gate log

Final gate runs were executed on the working tree after the DB Agent's `src/db/schema.ts` and
draft-update migration, the Frontend Agent's D1-D5 fixes, and the QA test/doc updates. The commands
and observed results are:

- `pnpm typecheck` -> exit 0.
- `pnpm lint` -> exit 0.
- `pnpm test` -> 12 files, 266 tests passed.
- `node apps/web/tests/coverage/run-policy-coverage.mjs` -> 8 tests, 100% policy coverage table.
- `pnpm build` -> exit 0, routes built as dynamic; `/icon.svg` present.
- `pnpm test:e2e` -> 15 passed, zero unexpected console errors; only the deliberate theme-save 500
  test explicitly allowlists its own expected server error.

The local SQL validation used a disposable cluster and a temporary pgTAP-compatible shim because
the pgtap extension is not installed in that cluster. Assertion counts were verified from the raw
psql output: all six suites matched their planned counts with every assertion `ok` and zero `not ok`
lines. These SQL outputs are local evidence only and are not committed; `pnpm test:db` against real
Supabase Postgres with the real pgtap extension remains the authoritative gate.

## SQL and RLS validation

| Suite | Assertions | Result | Coverage |
|---|---|---|---|
| `supabase/tests/rls.test.sql` | 164 planned, 164 `ok` | **Pass** | Schema table inventory, `institution_id` on tenant-owned tables, RLS enabled, role scope for Tenant A/B, cross-department and cross-tenant read isolation. |
| `supabase/tests/audit.test.sql` | 47 planned, 47 `ok` | **Pass** | 15 action enum values, append-only UPDATE/DELETE/TRUNCATE triggers, hash-chain append, tamper detection (`first_invalid_seq` at seq 2 for payload tamper and seq 3 for `prev_hash` tamper), `verify_audit_chain` valid for Tenant A and Tenant B, role rejection on `verify_audit_chain`, audit validity view, `extraction.overridden` audit outcome. |
| `supabase/tests/extraction.test.sql` | 84 planned, 84 `ok` | **Pass** | Extraction role grants, threshold/status derivation, cross-field mismatch handling, verification function permissions and outcomes, model value preservation plus `humanOverride`, audit events, promotion to staff record, tenant B untouched. |
| `supabase/tests/storage.test.sql` | 20 planned, 20 `ok` | **Pass (with temporary storage grants)** | Storage bucket path isolation, tenant/role read scope, server-derived upload path, cross-tenant and non-owned path rejection, delete/overwrite protection. This required Supabase-like storage schema/grants from the disposable-cluster bootstrap; real Supabase local must confirm the same grants. |
| `supabase/tests/audit_concurrency.test.sql` | 10 planned, 10 `ok` | **Pass (structural)** | SECURITY DEFINER/search_path, `FOR UPDATE` chain-head lock, trigger/function shape. A real two-connection race proof was not run; see Manual steps. |
| `supabase/tests/permissions.test.sql` | 164 planned, 164 `ok` | **Pass** | Full matrix and scope coverage, including `promotion_applications` Update (draft) for `hod`, `faculty`, and `central_admin` through `update_promotion_draft()`. |

### Resolved draft-update gap (D6)

The contract/implementation gap is closed. `supabase/migrations/20261215_120900_promotion_draft_update.sql`
adds the object-constrained `data` JSON payload column to `promotion_applications`, enumerates
`application.draft_updated` in `audit_action_types`, and defines the authenticated
`update_promotion_draft(uuid, jsonb)` SECURITY DEFINER RPC with scope/status checks and an atomic
hash-chained audit append. `docs/permissions-matrix.md`, `docs/architecture-decisions.md`,
`src/db/schema.ts`, `src/lib/ui/view-types.ts`, and the audit/static-guard tests were updated in
sync. The three previously failing permission assertions now pass.

## Vitest unit and contract suites

`pnpm test` discovered both QA suites in `tests/**` and Backend Agent library suites in
`src/lib/**`; Playwright specs, fixtures, and the Node coverage harness are intentionally handled by
their own runners, not excluded tests.

| Suite | Tests | What it proves |
|---|---|---|
| `tests/extraction-fixtures.test.ts` | 11 | Synthetic PDF byte/cache identity, clean/messy/unreadable fixture outcomes, field scores, status precedence, model values preserved, cache key isolation across institution/hash/prompt version, 30-day TTL boundary, refusal to cache unreadable or below-floor extractions. |
| `tests/policy-evaluator-contract.test.ts` | 36 | Policy evaluator contract across criterion types and validation, determinism, version pinning behavior, input fault handling, schema and result construction. |
| `tests/resilience.test.ts` | 24 | Malformed model output rejection, unreadable honesty, cacheability floor, cross-field rules, corrupt stored field JSON rejection, verification request validation including reason length, overrides, duplicate/unknown/extra properties, UUID checks. |
| `tests/static-guards.test.ts` | 15 | Request-path ADR-001 containment (no runtime `@/db`, drizzle or `/db` imports from `src/app`, `src/components`, `src/lib`; no service-role key in `src/**`); ADR-002 theme literal containment, no preset reference in UI, layout token blocks, theme toggle rollback/no-reload wiring; ADR-003 audit naming, audit UI free of client hashing, action enum parity with migration; test harness rails (no focused/skipped/todo markers in owned specs, pinned scripts, Playwright artifacts/forbidOnly, Vitest discovery). |
| `tests/theme.test.ts` | 26 | Seeded tenant light/dark contrast targets (4.5:1 text, 3:1 focus ring, 1.5:1 border), deterministic token resolution, default palettes, parsing/conversion/contrast primitives, CSS custom property emission. |
| `src/lib/policy/evaluate.test.ts` | 46 | Backend-owned policy evaluator tests. |
| `src/lib/policy/schema.test.ts` | 24 | Backend-owned policy JSON schema tests. |
| `src/lib/extraction/cache.test.ts` | 13 | Backend-owned extraction cache tests. |
| `src/lib/extraction/rules.test.ts` | 15 | Backend-owned cross-field rule tests. |
| `src/lib/extraction/schema.test.ts` | 22 | Backend-owned extraction schema tests. |
| `src/lib/extraction/status.test.ts` | 15 | Backend-owned validation status tests. |
| `src/lib/extraction/verify.test.ts` | 19 | Backend-owned verification input tests. |

Totals: **12 files, 266 tests passed** (112 QA-owned `tests/**` tests plus 154 Backend-owned
`src/lib/**` tests).

## Policy evaluator coverage evidence

No coverage provider is installed in `package.json` (dependency changes are pinned and owned by the
Integration Owner). The QA harness `tests/coverage/run-policy-coverage.mjs` uses Node's native test
coverage via `tsx` and writes:

- `tests/coverage/policy-coverage.report.txt`
- `tests/coverage/policy-coverage.lcov`

It enforces 100% thresholds and scopes collection to two files only:

| File | Line % | Branch % | Functions % | Uncovered lines |
|---|---|---|---|---|
| `src/lib/policy/evaluate.ts` | 100.00 | 100.00 | 100.00 | none |
| `src/lib/policy/internal.ts` | 100.00 | 100.00 | 100.00 | none |

The harness `tests/coverage/policy-branch-coverage.coverage.ts` runs 8 tests covering criterion
dispatch, version guard, result construction, years in rank, qualification, publication, teaching
load, hybrid load, unsupported criterion type, and internal date/award/formatting/comparison
primitives.

**Scope limitation:** this is policy evaluator coverage only, not whole-application coverage. No
coverage percentage is claimed for the app, UI, extraction, or SQL.

## Playwright vertical slice

`e2e/vertical-slice.spec.ts` contains 15 tests grouped by the eight acceptance steps. It runs against
a production build (`next start` on port 3123) using installed system Chrome (`channel: "chrome"`).
Every test records page errors and `console.error` messages; `afterEach` fails the test unless the
error is explicitly allowlisted for that test. There is no default allowlist (D1 is fixed by
`src/app/icon.svg`); only the deliberate theme-save 500 test allowlists its own expected server error.

| Step | Playwright tests | What passes today (demo data) | What is not proved |
|---|---|---|---|
| 1. Sign-in and staff registry | `sign-in validates locally, refuses to invent a session and sends nothing`; `staff registry narrows demo records and opens a dossier sheet` | Local validation, no session/cookie invented, no write requests; registry search/filter/clear/dossier sheet; no unexpected console/page errors. | Real login/session, HoD department RLS applied by the server, Tenant B absence through app responses. |
| 2. New promotion application and evidence upload | `validates the form, rejects bad files while accepting a good one and writes nothing` | Required-field validation, policy version visible, five eligible staff options, rejected `.txt`/empty/oversized (+20 MB message), valid PDF accepted, remove/re-add, duplicate-submit guard, explicit missing-handler message, no write request. | Real creation/upload/persistence, storage path in private bucket, audit events, server-side validation, DB rows with `institution_id`. |
| 3. AI extraction queue | `shows the flagged row, prompt version, field counts and advisory notice` | Queue counts, flagged row, staff/application association, `extract-v1`, advisory warning, no provider call. | Real queue read from `document_extractions`, cache hit from fixture in DB, HoD/Faculty zero-row behavior through the app. |
| 4. Flagged extraction mismatch | `shows all fields, marks the mismatch and positions the overlay at the stored bbox` | Six page-1 fields with statuses/confidences (including mismatch and unreadable), overlay highlight geometry `22.4% / 61.8% / 20.4% / 3.8%`, selection/aria-pressed behavior. | Stored document via tenant-scoped signed URL; real extraction row read. The preview is explicitly a synthetic render. |
| 5. Human verification | `requires explicit decisions and reasons, accepts a corrected value and sends nothing`; `already-verified extraction opens read-only with the human override shown as None` | Required decisions blocked until made, reason minimum 8 chars, per-field override reasons, date correction `2018-11-14`, explicit missing-handler outcome, model value unchanged in the demo, no write request; verified extraction read-only. | Persisted verification, `verified_by`/`verified_at`, `humanOverride` stored in DB, audit `extraction.overridden` with exact reason, role refusal through server. |
| 6. Promotion approval | `applications list filters by status and search and clears to the full set`; `flagged and outstanding evidence disable approval with the recorded reason`; `approval dialog validates the comment and reports the missing decision handler`; `return-for-correction validates its comment and reports the missing decision handler`; `approved application is terminal and keeps its pinned policy version and comment` | List filters/search/clear, blocked approval reasons, modal consequences, comment validation, return validation, explicit missing-handler outcomes, no write requests, terminal approved display, pinned policy version/comment visible. | Persisted approval/return, `decision_at`, server-side re-check of status/evidence, cross-institution rejection through the app, audit `application.approved`. |
| 7. Tamper-evident audit log | `lists a contiguous chain, exposes stored/recomputed hashes and links each event` | Eight demo events with contiguous seq 1-8, eight distinct verified hashes, stored equals recomputed, expand/collapse details, previous-hash links, JSON payload display, UI never recomputes hashes. | Real `verify_audit_chain` for Tenant A/B, tamper response through the app, HoD/Faculty empty audit read through the app, and an actual `extraction.overridden` event with the submitted reason (demo log has no such event). |
| 8. Theme toggle | `persists dark mode across reload without losing a half-filled form or scroll position`; `rolls back the visual theme and keeps form values when saving fails` | `data-theme` flip, cookie `path=/`, HttpOnly, SameSite Lax, Secure, reload server HTML dark, half-filled form/scroll/window marker preserved, light toggle, only the save action `POST /applications/new` with no refetch/reload/navigation, server error 500 rollback to previous theme with no dark cookie. | Not much is blocked here; this step is demo-session only, but theme resolution/contrast is also covered by unit tests for both tenants and modes. |

## Acceptance criteria status

### Step criteria

| Step | Status | Reason |
|---|---|---|
| 1 | **Blocked (DB-backed)** | Demo UI passes; SQL RLS tests pass; no real authentication, session, or request-path query exists. |
| 2 | **Blocked** | Demo UI validation passes; no creation route, upload handler, seed script, storage write path, or audit append through the app. |
| 3 | **Blocked** | Demo queue and extraction libraries pass; no request-path extraction queue read or persisted cache/extraction row. |
| 4 | **Blocked** | Demo overlay geometry passes; signed-URL document serving is not implemented (demo renders a synthetic preview). |
| 5 | **Blocked** | Demo validation/override UI passes; verification is not persisted and no exact-reason `extraction.overridden` audit event is exercised end to end. |
| 6 | **Blocked** | Demo decision UI passes; approval/return persistence, server re-checks, and cross-institution rejection through the app are absent. Draft-update SQL path and permission assertions are now green. |
| 7 | **Blocked (DB-backed)** | Demo chain UI passes; live `verify_audit_chain` output through the app and both-tenant seeded data are absent. SQL tamper/chain tests pass at DB level. |
| 8 | **Pass at UI/unit level** | Theme persistence, rollback, no-refetch, state retention, cookie flags, and contrast resolutions are covered; only the demo session is exercised. |

### MVP pass criteria

1. **All 8 steps without uncaught errors and zero console errors — Not met.** UI tests now run with
   zero unexpected console errors and no default console allowlist (the app icon route removes the
   favicon 404; only the deliberate 500 theme-save test allowlists its own expected error). Steps 2-7
   still cannot complete their required persists against a database.
2. **RLS prevents cross-tenant access at each step; pgTAP green — Not met.** RLS/audit/extraction/
   storage/permissions SQL assertions pass under the local shim (164/164 RLS and permissions, 47/47
   audit, 84/84 extraction, 20/20 storage, 10/10 concurrency), but real Supabase pgTAP has not run
   and there are no request-path responses to verify tenant scoping.
3. **Audit chain validates end to end for both tenants; tamper test reports `first_invalid_seq` —
   Partial / not met end to end.** `audit.test.sql` passes both tenants' valid chains and tamper
   `first_invalid_seq` checks (seq 2 payload, seq 3 previous hash), and structural concurrency checks
   pass, but there is no seeded app run or real two-connection concurrency proof.
4. **Field confidence reflects extraction quality — Met at library/fixture level.** Clean yields all
   valid; messy yields mismatch + low confidence + unreadable outcomes; unreadable fixture is honest
   and non-cacheable. Not yet proven from a live extraction path.
5. **Override reason recorded in audit trail with exact string — Not met end to end.** SQL extraction
   tests verify `extraction.overridden` audit behavior, and unit tests validate reasons, but the UI
   cannot submit a verification (no handler) and the demo audit log has no `extraction.overridden`
   event.
6. **Playwright covers all 8 steps and passes against seeded local Supabase — Not met as written.**
   `e2e/vertical-slice.spec.ts` covers all 8 steps and passes in 15 tests, but only against demo data
   in a production build, not a seeded local Supabase.

### MVP fail criteria

- No test is focused, skipped, or excluded from the runners. `tests/static-guards.test.ts` enforces
  this for owned specs, `playwright.config.ts` sets `forbidOnly: true`, and no test filters are used.
- Offline caching is not attempted. No live AI provider is called; fixtures are static JSON/PDF.
- No cross-tenant data was observed in the demo UI or local SQL validation, but app-level RLS
  enforcement cannot be observed until request paths exist.

## Defects reported

All defects reported in the initial QA round are fixed in the working tree and verified by the gates
above.

| ID | Owner | Severity | Status | Defect and resolution |
|---|---|---|---|---|
| D1 | Frontend Agent | Medium | **Fixed** | No favicon route caused `/favicon.ico` 404 console errors. Added `src/app/icon.svg`; Playwright's default console-error allowlist was removed. |
| D2 | Frontend Agent | Medium | **Fixed** | `decision-panel.tsx` shared one `commentError` between approval and return forms, leaking errors into the other surface. Split into separate `approvalError` and `returnError` state with distinct IDs; E2E asserts the isolation and that errors clear on edit. |
| D3 | Frontend Agent | Medium | **Fixed** | Failed approval alert rendered outside the still-open modal. The alert now renders inside the modal footer while open and as the panel alert after closing, with exactly one alert in the DOM at a time; E2E checks both states. |
| D4 | Frontend Agent | Low | **Fixed** | `notConnected` produced "Recording a approve decision". Wording is now `Recording the approval decision` / `Recording the return decision`; E2E matches both. |
| D5 | Frontend Agent | Low | **Fixed** | `flag-resolution-dialog.tsx` kept stale validation errors until the next submit. Changing a decision/value/reason now clears the affected errors immediately; E2E asserts each clearing step. |
| D6 | DB Agent | High | **Fixed** | `permissions.test.sql` failed 3 Update (draft) assertions for `hod`, `faculty`, and `central_admin`. Added migration `20261215_120900_promotion_draft_update.sql` (`data` payload, `application.draft_updated` action, `update_promotion_draft()` RPC) with matching contract/schema/test updates; all 164 permission assertions pass locally. |

## Blocked acceptance criteria and what is missing

The following Backend/DB deliverables do not exist in the working tree yet, so the corresponding
checks cannot be run and are not reported as passed:

- Authentication/session middleware and login/logout wiring (no middleware/proxy, no `/api/auth` or
  Server Action login; login form only validates locally and never sets a session).
- API routes/Server Actions for creating an application, uploading documents to the private bucket,
  running extraction/cache writes, verifying extractions, updating drafts, approving/returning
  applications, and reading DB-backed queues/registries/audit log.
- Seeded-DB request path: `supabase/seed.sql` (two tenants, staff, policies and fixtures),
  `drizzle.config.ts`, `src/db/schema.ts` and the `db:migrate`/`db:seed` scripts exist at the DB/tooling
  layer, but no app route reads that data yet.
- Extraction provider client/cache persistence path (only pure library functions and unit tests
  exist; no live provider call is made).
- Signed-URL document preview scoped to the caller's institution.
- Audit log UI event display for `extraction.overridden` with submitted override reasons.

## Environment and tooling limitations

- **Windows / offline workspace.** Playwright uses installed system Chrome (`channel: "chrome"`)
  because Playwright browser binaries and ffmpeg are not installed. Failure screenshots and traces
  are retained; video is off unless `APTRACK_E2E_VIDEO=1` and ffmpeg is provisioned
  (`pnpm exec playwright install --with-deps chrome ffmpeg`). The CI proposal sets that env and
  installs both.
- **No coverage provider.** `@vitest/coverage-v8` and similar packages are not in the pinned
  dependency set. Node native coverage via `tests/coverage/run-policy-coverage.mjs` is authoritative
  for the policy evaluator only.
- **No Docker / local Supabase.** `pnpm test:db` could not run locally. SQL suites were validated on
  a disposable PostgreSQL 18.4 cluster on port 55439 using a temporary auth/storage bootstrap and
  pgTAP-compatible shim. The shim is not committed; it does not replace a real `supabase test db` run.
  `storage.test.sql` passed only after providing Supabase-like storage schema/grants in that bootstrap.
- **Real audit concurrency not raced.** `audit_concurrency.test.sql` passes structural/sequential
  assertions; a true two-connection concurrent append test remains manual.
- **Native date input limitation.** `e2e` enters valid dates through `<input type="date">`; malformed
  or impossible date strings cannot be typed through normal browser input. Those validation branches
  are covered in unit tests (`tests/resilience.test.ts` / extraction verify validation), not E2E.
- **No smoke against seeded database.** Because no auth/API request path exists, E2E writes nothing;
  it asserts no write requests are issued and that missing-handler messages appear.

## Manual steps required before acceptance can be claimed

1. **Run real pgTAP in Docker/Supabase:** start a disposable local Supabase stack (`supabase start`),
   run `pnpm test:db`, and capture the `rls`, `permissions`, `audit`, `extraction`, `storage`, and
   `audit_concurrency` output. All suites pass under the local shim including the new draft-update
   migration and 15-action audit vocabulary; capture the real Supabase result before acceptance.
2. **Two-connection audit concurrency proof:** open two database sessions against the same tenant,
   append events concurrently (both respecting the same chain-head lock), then verify seq is
   contiguous with no duplicates and `verify_audit_chain(institution_id)` returns valid. Record the
   result in CI or manual run notes.
3. **After Backend lands auth/API/extraction/signed-URL paths:** run the migration/seed commands
   (`pnpm db:migrate` uses `supabase migration up`, `pnpm db:seed` runs `psql -f supabase/seed.sql`),
   start the app against the seeded local Supabase stack, and run the eight-step walkthrough as
   HoD/Faculty/Central Admin across Tenant A and Tenant B. Verify `verify_audit_chain` output for both
   tenants, private bucket path, signed-URL expiry/scope, persisted verification with `verified_by`/
   `verified_at`/`humanOverride` and unchanged model values, exact override reason in an
   `extraction.overridden` audit event, and terminal approval with pinned policy version.
4. **Replace demo-only E2E branches:** once handlers exist, add/adjust Playwright assertions for real
   login/session, HoD department server scope, write persistence/audit rows, cross-tenant rejection,
   and tamper detection through the app. Keep `forbidOnly` and zero-console-error diagnostics.
5. **Enable failure video in an environment with Playwright ffmpeg** and run with
   `APTRACK_E2E_VIDEO=1`; retain traces/screenshots/video as CI artefacts.

## CI proposal

See `tests/ci/README.md` and `tests/ci/proposed-ci.yml` for the Integration Owner handoff. The
proposal is kept under `tests/ci/**` because `.github/**` is owned by the Integration Owner. It runs
typecheck, oxlint, Vitest, the policy coverage gate, pgTAP on a disposable local Supabase stack,
production build, and Playwright with Chrome + ffmpeg and failure artefact uploads. It contains no
test filters, skips, or allowed failures. D6 is fixed in the working tree and all six SQL suites pass
under the local shim; the pgTAP job still needs its first real Supabase run.
