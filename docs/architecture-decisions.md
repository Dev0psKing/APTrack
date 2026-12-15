# Architecture Decision Records

Scope: decisions that bind all four build agents. Status values are `Accepted`, `Superseded` or
`Rejected`. A decision is amended only by adding a new ADR that supersedes it; accepted ADRs are never
edited in place.

| ADR | Title | Status |
|---|---|---|
| 001 | Data access strategy | Accepted |
| 002 | UI default theme | Accepted |
| 003 | Audit naming and security | Accepted |

---

## ADR-001: Data access strategy

- **Status:** Accepted
- **Date:** 2026-12-15
- **Deciders:** Technical Architect, Team Lead
- **Relates to:** invariant 4 (tenant isolation), `docs/permissions-matrix.md`

### Context

APTrack keeps every tenant in one Postgres schema. Invariant 4 requires `institution_id` on every
tenant-owned row and Row Level Security as the enforcement boundary. That only holds if every query
executes under a role and JWT claims that RLS can evaluate. Two strategies were considered.

**Option A, Supabase SSR client for all user-scoped access.** Every Server Component, Server Action and
Route Handler builds a request-scoped client with `createServerClient` from `@supabase/ssr` and forwards
the user's cookies. PostgREST receives the user's JWT, `auth.uid()` and `auth.jwt()` resolve, and RLS
applies. The connection role is `authenticated`, never `service_role`.

**Option B, Drizzle ORM behind a transaction wrapper.** Each transaction begins with
`SET LOCAL role authenticated` and `SET LOCAL request.jwt.claims = '...'`, then runs typed SQL. RLS still
applies, but only where the wrapper is used.

Option B has three failure modes that cannot be closed inside the MVP timeline:

1. A single `db.select()` outside the wrapper executes as the connection role and bypasses RLS. The
   failure is silent and returns data.
2. Supabase's transaction-mode pooler may move statements between backends. `SET LOCAL` is
   transaction-scoped, so correctness depends on every call site using the wrapper, which is precisely
   the assumption that fails.
3. Proving the absence of unwrapped calls needs static analysis or DBA review. Neither is available
   before the Week 1 gate.

### Decision

Adopt **Option A**.

1. All user-scoped reads and writes use `createServerClient` from `@supabase/ssr` **0.12.7**. The client
   is created per request from `cookies()` and is never module-scoped or cached across requests.
2. Drizzle ORM **0.45.4** is used only for:
   - schema typing in `src/db/schema.ts`,
   - migrations through `drizzle-kit generate` and `drizzle-kit migrate`,
   - non-user-scoped admin operations in `scripts/**` (seed, fixtures, verification), which may use the
     service-role key.
3. `src/db/schema.ts` exports the table definitions and a `db` instance. The `db` instance may be
   imported only by `scripts/**`, `src/db/**` and `drizzle.config.ts`.
4. The service-role key is read only in `scripts/**` and CI. It must never be imported by
   `src/app/**` or `src/lib/**`, or by any module reachable from a request.
5. Every tenant-owned table carries `institution_id` and has RLS enabled. Tables a user role can read
   also use `ALTER TABLE ... FORCE ROW LEVEL SECURITY`, so the table owner is not exempt. Tables
   reachable only by a `SECURITY DEFINER` function or `service_role` rely on RLS plus a full revoke
   instead; see `docs/permissions-matrix.md`.
6. RLS policies read claims from `auth.jwt()`:
   - `institution_id` from `app_metadata.institution_id`
   - `role` from `app_metadata.role`
   Both are written by a Supabase custom access token hook. Neither is client-writable.
7. `authenticated` is granted `SELECT` on the staff domain and no `INSERT`, `UPDATE` or `DELETE`.
   Canonical writes go through `SECURITY DEFINER` functions that re-check role, department and
   institution (see `docs/ai-extraction-contract.md`).

### Consequences

Positive:

- One enforcement path. If a query returns a row, RLS allowed that row.
- No wrapper discipline to audit. The absence of `db` imports in `src/app` is a cheap, checkable
  property.
- Supabase generated types give compile-time column safety without an ORM in the request path.

Negative:

- Drizzle cannot serve user-scoped queries, including convenient joins. Those become SQL views with
  `security_invoker = true`, or PostgREST embedded selects.
