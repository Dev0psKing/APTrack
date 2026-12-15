# Synthetic test fixtures

Everything in this directory is synthetic and generated for automated tests. It
contains no real staff records, no real institutional documents and no implied
endorsement by any named institution (invariant 5).

## `documents/phd-certificate-2019.pdf`

A minimal, valid PDF 1.4 document (1,138 bytes) containing clearly marked
synthetic text:

- applicant: `Chiamaka Eze`, staff number `AUT/CS/0194`;
- qualification year: `2018`;
- issue date: `2019-11-14` (the deliberate M2 mismatch against the recorded
  qualification year);
- certificate serial: `AUT/PhD/2019/0417`.

The PDF is only used as raw bytes for upload/rejection checks and as the input
to the cache key (`SHA-256(raw file bytes)`). It is not parsed by the unit
tests.

## `extractions/*.json`

These files are pre-extracted model output in the shape the model returns
(`{ "documentType", "fields" }`) for all 13 requested fields in
`FIELD_NAMES`. They deliberately do **not** carry `validationStatus`: the
server assigns that from confidence thresholds and cross-field rules.

| File | Shape | Expected outcome |
|---|---|---|
| `phd-certificate-2019.clean.json` | every field has a value, confidence >= 0.8, and every cross-field rule agrees with the synthetic staff context | all fields `valid`; row still `flagged` until a human verifies it |
| `phd-certificate-2019.messy.json` | `certificate.issue_date` is `2019-11-14` against `qualification.year` `2018`; two low-confidence fields; null date of birth and null publication fields | one `mismatch` (M2), two `low_confidence`, four `unreadable`, six `valid`; row `flagged` |
| `phd-certificate-2019.unreadable.json` | all 13 fields present with `value: null` and `confidence: 0` | all fields `unreadable`; row `unreadable`; not cacheable |

The synthetic staff context used by the tests is:

```json
{
  "staffId": "AUT/CS/0194",
  "appointmentStartDate": "2019-09-02",
  "qualificationYear": 2018
}
```

The seed script (Backend Agent) may load these files once it exists; until then
they are exercised by `tests/extraction-fixtures.test.ts`.
