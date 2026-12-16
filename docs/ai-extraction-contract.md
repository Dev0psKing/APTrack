# AI Extraction Contract

Contract between the extraction worker, the verification UI and the database. AI output is advisory
everywhere (invariant 1). Nothing in this document permits a model to write a canonical staff record.

## Flow

```
upload -> document row -> extraction row (processing)
       -> model call or cached fixture
       -> fields[] + confidence + source location
       -> server-side status derivation
       -> Central Admin verifies, corrects or rejects
       -> human-promoted value -> staff record + audit event
```

## Staging table

```sql
create table public.document_extractions (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete restrict,
  document_id uuid not null references public.documents(id) on delete restrict,
  model text not null,
  prompt_version text not null,
  extracted_at timestamptz not null default now(),
  status text not null default 'processing'
    constraint document_extractions_status_check
    check (status in ('processing', 'verified', 'flagged', 'unreadable')),
  fields jsonb not null default '[]'::jsonb
    constraint document_extractions_fields_is_array
    check (jsonb_typeof(fields) = 'array'),
  verified_by uuid references auth.users(id) on delete restrict,
  verified_at timestamptz,
  constraint document_extractions_verified_pair
    check ((verified_by is null) = (verified_at is null)),
  constraint document_extractions_verified_requires_actor
    check (status <> 'verified' or verified_by is not null)
);

create index document_extractions_queue_idx
  on public.document_extractions (institution_id, status, extracted_at desc);

create index document_extractions_document_idx
  on public.document_extractions (document_id);

alter table public.document_extractions enable row level security;
alter table public.document_extractions force row level security;

revoke all on public.document_extractions from anon, authenticated;
grant select on public.document_extractions to authenticated;

create policy document_extractions_central_admin_read
  on public.document_extractions
  for select
  to authenticated
  using (
    institution_id = public.current_institution_id()
    and public.current_role() = 'central_admin'
  );
```

`extracted_at` is the attempt timestamp, set when the row is created. Completion is recorded by the
status transition and the audit event, not by a second timestamp.

## `fields` structure

```ts
export type FieldValue = string | number | null;

export type ValidationStatus = "valid" | "low_confidence" | "unreadable" | "mismatch";

export interface SourceBbox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ExtractedField {
  fieldName: FieldName;
  value: FieldValue;
  confidence: number;
  validationStatus: ValidationStatus;
  sourcePage: number;
  sourceBbox: SourceBbox;
  humanOverride?: FieldValue;
}

export type FieldName =
  | "staff.full_name"
  | "staff.staff_id"
  | "staff.date_of_birth"
  | "appointment.rank"
  | "appointment.start_date"
  | "qualification.award"
  | "qualification.institution"
  | "qualification.year"
  | "certificate.issue_date"
  | "certificate.serial"
  | "publication.title"
  | "publication.venue"
  | "publication.year";
```

`value` is `string | number | null`. `any` is not used anywhere in the codebase.

`sourceBbox` is **normalised to the page**: `0 <= x, y, w, h <= 1`, origin top-left, 4 decimal places,
`x + w <= 1` and `y + h <= 1`. The UI overlay positions an absolutely positioned rectangle at
`left: x * 100%`, `top: y * 100%`, `width: w * 100%`, `height: h * 100%` inside a container with the
page's aspect ratio. `sourcePage` is 1-based.

`humanOverride` is **additive**. Verification never mutates `value`; the model's output is preserved so
the audit trail can show what the model claimed and what the human decided.

The field vocabulary is closed. A field name outside the union is rejected at write time. Adding one is
a contract change.

## Confidence and status

Confidence is the model's self-reported certainty in `[0, 1]`, recorded to 2 decimal places. It is not a
probability and it never influences eligibility.

Validation status is assigned by the server, never by the model. Precedence, highest first:

| Priority | Condition | `validationStatus` |
|---|---|---|
| 1 | A cross-field rule fails | `mismatch` |
| 2 | `confidence < 0.4` or `value === null` | `unreadable` |
| 3 | `confidence < 0.7` | `low_confidence` |
| 4 | otherwise | `valid` |

Extraction status is then derived once:

| Condition | `status` |
|---|---|
| Row created, model not finished | `processing` |
| Zero fields returned, or every field is `unreadable` | `unreadable` |
| Any field is `low_confidence`, `mismatch`, or `unreadable` (but not all) | `flagged` |
| A Central Admin has verified the row | `verified` |

`flagged` is the queue state. `unreadable` is an honest failure, not an error to hide.

## Model contract

Input: document bytes, MIME type, requested field vocabulary, optional document-type hint. The model
never receives the staff record, the applicant's identity or any other tenant's data, so it cannot be
anchored by an expected answer.

Output, exactly this shape:

