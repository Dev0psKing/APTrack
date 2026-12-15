# Promotion Policy Format

Contract between the policy author, the deterministic evaluator and the UI. The policy engine is
**deterministic and versioned** (invariant 2). No model output may influence eligibility, scoring or
approval, and every application stores the exact `policy_version_id` it was judged against.

## Non-negotiable rules

1. A policy is data, never code. It is stored as `jsonb` in `policy_versions.document`.
2. A policy version is immutable once activated. A change is a new row with a new `version` string.
3. The evaluator is a pure function. No network, no clock, no randomness, no locale, no model call.
4. Eligibility is the logical AND of every criterion. There is no partial credit and no aggregate
   score. `weight` orders gaps in the UI and nothing else.
5. A criterion that cannot be evaluated is a gap, never a silent pass.
6. Every gap and warning carries the `sourceRef` of the criterion that produced it.

## JSON Schema (draft 2020-12)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "urn:aptrack:promotion-policy:1",
  "title": "Promotion Eligibility Policy",
  "type": "object",
  "additionalProperties": false,
  "required": ["policyVersion", "effectiveDate", "criteria"],
  "properties": {
    "policyVersion": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[a-z0-9][a-z0-9._-]*$"
    },
    "effectiveDate": {
      "type": "string",
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$"
    },
    "criteria": {
      "type": "array",
      "minItems": 1,
      "maxItems": 50,
      "items": { "$ref": "#/$defs/criterion" }
    }
  },
  "$defs": {
    "sourceRef": {
      "type": "object",
      "additionalProperties": false,
      "required": ["document", "version", "section"],
      "properties": {
        "document": { "type": "string", "minLength": 1, "maxLength": 200 },
        "version": { "type": "string", "minLength": 1, "maxLength": 64 },
        "section": { "type": "string", "minLength": 1, "maxLength": 32 },
        "page": { "type": "string", "pattern": "^[0-9]+(-[0-9]+)?$" }
      }
    },
    "criterion": {
      "type": "object",
      "additionalProperties": false,
      "required": ["id", "name", "description", "type", "requiredValue", "sourceRef"],
      "properties": {
        "id": { "type": "string", "pattern": "^[a-z][a-z0-9-]{2,63}$" },
        "name": { "type": "string", "minLength": 1, "maxLength": 120 },
        "description": { "type": "string", "minLength": 1, "maxLength": 1000 },
        "type": {
          "enum": [
            "years_in_rank",
            "qualification",
            "publication",
            "teaching_load",
            "hybrid_load"
          ]
        },
        "requiredValue": {
          "oneOf": [
            { "type": "number", "minimum": 0 },
            { "type": "string", "minLength": 1, "maxLength": 64 }
          ]
        },
        "weight": { "type": "number", "exclusiveMinimum": 0, "maximum": 1 },
        "modeWeight": { "type": "number", "minimum": 0, "maximum": 1 },
        "digitalWeight": { "type": "number", "minimum": 0, "maximum": 1 },
        "sourceRef": { "$ref": "#/$defs/sourceRef" }
      },
      "allOf": [
        {
          "if": {
            "properties": { "type": { "const": "hybrid_load" } },
            "required": ["type"]
          },
          "then": { "required": ["modeWeight", "digitalWeight"] },
          "else": {
            "not": {
              "anyOf": [
                { "required": ["modeWeight"] },
                { "required": ["digitalWeight"] }
              ]
            }
          }
        },
        {
          "if": {
            "properties": { "type": { "const": "qualification" } },
            "required": ["type"]
          },
          "then": {
            "properties": {
              "requiredValue": { "type": "string", "minLength": 1, "maxLength": 64 }
            }
          },
          "else": {
            "properties": {
              "requiredValue": { "type": "number", "minimum": 0 }
            }
          }
        }
      ]
    }
  }
}
```

Runtime validation uses Zod and is stricter than the schema in two places that JSON Schema cannot
express:

1. Criterion `id` values are unique within a policy.
2. For `hybrid_load`, `modeWeight + digitalWeight = 1` within a tolerance of `0.001`.

Both schemas must accept the synthetic demo policy below. A test asserts the round trip.

## TypeScript types

```ts
export type CriterionType =
  | "years_in_rank"
  | "qualification"
  | "publication"
  | "teaching_load"
  | "hybrid_load";

export interface SourceRef {
  document: string;
  version: string;
  section: string;
  page?: string;
}

