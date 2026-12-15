# APTrack MVP plan

Owner: Team ASTUTE. Target: ATF AI Challenge, MVP due March 2027, Demo Days June 2027.
Working assumption: an AI agent writes the code; the team supplies decisions, verification and validation.

## Success criteria at Demo Day

1. A promotion application passes from lecturer to decision across three reviewer roles.
2. Every AI suggestion is verified by a human before it reaches a staff record.
3. Every critical action appears in a verifiable audit chain.
4. A programme-level accreditation report is generated with every figure traceable to records.
5. Two institutions with different criteria produce different outcomes for the same profile.

## Demo story, six beats, about eight minutes

1. Lecturer selects Lecturer to Senior Lecturer and sees the configured criteria before starting.
2. Uploads CV, PhD certificate, transcript and three publications. One document is a messy scan.
3. System classifies and extracts. Flags: publication with no indexed venue, unreadable certificate,
   missing transcript entry.
4. Admin accepts, corrects or rejects each suggestion, with a reason. Nothing is auto-approved.
5. Review chain runs HoD, Faculty, Central. Each stage records a decision, comment and timestamp.
6. Switch to accreditation dashboard: staffing composition, gaps, click any figure to open the records
   and verification history behind it. Show the audit chain and demonstrate that tampering fails.

## Scope calls and why

| Call | Decision | Reason |
|---|---|---|
| Policy editor | Versioned JSON plus read-only policy screen. No drag-and-drop builder. | Highest effort, lowest demo value. Configurability is proven by two tenants, not by a builder screenshot. |
| Report export | Print CSS first, server PDF only in week five if time allows. | Ninety percent of the perceived value at a fraction of the effort. |
| Notifications | In-app stage badges and activity feed. No email. | No vendor dependency, no deliverability risk during a demo. |
| Coverage | Academic only, one rank transition, one complete programme plus one incomplete. | Each extra cadre multiplies criteria, stages and tests. |
| Tenancy | One deployment, two seeded tenants, RLS isolation. No provisioning. | Proves multi-tenancy; a second deployment proves nothing. |

## Six-week sequence

Each week ends with something demonstrable, not one reveal at the end.

- **Week 1, to 22 Dec.** Next.js, TypeScript, Tailwind, Supabase wired. Schema and migrations. RLS
  policies. Audit table with hash chain and verify view. Seed two institutions, one programme,
  twelve staff. Gate: tenant A cannot read tenant B, and a tampered audit row fails verification.
- **Week 2, to 29 Dec.** Staff registry, document upload to Storage, policy JSON, evaluator, read-only
  policy screen, application submission with checklist. Gate: one staff user submits end to end.
- **Week 3, to 5 Jan.** Stage machine, HoD, Faculty and Central queues, decisions with comments, audit
  event per transition, status timeline. Gate: full Lecturer to Senior Lecturer run across three logins.
- **Week 4, to 12 Jan.** Document classification and extraction with confidence and source location,
  accept, correct or reject with reason, gap flags, caching by file hash, pre-extracted demo fixtures.
  Gate: a messy document is handled honestly.
- **Week 5, to 19 Jan.** Accreditation dashboard, audit viewer, print-ready report, metrics. Gate:
  every figure opens its records and verification history.
- **Week 6, to 31 Jan.** Test suite, tenant isolation proof, UAT walkthrough, demo script, three-minute
  video.

## Open decisions and blockers

1. Supabase project and keys, or a decision to run Postgres locally.
2. AI provider and key. Start with one provider; keep the second behind an interface.
3. The actual Lecturer to Senior Lecturer criteria from the UNIPORT or NOUN policy being modelled.
4. Names of the two tenants. The second must be clearly fictional.
5. Any written interest from NUTM. This is the strongest asset available and cannot be automated.

## Risks

- **Verification density, not build volume.** Fast generation can produce wide, unverified code. Every
  module needs a test and a manual walkthrough before it counts as done.
- **Demo dependence on live services.** Pre-extract fixtures and cache by file hash so Demo Day never
  depends on API latency or a small credit balance.
- **Institutional realism.** The workflow must match how committees actually operate, which requires
  human validation, not more code.
