/**
 * Threshold mapping, precedence and status derivation tests.
 * Contract: docs/ai-extraction-contract.md, "Confidence and status".
 */

import { describe, expect, it } from "vitest";

import type { CrossFieldViolation } from "./rules";
import {
  assignValidationStatus,
  buildExtractedFields,
  deriveExtractionStatus,
} from "./status";
import type { ExtractedField, FieldName, ModelField, ValidationStatus } from "./types";

const BBOX = { x: 0.1, y: 0.1, w: 0.2, h: 0.05 };

function modelField(overrides: Partial<ModelField> = {}): ModelField {
  return {
    fieldName: "qualification.year",
    value: 2018,
    confidence: 0.9,
    sourcePage: 1,
    sourceBbox: BBOX,
    ...overrides,
  };
}

function storedField(validationStatus: ValidationStatus): Pick<ExtractedField, "validationStatus"> {
  return { validationStatus };
}

function violation(fieldName: FieldName): CrossFieldViolation {
  return { rule: "M1", fieldName, message: "Synthetic violation." };
}

describe("assignValidationStatus", () => {
  it("maps the confidence thresholds exactly", () => {
    const cases: [number, ValidationStatus][] = [
      [0, "unreadable"],
      [0.39, "unreadable"],
      [0.4, "low_confidence"],
      [0.69, "low_confidence"],
      [0.7, "valid"],
      [1, "valid"],
    ];

    for (const [confidence, expected] of cases) {
      expect(
        assignValidationStatus({ value: "Synthetic", confidence, violatesCrossFieldRule: false }),
        String(confidence),
      ).toBe(expected);
    }
  });

  it("treats a null value as unreadable even at high confidence", () => {
    expect(
      assignValidationStatus({ value: null, confidence: 0.99, violatesCrossFieldRule: false }),
    ).toBe("unreadable");
  });

  it("lets a cross-field violation outrank every confidence rule", () => {
    expect(
      assignValidationStatus({ value: 2019, confidence: 0.99, violatesCrossFieldRule: true }),
    ).toBe("mismatch");
    expect(
      assignValidationStatus({ value: null, confidence: 0, violatesCrossFieldRule: true }),
    ).toBe("mismatch");
  });
});

describe("buildExtractedFields", () => {
  it("copies the model value unchanged and attaches the status", () => {
    const fields = buildExtractedFields([modelField()], []);

    expect(fields).toEqual([
      {
        fieldName: "qualification.year",
        value: 2018,
        confidence: 0.9,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: BBOX,
      },
    ]);
  });

  it("marks only the field named by the violation", () => {
    const fields = buildExtractedFields(
      [
        modelField({ fieldName: "qualification.year", value: 2019 }),
        modelField({ fieldName: "qualification.award", value: "PhD" }),
      ],
      [violation("qualification.year")],
    );

    expect(fields.map((field) => [field.fieldName, field.validationStatus])).toEqual([
      ["qualification.year", "mismatch"],
      ["qualification.award", "valid"],
    ]);
  });

  it("does not add humanOverride: verification is a separate action", () => {
    const [field] = buildExtractedFields([modelField()], []);

    expect(field).not.toHaveProperty("humanOverride");
  });

  it("copies the bbox rather than sharing the model's object", () => {
    const input = modelField();
    const [field] = buildExtractedFields([input], []);

    expect(field?.sourceBbox).not.toBe(input.sourceBbox);
    expect(field?.sourceBbox).toEqual(input.sourceBbox);
  });
});

describe("deriveExtractionStatus", () => {
  it("reports processing while the model is unfinished", () => {
    expect(deriveExtractionStatus({ fields: [], processing: true })).toBe("processing");
  });

  it("reports processing even when stale fields are present", () => {
    expect(
      deriveExtractionStatus({ fields: [storedField("valid")], processing: true }),
    ).toBe("processing");
  });

  it("reports unreadable when zero fields were returned", () => {
    expect(deriveExtractionStatus({ fields: [] })).toBe("unreadable");
  });

  it("reports unreadable when every field is unreadable", () => {
    expect(
      deriveExtractionStatus({ fields: [storedField("unreadable"), storedField("unreadable")] }),
    ).toBe("unreadable");
  });

  it("reports flagged when some fields are readable", () => {
    expect(
      deriveExtractionStatus({ fields: [storedField("unreadable"), storedField("valid")] }),
    ).toBe("flagged");
  });

  it("reports flagged for low confidence and mismatch", () => {
    expect(deriveExtractionStatus({ fields: [storedField("low_confidence")] })).toBe("flagged");
    expect(deriveExtractionStatus({ fields: [storedField("mismatch")] })).toBe("flagged");
  });

  it("reports flagged for an all-valid but unverified extraction", () => {
    // The contract table omits this case. 'flagged' is the only legal value that
    // is also honest: 'verified' needs a human and 'processing' means unfinished.
    expect(deriveExtractionStatus({ fields: [storedField("valid"), storedField("valid")] })).toBe(
      "flagged",
    );
  });

  it("reports verified only when no field still blocks a human", () => {
    expect(deriveExtractionStatus({ fields: [storedField("valid")], verified: true })).toBe(
      "verified",
    );
    expect(deriveExtractionStatus({ fields: [storedField("mismatch")], verified: true })).toBe(
      "flagged",
    );
    expect(deriveExtractionStatus({ fields: [storedField("unreadable")], verified: true })).toBe(
      "flagged",
    );
  });
});
