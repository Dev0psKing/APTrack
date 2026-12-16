<div align="center">
  <img src="docs/assets/hero.svg" alt="APTrack: staff governance and accreditation readiness for Nigerian universities" width="100%">
</div>

<h1 align="center">APTrack</h1>

<p align="center"><strong>AI-assisted staff governance and accreditation readiness for Nigerian universities.</strong><br>
One multi-tenant platform where every eligibility rule is deterministic, every AI suggestion is human-verified, and every critical action lands in a tamper-evident audit chain.</p>

<p align="center">
  <img alt="Next.js 16.5.1" src="https://img.shields.io/badge/Next.js-16.5.1-000000?logo=nextdotjs&amp;logoColor=white">
  <img alt="React 19.3.1" src="https://img.shields.io/badge/React-19.3.1-149ECA?logo=react&amp;logoColor=white">
  <img alt="TypeScript 7.0.2" src="https://img.shields.io/badge/TypeScript-7.0.2-3178C6?logo=typescript&amp;logoColor=white">
  <img alt="Tailwind CSS 4.3.5" src="https://img.shields.io/badge/Tailwind_CSS-4.3.5-06B6D4?logo=tailwindcss&amp;logoColor=white">
  <img alt="Supabase and PostgreSQL" src="https://img.shields.io/badge/Supabase_Postgres-RLS-3ECF8E?logo=supabase&amp;logoColor=white">
  <img alt="pnpm 12.29.0" src="https://img.shields.io/badge/pnpm-12.29.0-F69220?logo=pnpm&amp;logoColor=white">
  <img alt="Node 22 or later" src="https://img.shields.io/badge/Node-22%2B-5FA04E?logo=nodedotjs&amp;logoColor=white">
  <img alt="Status: vertical slice in progress" src="https://img.shields.io/badge/status-vertical%20slice%20in%20progress-F59E0B">
  <img alt="Synthetic data only" src="https://img.shields.io/badge/data-synthetic%20only-10B981">
</p>

<p align="center">
  <a href="#the-story">The story</a> &middot;
  <a href="#what-aptrack-does">What APTrack does</a> &middot;
  <a href="#how-a-promotion-moves-through-aptrack">Workflow</a> &middot;
  <a href="#five-invariants-that-shape-the-product">Invariants</a> &middot;
  <a href="#architecture">Architecture</a> &middot;
  <a href="#what-works-today">Status</a> &middot;
  <a href="#getting-started">Setup</a> &middot;
  <a href="#testing-and-quality-gates">Testing</a> &middot;
  <a href="#contracts-and-documentation">Docs</a> &middot;
  <a href="#roadmap">Roadmap</a>
</p>

---

## The story

Nigerian universities make high-stakes academic promotion decisions with fragmented evidence. A lecturer's case lives across CVs, certificates, transcripts, publication lists and departmental spreadsheets. Committees spend weeks checking eligibility by hand, accreditation officers assemble staffing figures after the fact, and institutions struggle to show an auditor exactly who decided what, when and on which evidence.

APTrack is built for that reality. It keeps staff records, versioned promotion policies, documentary evidence and decisions in one multi-tenant system. A promotion moves from application to terminal decision with three properties that public institutions can defend:

- **Eligibility is deterministic.** Institutions configure promotion criteria as versioned JSON. A pure policy engine evaluates every criterion against the exact policy version stored on the application. No model output can change an eligibility result.
- **AI is advisory, never authoritative.** Document intelligence extracts suggested fields with confidence scores and source coordinates. A human accepts, corrects or rejects every suggestion, and the model's original value is preserved beside the human override.
- **The trail is tamper-evident.** Every critical action appends to an insert-only, hash-chained audit log. Verification recomputes the chain and reports the first invalid row when anything has been altered.

The product is designed for one deployment serving many institutions, with tenant isolation enforced by PostgreSQL Row Level Security rather than application code. The MVP focuses on one complete vertical slice: academic promotion from Lecturer to Senior Lecturer across two synthetic tenants with different policy criteria, three roles and one deliberately incomplete programme.

APTrack is built by **Team ASTUTE** for the **ATF AI Challenge**, with the MVP due March 2027 and Demo Days in June 2027.

---

## What APTrack does