- Every new table needs a policy and a pgTAP test. This is deliberate cost, not overhead to skip.
- RLS policy bugs are only caught by tests, so the RLS suite is a merge gate.

Neutral:

- `src/db/schema.ts` stays the single source of table shape for migrations and type generation.
- RLS policies, grants, triggers and functions are hand-written SQL in custom Drizzle migrations. They
  are reviewed as SQL, not generated from TypeScript.

### Enforcement

- CI fails if `src/app/**` or `src/lib/**` imports the `db` instance or a runtime value from
  `drizzle-orm`. Type-only imports of table types from `src/db/schema.ts` are allowed.
- CI fails if `SUPABASE_SERVICE_ROLE_KEY` appears outside `scripts/**` and CI configuration.
- `supabase/tests/rls.test.sql` asserts two properties:
  1. every table with an `institution_id` column has RLS enabled and at least one policy;
  2. a token for tenant A returns zero rows from every such table for tenant B.
  The table list is read from `information_schema`, so a new table without a test fails the suite.

### Alternatives rejected

- **Prisma.** Same wrapper problem, plus a second connection pool and its own migration history.
- **Direct `pg` client in route handlers.** No JWT, therefore no RLS, therefore a hand-written
  authorisation layer that duplicates the database.
- **Schema per tenant.** Forbidden by invariant 4 and breaks cross-tenant seeding of the same profile.

---

## ADR-002: UI default theme

- **Status:** Accepted
- **Date:** 2026-12-15
- **Deciders:** Technical Architect, Team Lead
- **Relates to:** acceptance step 8, `src/lib/theme.ts`

### Context

Two seeded institutions must look like different products without a second deployment. University brand
colours are frequently outside WCAG AA contrast when placed on white, and a demo that fails a contrast
check undermines the accreditation argument. Hardcoded per-university themes do not scale, and a
client-side theme fetch causes a flash of the wrong theme on first paint.

### Decision

1. **Light mode is the default.** Dark mode is an optional user toggle. The choice is stored in a
   `theme` cookie and applied to `<html data-theme>` by the root layout before first paint.
2. **Tenant brand colours come from the `institutions` table at runtime.** The shape is
   `brand jsonb` with `{ "primary": "#RRGGBB", "preset": string | null }`. No component branches on an
   institution name or slug. `institution_config` is a read view over the configurable columns of
   `institutions`; writes go through `update_institution_config()`.
3. **"Sovereign" is a demo preset only.** It resolves to a fixed primary colour inside
   `DEMO_PRESETS` in `src/lib/theme.ts` and is used only by the seed script for the second tenant. After
   resolution it is treated exactly like a tenant-supplied primary. No UI code references the preset.
4. **Accent, tint and sidebar colours are derived server-side with WCAG AA contrast clamping** against
   the resolved background. Derivation is deterministic and unit-tested.
5. **CSS variables are set per theme** through `:root[data-theme="light"]` and
   `:root[data-theme="dark"]` blocks rendered by the root layout. Components consume variables only.
6. **The toggle never remounts the tree.** It flips the attribute and persists the cookie through a
   Server Action, so form state and scroll position survive (acceptance step 8).

### Derived token set

```
--bg  --surface  --surface-raised  --text  --text-muted  --border
--accent  --accent-text  --focus-ring  --sidebar-bg  --sidebar-text
--success  --warning  --danger  --chart-1 ... --chart-6
```

### Contrast targets

| Pair | Minimum ratio |
|---|---|
| `--text` on `--bg` | 4.5:1 |
| `--text-muted` on `--bg` | 4.5:1 |
| `--accent-text` on `--accent` | 4.5:1 |
| `--sidebar-text` on `--sidebar-bg` | 4.5:1 |
| `--focus-ring` against `--bg` and `--surface` | 3.0:1 |
| `--border` against `--surface` | 1.5:1 (legibility floor, not a WCAG requirement) |

### Clamp algorithm

1. Parse the tenant primary as sRGB hex and convert to OKLCH.
2. Hold hue `H` and chroma `C` constant. Binary-search lightness `L` over `[0, 1]` for 16 iterations,
   reducing `C` at each step until the colour is inside the sRGB gamut.
