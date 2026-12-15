/**
 * Verification input tests.
 * Contract: docs/ai-extraction-contract.md, "Validation limits".
 */

import { describe, expect, it } from "vitest";

import { ExtractionValidationError } from "./errors";
import { parseVerificationInput, verificationInputSchema } from "./verify";

const EXTRACTION_ID = "9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f";

function request(overrides: Record<string, unknown> = {}) {
  return {
    extractionId: EXTRACTION_ID,
    overrides: [],
    reason: "Checked against the original certificate.",
    ...overrides,
  };
}

describe("extractionId", () => {
  it("accepts a UUID", () => {
    expect(verificationInputSchema.safeParse(request()).success).toBe(true);
  });

  it("rejects a value that is not a UUID", () => {
    expect(verificationInputSchema.safeParse(request({ extractionId: "123" })).success).toBe(false);
  });
});

describe("reason", () => {
  it("accepts a reason of exactly 8 characters", () => {
    expect(verificationInputSchema.safeParse(request({ reason: "12345678" })).success).toBe(true);
  });

  it("rejects a reason shorter than 8 characters after trimming", () => {
    expect(verificationInputSchema.safeParse(request({ reason: "  1234567  " })).success).toBe(
      false,
    );
  });

  it("trims the reason before storing it", () => {
    const parsed = verificationInputSchema.parse(request({ reason: "  Checked original.  " }));

    expect(parsed.reason).toBe("Checked original.");
  });

  it("rejects a reason over 500 characters", () => {
    expect(verificationInputSchema.safeParse(request({ reason: "x".repeat(501) })).success).toBe(
      false,
    );
  });
});

describe("overrides", () => {
  const override = {
    fieldName: "qualification.year",
    value: 2019,
    reason: "Year on the certificate.",
  };

  it("accepts an empty override list", () => {
    expect(verificationInputSchema.safeParse(request()).success).toBe(true);
  });

  it("accepts a well-formed override", () => {
    expect(verificationInputSchema.safeParse(request({ overrides: [override] })).success).toBe(true);
  });

  it("rejects more than 50 overrides", () => {
    const overrides = Array.from({ length: 51 }, () => override);

    expect(verificationInputSchema.safeParse(request({ overrides })).success).toBe(false);
  });

  it("rejects an override reason shorter than 4 characters after trimming", () => {
    expect(
      verificationInputSchema.safeParse(request({ overrides: [{ ...override, reason: "  abc " }] }))
        .success,
    ).toBe(false);
  });

  it("accepts an override reason of exactly 4 characters", () => {
    expect(
      verificationInputSchema.safeParse(request({ overrides: [{ ...override, reason: "abcd" }] }))
        .success,
    ).toBe(true);
  });

  it("rejects a duplicate override for the same field", () => {
    const result = verificationInputSchema.safeParse(
      request({ overrides: [override, { ...override, value: 2020 }] }),
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("Duplicate override");
    }
  });

  it("requires a number for a numeric field", () => {
    expect(
      verificationInputSchema.safeParse(
        request({ overrides: [{ ...override, value: "2019" }] }),
      ).success,
    ).toBe(false);
  });

  it("requires text for a text field", () => {
    expect(
      verificationInputSchema.safeParse(
        request({ overrides: [{ fieldName: "qualification.award", value: 2019, reason: "Wrong." }] }),
      ).success,
    ).toBe(false);
  });

  it("accepts null as a rejection of the suggestion for any field", () => {
    expect(
      verificationInputSchema.safeParse(
        request({
          overrides: [
            { fieldName: "qualification.year", value: null, reason: "Not on the document." },
            { fieldName: "qualification.award", value: null, reason: "Not on the document." },
          ],
        }),
      ).success,
    ).toBe(true);
  });

  it("rejects a field name outside the vocabulary", () => {
    expect(
      verificationInputSchema.safeParse(
        request({ overrides: [{ ...override, fieldName: "staff.nickname" }] }),
      ).success,
    ).toBe(false);
  });

  it("rejects an unknown property on an override", () => {
    expect(
      verificationInputSchema.safeParse(
        request({ overrides: [{ ...override, confidence: 0.9 }] }),
      ).success,
    ).toBe(false);
  });
});

describe("parseVerificationInput", () => {
  it("returns the trimmed request", () => {
    const parsed = parseVerificationInput(
      request({
        reason: "  Checked the original.  ",
        overrides: [
          { fieldName: "qualification.year", value: 2019, reason: "  Year visible.  " },
        ],
      }),
    );

    expect(parsed.reason).toBe("Checked the original.");
    expect(parsed.overrides[0]?.reason).toBe("Year visible.");
  });

  it("throws a typed error naming the failing path", () => {
    try {
      parseVerificationInput(request({ reason: "short" }));
      expect.unreachable("expected an ExtractionValidationError");
    } catch (error) {
      expect(error).toBeInstanceOf(ExtractionValidationError);
      expect((error as ExtractionValidationError).issues.map((issue) => issue.path)).toContain(
        "reason",
      );
    }
  });
});