| Pillar | What it provides | Why it matters |
|---|---|---|
| **Staff registry** | Staff profiles, qualifications, appointments, contact details and evidence documents in one tenant-scoped record. | Committees work from one version of the truth instead of email attachments and spreadsheets. |
| **Policy and eligibility engine** | Versioned JSON policy documents, a JSON Schema, and a pure deterministic evaluator for years in rank, qualifications, publications, teaching load and hybrid load. | Two institutions with different criteria produce different outcomes for the same profile, and every gap traces back to its policy source. |
| **Promotion workflow** | Draft applications, departmental submission, staged review, terminal approval or return, decision comments and timestamps. | Every application pins the exact `policy_version_id` it was judged against and preserves an immutable decision record. |
| **AI document intelligence** | Provider-agnostic extraction contract with 13 closed field names, confidence scores, normalised source bounding boxes, cross-field mismatch rules and a file-hash cache. | Messy documents are handled honestly: low confidence and mismatches become human verification work, not silent guesses. |
| **Accreditation readiness** | Programme-level staffing composition, evidence gaps and traceable figures for accreditation reporting, designed for print CSS. | Accreditation officers can open any figure and reach the records and verification history behind it. |
| **Tamper-evident audit** | Fifteen enumerated critical action types, `prev_hash` and `hash` chaining, insert-only grants and `verify_audit_chain()`. | Institutions can prove the integrity of the record, and tampering is detected at the first altered event. |
| **Institution-aware theming** | Server-resolved tenant brand colours with WCAG contrast clamping, light mode by default, optional dark mode persisted by cookie. | Two institutions look like different products without a second deployment, and every screen stays readable and accessible. |

**MVP scope**

- In scope: academic promotion only; one rank transition (Lecturer to Senior Lecturer); one complete programme plus one deliberately incomplete programme; two synthetic tenants with different policy criteria; an audit viewer; and an accreditation report via print CSS.
- Out of scope: non-academic promotion configuration, institution system integrations, real institutional data, native mobile apps, a visual rule builder, transactional email, server-side PDF generation, tenant provisioning, billing and offline caching.

---

## How a promotion moves through APTrack

<div align="center">
  <img src="docs/assets/workflow.svg" alt="Six-step APTrack workflow: capture evidence, extract with AI, verify by a human, evaluate policy deterministically, record a decision and prove the audit trail" width="100%">
</div>

### The eight-step vertical slice

The MVP is defined by one end-to-end acceptance slice in [`docs/mvp-acceptance-criteria.md`](docs/mvp-acceptance-criteria.md). Synthetic data only: Tenant A and Tenant B, users `faculty@a.test`, `hod@a.test`, `admin@a.test` and their Tenant B equivalents, active policy `synthetic-demo-2026.1` for Tenant A, a different threshold set for Tenant B, and the synthetic certificate fixture whose issue date (`2019-11-14`) deliberately disagrees with the recorded qualification year (`2018`).

| # | Step | Actor | Expected outcome | Proof today |
|---|---|---|---|---|
| 1 | Sign in and open the staff registry | HoD | Only the caller's department is listed; Tenant B names never appear; scope is server-applied. | Demo registry plus RLS SQL assertions under the local shim; real auth and session middleware pending. |
| 2 | Create a staff profile, upload evidence and submit | HoD | Application moves from `draft` to `submitted` at `central_review`; document lands in the private bucket at `{institution_id}/{application_id}/{document_id}.{ext}`. | Form validation, file rejection and upload UX pass in Playwright; no write handler yet. |
| 3 | Open the extraction queue | Central Admin | One flagged row with `prompt_version = extract-v1`, 13 fields, confidence scores, source pages and boxes. | Demo queue and extraction libraries tested; database-backed queue read pending. |
| 4 | Inspect the flagged mismatch | Central Admin | Certificate issue date is marked `mismatch`; clicking the field shows the source page with the stored bounding box overlay. | Demo overlay geometry and cross-field rule tests pass; signed-URL preview pending. |
| 5 | Verify the extraction | Central Admin | Reason of at least 8 characters; `humanOverride` is stored additively; the model value is unchanged; `extraction.overridden` carries the exact reason. | Override validation, UI and SQL extraction tests pass; persistence through the app pending. |
| 6 | Approve the promotion | Central Admin | Application becomes `approved` with `decision_at` set, the pinned policy version intact, and blocked while evidence is flagged. | Demo approval and return states pass; server re-checks and write handler pending. |
| 7 | Open the Tamper-Evident Audit Log | Central Admin | Events are ordered by contiguous `seq`; each `prev_hash` matches the previous `hash`; stored and recomputed hashes agree; tampering reports `first_invalid_seq`. | Demo chain UI plus SQL tamper tests pass; live verification route pending. |
| 8 | Toggle light and dark mode | Any role | Cookie persists, no wrong-theme flash, form values and scroll position survive, contrast targets hold in both modes. | Passing in unit tests and Playwright against the demo build. |

