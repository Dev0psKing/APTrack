# APTrack — project instructions

AI-assisted staff governance and accreditation readiness platform for Nigerian universities.
Multi-tenant SaaS. One deployment serves many institutions.

Stack: Next.js (App Router) + TypeScript + Tailwind CSS, PostgreSQL via Supabase, deployed on Vercel.

> **BLOCKED RULE**
> If ambiguity is not covered in the contracts, **STOP AND ASK Team Lead**. Never invent policy codes,
> thresholds, or schema. A blocked agent reports what is missing and waits; it does not guess and it does
> not ship a plausible-looking placeholder.

## What the product does

- Staff registry: profiles, qualifications, appointments, documents.
- Policy and eligibility engine: configurable, versioned criteria per institution and cadre.
- Promotion workflow: submission, evidence, staged review, decision records.
- AI document intelligence: classification, extraction, evidence-gap flagging.
- Accreditation dashboard: programme-level staffing and outstanding evidence, every figure traceable.

## Invariants — never break these

1. **AI never writes canonical records.** Extractions land in `document_extractions` with model,
   prompt version, confidence and source location. A human verifies and promotes a value into the
   staff record, recording `verified_by` and `verified_at`. AI output is advisory everywhere.
2. **The policy engine is deterministic and versioned.** No model output may influence eligibility,
   scoring or approval. Every application stores the exact `policy_version_id` it was judged against.
3. **Audit is insert-only and hash-chained.** `audit_events` has no UPDATE or DELETE grant. Each row
   carries `prev_hash` and `hash`, and a verification view recomputes the chain. Critical actions are
   enumerated, not implied.
4. **One schema, `institution_id` on every tenant-owned row, enforced by Row Level Security.** Never
   schema-per-tenant, never a second deployment per customer. A broken API route must still be unable
   to read another institution's data.
5. **Synthetic data only.** No real staff records, no real institutional documents, no implied
   endorsement from any named university.

## Scope for the MVP

In: academic promotion only, one rank transition (Lecturer to Senior Lecturer), one complete programme
plus one deliberately incomplete programme, two tenants with different policy criteria, audit viewer,
accreditation report via print CSS.

Out: non-academic promotion configuration, institution system integrations, real institutional data,
native mobile apps, visual rule builder, transactional email, server-side PDF generation, tenant
provisioning and billing.

## Contract files

These files bind every agent. They are reviewed like code.

| File | Governs |
|---|---|
| `docs/architecture-decisions.md` | Data access, theming, audit naming and hash-chain security. |
| `docs/permissions-matrix.md` | Who may read or write every resource, and the RLS rules behind it. |
| `docs/policy-format.md` | Policy JSON Schema, evaluator signature and determinism rules. |
| `docs/ai-extraction-contract.md` | Staging table, confidence thresholds, verification and caching. |
| `docs/mvp-acceptance-criteria.md` | The one vertical slice that defines done. |
| `package.json` | Pinned dependency versions and the authoritative scripts. |

## File ownership map

| Path pattern | Owner | Notes |
|---|---|---|
| `supabase/migrations/**`, `supabase/config.toml` | DB Agent | Schema, RLS, grants, functions, triggers, seed SQL. |
| `supabase/tests/**` | QA Agent | pgTAP suites: RLS, permissions, audit. |
| `fixtures/**` | QA Agent | Synthetic documents and pre-extracted JSON. Backend seed scripts read only. |
| `drizzle/**`, `drizzle.config.ts`, `src/db/**` | DB Agent | Table DDL and type generation only. Never imported by request paths. |
| `src/app/api/**`, `src/server/**`, `scripts/**` | Backend Agent | Route handlers, Server Actions, RPC wrappers, seed scripts. |
| `src/lib/**` except `src/lib/theme.ts` and `src/lib/ui/**` | Backend Agent | Policy evaluator, extraction client, audit helpers, validation. |
| `src/app/(app)/**`, `src/app/(auth)/**`, `src/components/**` | Frontend Agent | Screens, forms, tables, theme toggle. |
| `src/lib/theme.ts`, `src/lib/ui/**`, `src/styles/**`, `src/app/layout.tsx` | Frontend Agent | Theme resolution, contrast clamping, design tokens. |
| `e2e/**`, `tests/**`, `playwright.config.ts`, `vitest.config.ts` | QA Agent | Playwright slice, unit and integration tests. |
| `README.md`, `.gitignore`, `.gitattributes` | Integration Owner | Repository documentation and version-control configuration. |
| `package.json`, `pnpm-lock.yaml`, `next.config.ts`, `tsconfig.json`, `postcss.config.mjs` | Integration Owner | Shared configuration. Agents request changes, they do not edit. |
| `AGENTS.md`, `docs/**`, `.github/**` | Integration Owner | Contracts, CI, release process. |

