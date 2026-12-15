/**
 * Contract types for the AI extraction pipeline.
 *
 * Source of truth: docs/ai-extraction-contract.md, sections "`fields`
 * structure" and "Model contract". AI output is advisory everywhere: nothing in
 * this module may write a canonical staff record (invariant 1).
 *
 * The field vocabulary is closed. Adding a name is a contract change, so
 * `FIELD_NAMES` is the single source for both the runtime enum and the type.
 */

/** `value` is `string | number | null`. `any` is not used anywhere in the codebase. */
export type FieldValue = string | number | null;

/** Assigned by the server, never by the model. */
export type ValidationStatus = "valid" | "low_confidence" | "unreadable" | "mismatch";

/** Row status. Matches `document_extractions_status_check` exactly. */
export type ExtractionStatus = "processing" | "verified" | "flagged" | "unreadable";

/** Normalised to the page, origin top-left, 4 decimal places. */
export interface SourceBbox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FIELD_NAMES = [
  "staff.full_name",
  "staff.staff_id",
  "staff.date_of_birth",
  "appointment.rank",
  "appointment.start_date",
  "qualification.award",
  "qualification.institution",
  "qualification.year",
  "certificate.issue_date",
  "certificate.serial",
  "publication.title",
  "publication.venue",
  "publication.year",
] as const;

export type FieldName = (typeof FIELD_NAMES)[number];

/**
 * Fields whose value is a number.
 *
 * Derived from the vocabulary itself: only the two `.year` fields are numeric.
 * The database function re-checks this; keeping the TypeScript rule in step
 * means a malformed override is rejected before the round trip.
 */
export const NUMBER_FIELD_NAMES: readonly FieldName[] = ["qualification.year", "publication.year"];

/** What the extraction worker writes into `document_extractions.fields`. */
export interface ExtractedField {
  fieldName: FieldName;
  value: FieldValue;
  confidence: number;
  validationStatus: ValidationStatus;
  sourcePage: number;
  sourceBbox: SourceBbox;
  /** Additive. Verification never mutates `value`. */
  humanOverride?: FieldValue;
}

/** What the model is asked to return. It never returns `validationStatus`. */
export interface ModelField {
  fieldName: FieldName;
  value: FieldValue;
  confidence: number;
  sourcePage: number;
  sourceBbox: SourceBbox;
}

export interface ModelOutput {
  documentType: string;
  fields: ModelField[];
}

/** One human decision applied during verification. */
export interface FieldOverride {
  fieldName: FieldName;
  value: FieldValue;
  reason: string;
}

export interface VerificationResult {
  success: boolean;
}