export interface Criterion {
  id: string;
  name: string;
  description: string;
  type: CriterionType;
  requiredValue: number | string;
  weight?: number;
  modeWeight?: number;
  digitalWeight?: number;
  sourceRef: SourceRef;
}

export interface PromotionPolicy {
  policyVersion: string;
  effectiveDate: string;
  criteria: Criterion[];
}

export interface Gap {
  criterionId: string;
  message: string;
  sourceRef: SourceRef;
}

export type WarningCode =
  | "PUBLICATION_NOT_INDEXED"
  | "PUBLICATION_NOT_VERIFIED"
  | "QUALIFICATION_UNKNOWN"
  | "TEACHING_WINDOW_TOO_SHORT";

export interface Warning {
  criterionId: string;
  code: WarningCode;
  message: string;
  sourceRef: SourceRef;
}

export interface EligibilityResult {
  eligible: boolean;
  gaps: Gap[];
  warnings: Warning[];
}
```

## Evaluator contract

```ts
export function evaluateEligibility(
  policyVersion: string,
  asOf: Date,
  staffProfile: StaffProfile,
  application: PromotionApplication,
): EligibilityResult;
```

Location: `src/lib/policy/evaluate.ts`. Pure. Synchronous. No imports from `src/db`.

### Input types

```ts
export type Rank = "Lecturer" | "Senior Lecturer";

export interface Qualification {
  id: string;
  award: string;
  institution: string;
  year: number;
  verified: boolean;
}

export interface Publication {
  id: string;
  title: string;
  venue: string;
  indexedVenue: boolean;
  verified: boolean;
  publishedOn: string;
}

export interface TeachingLoad {
  windowStart: string;
  windowEnd: string;
  faceToFaceUnits: number;
  digitalUnits: number;
}

export interface StaffProfile {
  id: string;
  institutionId: string;
  departmentId: string;
  rank: Rank;
  appointmentStartDate: string;
  qualifications: Qualification[];
  publications: Publication[];
  teachingLoad: TeachingLoad;
}