### Demo Day story in six beats

1. A lecturer selects Lecturer to Senior Lecturer and sees the configured criteria before starting.
2. They upload a CV, PhD certificate, transcript and three publications, including one messy scan.
3. The system classifies and extracts, flagging a publication with no indexed venue, an unreadable certificate and a missing transcript entry.
4. An administrator accepts, corrects or rejects each suggestion with a reason. Nothing is auto-approved.
5. The review chain records decisions, comments and timestamps across the reviewer roles.
6. The accreditation view opens every figure back to its records and verification history, and the audit log demonstrates that tampering fails verification.

The full acceptance contract, preconditions and fail criteria live in [`docs/mvp-acceptance-criteria.md`](docs/mvp-acceptance-criteria.md).

---

## Five invariants that shape the product

These are not aspirations. They are architectural constraints enforced by schema, grants, functions and static tests.

| # | Invariant | How APTrack enforces it |
|---|---|---|
| 1 | **AI never writes canonical records.** | Extractions land in `document_extractions` with model, `prompt_version`, confidence, field status and source location. Verification writes a human decision and an additive `humanOverride`; the model's `value` is never mutated. Promoting a value to a staff record requires a human-verified path and records `verified_by` and `verified_at`. |
| 2 | **The policy engine is deterministic and versioned.** | Policies are immutable JSON documents validated against a schema. The evaluator is a pure synchronous function with no network, clock, locale, randomness or model call. Every application stores the exact `policy_version_id` it was judged against. Criteria combine with logical AND: a criterion that cannot be evaluated is a gap, never a silent pass. |
| 3 | **Audit is insert-only and hash-chained.** | `audit_events` has no UPDATE, DELETE or TRUNCATE grant. Each row carries `prev_hash` and `hash`, emitted actions come from an enumerated set of 15 types, and a mutation trigger fires even for the table owner. `verify_audit_chain()` recomputes the chain; tamper tests assert the reported `first_invalid_seq`. |
| 4 | **One schema, `institution_id` on every tenant-owned row, enforced by Row Level Security.** | Policies read `institution_id`, `role` and `department_id` from `auth.jwt() -> app_metadata`. Forced RLS applies to readable tables, `SECURITY DEFINER` functions re-check scope, storage paths include the institution, and static guards block runtime database imports or service-role usage from request code. |
| 5 | **Synthetic data only.** | Every seeded institution, person, document and extraction is synthetic. Emails use `.test`, staff numbers use an `AUT/...` prefix, fixtures are clearly marked, and nothing implies endorsement by a real university. |

---

## Architecture

<div align="center">
  <img src="docs/assets/architecture.svg" alt="APTrack architecture: browser experience, Next.js application, Supabase data plane and advisory AI extraction" width="100%">
</div>

### Stack

| Layer | Technology | Role |
|---|---|---|
| **Workspace** | pnpm 12.29.0 workspace, Node 22+ | Root scripts delegate to the `@aptrack/web` package in `apps/web`; one lockfile pins exact versions. |
| **Experience** | Next.js 16.5.1 App Router, React 19.3.1, Tailwind CSS 4.3.5, React Hook Form 7.93.0, Zod 4.6.7, TanStack Table 9.3.1 | Accessible screens, native dialogs, theme toggle, client validation and structured review queues. |
| **Domain libraries** | TypeScript 7.0.2 | Deterministic policy evaluator, extraction schema, cross-field rules, status derivation, cache, verification validation and theme contrast resolution. |
| **Data plane** | Supabase PostgreSQL, Auth, Storage, PostgREST, Row Level Security, Drizzle ORM 0.45.4 | Tenancy, RLS policies, `SECURITY DEFINER` RPCs, private evidence storage and the hash-chained audit log. Drizzle is used only for schema typing, migrations and scripts, never in the request path. |
| **Intelligence** | Provider-agnostic extraction contract and synthetic fixtures | Extracted fields with confidence and source boxes, cached by file hash, institution and prompt version. No live provider is called by the tests or demo. |
| **Quality** | oxlint 1.98.0, tsc 7.0.2, Vitest 5.1.2, Node native coverage, Playwright 1.66.0, pgTAP suites | Contract guards, unit tests, policy coverage gate, production-build browser tests and database isolation assertions. |