3. Convert the candidate back to sRGB and compute the WCAG 2.2 contrast ratio against the target
   background: linearise each channel, then `L = 0.2126R + 0.7152G + 0.0722B`, then
   `(Llight + 0.05) / (Ldark + 0.05)`.
4. Move in the direction that preserves hue: darken on light backgrounds, lighten on dark backgrounds.
5. Round every channel to 4 decimal places before comparison so tests are stable.
6. If the endpoint (`L = 0` or `L = 1`) still fails, fall back to the neutral token and emit the warning
   `THEME_CONTRAST_UNREACHABLE`. A failing pair is never shipped.

### Consequences

Positive:

- A new tenant is a row insert, not a deploy or a CSS file.
- Contrast cannot regress silently; `src/lib/theme.ts` is unit-tested with fixed vectors.
- No flash of the wrong theme, because the theme is resolved on the server before paint.

Negative:

- OKLCH conversion and gamut clamping are roughly 60 lines of code that must be tested against known
  values, not eyeballed.
- Per-tenant theming cannot express arbitrary layouts or per-institution component variants. That is out
  of scope by design.

Neutral:

- Print styles for the accreditation report force the light token set regardless of the active theme, so
  a dark-mode session still prints a legible document.

### Enforcement

- `src/lib/theme.ts` exports `resolveTheme(brand, mode): ThemeTokens` and `contrastRatio(a, b): number`.
  Both are pure, DOM-free and unit-tested.
- A unit test asserts every token pair in the table above meets its target for both seeded tenants in
  both modes.
- No hex colour literal is permitted outside `src/lib/theme.ts` and the seeded `institutions` rows.

---

## ADR-003: Audit naming and security

- **Status:** Accepted
- **Date:** 2026-12-15
- **Deciders:** Technical Architect, Team Lead
- **Relates to:** invariant 3, acceptance step 7, `docs/ai-extraction-contract.md`

### Context

Earlier drafts called this module the "Immutable Ledger". The system cannot make that claim: a database
superuser can always alter rows. What it can guarantee is that alteration is detectable. The name must
match the guarantee, and the guarantee must be enforced by the database, not by application discipline.

### Decision

1. **The module is named "Tamper-Evident Audit Log"** in UI copy, navigation, documentation, code
   identifiers and the demo script. A CI grep rejects `immutable[[:space:]]+ledger` (case-insensitive)
   and the standalone token `IL`. The grep excludes this ADR, which must name the term it supersedes.
2. **`audit_events` is append-only at the grant level.** `authenticated` and `anon` receive `SELECT`
   only. `UPDATE`, `DELETE` and `TRUNCATE` are revoked from `PUBLIC`, `anon` and `authenticated`.
3. **A trigger blocks mutation as defence in depth.** `BEFORE UPDATE OR DELETE` on `audit_events` raises
   `audit_events is append-only`; a `BEFORE TRUNCATE` statement trigger does the same.
4. **The hash chain is computed inside a `SECURITY DEFINER` PL/pgSQL function** with
   `SET search_path = ''` and fully qualified identifiers.
5. **The chain head is locked.** The function takes `SELECT ... FOR UPDATE` on the institution's row in
   `audit_chain_heads` before computing `seq` and `hash`, so concurrent writes serialise instead of
   forking the chain.
6. **The hash input tuple is fixed:**
   `(institution_id, seq, event_id, prev_hash, actor, timestamp, canonical_content)`.
   `event_id` is `audit_events.id`. `canonical_content` is `content::text` of a `jsonb` column, whose
   text output is key-sorted and whitespace-normalised by Postgres. `timestamp` is
   `extract(epoch from occurred_at)::numeric(20,6)::text`, so the encoding is independent of session
   time zone and locale. A formatted timestamp would not be: both `to_char` and `timestamptz::text`
   depend on session settings. Fields are joined with `U+001F`. The digest is SHA-256, hex-encoded.
7. **Append is atomic with the business operation.** The caller must already be inside the same
   transaction. There is no queue, no fire-and-forget call and no second connection.
8. **Critical actions are enumerated in a table, not implied.** `audit_action_types` is the FK target of
   `audit_events.action`; adding an action requires a migration and a contract change.

