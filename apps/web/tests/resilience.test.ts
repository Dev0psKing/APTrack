/**
 * Resilience and failure-path tests for the extraction boundary.
 *
 * These exercise the "bad input must fail loudly and actionably" side of
 * docs/ai-extraction-contract.md: malformed or incomplete model output,
 * unreadable rows, cache-poisoning refusal, verification validation limits and
 * cross-tenant cache isolation. They do not pretend to test network faults at
 * the HTTP layer; those are reported as blocked in tests/QA_REPORT.md because
 * the API routes are not implemented yet.
 */

import { describe, expect, it } from "vitest";

import {
  CACHE_TTL_DAYS,
  CACHEABLE_CONFIDENCE_FLOOR,
  CURRENT_PROMPT_VERSION,
  cacheKeyEquals,
  cacheKeySchema,
  contentSha256Schema,
  formatCacheKey,
  isCacheable,
  isCacheEntryFresh,
} from "@/lib/extraction/cache";
import { ExtractionValidationError } from "@/lib/extraction/errors";
import { findCrossFieldViolations } from "@/lib/extraction/rules";
import {
  parseModelOutput,
  parseStoredFields,
} from "@/lib/extraction/schema";
import {
  buildExtractedFields,
  deriveExtractionStatus,
} from "@/lib/extraction/status";
import { FIELD_NAMES, type FieldName, type ModelField } from "@/lib/extraction/types";
import { parseVerificationInput } from "@/lib/extraction/verify";

const EXTRACTION_ID = "44444444-4444-4444-8444-444444444444";
const INSTITUTION_A = "11111111-1111-4111-8111-111111111111";
const INSTITUTION_B = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHA_256 = "a".repeat(64);

function modelField(
  fieldName: FieldName,
  overrides: Partial<ModelField> = {},
): ModelField {
  return {
    fieldName,
    value: "Synthetic value",
    confidence: 0.9,
    sourcePage: 1,
    sourceBbox: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
    ...overrides,
  };
}

function cleanOutput(fieldName: FieldName = "staff.full_name") {
  return {
    documentType: "phd_certificate",
    fields: [modelField(fieldName)],
  };
}

function catchValidationError(action: () => unknown): ExtractionValidationError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(ExtractionValidationError);
    return error as ExtractionValidationError;
  }
  throw new Error("Expected ExtractionValidationError to be thrown");
}

// ---------------------------------------------------------------------------
// Malformed model output
// ---------------------------------------------------------------------------