### Three decisions worth knowing

- **ADR-001: one data path.** Every user-scoped read and write uses a request-scoped Supabase SSR client carrying the user's JWT so RLS applies. The service-role key is confined to scripts and CI. Static tests fail if request-path code imports the Drizzle instance or a runtime value from `drizzle-orm`.
- **ADR-002: tenant theming that respects contrast.** Light mode is the default. Institution brand colours are resolved on the server and clamped to WCAG AA contrast targets before CSS custom properties are emitted. The theme toggle flips the attribute and persists a cookie through a Server Action without remounting the tree, so half-filled forms and scroll position survive.
- **ADR-003: a tamper-evident audit module.** The module is named **Tamper-Evident Audit Log**. Hashing happens only in PostgreSQL; the UI never recomputes a hash. Action names in TypeScript, SQL and the schema mirror are checked for exact parity by a test.

### Repository layout

```text
APTrack/
├── apps/
│   └── web/                     # @aptrack/web workspace package
│       ├── src/app/             # Next.js App Router routes: staff, applications, extractions, audit, login
│       ├── src/components/      # Feature screens and accessible UI primitives
│       ├── src/lib/             # Policy engine, extraction libraries, theme resolution, demo data
│       ├── src/db/schema.ts     # Drizzle schema mirror for migrations and type generation
│       ├── tests/               # Vitest contract suites, static guards, QA report, CI proposal
│       ├── e2e/                 # Playwright vertical slice
│       ├── fixtures/            # Synthetic PDF and extraction JSON fixtures
│       └── config files         # next.config.ts, tsconfig.json, vitest.config.ts, playwright.config.ts
├── docs/                        # Accepted contracts and animated architecture assets
├── supabase/                    # 10 migrations, seed.sql, 6 pgTAP suites, local config
├── AGENTS.md                    # Ownership map and multi-agent delivery rails
├── package.json                 # Root scripts and Supabase CLI
├── pnpm-workspace.yaml          # Workspace configuration
└── pnpm-lock.yaml               # Authoritative pinned dependency lockfile
```

---

## What works today

_Status snapshot at the latest commit (15 December 2026). The repository is deliberately honest about what is proven and what is still blocked._

| Area | State | Evidence |
|---|---|---|
| **Contracts and ADRs** | Complete | Architecture decisions, permissions matrix, policy format, extraction contract, MVP acceptance criteria and plan are accepted in `docs/`. |
| **Database schema and RLS** | Implemented and locally validated | 10 ordered migrations for tenancy, audit chain, staff domain, policy versions, promotion applications, documents, extractions, institution config, staff read hardening and draft updates. Six SQL suites total 489 assertions and pass on a disposable PostgreSQL 18.4 cluster with a temporary pgTAP-compatible shim. |
| **Real Supabase pgTAP run** | Not yet run | `pnpm test:db` needs Docker and a running local Supabase stack, which are not available in the current workspace. The shim does not replace the real suite; see the manual steps in the QA report. |
| **Deterministic policy engine** | Working and guarded | Policy evaluator, schema, errors and internal primitives pass unit tests and the coverage gate: 8 tests, 100.00% line, branch and function coverage for `evaluate.ts` and `internal.ts` only. |
| **Extraction libraries** | Working and tested | Threshold mapping, cross-field rules, status derivation, cache rules, verification validation and synthetic clean, messy and unreadable fixtures pass unit and contract tests. No live provider call is made. |
| **Theme system** | Working and tested | Server-resolved light and dark tokens, contrast clamping, cookie persistence, rollback on save failure and no-remount toggle behavior pass unit and Playwright coverage. |
| **UI vertical slice** | Working against synthetic demo data | All eight acceptance steps have screens and passing Playwright coverage: 15 tests across sign-in, staff registry, application creation and upload, extraction queue, mismatch overlay, human verification, approval and return, audit log and theme toggle. |
| **Request path** | Not built yet | No authentication or session middleware, API route handlers, mutation Server Actions, extraction provider client or signed-URL handler exist. Every page reads `src/lib/ui/demo-data.ts` and reports a missing handler instead of writing. |
| **Database-backed E2E** | Blocked | Playwright currently proves the demo UI and validation only. It asserts that no write requests are sent and that missing-handler messages appear. Running against a seeded local Supabase stack requires the request path and auth wiring. |
| **CI pipeline** | Proposal ready | `apps/web/tests/ci/proposed-ci.yml` defines quality, database and E2E jobs with no test filters or allowed failures. It is waiting for the Integration Owner to move it to `.github/workflows/ci.yml`. |