```json
{
  "documentType": "phd_certificate",
  "fields": [
    {
      "fieldName": "qualification.award",
      "value": "Doctor of Philosophy",
      "confidence": 0.94,
      "sourcePage": 1,
      "sourceBbox": { "x": 0.21, "y": 0.34, "w": 0.44, "h": 0.05 }
    }
  ]
}
```

Rules:

1. Every requested field appears in the output. A field that is not present in the document is returned
   as `{ "value": null, "confidence": 0 }`. The model never guesses.
2. The model does not output `validationStatus`. If it does, the server discards it.
3. `sourcePage` and `sourceBbox` are mandatory. A field without a location is not usable evidence.
4. Malformed JSON gets exactly one repair attempt. A second failure marks the extraction `unreadable`.

Prompt version: `extract-v1`. It changes whenever the prompt text, field vocabulary, output schema or
model identifier changes. It is stored on every row and is part of the cache key.

## Cross-field rules

Applied server-side after extraction, against the current staff record:

| ID | Rule | `mismatch` when |
|---|---|---|
| M1 | `qualification.year` vs the staff record's qualification year | The years differ. |
| M2 | `certificate.issue_date` year vs `qualification.year` | The years differ. |
| M3 | `appointment.start_date` vs the staff record's appointment start | The dates differ by any number of days. |
| M4 | `staff.staff_id` vs the staff record's staff id | Values differ after trimming and upper-casing. |

A mismatch keeps the model's `value`, sets `validationStatus = "mismatch"`, and becomes the acceptance
slice's flagged date conflict. The human decides which value is correct.

## Verification action

```ts
export interface FieldOverride {
  fieldName: FieldName;
  value: FieldValue;
  reason: string;
}

export interface VerificationResult {
  success: boolean;
}

export async function verifyExtraction(
  extractionId: string,
  overrides: FieldOverride[],
  reason: string,
): Promise<VerificationResult>;
```

Implementation: a single `supabase.rpc("verify_document_extraction", { p_extraction_id,
p_overrides, p_reason })` call. The database function is `SECURITY DEFINER`, sets `search_path = ''`, and
runs in one transaction:

1. Lock the extraction row with `SELECT ... FOR UPDATE`.
2. Assert the caller is a Central Admin in the same institution as the extraction.
3. Assert `status in ('flagged', 'unreadable')`. A `processing` or already `verified` row is a business
   no-op.
4. Validate every override: known `fieldName`, no duplicates, value type matches the field, reason
   4 to 300 characters. Set `humanOverride` on the matching field.
5. Recompute field status. An overridden field becomes `valid`. A `low_confidence` field that was not
   overridden becomes `valid` too: the verifying human accepted the model's value. `mismatch` and
   `unreadable` never resolve passively; each needs an explicit override with a value.
6. Recompute row status. `verified` when no field remains `mismatch` or `unreadable`; otherwise the row
   stays `flagged`.
7. Set `verified_by = public.current_user_id()` and `verified_at = now()`.
8. Call `append_audit_event` with `extraction.verified` when `overrides` is empty, otherwise
   `extraction.overridden`. `content` includes the extraction id, document id, the top-level reason and
   every override with its own reason.
9. Return `true`.

### Validation limits

| Field | Rule |
|---|---|
| `extractionId` | Valid UUID. |
| `overrides` | 0 to 50 entries. |
| `reason` | 8 to 500 characters after trimming. |
| `override.reason` | 4 to 300 characters after trimming. |
| `override.value` | `null` means "reject this suggestion". |

### Return and error contract

| Outcome | Result |
|---|---|
| Applied | `{ success: true }`, one audit event |
| Not found in caller's institution | `{ success: false }`, no mutation |
| Already `verified` | `{ success: false }`, no mutation, no audit event |
| Still `processing` | `{ success: false }`, no mutation |
| Invalid input | Throws `ExtractionValidationError` |
| RPC or audit failure | Throws; the transaction rolls back |

`false` is a business no-op. A throw is a fault. Callers must not treat them as equivalent.

## Caching

```sql
create table public.document_extraction_cache (
  institution_id uuid not null references public.institutions(id) on delete cascade,
  content_sha256 char(64) not null,
  prompt_version text not null,
  model text not null,
  document_type text,
  fields jsonb not null,
  created_at timestamptz not null default now(),
  primary key (institution_id, content_sha256, prompt_version)
);

alter table public.document_extraction_cache enable row level security;
revoke all on public.document_extraction_cache from anon, authenticated;
```

- Key: `SHA-256(raw file bytes)` + `prompt_version` + `institution_id`.
- **Never shared across institutions.** A shared cache would let one tenant infer another tenant's
  documents.
