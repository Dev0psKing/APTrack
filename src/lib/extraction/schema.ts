/**
 * Runtime validation for everything the extraction pipeline accepts.
 *
 * Contract: docs/ai-extraction-contract.md. Three boundaries are covered:
 *
 *   1. model output, validated on receipt and never trusted;
 *   2. stored `document_extractions.fields` JSON, validated on read so a bad
 *      fixture or a hand-edited row cannot reach the UI;
 *   3. the closed field vocabulary, which rejects any name outside the union.
 *
 * The model is told not to emit `validationStatus`. If it does, the value is
 * discarded rather than rejected: docs/ai-extraction-contract.md says the server
 * discards it. Every other unexpected property is an error, because an
 * unexpected shape means the prompt and the parser have diverged.
 */

import { z } from "zod";

import { ExtractionValidationError } from "./errors";
import { FIELD_NAMES, type ExtractedField, type FieldName, type ModelOutput } from "./types";

/**
 * Bounding-box arithmetic uses 4-decimal inputs, so a sum can land a hair above
 * 1 through floating point alone. The tolerance absorbs that and nothing else.
 */
const BBOX_EPSILON = 1e-9;

function roundTo(places: number): (value: number) => number {
  const factor = 10 ** places;

  return (value) => Math.round(value * factor) / factor;
}

/** Confidence is recorded to 2 decimal places. */
const roundConfidence = roundTo(2);

/** Bounding boxes are recorded to 4 decimal places. */
const roundCoordinate = roundTo(4);

export const fieldNameSchema = z.enum(FIELD_NAMES);

/**
 * Confidence: the model's self-reported certainty, already in [0, 1], stored to
 * 2 decimal places. It is not a probability and never influences eligibility.
 *
 * The raw value is range-checked before rounding, so the stored figure is always
 * the figure the status was derived from.
 */
export const confidenceSchema = z
  .number()
  .min(0, { error: "confidence must be between 0 and 1." })
  .max(1, { error: "confidence must be between 0 and 1." })
  .transform(roundConfidence);

/** A normalised page coordinate: 0 to 1, origin top-left, 4 decimal places. */
const coordinateSchema = z
  .number()
  .min(0, { error: "bounding-box coordinates must be normalised to 0..1." })
  .max(1, { error: "bounding-box coordinates must be normalised to 0..1." })
  .transform(roundCoordinate);

export const sourceBboxSchema = z
  .strictObject({
    x: coordinateSchema,
    y: coordinateSchema,
    w: coordinateSchema,
    h: coordinateSchema,
  })
  .superRefine((box, ctx) => {
    if (box.x + box.w > 1 + BBOX_EPSILON) {
      ctx.addIssue({
        code: "custom",
        path: ["w"],
        message: `x (${box.x}) + w (${box.w}) must not exceed 1.`,
      });
    }

    if (box.y + box.h > 1 + BBOX_EPSILON) {
      ctx.addIssue({
        code: "custom",
        path: ["h"],
        message: `y (${box.y}) + h (${box.h}) must not exceed 1.`,
      });
    }
  });

export const sourcePageSchema = z
  .number()
  .int({ error: "sourcePage must be a whole page number." })
  .min(1, { error: "sourcePage is 1-based." });

export const fieldValueSchema = z.union([z.string(), z.number(), z.null()]);

export const validationStatusSchema = z.enum([
  "valid",
  "low_confidence",
  "unreadable",
  "mismatch",
]);

/**
 * One field as the model returns it.
 *
 * `sourcePage` and `sourceBbox` are mandatory: a field without a location is not
 * usable evidence. `validationStatus` is tolerated and dropped, per the model
 * contract.
 */
export const modelFieldSchema = z
  .strictObject({
    fieldName: fieldNameSchema,
    value: fieldValueSchema,
    confidence: confidenceSchema,
    sourcePage: sourcePageSchema,
    sourceBbox: sourceBboxSchema,
    validationStatus: z.unknown().optional(),
  })
  .transform((field) => ({
    fieldName: field.fieldName,
    value: field.value,
    confidence: field.confidence,
    sourcePage: field.sourcePage,
    sourceBbox: field.sourceBbox,
  }));

export const modelOutputSchema = z.strictObject({
  documentType: z.string().min(1).max(64),
  fields: z.array(modelFieldSchema),
});

/**
 * Model output, plus the rule that every requested field is present.
 *
 * The vocabulary is dynamic, so completeness is a check against the actual
 * request rather than a static schema.
 */
export function modelOutputSchemaFor(requested: readonly FieldName[]) {
  return modelOutputSchema.superRefine((output, ctx) => {
    const returned = new Set(output.fields.map((field) => field.fieldName));

    for (const fieldName of requested) {
      if (!returned.has(fieldName)) {
        ctx.addIssue({
          code: "custom",
          path: ["fields"],
          message:
            `Requested field "${fieldName}" is missing. The model must return every requested field, ` +
            `using { "value": null, "confidence": 0 } when the document does not contain it.`,
        });
      }
    }
  });
}

/** One field as stored in `document_extractions.fields`. */
export const extractedFieldSchema = z.strictObject({
  fieldName: fieldNameSchema,
  value: fieldValueSchema,
  confidence: z.number().min(0).max(1),
  validationStatus: validationStatusSchema,
  sourcePage: sourcePageSchema,
  sourceBbox: sourceBboxSchema,
  humanOverride: fieldValueSchema.optional(),
});

export const extractedFieldsSchema = z.array(extractedFieldSchema);

/**
 * Validates model output against the contract and the requested vocabulary.
 *
 * @throws {ExtractionValidationError} naming every failing path.
 */
export function parseModelOutput(input: unknown, requested: readonly FieldName[]): ModelOutput {
  const result = modelOutputSchemaFor(requested).safeParse(input);

  if (!result.success) {
    throw new ExtractionValidationError("Model output", result.error);
  }

  return result.data;
}

/**
 * Validates the `fields` JSON of a stored extraction before it is read by the
 * verification UI or re-scored. A row that fails this is corrupt, not empty.
 *
 * @throws {ExtractionValidationError} naming every failing path.
 */
export function parseStoredFields(input: unknown): ExtractedField[] {
  const result = extractedFieldsSchema.safeParse(input);

  if (!result.success) {
    throw new ExtractionValidationError("Stored extraction fields", result.error);
  }

  return result.data;
}

/** True when the name belongs to the closed vocabulary. */
export function isFieldName(value: unknown): value is FieldName {
  return typeof value === "string" && (FIELD_NAMES as readonly string[]).includes(value);
}