> **Status in one sentence:** The contracts, database schema, deterministic domain logic and a polished demo-data UI vertical slice are in place and green locally; the authenticated Supabase request path and a real Docker-backed `pnpm test:db` run are the work that turns the slice from demonstrated to proven.

**PostgreSQL schema highlights**

- **Tenancy:** `institutions`, `departments`, `user_roles`, `institution_config`, with tenant-owned tables carrying `institution_id`.
- **Staff domain:** `staff_records`, `staff_qualifications`, `staff_appointments`, with canonical writes restricted to verified extraction promotion.
- **Policy:** `policy_versions` with immutable documents, checksum validation and one active version per institution and rank transition.
- **Applications:** `promotion_applications` with `draft`, `submitted`, `approved` and `returned` statuses; `update_promotion_draft()` replaces draft JSON under scope and status checks and appends `application.draft_updated`.
- **Evidence:** `documents` plus `document_extractions` and `document_extraction_cache`, with private bucket paths and human verification functions.
- **Audit:** `audit_events`, `audit_action_types` (15 actions) and the `verify_audit_chain()` function, backed by append-only triggers and grants.

---

## Getting started

### Prerequisites

- **Node.js 22 or later** (the repository is tested on Node 24).
- **pnpm 12.29.0** through Corepack. The version is pinned in `package.json`.
- Optional for database work: **Docker** with a local Supabase stack and `psql`. The Supabase CLI is pinned at the workspace root.

### Run the app locally

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Open `http://localhost:3000`. The demo screens require no database yet and read synthetic demo data from `apps/web/src/lib/ui/demo-data.ts`. Writes are intentionally disabled until the request path lands, so every mutation reports what handler is missing rather than pretending to save.

### Commands

Run these from the repository root. Root scripts delegate to the `@aptrack/web` workspace package with `npm --prefix apps/web run ...` so they work reliably even when Corepack invokes pnpm from a Windows shell.

| Command | What it does |
|---|---|
| `pnpm dev` | Start the Next.js development server from `apps/web`. |
| `pnpm build` | Build the production application. |
| `pnpm start` | Serve the production build. |
| `pnpm lint` | Run oxlint 1.98.0 with the Next.js plugin; warnings fail the gate. |
| `pnpm typecheck` | Run `tsc --noEmit` under TypeScript 7.0.2. |
| `pnpm test` | Run all Vitest unit and contract suites. |
| `pnpm test:e2e` | Run the Playwright vertical slice against a production build on port 3123 using system Chrome. Run `pnpm build` first. |
| `pnpm test:db` | Run the pgTAP suites with `supabase test db`. Requires Docker and a running local Supabase stack. |
| `pnpm db:migrate` | Apply migrations with `supabase migration up`. |
| `pnpm db:seed` | Provision the six synthetic demo auth accounts with `scripts/seed-auth.ts` (requires `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`), then apply `supabase/seed.sql` with `psql`. |
| `node apps/web/tests/coverage/run-policy-coverage.mjs` | Run the policy evaluator coverage gate with 100% thresholds for its two scoped files. |

Direct workspace scripts are also available, for example `pnpm --filter @aptrack/web test` or `pnpm --filter @aptrack/web exec playwright test`.

### Database notes

