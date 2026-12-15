# APTrack

Digitised appointment and promotion workflow for academic institutions.

## Repository layout

- `apps/web` — Next.js application, components, tests, Playwright specs and synthetic fixtures.
- `docs` — binding architecture, permissions, policy and acceptance contracts.
- `supabase` — migrations, functions, seed SQL, pgTAP suites and local Supabase configuration.

Run workspace commands from the repository root; the root `package.json` scripts delegate to the
`@aptrack/web` package. For Vercel, set the project Root Directory to `apps/web`.

## Commands

- `pnpm dev` — start the Next.js development server.
- `pnpm build` — build the production application.
- `pnpm lint` / `pnpm typecheck` / `pnpm test` — quality gates.
- `pnpm test:e2e` — Playwright vertical slice against a production build.
- `pnpm test:db` — pgTAP suites on local Supabase.
- `pnpm db:migrate` / `pnpm db:seed` — apply migrations and synthetic seed data.

## Scope

- Submission and management of applications.
- Preliminary eligibility and policy-compliance checks.
- Verification of required documents and supporting evidence.
- Role-based review by Heads of Department, committees and Human Resources.
- Tracking of each application through every stage to a final decision.