- A lookup ignores rows older than 30 days (`created_at > now() - interval '30 days'`).
- A cache hit still creates a new `document_extractions` row for the new document, then re-runs the
  cross-field rules and status derivation. The staff record may have changed, so a cached extraction is
  never trusted blindly.
- Only successful extractions are cached: at least one field with `confidence >= 0.4`. Failures are not
  cached, so a transient provider outage does not poison the cache.
- Cache reads and writes use `service_role`. No user grant exists.
- Demo fixtures are pre-extracted JSON keyed by the same hash and loaded by the seed script, so Demo Day
  never depends on provider latency or credit balance.

## Security

```sql
revoke insert, update, delete on
  public.staff_records,
  public.staff_qualifications,
  public.staff_appointments
from authenticated;

grant select on
  public.staff_records,
  public.staff_qualifications,
  public.staff_appointments
to authenticated;
```

The `staff.*` rule in this contract means the staff domain tables listed above. They live in `public`
because PostgREST exposes only that schema by default; the naming is a domain boundary, not a schema
boundary.

Canonical writes are available only through `SECURITY DEFINER` functions:

| Function | Caller | Effect |
|---|---|---|
| `create_staff_record(...)` | HoD (own department), Central Admin | Inserts the record, audits `staff_record.created`. |
| `update_staff_record_contact(...)` | Faculty (own), HoD (department), Central Admin | Updates contact fields only. |
| `update_staff_record_admin(...)` | HoD (department), Central Admin | Updates administrative fields only (`end_date`, `status`, `supervisor_id`), audits `staff_record.updated`. |
| `promote_extraction_to_staff(p_extraction_id uuid, p_field_names text[])` | Central Admin | Requires `status = 'verified'`; writes `humanOverride` when present, otherwise `value`; audits `staff_record.updated`. |

Additional rules:

- `document_extractions` has no `INSERT`, `UPDATE` or `DELETE` grant for `authenticated`. The worker
  writes with `service_role`.
- `verify_document_extraction` is the only path that sets `verified_by` and `verified_at`.
- The model provider key is read only by the worker on the server. It is never sent to the browser.
- Documents live in a private bucket. Access is through 5-minute signed URLs issued after the table
  policy allows the read.
- A model response is never executed, rendered as HTML, or used to build SQL. It is parsed, validated and
  stored as data.

## Failure modes

| Failure | Handling |
|---|---|
| Provider timeout (20 s) | Row `unreadable`, `fields: []`. UI offers retry. |
| Malformed JSON | One repair attempt, then `unreadable`. |
| Unsupported MIME type | Rejected before the row is created. |
| File over 20 MB | Rejected before the row is created. |
| All fields below 0.4 | Row `unreadable`. Honest failure, never a guess. |
| Partial readability | Row `flagged` with per-field status. |

## Tests

- Unit: threshold mapping, precedence order, status derivation, bbox bounds, override validation,
  cache key composition, 30-day expiry.
- pgTAP: `authenticated` cannot `INSERT`, `UPDATE` or `DELETE` on the staff domain; a HoD or Faculty
  token cannot read `document_extractions`; a non-Central caller cannot execute
  `verify_document_extraction`; verification writes exactly one audit event; a cross-tenant extraction
  id returns `false`.
- E2E: acceptance steps 3 to 6 in `docs/mvp-acceptance-criteria.md`.

## Seed Data Verification Exception

The local demo seed may create pre-verified qualifications. This is the only path that marks a
qualification verified without a live human verification action. It exists so the accreditation
dashboard has a countable PhD on Demo Day.

<!-- Actor corrected from the brief's demo-hod-001: the matrix grants canonical qualification writes
to Central Admin only. -->

Conditions:

- **Actor.** The resolved `auth.users` id for `admin@a.test`, the Tenant A Central Admin. The seed
  never inserts into `auth.users`; it resolves the account and fails if the account is absent. A HoD
  cannot be the actor: canonical qualification writes are Central Admin only
  (`docs/permissions-matrix.md`, `staff_records` Update (canonical)).
- **Timestamp.** Fixed at `2026-12-15T00:00:00Z` so the seed is reproducible.
- **Scope.** At most three qualifications across all seeded staff.
- **Label.** Every affected row carries
  `verification_note = 'SYNTHETIC SEED - NOT REAL VERIFICATION'`.
- **Audit.** The seed appends `staff_qualification.seed_verified` with the same actor and the
  qualification id, award and level. It does not emit `extraction.verified`: no extraction was
  verified.
- **Award.** The row uses a canonical award from the "Qualification level" table in
  `docs/policy-format.md` (`PhD`, not `Doctor of Philosophy`). A long-form award yields `level = NULL`
  and does not count.

This exception is limited to the local demo seed. It is removed when the demo tenant seed is retired
and must never be enabled in a deployed environment. Every other seeded qualification stays
`verified = false` with `level = NULL`.
