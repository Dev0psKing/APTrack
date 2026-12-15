# Proposed APTrack CI pipeline

**Status:** proposal for the Integration Owner. This file lives under `tests/ci/**` because
`.github/**` and shared configuration are owned by the Integration Owner; QA does not edit them.

`proposed-ci.yml` is a complete GitHub Actions workflow proposal. To activate it, the Integration
Owner reviews it (including action version pinning) and moves it to `.github/workflows/ci.yml`.

## What it runs

Three independent jobs on `ubuntu-latest`, triggered on pushes to `develop` and `main` and on pull
requests:

| Job | Steps | Why |
|---|---|---|
| `quality` | `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `node apps/web/tests/coverage/run-policy-coverage.mjs`, upload policy coverage report/LCOV | TypeScript 7 type gate, oxlint with the Next.js plugin and warnings denied, 266 Vitest unit/contract tests, and the 100% policy-evaluator-only coverage gate. No ESLint or typescript-eslint is installed or invoked. |
| `database` | `pnpm exec supabase start`, `pnpm test:db`, `pnpm exec supabase stop` (`if: always()`) | Runs all pgTAP suites (`rls`, `permissions`, `audit`, `audit_concurrency`, `extraction`, `storage`) against a disposable local Supabase stack with real Postgres, auth/storage schemas and pgtap. |
| `e2e` | `pnpm --filter @aptrack/web exec playwright install --with-deps chrome ffmpeg`, `pnpm build`, `pnpm test:e2e` with `APTRACK_E2E_VIDEO=1`, upload `apps/web/test-results/` on failure | Builds the production app, runs all 15 Playwright tests with `forbidOnly: true`, and retains screenshots, traces and failure video for diagnosis. Uses system Chrome channel because `playwright.config.ts` selects `channel: "chrome"`. |

## Toolchain and guardrails

- Node 24 (`actions/setup-node`), pnpm `12.29.0` (`pnpm/action-setup`), `pnpm install
  --frozen-lockfile` only. Dependencies are not updated in CI.
- Lint is `pnpm lint`, which resolves to `oxlint --nextjs-plugin --deny-warnings .`. There is no
  ESLint or typescript-eslint dependency and none is added.
- No workflow step uses test filters, grep, path exclusions, `continue-on-error`, or
  `--update-snapshots`. `forbidOnly: true` is set in `playwright.config.ts`; the Vitest config
  discovers `src/**/*.test.ts` and `tests/**/*.test.ts` under `apps/web` without ignored test paths.
  The test harness rails in `apps/web/tests/static-guards.test.ts` also reject focused, skipped, or
  todo test markers.
- Playwright failure artefacts are uploaded on `failure()` only. The coverage report/LCOV and test
  output are uploaded for inspection.
- The workflow keeps `permissions: contents: read`; no secrets or service-role keys are required or
  added. All data is synthetic.

## Current expected results (2026-12-15)

- `quality`: expected green on the current tree (266 Vitest tests and the policy coverage gate pass).
- `database`: expected green on the current tree. The former three failures for
  `promotion_applications` Update (draft) are resolved by
  `supabase/migrations/20261215_120900_promotion_draft_update.sql` and the matching contract/test
  updates; all six suites pass under the local pgTAP-compatible shim (including 164/164
  `permissions` and 47/47 `audit` with 15 actions). No assertions are excluded, filtered, or
  allowlisted. This job still needs Docker and network access to pull the local Supabase images;
  it has not been executed in this offline environment, so real pgTAP remains the authoritative
  check.
- `e2e`: expected green today, but it currently exercises the production build against synthetic
  demo data only (15 tests). Seed SQL, Drizzle config and `db:migrate`/`db:seed` scripts now exist at
  the DB/tooling layer; once the Backend Agent lands auth, API/Server Action handlers, signed URL
  preview and extraction persistence, extend the workflow to start the local Supabase stack before
  E2E, pass the documented Supabase environment variables from `supabase status`, and run the
  migration/seed scripts before the Playwright step. The app request paths are not present yet.

## Local verification notes

- SQL validation in this environment used a disposable PostgreSQL 18.4 cluster with a temporary
  auth/storage bootstrap and a local pgTAP-compatible shim because Docker and the pgtap extension
  were unavailable. The CI `database` job uses the real Supabase stack and real pgtap; use it as the
  authoritative pgTAP gate and capture its output.
- `playwright.config.ts` uses `channel: "chrome"` and production `next start` on port 3123. The
  proposed `pnpm --filter @aptrack/web exec playwright install --with-deps chrome ffmpeg` step
  provisions Chrome and the bundled ffmpeg needed for failure video; `APTRACK_E2E_VIDEO=1` turns
  video on. This install command was not executable offline locally and should be confirmed on the
  first CI run.
- The app and its test assets live in `apps/web`. Root `pnpm` scripts delegate to `@aptrack/web`;
  coverage and Playwright artifact paths above are repository-root relative.
- `actions/checkout`, `pnpm/action-setup`, `actions/setup-node`, and `actions/upload-artifact` are
  referenced by major tag in the proposal. The Integration Owner may prefer SHA-pinned actions when
  activating the workflow.