### Schema

```sql
create table public.audit_action_types (
  action text primary key,
  description text not null
);

create table public.audit_chain_heads (
  institution_id uuid primary key references public.institutions(id) on delete restrict,
  last_seq bigint not null default 0,
  last_hash text not null default repeat('0', 64)
);

create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete restrict,
  seq bigint not null,
  prev_hash text not null,
  hash text not null,
  actor_id uuid not null references auth.users(id) on delete restrict,
  action text not null references public.audit_action_types(action),
  entity_type text not null,
  entity_id uuid not null,
  content jsonb not null,
  occurred_at timestamptz not null,
  constraint audit_events_seq_unique unique (institution_id, seq),
  constraint audit_events_prev_hash_len check (length(prev_hash) = 64),
  constraint audit_events_hash_len check (length(hash) = 64)
);

-- audit_action_types is global reference data, not tenant-owned.
grant select on public.audit_action_types to authenticated;

alter table public.audit_chain_heads enable row level security;
alter table public.audit_events enable row level security;
alter table public.audit_events force row level security;

revoke all on public.audit_chain_heads from anon, authenticated;
revoke insert, update, delete, truncate on public.audit_events from anon, authenticated;
grant select on public.audit_events to authenticated;

create policy audit_events_central_admin_read
  on public.audit_events
  for select
  to authenticated
  using (
    institution_id = public.current_institution_id()
    and public.current_role() = 'central_admin'
  );

-- The chain writer is SECURITY DEFINER, owned by the migration role. With FORCE
-- RLS enabled, the owner needs an explicit append-only INSERT policy. No user
-- role receives INSERT, so this policy only ever admits the definer.
create policy audit_events_owner_append
  on public.audit_events
  for insert
  to postgres
  with check (true);
```

The audit log is a Central Admin surface. HoD and Faculty never read `audit_events`; they see decision
history on the application itself, derived from application rows. This keeps the chain check exact: a
scoped reader would compute `lag()` over a partial sequence and report false mismatches.

### Enumerated actions

| Action | Emitted when |
|---|---|
| `staff_record.created` | A staff record is created. |
| `staff_record.updated` | A canonical staff field changes. |
| `document.uploaded` | A document is attached to an application. |
| `document.soft_deleted` | A document is soft-deleted by its owner. |
| `extraction.verified` | An extraction is accepted with no overrides. |
| `extraction.overridden` | One or more extracted fields are corrected or rejected. |
| `extraction.unreadable_confirmed` | A human confirms the document cannot be read. |
| `application.created` | A draft application is created. |
| `application.draft_updated` | A draft application's editable payload is updated. |
| `application.submitted` | An application leaves `draft`. |
| `application.hod_reviewed` | The Head of Department records a review. |
| `application.returned` | An application is returned to the applicant. |
| `application.approved` | The Central Admin records the terminal decision. |
| `policy_version.activated` | A policy version becomes the active version. |
| `institution_config.updated` | Institution configuration or branding changes. |
| `staff_programme.assigned` | A staff member is assigned to a programme. |
| `staff_programme.unassigned` | A staff member's programme assignment ends. |
| `programme_benchmark.created` | A new programme benchmark version is created. |
| `programme.benchmark_repointed` | A programme is moved to a different benchmark version. |
| `staff_qualification.seed_verified` | The demo seed marks a qualification verified under the bounded seed exception. |

<!-- APPROVED 2026-12-16 by the Integration Owner. Actions: staff_programme.assigned,
staff_programme.unassigned, programme_benchmark.created, programme.benchmark_repointed,
staff_qualification.seed_verified. Implemented in migrations 20261215_121000_programmes.sql and
20261215_121100_programme_rpcs.sql, with staff_qualification.seed_verified emitted by
supabase/seed.sql. Validated by supabase/tests/programmes.test.sql. -->

### Canonical content and immutability