describe("malformed model output is rejected with the failing path", () => {
  it("rejects non-object JSON and names the model output subject", () => {
    const error = catchValidationError(() =>
      parseModelOutput("{not json", ["staff.full_name"]),
    );

    expect(error.name).toBe("ExtractionValidationError");
    expect(error.message).toContain("Model output does not match the extraction contract");
    expect(error.message).toContain("docs/ai-extraction-contract.md");
  });

  it("rejects a requested field the model omitted and explains the null fallback", () => {
    const error = catchValidationError(() =>
      parseModelOutput(
        { documentType: "phd_certificate", fields: [modelField("staff.full_name")] },
        ["staff.full_name", "qualification.award"],
      ),
    );

    expect(error.issues).toEqual([
      expect.objectContaining({
        path: "fields",
        message: expect.stringContaining('Requested field "qualification.award" is missing'),
      }),
    ]);
    expect(error.message).toContain('"value": null, "confidence": 0');
  });

  it("rejects a field outside the closed vocabulary", () => {
    const error = catchValidationError(() =>
      parseModelOutput(
        {
          documentType: "phd_certificate",
          fields: [
            {
              ...modelField("staff.full_name"),
              fieldName: "passport.number",
            },
          ],
        },
        ["staff.full_name"],
      ),
    );

    expect(error.issues.some((issue) => issue.path === "fields.0.fieldName")).toBe(true);
  });

  it("rejects unknown top-level and field properties but discards validationStatus", () => {
    const extraTopLevel = catchValidationError(() =>
      parseModelOutput(
        { ...cleanOutput(), debug: true },
        ["staff.full_name"],
      ),
    );
    expect(extraTopLevel.issues.some((issue) => issue.path === "")).toBe(true);

    const extraField = catchValidationError(() =>
      parseModelOutput(
        {
          documentType: "phd_certificate",
          fields: [{ ...modelField("staff.full_name"), rawText: "hallucinated" }],
        },
        ["staff.full_name"],
      ),
    );
    expect(extraField.issues.some((issue) => issue.path === "fields.0")).toBe(true);

    const parsed = parseModelOutput(
      {
        documentType: "phd_certificate",
        fields: [
          {
            ...modelField("staff.full_name"),
            validationStatus: "verified-by-model",
          },
        ],
      },
      ["staff.full_name"],
    );
    expect(parsed.fields[0]).not.toHaveProperty("validationStatus");
    expect(parsed.fields[0]).toEqual(modelField("staff.full_name"));
  });

  it("rejects missing source locations and impossible geometry", () => {
    const noBbox = catchValidationError(() =>
      parseModelOutput(
        {
          documentType: "phd_certificate",
          fields: [{ fieldName: "staff.full_name", value: "x", confidence: 0.9, sourcePage: 1 }],
        },
        ["staff.full_name"],
      ),
    );
    expect(noBbox.issues.some((issue) => issue.path === "fields.0.sourceBbox")).toBe(true);

    const offPage = catchValidationError(() =>
      parseModelOutput(
        {
          documentType: "phd_certificate",
          fields: [
            modelField("staff.full_name", {
              sourceBbox: { x: 0.7, y: 0.1, w: 0.4, h: 0.2 },
            }),
          ],
        },
        ["staff.full_name"],
      ),
    );
    expect(offPage.issues).toEqual([
      expect.objectContaining({
        path: "fields.0.sourceBbox.w",
        message: expect.stringContaining("must not exceed 1"),
      }),
    ]);

    const offPageVertically = catchValidationError(() =>
      parseModelOutput(
        {
          documentType: "phd_certificate",
          fields: [
            modelField("staff.full_name", {
              sourceBbox: { x: 0.1, y: 0.8, w: 0.2, h: 0.3 },
            }),
          ],
        },
        ["staff.full_name"],
      ),
    );
    expect(offPageVertically.issues).toEqual([
      expect.objectContaining({ path: "fields.0.sourceBbox.h" }),
    ]);
  });

  it("enforces confidence range, 2-decimal confidence rounding and sourcePage rules", () => {
    for (const confidence of [-0.01, 1.01]) {
      const error = catchValidationError(() =>
        parseModelOutput(
          {
            documentType: "phd_certificate",
            fields: [modelField("staff.full_name", { confidence })],
          },
          ["staff.full_name"],
        ),
      );
      expect(error.issues[0]?.message).toBe("confidence must be between 0 and 1.");
    }

    const parsed = parseModelOutput(
      {
        documentType: "phd_certificate",
        fields: [
          modelField("staff.full_name", { confidence: 0.876 }),
          modelField("staff.staff_id", {
            confidence: 0.874,
            sourceBbox: { x: 0.123456, y: 0.2, w: 0.3, h: 0.4 },
          }),
        ],
      },
      ["staff.full_name", "staff.staff_id"],
    );
    expect(parsed.fields[0]?.confidence).toBe(0.88);
    expect(parsed.fields[1]?.confidence).toBe(0.87);
    expect(parsed.fields[1]?.sourceBbox.x).toBe(0.1235);

    for (const sourcePage of [0, 1.5]) {
      const error = catchValidationError(() =>
        parseModelOutput(
          {
            documentType: "phd_certificate",
            fields: [modelField("staff.full_name", { sourcePage })],
          },
          ["staff.full_name"],
        ),
      );
      expect(error.issues.some((issue) => issue.path === "fields.0.sourcePage")).toBe(true);
    }
  });

  it("does not accept a repeated model response as confirmation of a failure", () => {
    const malformed = catchValidationError(() =>
      parseModelOutput(
        { documentType: "phd_certificate", fields: [modelField("staff.full_name", { value: { nested: true } as never })] },
        ["staff.full_name"],
      ),
    );
    expect(malformed.issues.some((issue) => issue.path === "fields.0.value")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Unreadable rows and cache poisoning
// ---------------------------------------------------------------------------

describe("unreadable extractions stay honest and out of the cache", () => {
  const requested = FIELD_NAMES;

  it("derives unreadable for an empty failed provider response and refuses to cache it", () => {
    const output = parseModelOutput(
      { documentType: "phd_certificate", fields: [] },
      [],
    );
    const fields = buildExtractedFields(output.fields, []);

    expect(fields).toEqual([]);
    expect(deriveExtractionStatus({ fields })).toBe("unreadable");
    expect(isCacheable(fields)).toBe(false);
  });

  it("derives flagged when at least one field is readable and all-unreadable otherwise", () => {
    const partial = buildExtractedFields(
      [
        modelField("staff.full_name", { value: "Chiamaka Eze", confidence: 0.9 }),
        modelField("staff.date_of_birth", { value: null, confidence: 0 }),
      ],
      [],
    );

    expect(partial.map((field) => field.validationStatus)).toEqual([
      "valid",
      "unreadable",
    ]);
    expect(deriveExtractionStatus({ fields: partial })).toBe("flagged");
    expect(isCacheable(partial)).toBe(true);

    const allUnreadable = buildExtractedFields(
      requested.slice(0, 3).map((fieldName) =>
        modelField(fieldName, { value: null, confidence: 0 }),
      ),
      [],
    );
    expect(allUnreadable.every((field) => field.validationStatus === "unreadable")).toBe(true);
    expect(deriveExtractionStatus({ fields: allUnreadable })).toBe("unreadable");
    expect(isCacheable(allUnreadable)).toBe(false);
  });

  it("refuses cacheability below the 0.4 confidence floor and accepts exactly 0.4", () => {
    const below = buildExtractedFields(
      requested.slice(0, 2).map((fieldName) =>
        modelField(fieldName, { confidence: 0.39 }),
      ),
      [],
    );
    const atFloor = buildExtractedFields(
      [modelField("staff.full_name", { confidence: 0.4 })],
      [],
    );

    expect(CACHEABLE_CONFIDENCE_FLOOR).toBe(0.4);
    expect(below.map((field) => field.validationStatus)).toEqual([
      "unreadable",
      "unreadable",
    ]);
    expect(isCacheable(below)).toBe(false);
    expect(isCacheable(atFloor)).toBe(true);
    expect(atFloor[0]?.validationStatus).toBe("low_confidence");
  });

  it("assigns status precedence: mismatch, then unreadable, then low confidence, then valid", () => {
    const fields = buildExtractedFields(
      [
        modelField("qualification.year", { value: 2019, confidence: 0.99 }),
        modelField("staff.date_of_birth", { value: null, confidence: 0.99 }),
        modelField("certificate.serial", { value: "AUT/PhD/2019/0417", confidence: 0.699 }),
        modelField("staff.full_name", { value: "Chiamaka Eze", confidence: 0.7 }),
      ],
      [
        {
          rule: "M1",
          fieldName: "qualification.year",
          message: "Synthetic mismatch",
        },
      ],
    );

    expect(fields.map((field) => [field.fieldName, field.validationStatus])).toEqual([
      ["qualification.year", "mismatch"],
      ["staff.date_of_birth", "unreadable"],
      ["certificate.serial", "low_confidence"],
      ["staff.full_name", "valid"],
    ]);
    // The model's original value is preserved on mismatch; the human decides.
    expect(fields[0]?.value).toBe(2019);
    expect(deriveExtractionStatus({ fields })).toBe("flagged");
  });

  it("keeps verified status only when no mismatch or unreadable field remains", () => {
    const cleanFields = buildExtractedFields(
      [modelField("staff.full_name", { value: "Chiamaka Eze", confidence: 0.9 })],
      [],
    );
    const mismatchFields = buildExtractedFields(
      [modelField("qualification.year", { value: 2019, confidence: 0.9 })],
      [{ rule: "M1", fieldName: "qualification.year", message: "Synthetic mismatch" }],
    );

    expect(deriveExtractionStatus({ fields: cleanFields, verified: true })).toBe("verified");
    expect(deriveExtractionStatus({ fields: mismatchFields, verified: true })).toBe("flagged");
    expect(deriveExtractionStatus({ fields: [], processing: true, verified: true })).toBe(
      "processing",
    );
    expect(deriveExtractionStatus({ fields: cleanFields })).toBe("flagged");
  });

  it("applies cross-field rules only when both sides are known and preserves model values", () => {
    const fields = buildExtractedFields(
      [
        modelField("qualification.year", { value: 2019, confidence: 0.9 }),
        modelField("certificate.issue_date", { value: "2018-11-14", confidence: 0.9 }),
        modelField("appointment.start_date", { value: "2019-09-02", confidence: 0.9 }),
        modelField("staff.staff_id", { value: "aut/cs/0999", confidence: 0.9 }),
      ],
      [],
    );
    const violations = findCrossFieldViolations(fields, {
      staffId: "AUT/CS/0194",
      appointmentStartDate: "2019-09-02",
      qualificationYear: 2018,
    });

    expect(violations.map((violation) => [violation.rule, violation.fieldName])).toEqual([
      ["M1", "qualification.year"],
      ["M2", "certificate.issue_date"],
      ["M4", "staff.staff_id"],
    ]);
    // M2 compares two extracted fields and still fires when the staff context
    // is unknown; M1/M3/M4 cannot fire without a known record side.
    expect(findCrossFieldViolations(fields, {
      staffId: null,
      appointmentStartDate: null,
      qualificationYear: null,
    }).map((violation) => violation.rule)).toEqual(["M2"]);
  });

  it("rejects corrupt stored field JSON instead of rendering it", () => {
    const error = catchValidationError(() =>
      parseStoredFields([
        {
          fieldName: "staff.full_name",
          value: "Chiamaka Eze",
          confidence: 0.9,
          // validationStatus is required on stored rows.
          sourcePage: 1,
          sourceBbox: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
        },
      ]),
    );

    expect(error.message).toContain("Stored extraction fields");
    expect(error.issues.some((issue) => issue.path === "0.validationStatus")).toBe(true);

    const unknownField = catchValidationError(() =>
      parseStoredFields([
        {
          fieldName: "passport.number",
          value: "x",
          confidence: 0.9,
          validationStatus: "valid",
          sourcePage: 1,
          sourceBbox: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
        },
      ]),
    );
    expect(unknownField.issues.some((issue) => issue.path === "0.fieldName")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Cache isolation and freshness
// ---------------------------------------------------------------------------

describe("cache key isolation and expiry", () => {
  it("never equates cache keys across institutions, hashes or prompt versions", () => {
    const base = cacheKeySchema.parse({
      institutionId: INSTITUTION_A,
      contentSha256: SHA_256,
      promptVersion: CURRENT_PROMPT_VERSION,
    });
    const crossTenant = cacheKeySchema.parse({
      ...base,
      institutionId: INSTITUTION_B,
    });

    expect(CURRENT_PROMPT_VERSION).toBe("extract-v1");
    expect(cacheKeyEquals(base, crossTenant)).toBe(false);
    expect(cacheKeyEquals(base, { ...base, contentSha256: "b".repeat(64) })).toBe(false);
    expect(cacheKeyEquals(base, { ...base, promptVersion: "extract-v2" })).toBe(false);
    expect(cacheKeyEquals(base, { ...base })).toBe(true);
    expect(formatCacheKey(base)).toBe(`${INSTITUTION_A}:${SHA_256}:extract-v1`);
  });

  it("rejects malformed cache keys with actionable messages", () => {
    expect(() =>
      cacheKeySchema.parse({
        institutionId: "not-a-uuid",
        contentSha256: SHA_256,
        promptVersion: CURRENT_PROMPT_VERSION,
      }),
    ).toThrow(/institutionId must be a UUID/);

    expect(() => contentSha256Schema.parse("A".repeat(64))).toThrow(
      /64 lowercase hexadecimal characters/,
    );
    expect(() => contentSha256Schema.parse("a".repeat(63))).toThrow(
      /64 lowercase hexadecimal characters/,
    );
    expect(() =>
      cacheKeySchema.parse({
        institutionId: INSTITUTION_A,
        contentSha256: SHA_256,
        promptVersion: "",
      }),
    ).toThrow();
  });

  it("treats entries strictly older than 30 days as stale, with the boundary exact", () => {
    const createdAt = new Date("2026-11-01T12:00:00.000Z");
    const exactlyTtl = new Date(createdAt.getTime() + CACHE_TTL_DAYS * 86_400_000);
    const justInside = new Date(exactlyTtl.getTime() - 1);

    expect(CACHE_TTL_DAYS).toBe(30);
    expect(isCacheEntryFresh(createdAt, new Date(createdAt.getTime()))).toBe(true);
    expect(isCacheEntryFresh(createdAt, justInside)).toBe(true);
    expect(isCacheEntryFresh(createdAt, exactlyTtl)).toBe(false);
    expect(isCacheEntryFresh(createdAt, new Date(exactlyTtl.getTime() + 1))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Verification validation limits
// ---------------------------------------------------------------------------

describe("verification input validation refuses invalid requests before the RPC", () => {
  const validRequest = {
    extractionId: EXTRACTION_ID,
    overrides: [],
    reason: "Human checked the certificate.",
  };

  it("accepts a minimal request and trims the reason before storage", () => {
    const parsed = parseVerificationInput({
      ...validRequest,
      reason: "  Human checked the certificate.  ",
    });

    expect(parsed.reason).toBe("Human checked the certificate.");
    expect(parsed.overrides).toEqual([]);
  });

  it("enforces trimmed reason length 8 to 500 characters", () => {
    const tooShort = catchValidationError(() =>
      parseVerificationInput({ ...validRequest, reason: "    1234567    " }),
    );
    expect(tooShort.issues[0]).toEqual({
      path: "reason",
      message: "reason must be at least 8 characters after trimming.",
    });

    const tooLong = catchValidationError(() =>
      parseVerificationInput({ ...validRequest, reason: "x".repeat(501) }),
    );
    expect(tooLong.issues[0]).toEqual({
      path: "reason",
      message: "reason must be at most 500 characters after trimming.",
    });

    expect(
      parseVerificationInput({ ...validRequest, reason: "12345678" }).reason,
    ).toBe("12345678");
    expect(
      parseVerificationInput({ ...validRequest, reason: "x".repeat(500) }).reason,
    ).toHaveLength(500);
  });

  it("enforces override reason length 4 to 300 characters and validates UUIDs", () => {
    const tooShort = catchValidationError(() =>
      parseVerificationInput({
        ...validRequest,
        overrides: [
          {
            fieldName: "staff.full_name",
            value: "Chiamaka Eze",
            reason: "   abc   ",
          },
        ],
      }),
    );
    expect(tooShort.issues).toContainEqual({
      path: "overrides.0.reason",
      message: "override reason must be at least 4 characters after trimming.",
    });

    const badId = catchValidationError(() =>
      parseVerificationInput({ ...validRequest, extractionId: "abc" }),
    );
    expect(badId.issues.some((issue) => issue.path === "extractionId")).toBe(true);
  });

  it("checks override value types against the field and permits null to reject", () => {
    const numericAsString = catchValidationError(() =>
      parseVerificationInput({
        ...validRequest,
        overrides: [
          {
            fieldName: "qualification.year",
            value: "2018",
            reason: "Correct year",
          },
        ],
      }),
    );
    expect(numericAsString.issues).toEqual([
      expect.objectContaining({
        path: "overrides.0.value",
        message: expect.stringContaining('"qualification.year" holds a number'),
      }),
    ]);

    const textAsNumber = catchValidationError(() =>
      parseVerificationInput({
        ...validRequest,
        overrides: [
          {
            fieldName: "staff.full_name",
            value: 42,
            reason: "Correct name",
          },
        ],
      }),
    );
    expect(textAsNumber.issues).toEqual([
      expect.objectContaining({
        path: "overrides.0.value",
        message: expect.stringContaining('"staff.full_name" holds text'),
      }),
    ]);

    const rejected = parseVerificationInput({
      ...validRequest,
      overrides: [
        { fieldName: "qualification.year", value: null, reason: "No usable value" },
        { fieldName: "staff.full_name", value: null, reason: "Reject suggestion" },
      ],
    });
    expect(rejected.overrides.map((override) => override.value)).toEqual([null, null]);
  });

  it("rejects duplicate overrides for the same field and names the duplicate", () => {
    const error = catchValidationError(() =>
      parseVerificationInput({
        ...validRequest,
        overrides: [
          { fieldName: "staff.full_name", value: "A", reason: "First value" },
          { fieldName: "staff.full_name", value: "B", reason: "Second value" },
        ],
      }),
    );

    expect(error.issues).toContainEqual({
      path: "overrides.1.fieldName",
      message: 'Duplicate override for "staff.full_name"; each field is decided once.',
    });
  });

  it("caps overrides at 50 and rejects unknown fields or extra properties", () => {
    const tooMany = catchValidationError(() =>
      parseVerificationInput({
        ...validRequest,
        overrides: Array.from({ length: 51 }, (_, index) => ({
          fieldName: FIELD_NAMES[index % FIELD_NAMES.length],
          value: null,
          reason: `Reject ${index}`,
        })),
      }),
    );
    expect(tooMany.issues.some((issue) => issue.message.includes("At most 50 overrides"))).toBe(
      true,
    );

    const unknownField = catchValidationError(() =>
      parseVerificationInput({
        ...validRequest,
        overrides: [
          { fieldName: "passport.number", value: "X", reason: "Unknown field" },
        ],
      }),
    );
    expect(unknownField.issues.some((issue) => issue.path === "overrides.0.fieldName")).toBe(
      true,
    );

    const extraProperty = catchValidationError(() =>
      parseVerificationInput({
        ...validRequest,
        adminOverride: true,
      }),
    );
    expect(extraProperty.issues.some((issue) => issue.path === "")).toBe(true);
  });

  it("surfaces every issue together so one request fix pass is possible", () => {
    const error = catchValidationError(() =>
      parseVerificationInput({
        extractionId: "bad",
        overrides: [
          { fieldName: "qualification.year", value: "2018", reason: "No" },
          { fieldName: "qualification.year", value: null, reason: "Also no" },
        ],
        reason: "short",
      }),
    );

    const paths = error.issues.map((issue) => issue.path);
    expect(paths).toContain("extractionId");
    expect(paths).toContain("overrides.0.value");
    expect(paths).toContain("overrides.1.fieldName");
    expect(paths).toContain("reason");
    expect(error.message).toContain("Verification request");
  });
});
