/**
 * Model-output, stored-field and bounding-box schema tests.
 * Contract: docs/ai-extraction-contract.md, "`fields` structure" and
 * "Model contract".
 */

import { describe, expect, it } from "vitest";

import { ExtractionValidationError } from "./errors";
import {
  confidenceSchema,
  parseModelOutput,
  parseStoredFields,
  sourceBboxSchema,
} from "./schema";
import type { FieldName } from "./types";

const BBOX = { x: 0.21, y: 0.34, w: 0.44, h: 0.05 };
const REQUESTED: FieldName[] = ["qualification.award"];

type ModelFieldInput = {
  fieldName?: string;
  value?: string | number | null;
  confidence?: number;
  sourcePage?: number;
  sourceBbox?: unknown;
  [key: string]: unknown;
};

function modelField(overrides: ModelFieldInput = {}): ModelFieldInput {
  return {
    fieldName: "qualification.award",
    value: "Doctor of Philosophy",
    confidence: 0.94,
    sourcePage: 1,
    sourceBbox: BBOX,
    ...overrides,
  };
}

function modelOutput(fields: ModelFieldInput[], overrides: Record<string, unknown> = {}) {
  return { documentType: "phd_certificate", fields, ...overrides };
}

describe("model output", () => {
  it("accepts the documented example", () => {
    const parsed = parseModelOutput(
      {
        documentType: "phd_certificate",
        fields: [
          {
            fieldName: "qualification.award",
            value: "Doctor of Philosophy",
            confidence: 0.94,
            sourcePage: 1,
            sourceBbox: { x: 0.21, y: 0.34, w: 0.44, h: 0.05 },
          },
        ],
      },
      REQUESTED,
    );

    expect(parsed.fields).toEqual([
      {
        fieldName: "qualification.award",
        value: "Doctor of Philosophy",
        confidence: 0.94,
        sourcePage: 1,
        sourceBbox: { x: 0.21, y: 0.34, w: 0.44, h: 0.05 },
      },
    ]);
  });

  it("discards a validationStatus the model was told not to send", () => {
    const parsed = parseModelOutput(
      modelOutput([modelField({ validationStatus: "valid" })]),
      REQUESTED,
    );

    expect(parsed.fields[0]).not.toHaveProperty("validationStatus");
  });

  it("rejects any other unexpected property", () => {
    expect(() => parseModelOutput(modelOutput([modelField({ surprise: 1 })]), REQUESTED)).toThrow(
      ExtractionValidationError,
    );
  });

  it("rejects a field name outside the closed vocabulary", () => {
    expect(() =>
      parseModelOutput(modelOutput([modelField({ fieldName: "staff.nickname" })]), [
        "staff.nickname" as FieldName,
      ]),
    ).toThrow(ExtractionValidationError);
  });

  it("rejects output that omits a requested field", () => {
    expect(() =>
      parseModelOutput(modelOutput([modelField()]), ["qualification.award", "qualification.year"]),
    ).toThrow(/qualification\.year/);
  });

  it("accepts a requested field returned as an honest null", () => {
    const parsed = parseModelOutput(
      modelOutput([modelField({ fieldName: "qualification.year", value: null, confidence: 0 })]),
      ["qualification.year"],
    );

    expect(parsed.fields[0]).toMatchObject({ value: null, confidence: 0 });
  });

  it("requires a source location on every field", () => {
    const withoutBbox = modelField();
    delete withoutBbox.sourceBbox;

    expect(() => parseModelOutput(modelOutput([withoutBbox]), REQUESTED)).toThrow(
      ExtractionValidationError,
    );
  });

  it("requires a 1-based sourcePage", () => {
    expect(() =>
      parseModelOutput(modelOutput([modelField({ sourcePage: 0 })]), REQUESTED),
    ).toThrow(ExtractionValidationError);
    expect(() =>
      parseModelOutput(modelOutput([modelField({ sourcePage: 1.5 })]), REQUESTED),
    ).toThrow(ExtractionValidationError);
  });
});

describe("confidence", () => {
  it("rounds to 2 decimal places", () => {
    expect(confidenceSchema.parse(0.9345)).toBe(0.93);
    expect(confidenceSchema.parse(0.94)).toBe(0.94);
  });

  it("rejects a value outside 0 to 1 before rounding", () => {
    expect(confidenceSchema.safeParse(1.004).success).toBe(false);
    expect(confidenceSchema.safeParse(-0.01).success).toBe(false);
  });
});

describe("source bbox", () => {
  it("accepts a normalised box", () => {
    expect(sourceBboxSchema.safeParse(BBOX).success).toBe(true);
  });

  it("rounds coordinates to 4 decimal places", () => {
    const parsed = sourceBboxSchema.parse({ x: 0.213456, y: 0.3, w: 0.4, h: 0.2 });

    expect(parsed.x).toBe(0.2135);
  });

  it("rejects a coordinate outside 0 to 1", () => {
    expect(sourceBboxSchema.safeParse({ ...BBOX, x: -0.1 }).success).toBe(false);
    expect(sourceBboxSchema.safeParse({ ...BBOX, w: 1.2 }).success).toBe(false);
  });

  it("rejects a box that runs off the page horizontally", () => {
    expect(sourceBboxSchema.safeParse({ x: 0.8, y: 0.1, w: 0.3, h: 0.1 }).success).toBe(false);
  });

  it("rejects a box that runs off the page vertically", () => {
    expect(sourceBboxSchema.safeParse({ x: 0.1, y: 0.8, w: 0.1, h: 0.3 }).success).toBe(false);
  });

  it("accepts a box that exactly fills the page", () => {
    expect(sourceBboxSchema.safeParse({ x: 0, y: 0, w: 1, h: 1 }).success).toBe(true);
  });

  it("rejects an unexpected property", () => {
    expect(sourceBboxSchema.safeParse({ ...BBOX, page: 1 }).success).toBe(false);
  });
});

describe("stored fields", () => {
  const stored = {
    fieldName: "certificate.issue_date",
    value: "2019-11-14",
    confidence: 0.82,
    validationStatus: "mismatch",
    sourcePage: 1,
    sourceBbox: BBOX,
    humanOverride: "2018-11-14",
  };

  it("accepts a row with an additive humanOverride", () => {
    expect(parseStoredFields([stored])).toEqual([stored]);
  });

  it("accepts a row without an override", () => {
    const { humanOverride, ...withoutOverride } = stored;

    expect(humanOverride).toBeDefined();
    expect(parseStoredFields([withoutOverride])).toEqual([withoutOverride]);
  });

  it("rejects an unknown validation status", () => {
    expect(() => parseStoredFields([{ ...stored, validationStatus: "verified" }])).toThrow(
      ExtractionValidationError,
    );
  });

  it("rejects an unknown property on a stored field", () => {
    expect(() => parseStoredFields([{ ...stored, modelConfidence: 0.9 }])).toThrow(
      ExtractionValidationError,
    );
  });

  it("rejects a non-array fields value", () => {
    expect(() => parseStoredFields({})).toThrow(ExtractionValidationError);
  });
});