| Action | Trigger | Canonical content | Immutability |
|---|---|---|---|
| `staff_programme.assigned` | `assign_staff_to_programme()` | `{staff_id, programme_id, role, teaching_load, assigned_by}` | Append-only. No update or delete. |
| `staff_programme.unassigned` | `unassign_staff_from_programme()` | `{staff_id, programme_id, role, unassigned_by, reason}` | Append-only. No update or delete. |
| `programme_benchmark.created` | `create_programme_benchmark()` | `{institution_id, version, phd_pct_min, senior_lecturer_ratio_min, source_ref, created_by}` | Append-only. Benchmarks are immutable after creation. |
| `programme.benchmark_repointed` | `repoint_programme_benchmark()` | `{programme_id, from_version, to_version, repointed_by}` | Append-only. The programme row changes; the audit row never does. |
| `staff_qualification.seed_verified` | Demo seed only | `{staff_id, qualification_id, award, level, verified_by, verification_note}` | Append-only. Removed with the seed exception. |

`assigned_by`, `unassigned_by`, `created_by`, `repointed_by` and `verified_by` are the audit actor and
must equal `audit_events.actor_id`. They are not independent inputs.

Programme benchmarks follow the policy version immutability pattern. A `programme_benchmarks` row is
never updated. To change a threshold, create a new version row and repoint each programme through
`repoint_programme_benchmark()`. Historical readiness figures remain tied to the benchmark version that
produced them.

<!-- get_programme_readiness(p_institution_id): accepts the claim-derived id for transport, then raises
TENANT_MISMATCH unless it equals public.current_institution_id(). The denominator is COUNT(spa.id), not
COUNT(*). A programme with no assignments returns NULL percentages and emits gap code STAFFING.EMPTY
with the message "No core staff assigned". Ratio gaps use PHD.RATIO and SL.RATIO. An empty programme
is not a compliance failure. -->

### Function signature (fixed)

```sql
create or replace function public.audit_hash(
  p_institution_id uuid,
  p_seq bigint,
  p_event_id uuid,
  p_prev_hash text,
  p_actor_id uuid,
  p_occurred_at timestamptz,
  p_content jsonb
) returns text
language sql
immutable
set search_path = ''
as $$
  select encode(
    extensions.digest(
      concat_ws(
        E'\x1f',
        p_institution_id::text,
        p_seq::text,
        p_event_id::text,
        p_prev_hash,
        p_actor_id::text,
        (extract(epoch from p_occurred_at)::numeric(20,6))::text,
        p_content::text
      ),
      'sha256'
    ),
    'hex'
  );
$$;

create or replace function public.append_audit_event(
  p_institution_id uuid,
  p_actor_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_content jsonb
) returns public.audit_events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_head public.audit_chain_heads%rowtype;
  v_event public.audit_events%rowtype;
  v_event_id uuid := gen_random_uuid();
  v_occurred_at timestamptz := clock_timestamp();
  v_seq bigint;
begin
  select * into v_head
  from public.audit_chain_heads
  where institution_id = p_institution_id
  for update;

  if not found then
    raise exception 'no audit chain head for institution %', p_institution_id
      using errcode = '23503';
  end if;

  v_seq := v_head.last_seq + 1;

  insert into public.audit_events (
    id, institution_id, seq, prev_hash, hash,
    actor_id, action, entity_type, entity_id, content, occurred_at
  ) values (
    v_event_id, p_institution_id, v_seq, v_head.last_hash,
    public.audit_hash(
      p_institution_id, v_seq, v_event_id, v_head.last_hash,
      p_actor_id, v_occurred_at, p_content
    ),
    p_actor_id, p_action, p_entity_type, p_entity_id, p_content, v_occurred_at
  )
  returning * into v_event;

  update public.audit_chain_heads
  set last_seq = v_event.seq, last_hash = v_event.hash
  where institution_id = p_institution_id;

  return v_event;
end;
$$;
```

`append_audit_event` is **not** executable by `authenticated` or `anon`. A browser must not be able to
forge an event with an arbitrary actor. `audit_hash` is executable because the invoker-rights
verification views call it; it is pure and reads no table. Business RPCs such as
`approve_promotion_application` and `verify_document_extraction` are `SECURITY DEFINER`, owned by the
migration role, and call `append_audit_event` inside their own transaction.

### Verification

