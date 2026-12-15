/**
 * Field-level status assignment and document-level status derivation.
 *
 * Contract: docs/ai-extraction-contract.md, "Confidence and status".
 * Status is assigned by the server, never by the model. `flagged` is the
 * verification queue, not an error.
 */

import type { CrossFieldViolation } from "./rules";
import type {
  ExtractedField,
  ExtractionStatus,
  FieldValue,
  ModelField,
  ValidationStatus,
} from "./types";

/**
 * Thresholds fixed by the contract. `< 0.4` is unreadable, `< 0.7` is low
 * confidence, and a value that is exactly on a threshold takes the better
 * status.
 */
export const CONFIDENCE_THRESHOLDS = Object.freeze({
  unreadableBelow: 0.4,
  lowConfidenceBelow: 0.7,
});

/**
 * Assigns a validation status to one field.
 *
 * Precedence, highest first, exactly as tabulated in the contract:
 *   1. a cross-field rule fails        -> mismatch
 *   2. confidence < 0.4 or value null  -> unreadable
 *   3. confidence < 0.7                -> low_confidence
 *   4. otherwise                       -> valid
 *
 * A null value is unreadable at any confidence: the model was told to return
 * `{ value: null, confidence: 0 }` when a field is absent, and a confident null
 * is still nothing a human can verify.
 */
export function assignValidationStatus(input: {
  value: FieldValue;
  confidence: number;
  violatesCrossFieldRule: boolean;
}): ValidationStatus {
  if (input.violatesCrossFieldRule) return "mismatch";

  if (input.value === null || input.confidence < CONFIDENCE_THRESHOLDS.unreadableBelow) {
    return "unreadable";
  }

  if (input.confidence < CONFIDENCE_THRESHOLDS.lowConfidenceBelow) return "low_confidence";

  return "valid";
}

/**
 * Assembles the stored field list from normalised model output and the
 * violations found by the cross-field rules.
 *
 * The model's `value` is copied unchanged. Nothing here corrects, coerces or
 * guesses: a wrong value is a mismatch for a human to resolve.
 */
export function buildExtractedFields(
  modelFields: readonly ModelField[],
  violations: readonly CrossFieldViolation[],
): ExtractedField[] {
  return modelFields.map((field) => ({
    fieldName: field.fieldName,
    value: field.value,
    confidence: field.confidence,
    sourcePage: field.sourcePage,
    sourceBbox: {
      x: field.sourceBbox.x,
      y: field.sourceBbox.y,
      w: field.sourceBbox.w,
      h: field.sourceBbox.h,
    },
    validationStatus: assignValidationStatus({
      value: field.value,
      confidence: field.confidence,
      violatesCrossFieldRule: violations.some(
        (violation) => violation.fieldName === field.fieldName,
      ),
    }),
  }));
}

/**
 * Derives the single row status.
 *
 * Precedence, in order:
 *   1. the model has not finished                      -> processing
 *   2. a human has verified the row                     -> verified, unless a
 *                                                         mismatch or an
 *                                                         unreadable field
 *                                                         remains, in which case
 *                                                         flagged
 *   3. zero fields, or every field is unreadable        -> unreadable
 *   4. everything else, including an all-valid row      -> flagged
 *
 * Step 4 covers a case the contract's table does not name: a completed,
 * unverified extraction whose every field is valid. `flagged` is the only value
 * left that is both legal and honest. The `document_extractions_status_check`
 * constraint allows four values, `verified` requires `verified_by` (constraint
 * `document_extractions_verified_requires_actor`), and `processing` means the
 * model has not finished. `flagged` is also the queue state, and a fully valid
 * extraction still waits in that queue because AI never writes canonical
 * records (invariant 1).
 */
export function deriveExtractionStatus(input: {
  fields: readonly Pick<ExtractedField, "validationStatus">[];
  processing?: boolean;
  verified?: boolean;
}): ExtractionStatus {
  if (input.processing === true) return "processing";

  if (input.verified === true) {
    const stillBlocked = input.fields.some(
      (field) => field.validationStatus === "mismatch" || field.validationStatus === "unreadable",
    );

    return stillBlocked ? "flagged" : "verified";
  }

  const unreadable =
    input.fields.length === 0 ||
    input.fields.every((field) => field.validationStatus === "unreadable");

  return unreadable ? "unreadable" : "flagged";
}
