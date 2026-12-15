/**
 * Validation for the verification action.
 *
 * Contract: docs/ai-extraction-contract.md, "Verification action" and
 * "Validation limits". These limits are checked here before the
 * `verify_document_extraction` RPC is called, so an invalid request never
 * reaches the database, and again inside the function, which is authoritative.
 */

import { z } from "zod";

import { ExtractionValidationError } from "./errors";
import { fieldNameSchema, fieldValueSchema } from "./schema";
import { NUMBER_FIELD_NAMES, type FieldName } from "./types";

/** Reason length after trimming, per the validation limits table. */
const OVERRIDE_REASON_MIN = 4;
const OVERRIDE_REASON_MAX = 300;
const REASON_MIN = 8;
const REASON_MAX = 500;
const MAX_OVERRIDES = 50;

/**
 * A trimmed, length-checked free-text reason.
 *
 * Trimming happens before the length check so a reason of spaces is rejected,
 * and the trimmed value is what gets stored and audited.
 */
function reasonSchema(minimum: number, maximum: number, label: string) {
  return z
    .string()
    .transform((value) => value.trim())
    .pipe(
      z
        .string()
        .min(minimum, { error: `${label} must be at least ${minimum} characters after trimming.` })
        .max(maximum, { error: `${label} must be at most ${maximum} characters after trimming.` }),
    );
}

export const fieldOverrideSchema = z
  .strictObject({
    fieldName: fieldNameSchema,
    value: fieldValueSchema,
    reason: reasonSchema(OVERRIDE_REASON_MIN, OVERRIDE_REASON_MAX, "override reason"),
  })
  .superRefine((override, ctx) => {
    // `null` means "reject this suggestion", which is valid for every field.
    if (override.value === null) return;

    const numeric = NUMBER_FIELD_NAMES.includes(override.fieldName);

    if (numeric && typeof override.value !== "number") {
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message: `"${override.fieldName}" holds a number; supply a number, or null to reject the suggestion.`,
      });
    }

    if (!numeric && typeof override.value !== "string") {
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message: `"${override.fieldName}" holds text; supply a string, or null to reject the suggestion.`,
      });
    }
  });

export const verificationInputSchema = z
  .strictObject({
    extractionId: z.uuid({ error: "extractionId must be a UUID." }),
    overrides: z
      .array(fieldOverrideSchema)
      .max(MAX_OVERRIDES, { error: `At most ${MAX_OVERRIDES} overrides per verification.` }),
    reason: reasonSchema(REASON_MIN, REASON_MAX, "reason"),
  })
  .superRefine((input, ctx) => {
    const seen = new Set<FieldName>();

    input.overrides.forEach((override, index) => {
      if (seen.has(override.fieldName)) {
        ctx.addIssue({
          code: "custom",
          path: ["overrides", index, "fieldName"],
          message: `Duplicate override for "${override.fieldName}"; each field is decided once.`,
        });
      }
      seen.add(override.fieldName);
    });
  });

export type VerificationInput = z.output<typeof verificationInputSchema>;

/**
 * Validates a verification request before it is sent to the RPC.
 *
 * @throws {ExtractionValidationError} naming every failing path.
 */
export function parseVerificationInput(input: unknown): VerificationInput {
  const result = verificationInputSchema.safeParse(input);

  if (!result.success) {
    throw new ExtractionValidationError("Verification request", result.error);
  }

  return result.data;
}