```sql
create or replace view public.audit_chain_verification
with (security_invoker = true)
as
select
  e.institution_id,
  e.seq,
  e.id,
  e.prev_hash,
  lag(e.hash) over (partition by e.institution_id order by e.seq) as expected_prev_hash,
  row_number() over (partition by e.institution_id order by e.seq) as expected_seq,
  e.hash as stored_hash,
  public.audit_hash(
    e.institution_id, e.seq, e.id, e.prev_hash, e.actor_id, e.occurred_at, e.content
  ) as recomputed_hash
from public.audit_events e;

create or replace view public.audit_chain_validity
with (security_invoker = true)
as
select
  v.institution_id,
  v.seq,
  (v.stored_hash = v.recomputed_hash) as hash_ok,
  (
    (v.seq = 1 and v.prev_hash = repeat('0', 64))
    or (v.expected_prev_hash is not null and v.prev_hash = v.expected_prev_hash)
  ) as link_ok,
  (v.seq = v.expected_seq) as seq_ok
from public.audit_chain_verification v;

create or replace function public.verify_audit_chain(p_institution_id uuid)
returns table (valid boolean, first_invalid_seq bigint, checked bigint)
language plpgsql
stable
set search_path = ''
as $$
begin
  if public.current_role() is distinct from 'central_admin'
     or p_institution_id is distinct from public.current_institution_id() then
    raise exception 'not authorised to verify this audit chain' using errcode = '42501';
  end if;

  return query
  with ordered as (
    select v.seq, (v.hash_ok and v.link_ok and v.seq_ok) as ok
    from public.audit_chain_validity v
    where v.institution_id = p_institution_id
  )
  select
    coalesce(bool_and(ok), true),
    min(seq) filter (where not ok),
    count(*)
  from ordered;
end;
$$;

revoke all on function public.append_audit_event(uuid, uuid, text, text, uuid, jsonb)
  from PUBLIC, anon, authenticated;
revoke all on function public.audit_hash(uuid, bigint, uuid, text, uuid, timestamptz, jsonb)
  from PUBLIC, anon;
grant execute on function public.audit_hash(uuid, bigint, uuid, text, uuid, timestamptz, jsonb)
  to authenticated;
grant select on public.audit_chain_verification, public.audit_chain_validity to authenticated;
grant execute on function public.verify_audit_chain(uuid) to authenticated;
```

`audit_hash` is executable because the invoker-rights views and `verify_audit_chain` call it with the
caller's privileges. It is pure and reads no table, so it leaks nothing. `append_audit_event` stays
revoked from every user role.

The claim helpers used by the policy (`current_institution_id`, `current_role`, `current_department_id`)
are defined in `docs/permissions-matrix.md`.

A row is valid when all three hold: `stored_hash = recomputed_hash`, `prev_hash = expected_prev_hash`
(or 64 zeros at `seq = 1`), and `seq = expected_seq`. A single invalid row marks the chain invalid, and
`first_invalid_seq` names the earliest one. The guard uses `is distinct from`, so a caller with a
missing or malformed claim is rejected instead of matching a null comparison.

### Consequences

Positive:

- Tampering is detectable with one query, and the demo can prove it.
- Forged audit rows are impossible from the browser, because execute is revoked and the actor is taken
  from the session inside the definer function.
- Concurrent promotion approvals cannot fork the chain; the head row serialises them.

Negative:

- Every audited operation must be a database function, not a sequence of PostgREST calls. A business
  write that spans two client calls cannot be atomic with its audit event.
- Hash recomputation is CPU work per verification. Acceptable at MVP volume.
- `pgcrypto` must be installed in the `extensions` schema, which is the Supabase default.

Neutral:

- `occurred_at` uses `clock_timestamp()`, not `now()`, so two events in one transaction receive distinct
  timestamps. The stored value is what verification hashes, so this is stable.

### Enforcement

- `supabase/tests/audit.test.sql` asserts: `authenticated` cannot `UPDATE`, `DELETE` or `TRUNCATE`;
  the mutation trigger raises; two concurrent appends produce contiguous sequences; a tampered row makes
  `verify_audit_chain` return `valid = false` with the correct `first_invalid_seq`; an unknown action
  violates the FK.
- The UI tooltip in acceptance step 7 reads `stored_hash` and `recomputed_hash` from
  `audit_chain_verification`; it never recomputes in JavaScript.