- `supabase/seed.sql` seeds two synthetic tenants: **Alheri University of Technology** (Tenant A) and **Bakare Institute of Technology** (Tenant B), with distinct policy thresholds, staff, applications and one flagged extraction fixture. It never inserts into `auth.users`. It resolves the six synthetic accounts (`admin@a.test`, `hod@a.test`, `faculty@a.test`, and the `@b.test` equivalents) by email and fails with an explicit message if any account is missing, so local auth users must be provisioned first. `pnpm db:seed` runs `scripts/seed-auth.ts` to create them through the Supabase Admin API before applying `supabase/seed.sql`.
- The private storage bucket path is `{institution_id}/{application_id}/{document_id}.{ext}`. Uploads are limited to PDF, PNG or JPEG up to 20 MB, reads use 5-minute signed URLs, and deletes are soft deletes restricted to the uploader while the application is `draft` or `returned`.
- `pnpm test:db` is the authoritative database gate. Local validation used a disposable cluster and shim only because Docker and local Supabase were unavailable in that environment; the QA report lists the exact manual steps needed to capture real Supabase evidence.

### Deployment

The deployment target is **Vercel**. Because the Next.js application lives in `apps/web`, set the project's **Root Directory** to `apps/web`. The root remains a pnpm workspace with the Supabase CLI and shared contracts.

---

## Testing and quality gates

### Gate results on the current tree

| Gate | Command | Result |
|---|---|---|
| Lint | `pnpm lint` | **Pass** with oxlint 1.98.0 and `--deny-warnings`. |
| Typecheck | `pnpm typecheck` | **Pass** with TypeScript 7.0.2. |
| Unit and contract tests | `pnpm test` | **Pass**: 12 files, 266 tests passed, 0 failed, 0 skipped. |
| Policy evaluator coverage | `node apps/web/tests/coverage/run-policy-coverage.mjs` | **Pass**: 8 tests, 100.00% line, branch and function coverage for `evaluate.ts` and `internal.ts` only. |
| Production build | `pnpm build` | **Pass** with Next.js 16.5.1. |
| Playwright vertical slice | `pnpm test:e2e` | **Pass against demo data**: 15 tests, 0 failed, 0 skipped, zero unexpected console errors. |
| SQL suites | Local disposable PostgreSQL 18.4 plus pgTAP shim | **Pass under shim**: RLS 164/164, permissions 164/164, audit 47/47, extraction 84/84, storage 20/20, audit concurrency 10/10 structural; 0 failed assertions. |
| Real Supabase pgTAP | `pnpm test:db` | **Not run** because Docker and local Supabase are absent here. |
| Database-backed Playwright | `pnpm test:e2e` against seeded Supabase | **Blocked** until auth, API routes and Server Actions exist. |

### What the tests defend

- **Static contract guards** in `apps/web/tests/static-guards.test.ts` enforce ADR-001 containment, ADR-002 theme literal rules, ADR-003 audit naming and action enum parity with the latest migration, and test-harness rails that reject focused, skipped or todo test markers.
- **Domain tests** cover the policy evaluator across every criterion type and guard path, extraction scoring and cross-field rules, cache key and TTL rules, malformed model output rejection, verification request validation, fixture outcomes and theme contrast vectors.
- **Playwright** runs against a production build on port 3123 with `forbidOnly: true`, one worker, failure screenshots and traces, and no default console-error allowlist. Failure video can be enabled with `APTRACK_E2E_VIDEO=1` once Playwright's ffmpeg binary is provisioned.
- **Policy coverage** is intentionally scoped to two files and proves the policy evaluator only. No coverage percentage is claimed for the application, UI, extraction libraries or SQL.
- **SQL suites** cover schema inventory and RLS isolation, the full permissions matrix including draft updates, append-only audit behavior and tamper detection, extraction verification and promotion, storage path isolation, and structural audit chain locking. A real two-connection concurrency race proof remains a manual step.

Detailed evidence, defect history (D1 to D6, all fixed), environment limitations and manual acceptance steps are recorded in [`apps/web/tests/QA_REPORT.md`](apps/web/tests/QA_REPORT.md).

### What is not proven yet