export interface PromotionApplication {
  id: string;
  institutionId: string;
  staffId: string;
  fromRank: Rank;
  toRank: Rank;
  policyVersion: string;
  submittedAt: string | null;
}
```

`verified` on a qualification or publication means **a human verified it**, not that a model extracted
it. Unverified evidence is ignored and produces a warning.

### Evaluation rules

| Type | Rule |
|---|---|
| `years_in_rank` | `years = floor((asOf - appointmentStartDate) / 365.2425 days * 100) / 100`. Met when `years >= requiredValue`. Dates are UTC, date-only. |
| `qualification` | Resolve the highest ranked `verified` qualification. Met when `rank(highest) >= rank(requiredValue)`. |
| `publication` | Count publications where `verified && indexedVenue && publishedOn <= asOf`. Met when `count >= requiredValue`. |
| `teaching_load` | The window must cover at least 365 days and end on or after `asOf`. Met when `faceToFaceUnits + digitalUnits >= requiredValue`. |
| `hybrid_load` | Same window rule. Score `= modeWeight * faceToFaceUnits + digitalWeight * digitalUnits`, rounded to 4 decimal places. Met when `score >= requiredValue`. |

Qualification ranks:

```
BSc 1, BEng 1, BTech 1, BA 1
MSc 2, MEng 2, MA 2, MBA 2, MPhil 2
PhD 3, DSc 3, DBA 3, EdD 3
```

Awards are trimmed and compared case-insensitively. An unknown award produces the warning
`QUALIFICATION_UNKNOWN` and the criterion is **not met**.

A teaching window shorter than 365 days produces `TEACHING_WINDOW_TOO_SHORT` **and** the criterion is
not met. A warning never rescues a gap.

#### Qualification level (derived, not authoritative)

`staff_qualifications.level` is an integer derived from `award` when a verified qualification is
written. `award` remains the source of truth; `level` exists only so the accreditation readiness query
can count qualifications without re-parsing text. It is never accepted as input and never updated on
its own.

<!-- Canonical awards only. AWARD_RANKS in src/lib/policy/internal.ts has no long-form entries; the
verifying human corrects the award during verification. -->

| `level` | Awards |
|---|---|
| 0 | Certificate, Diploma |
| 1 | BSc, BEng, BTech, BA |
| 2 | MSc, MEng, MA, MBA, MPhil |
| 3 | PhD, DSc, DBA, EdD |

Levels 1 to 3 are identical to "Qualification ranks" above. Level 0 is added for sub-degree awards,
which the promotion evaluator continues to treat as unrankable. Professorship is a rank, not a
qualification: it is tracked in `staff_records.current_rank` and is never `level = 4`.

Rules:

- `level` is set only by `promote_extraction_to_staff()` or the bounded seed exception in
  `docs/ai-extraction-contract.md`. No other write path exists.
- An award outside the table produces `level = NULL` and `QUALIFICATION_UNKNOWN`; it never counts
  toward readiness.
- A long-form award is corrected to its canonical form during verification. Promotion stores the
  corrected value. An uncorrected long-form award yields `level = NULL`.
- Accreditation readiness counts a PhD only when `verified = true` and `level >= 3`.
- Seeded qualifications are unverified with `level = NULL` by default.
- Readiness tests use the records produced under the seed exception. No test inserts a verified
  qualification directly.

### Determinism

- `asOf` is injected. `Date.now()`, `new Date()` without arguments, and timezone reads are forbidden.
- All dates are parsed as UTC. No locale-aware formatting or comparison.
- Numbers are rounded to 4 decimal places before comparison. Comparisons use an epsilon of `1e-9`.
- Gaps are sorted by `weight` descending (missing weight treated as `1`), then by `criterionId` in
  ascending code-unit order.
- Warnings are sorted by `code` ascending, then `criterionId` ascending.
- Every criterion is evaluated. There is no short-circuit that hides later gaps.
- Identical inputs produce byte-identical output.

### Errors

`evaluateEligibility` throws `PolicyVersionMismatchError` when
`application.policyVersion !== policyVersion`. This is a programming error, not a user-facing outcome:
the caller must load the version referenced by the application's `policy_version_id`.

### Message templates

Messages are part of the contract because the UI and the E2E test assert them.

| Situation | Template |
|---|---|
| Years gap | `"{actual} years in rank; {required} required."` |
| Qualification gap | `"Highest verified qualification is {award} (rank {n}); {required} (rank {m}) is required."` |
| Publication gap | `"{actual} of {required} required indexed, verified publications found."` |
| Teaching load gap | `"{actual} load units; {required} required."` |
| Hybrid gap | `"Hybrid load score {actual}; {required} required."` |
| Short window | `"Teaching load window covers {days} days; 365 required."` |
| Unindexed publication | `"Publication {id} was ignored because its venue is not indexed."` |
| Unverified publication | `"Publication {id} was ignored because it has not been human-verified."` |
| Unknown award | `"Qualification award \"{award}\" has no configured rank; criterion cannot be met."` |

`{actual}` uses up to 2 decimal places, trailing zeros removed (`3`, `3.5`, `2.67`).

## Storage and versioning

```sql
create table public.policy_versions (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete restrict,
  version text not null,
  effective_date date not null,
  rank_transition text not null,
  document jsonb not null,
  checksum char(64) not null,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  constraint policy_versions_unique_version unique (institution_id, version),
  constraint policy_versions_transition_check
    check (rank_transition = 'lecturer_to_senior_lecturer')
);
```

- `checksum` is `sha256(document::text)`, computed server-side on insert and verified on load.
- `promotion_applications.policy_version_id` references `policy_versions(id)`. The evaluator receives
  `policy_versions.version` as its `policyVersion` argument.
- Exactly one version per `(institution_id, rank_transition)` has `activated_at` set. Activation is an
  audited action (`policy_version.activated`).

## Worked example

Input: `asOf = 2026-12-15`, appointment start `2023-09-01`, MSc (2020) and BSc (2016) held, four
publications, teaching window `2025-12-15` to `2026-12-15` with 9 face-to-face and 4 digital units.

Expected output:

```json
{
  "eligible": false,
  "gaps": [
    {
      "criterionId": "doctorate",
      "message": "Highest verified qualification is MSc (rank 2); PhD (rank 3) is required.",
      "sourceRef": {
        "document": "SYNTHETIC DEMO Academic Staff Regulations",
        "version": "2026.1-demo",
        "section": "4.2.2",
        "page": "18"
      }
    },
    {
      "criterionId": "indexed-publications",
      "message": "2 of 3 required indexed, verified publications found.",
      "sourceRef": {
        "document": "SYNTHETIC DEMO Academic Staff Regulations",
        "version": "2026.1-demo",
        "section": "4.3.1",
        "page": "21"
      }
    }
  ],
  "warnings": [
    {
      "criterionId": "indexed-publications",
      "code": "PUBLICATION_NOT_INDEXED",
      "message": "Publication pub-3 was ignored because its venue is not indexed.",
      "sourceRef": {
        "document": "SYNTHETIC DEMO Academic Staff Regulations",
        "version": "2026.1-demo",
        "section": "4.3.1",
        "page": "21"
      }
    },
    {
      "criterionId": "indexed-publications",
      "code": "PUBLICATION_NOT_VERIFIED",
      "message": "Publication pub-4 was ignored because it has not been human-verified.",
      "sourceRef": {
        "document": "SYNTHETIC DEMO Academic Staff Regulations",
        "version": "2026.1-demo",
        "section": "4.3.1",
        "page": "21"
      }
    }
  ]
}
```

Why: 3.28 years meets the 3-year rule, 13 load units meet the 8-unit rule, and the hybrid score
`0.6 × 9 + 0.4 × 4 = 7.0` meets the 6.0 rule. The MSc is below PhD, and only two publications are both
verified and indexed, so two gaps remain.

## SYNTHETIC DEMO POLICY - NOT REAL NUC CRITERIA

The following policy exists only to exercise the engine and the demo. The document name, section
numbers, thresholds and page references are fictional. It is not derived from, and must never be
presented as, NUC, UNIPORT, NOUN or any real institution's criteria.

```json
{
  "policyVersion": "synthetic-demo-2026.1",
  "effectiveDate": "2026-01-01",
  "criteria": [
    {
      "id": "years-in-rank",
      "name": "Minimum years in current rank",
      "description": "At least three years of continuous service as Lecturer, counted from the appointment start date to the evaluation date.",
      "type": "years_in_rank",
      "requiredValue": 3,
      "weight": 0.2,
      "sourceRef": {
        "document": "SYNTHETIC DEMO Academic Staff Regulations",
        "version": "2026.1-demo",
        "section": "4.2.1",
        "page": "17"
      }
    },
    {
      "id": "doctorate",
      "name": "Doctoral qualification",
      "description": "A PhD or equivalent doctoral degree in a discipline relevant to the applicant's teaching area.",
      "type": "qualification",
      "requiredValue": "PhD",
      "weight": 0.3,
      "sourceRef": {
        "document": "SYNTHETIC DEMO Academic Staff Regulations",
        "version": "2026.1-demo",
        "section": "4.2.2",
        "page": "18"
      }
    },
    {
      "id": "indexed-publications",
      "name": "Indexed publications",
      "description": "Three human-verified publications in indexed venues, published on or before the evaluation date.",
      "type": "publication",
      "requiredValue": 3,
      "weight": 0.25,
      "sourceRef": {
        "document": "SYNTHETIC DEMO Academic Staff Regulations",
        "version": "2026.1-demo",
        "section": "4.3.1",
        "page": "21"
      }
    },
    {
      "id": "teaching-load",
      "name": "Minimum teaching load",
      "description": "At least eight load units of teaching across face-to-face and digital modes in the twelve months before the evaluation date.",
      "type": "teaching_load",
      "requiredValue": 8,
      "weight": 0.15,
      "sourceRef": {
        "document": "SYNTHETIC DEMO Academic Staff Regulations",
        "version": "2026.1-demo",
        "section": "4.4.2",
        "page": "24"
      }
    },
    {
      "id": "hybrid-delivery",
      "name": "Hybrid delivery contribution",
      "description": "Weighted hybrid load score of at least 6.0, with face-to-face load weighted 0.6 and digital load weighted 0.4.",
      "type": "hybrid_load",
      "requiredValue": 6.0,
      "weight": 0.1,
      "modeWeight": 0.6,
      "digitalWeight": 0.4,
      "sourceRef": {
        "document": "SYNTHETIC DEMO Academic Staff Regulations",
        "version": "2026.1-demo",
        "section": "4.4.4",
        "page": "25"
      }
    }
  ]
}
```

## Tests

- JSON Schema accepts the synthetic policy and rejects: `hybrid_load` without `modeWeight`,
  `qualification` with a numeric `requiredValue`, `modeWeight` on a non-hybrid criterion, and any
  unknown property.
- Unit tests cover one pass and one fail per criterion type, the exact 3.00-year boundary, the 2.99
  boundary, gap ordering by weight, warning ordering by code, and `PolicyVersionMismatchError`.
- A property test asserts `eligible === (gaps.length === 0)` for generated policies and profiles.
- A round-trip test asserts the Zod schema and the JSON Schema accept the same demo policy.
