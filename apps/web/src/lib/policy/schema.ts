/**
 * Runtime validation for promotion policy documents.
 *
 * Source of truth: docs/policy-format.md, "JSON Schema (draft 2020-12)".
 * This Zod schema mirrors that JSON Schema, including `additionalProperties:
 * false` through `z.strictObject`, and adds the two checks the document says
 * JSON Schema cannot express:
 *
 *   1. criterion `id` values are unique within a policy;
 *   2. for `hybrid_load`, `modeWeight + digitalWeight = 1` within 0.001.
 *
 * It adds one further check, flagged for the Team Lead because the contract does
 * not name it (see `QUALIFICATION_REQUIRED_VALUE` below). A `qualification`
 * criterion whose `requiredValue` has no configured rank cannot be evaluated by
 * any conforming engine, and docs/policy-format.md rule 5 forbids letting such a
 * criterion pass silently. Rejecting it at load time is the only behaviour that
 * keeps the engine total without inventing a threshold or a message.
 */

import { z } from "zod";

import { PolicyValidationError } from "./errors";
import { resolveAwardRank } from "./internal";
import type { PromotionPolicy } from "./types";

const sourceRefSchema = z.strictObject({
  document: z.string().min(1).max(200),
  version: z.string().min(1).max(64),
  section: z.string().min(1).max(32),
  page: z
    .string()
    .regex(/^[0-9]+(-[0-9]+)?$/, { error: "page must be a page number or range, for example \"18\" or \"18-19\"." })
    .optional(),
});

const criterionBaseShape = {
  id: z
    .string()
    .regex(/^[a-z][a-z0-9-]{2,63}$/, {
      error: "id must be lowercase kebab-case, start with a letter and be 3 to 64 characters.",
    }),
  name: z.string().min(1).max(120),
  description: z.string().min(1).max(1000),
  weight: z
    .number()
    .gt(0, { error: "weight must be greater than 0; it orders gaps in the UI and never changes eligibility." })
    .max(1)
    .optional(),
  sourceRef: sourceRefSchema,
};

/** Non-negative numeric threshold, shared by every numeric criterion type. */
const numericRequiredValue = z
  .number()
  .min(0, { error: "requiredValue must be zero or greater." });

const yearsInRankCriterion = z.strictObject({
  ...criterionBaseShape,
  type: z.literal("years_in_rank"),
  requiredValue: numericRequiredValue,
});

const qualificationCriterion = z.strictObject({
  ...criterionBaseShape,
  type: z.literal("qualification"),
  requiredValue: z.string().min(1).max(64),
});

const publicationCriterion = z.strictObject({
  ...criterionBaseShape,
  type: z.literal("publication"),
  requiredValue: numericRequiredValue,
});

const teachingLoadCriterion = z.strictObject({
  ...criterionBaseShape,
  type: z.literal("teaching_load"),
  requiredValue: numericRequiredValue,
});

const hybridLoadCriterion = z.strictObject({
  ...criterionBaseShape,
  type: z.literal("hybrid_load"),
  requiredValue: numericRequiredValue,
  modeWeight: z.number().min(0).max(1),
  digitalWeight: z.number().min(0).max(1),
});

const criterionSchema = z.discriminatedUnion("type", [
  yearsInRankCriterion,
  qualificationCriterion,
  publicationCriterion,
  teachingLoadCriterion,
  hybridLoadCriterion,
]);

/** Tolerance on `modeWeight + digitalWeight = 1`, fixed by the contract. */
export const HYBRID_WEIGHT_TOLERANCE = 0.001;

const criteriaSchema = z
  .array(criterionSchema)
  .min(1)
  .max(50)
  .superRefine((criteria, ctx) => {
    const seen = new Set<string>();

    criteria.forEach((criterion, index) => {
      if (seen.has(criterion.id)) {
        ctx.addIssue({
          code: "custom",
          path: [index, "id"],
          message: `Duplicate criterion id "${criterion.id}"; ids must be unique within a policy version.`,
        });
      }
      seen.add(criterion.id);

      if (
        criterion.type === "hybrid_load" &&
        Math.abs(criterion.modeWeight + criterion.digitalWeight - 1) > HYBRID_WEIGHT_TOLERANCE
      ) {
        ctx.addIssue({
          code: "custom",
          path: [index, "modeWeight"],
          message:
            `modeWeight (${criterion.modeWeight}) + digitalWeight (${criterion.digitalWeight}) ` +
            `must equal 1 within ${HYBRID_WEIGHT_TOLERANCE}.`,
        });
      }

      if (
        criterion.type === "qualification" &&
        resolveAwardRank(criterion.requiredValue) === null
      ) {
        ctx.addIssue({
          code: "custom",
          path: [index, "requiredValue"],
          message:
            `Qualification criterion "${criterion.id}" requires "${criterion.requiredValue}", ` +
            `which has no configured rank. Use one of the awards listed in ` +
            `docs/policy-format.md ("Qualification ranks").`,
        });
      }
    });
  });

export const policyDocumentSchema = z.strictObject({
  policyVersion: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9._-]*$/, {
      error: "policyVersion must be lowercase and may contain digits, dots, underscores and hyphens.",
    }),
  effectiveDate: z
    .string()
    .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/, { error: "effectiveDate must be a UTC date formatted YYYY-MM-DD." }),
  criteria: criteriaSchema,
});

export type PolicyDocumentInput = z.input<typeof policyDocumentSchema>;

/**
 * Validates an untrusted policy document, typically `policy_versions.document`
 * read back from Postgres.
 *
 * @throws {PolicyValidationError} listing every failing path.
 */
export function parsePolicyDocument(input: unknown): PromotionPolicy {
  const result = policyDocumentSchema.safeParse(input);

  if (!result.success) {
    throw new PolicyValidationError(result.error);
  }

  return result.data;
}

/**
 * The validated shape. `parsePolicyDocument` is declared to return
 * `PromotionPolicy`, so the compiler rejects this alias if the schema ever
 * drifts from the contract.
 */
export type ParsedPolicyDocument = z.output<typeof policyDocumentSchema>;