A file that does not match a row above is unowned. Stop and ask before creating it.

## Branch strategy

Two lanes, split by blast radius rather than by who wrote the code.

**Direct lane, application source.** Commits touching `src/**`, `supabase/tests/**`, `fixtures/**`,
`e2e/**` or `tests/**` may be pushed straight to `develop`. The condition is that `pnpm lint` and
`pnpm typecheck` pass and each commit is one module.

**Review lane, contracts and shared configuration.** Changes to `docs/**`, `AGENTS.md`,
`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `supabase/migrations/**`,
`supabase/config.toml`, `drizzle/**`, `drizzle.config.ts`, `next.config.ts`, `tsconfig.json`,
`postcss.config.mjs`, `playwright.config.ts`, `vitest.config.ts` or `.github/**` go on a branch and
need a pull request.

- Branches are named for the lane: `feat/[agent]-[module]`, `chore/deps-<name>`, `contract/<name>`.
- **No direct commits to `main`.** `main` receives release pull requests from `develop` only.
- Review-lane branches squash-merge into `develop`. Direct-lane commits land individually, so
  `git revert <sha>` stays surgical.
- Rebase on `develop` before opening a pull request. Do not merge `develop` into a branch.
- A review-lane branch that touches two ownership areas is split before review.

## Test commands

| Command | Proves |
|---|---|
| `pnpm lint` | oxlint with the Next.js plugin, warnings treated as failures. |
| `pnpm typecheck` | `tsc --noEmit` under TypeScript 7. |
| `pnpm test` | Vitest unit tests: policy evaluator, theme, extraction validation. |
| `pnpm test:db` | `supabase test db`: pgTAP RLS, permissions and audit suites. Requires Docker and a running `supabase start`. |
| `pnpm test:e2e` | Playwright vertical slice against a seeded local Supabase. |
| `pnpm db:migrate` | Drizzle migrations applied to the local database. |
| `pnpm db:seed` | Two tenants, staff, policies and extraction fixtures. |

A PR is not reviewable until `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:db` and
`pnpm test:e2e` pass locally or in CI.

## Integration Owner

**Integration Owner: Team Lead.** The named individual is recorded before the first PR is opened.
Until a name is recorded, the Technical Architect is interim Integration Owner and holds the same
approval authority.

The Integration Owner owns `package.json`, the lockfile, shared configuration and the contract files.

## PR review requirement

This section governs the review lane only. Direct-lane commits are not pull requests and are not
subject to it.

- Review-lane pull requests require approval from the Integration Owner.
- **No self-merge on the review lane.** An agent that authors a review-lane pull request does not
  approve or merge it.
- A PR description states: module, contract files read, tests run, and any contract gap encountered.
- A PR that changes a contract file also requires explicit Team Lead approval and a `contract:` commit
  prefix.

## Dependency rule

- The lockfile is authoritative. CI runs `pnpm install --frozen-lockfile`.
- No independent upgrades. Do not run `pnpm update`, `pnpm add` or `pnpm remove` on a feature branch.
- Dependency changes happen only in a dedicated `chore/deps-<name>` PR approved by the Integration
  Owner, with the reason and the verified version recorded.
- Versions in `package.json` are exact. No `^` or `~` ranges.

## Communication

- Contract changes require Team Lead approval **and** every agent notified in the PR description.
- Announce a contract change in the same PR that updates the file, with a before/after summary.
- Blocked work is reported immediately with the exact question, not after a workaround is built.
- Commit messages are imperative: `feat(db): add hash-chained audit append`, `fix(backend): scope
  extraction query by institution`.

## Toolchain note

TypeScript is pinned to **7.0.2**. `typescript-eslint` 8.76.0 declares a peer range of
`>=4.8.4 <6.1.0` and throws at runtime on TS 7 (`typescript-eslint does not support TS 7.0`), so it is
not a dependency. Linting uses **oxlint 1.98.0** with `--nextjs-plugin`, which parses TypeScript
natively and needs no ESLint config file. `pnpm typecheck` is the authoritative type gate.

Do not add `typescript-eslint`, `eslint-config-next` or ESLint to this project until the TypeScript
peer range includes 7.x. That decision is recorded in `package.json` under `_versionVerification`.

## Where the plan lives

- `docs/mvp-plan.md`: demo story, six-week sequence, gates, open decisions and blockers.
- `docs/mvp-acceptance-criteria.md`: the vertical slice that defines done.

## Status

Repository initialised 2026-12-15. Contract set complete and accepted. Application scaffold not started.
Week 1 creates the Next.js app, schema, RLS policies, audit chain and seed data. Gate: tenant A cannot
read tenant B, and a tampered audit row fails verification.