- Real Supabase `pnpm test:db` output has not been captured on a Docker-backed stack.
- Authentication, session claims, API route handlers, mutation Server Actions, signed-URL document preview and the extraction provider client are not implemented.
- No app request reads or writes the seeded database yet, so database-backed E2E, live `verify_audit_chain` output and exact `extraction.overridden` audit payloads through the UI are still blocked.
- A true two-connection audit append race has not been executed; the current suite checks structure and sequential behavior.
- The CI workflow is a reviewed proposal under `apps/web/tests/ci/` and is not active in `.github/workflows/`.

---

## Contracts and documentation

These files bind every contributor and agent. They are reviewed like code.

| Document | What it governs |
|---|---|
| [`docs/architecture-decisions.md`](docs/architecture-decisions.md) | ADR-001 data access through Supabase SSR and RLS, ADR-002 theme resolution and contrast, ADR-003 audit naming and hash-chain security. |
| [`docs/permissions-matrix.md`](docs/permissions-matrix.md) | Roles (Faculty, HoD, Central Admin), resource-by-action matrix, RLS rules, helper functions and application stages. |
| [`docs/policy-format.md`](docs/policy-format.md) | Policy JSON Schema, criterion types, evaluator signature, determinism rules and result shapes. |
| [`docs/ai-extraction-contract.md`](docs/ai-extraction-contract.md) | Staging table, closed field vocabulary, confidence thresholds, cross-field rules, verification limits and cache policy. |
| [`docs/mvp-acceptance-criteria.md`](docs/mvp-acceptance-criteria.md) | The eight-step vertical slice, pass and fail criteria, evidence to capture and definition of done. |
| [`docs/mvp-plan.md`](docs/mvp-plan.md) | Demo story, success criteria, scope calls, six-week sequence, open decisions and risks. |
| [`apps/web/tests/QA_REPORT.md`](apps/web/tests/QA_REPORT.md) | Gate evidence, SQL assertion results, defect log, blocked criteria, manual steps and environment limits. |
| [`apps/web/tests/ci/proposed-ci.yml`](apps/web/tests/ci/proposed-ci.yml) | Proposed GitHub Actions pipeline with quality, database and E2E jobs. |
| [`apps/web/fixtures/README.md`](apps/web/fixtures/README.md) | Synthetic PDF and extraction fixtures, expected field outcomes and staff context. |
| [`AGENTS.md`](AGENTS.md) | Multi-agent ownership map, invariants, branch strategy, push rails and dependency policy. |

The animated diagrams in this README live in [`docs/assets/`](docs/assets): `hero.svg`, `workflow.svg` and `architecture.svg`.

---

## Roadmap

The target is an MVP due **March 2027** and Demo Days in **June 2027**. The repository has moved faster than the original six-week sequence on contracts, schema, domain logic and the UI slice. The remaining work is concentrated in the request path and end-to-end proof.

1. **Land the authenticated request path.** Add Supabase auth and session middleware, token claim wiring, Server Actions and Route Handlers for staff records, application creation and draft updates, private document uploads and signed preview URLs, extraction queue reads, verification and overrides, decisions, and audit reads. Replace the demo-data adapters page by page.
2. **Prove the vertical slice end to end.** Run real `pnpm test:db` on a Docker-backed Supabase stack, capture both tenants' `verify_audit_chain` output, run the two-connection audit concurrency proof, and run the Playwright slice against seeded data across Faculty, HoD and Central Admin in Tenant A and Tenant B.
3. **Complete the accreditation experience.** Add the programme-level accreditation dashboard with one complete programme and one deliberately incomplete programme, every figure opening the records and verification history behind it, plus a print-CSS report.
4. **Harden and present.** Activate the CI workflow, complete the manual walkthrough without a database console, record the demo script and three-minute video, and keep synthetic data guarantees visible everywhere.

**Deliberate scope calls**

- Policy authoring stays as versioned JSON plus a read-only policy screen; there is no drag-and-drop rule builder.
- Reporting uses print CSS first; server-side PDF generation is deferred.
- Notifications stay in-app through stage badges and activity feed; no transactional email.
- One deployment proves multi-tenancy through RLS and two seeded tenants; tenant provisioning and billing are deferred.
- Pre-extracted fixtures and cache-by-file-hash keep Demo Day independent of live AI provider latency or credits.

---

<p align="center">
  <strong>Team ASTUTE</strong> &middot; ATF AI Challenge<br>
  Synthetic data only. No real staff records, no real institutional documents, no implied endorsement from any named university.
</p>
