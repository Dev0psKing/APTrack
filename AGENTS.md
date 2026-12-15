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
| `package.json`, `apps/web/package.json` | Pinned dependency versions and the authoritative scripts. |

## File ownership map

| Path pattern | Owner | Notes |
|---|---|---|
| `supabase/migrations/**`, `supabase/functions/**`, `supabase/config.toml`, `supabase/config.jsonc`, `supabase/seed.sql`, `supabase/README.md`, `supabase/.gitignore` | DB Agent | Schema, RLS, grants, functions, triggers, seed SQL and local Supabase configuration. |
| `supabase/tests/**` | QA Agent | pgTAP suites: RLS, permissions, audit. |
| `apps/web/fixtures/**` | QA Agent | Synthetic documents and pre-extracted JSON. Backend seed scripts read only. |
| `drizzle/**`, `apps/web/drizzle.config.ts`, `apps/web/src/db/**` | DB Agent | Table DDL and type generation only. Never imported by request paths. |
| `apps/web/src/app/api/**`, `apps/web/src/server/**`, `scripts/**` | Backend Agent | Route handlers, Server Actions, RPC wrappers, seed scripts. |
| `apps/web/src/lib/**` except `apps/web/src/lib/theme.ts` and `apps/web/src/lib/ui/**` | Backend Agent | Policy evaluator, extraction client, audit helpers, validation. |
| `apps/web/src/app/(app)/**`, `apps/web/src/app/(auth)/**`, `apps/web/src/components/**` | Frontend Agent | Screens, forms, tables, theme toggle. |
| `apps/web/src/lib/theme.ts`, `apps/web/src/lib/ui/**`, `apps/web/src/styles/**`, `apps/web/src/app/layout.tsx` | Frontend Agent | Theme resolution, contrast clamping, design tokens. |
| `apps/web/e2e/**`, `apps/web/tests/**`, `apps/web/playwright.config.ts`, `apps/web/vitest.config.ts` | QA Agent | Playwright slice, unit and integration tests. |
| `README.md`, `.gitignore`, `.gitattributes` | Integration Owner | Repository documentation and version-control configuration. |
| `package.json`, `apps/web/package.json`, `apps/web/next-env.d.ts`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `apps/web/next.config.ts`, `apps/web/tsconfig.json`, `apps/web/postcss.config.mjs` | Integration Owner | Shared and workspace configuration. Agents request changes, they do not edit. |
| `AGENTS.md`, `docs/**`, `.github/**` | Integration Owner | Contracts, CI, release process. |

A file that does not match a row above is unowned. Stop and ask before creating it.

## Branch strategy

Agents commit and push directly to `develop` and `main`. No pull request is required anywhere in the
pipeline.

- Branches are named by intent: `feat/[agent]-[module]`, `chore/deps-<name>`, `contract/<name>`,
  `fix/[module]`.
- Work lands on `develop`. `main` tracks `develop`: fast-forward when possible, an ordinary merge
  commit when the branches have already diverged. `develop` never lags `main`.
- One module per commit. A commit that spans two ownership areas is split.
- Feature branches are optional. When used, they are rebased on `develop`, never merged into it.

## Test commands

Run these from the repository root. Root scripts delegate app commands to the `@aptrack/web`
workspace package in `apps/web`.

| Command | Proves |
|---|---|
| `pnpm lint` | oxlint with the Next.js plugin, warnings treated as failures. |
| `pnpm typecheck` | `tsc --noEmit` under TypeScript 7. |
| `pnpm test` | Vitest unit tests: policy evaluator, theme, extraction validation. |
| `pnpm test:db` | `supabase test db`: pgTAP RLS, permissions and audit suites. Requires Docker and a running `supabase start`. |
| `pnpm test:e2e` | Playwright vertical slice against a seeded local Supabase. |
| `pnpm db:migrate` | Drizzle migrations applied to the local database. |
| `pnpm db:seed` | Two tenants, staff, policies and extraction fixtures. |

The gate for any push is `pnpm lint`, `pnpm typecheck` and `pnpm build`. The remaining commands are
required once their suites exist. Today `test`, `test:db` and `test:e2e` cannot run, because the QA
suites, the local database and Docker are all absent. That gap is tracked, not waived.

## Integration Owner

**Integration Owner: Team Lead.** The named individual is recorded before the first push to `main`.
Until a name is recorded, the Technical Architect is interim Integration Owner and holds the same
approval authority.

The Integration Owner owns `package.json`, `apps/web/package.json`, the lockfile, shared configuration
and the contract files.

## Push policy

Direct pushes to `develop` and `main` are permitted. The following rails are not optional and are not
waived by urgency.

1. **Gates before push.** `pnpm lint`, `pnpm typecheck` and `pnpm build` pass on the exact commit being
   pushed. If a gate fails, the push does not happen.
2. **Append-only `main`.** Never force-push, rebase, amend or reset `main`. Prefer a fast-forward.
   When `main` already carries merge commits a fast-forward cannot absorb, land the change as an
   ordinary merge commit. If neither is possible, stop and report the divergence.
3. **Announce contract and dependency changes.** A commit touching `docs/**`, `AGENTS.md`,
   `package.json`, a lockfile, `supabase/migrations/**`, `drizzle/**` or shared configuration carries
   the `contract:` or `chore(deps):` prefix, and is described in the session before it is pushed with a
   before and after summary. An objection stops the push. Announcement is not a merge gate; the push
   proceeds when no objection is raised.
4. **Synthetic data only.** A push that would add a service-role key, a real institutional document or a
   real staff record stops, as invariant 5 requires.

## Dependency rule

- The lockfile is authoritative. CI runs `pnpm install --frozen-lockfile`.
- No independent upgrades. Do not run `pnpm update`, `pnpm add` or `pnpm remove`.
- Dependency changes land in a dedicated `chore(deps):` commit with the reason and the verified version
  recorded, announced before the push.
- Versions in `package.json` are exact. No `^` or `~` ranges.

## Communication

- Contract changes are announced before the push with a before/after summary, so any agent or human
  can object. The announcement replaces the PR description, which no longer exists.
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

Repository initialised 2026-12-15. Contract set complete and accepted. The Next.js application and
its QA assets live under `apps/web`; repository root holds the workspace configuration, contracts in
`docs/` and Supabase assets in `supabase/`. Week 1 creates the schema, RLS policies, audit chain and
seed data. Gate: tenant A cannot read tenant B, and a tampered audit row fails verification.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
