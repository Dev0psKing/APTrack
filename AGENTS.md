# APTrack — project instructions

AI-assisted staff governance and accreditation readiness platform for Nigerian universities.
Multi-tenant SaaS. One deployment serves many institutions.

Stack: Next.js (App Router) + TypeScript + Tailwind CSS, PostgreSQL via Supabase, deployed on Vercel.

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

## Where the plan lives

- `docs/mvp-plan.md`: demo story, six-week sequence, gates, open decisions and blockers.

## Status

Repository initialised 2026-12-15. Application scaffold not started. Week 1 creates the Next.js app,
schema, RLS policies, audit chain and seed data.
