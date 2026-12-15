/**
 * Policy document schema tests.
 * Contract: docs/policy-format.md, sections "JSON Schema" and "Tests".
 */

import { describe, expect, it } from "vitest";

import { DEMO_POLICY, DEMO_POLICY_VERSION } from "./demo";
import { PolicyValidationError } from "./errors";
import { HYBRID_WEIGHT_TOLERANCE, parsePolicyDocument, policyDocumentSchema } from "./schema";
import type { Criterion, PromotionPolicy } from "./types";

/** Deep clone, so a test can mutate one field without touching the shared demo. */
function demoClone(): PromotionPolicy & { criteria: Criterion[] } {
  return structuredClone(DEMO_POLICY);
}

describe("demo policy round trip", () => {
  it("accepts the synthetic demo policy unchanged", () => {
    const parsed: PromotionPolicy = parsePolicyDocument(DEMO_POLICY);

    expect(parsed).toEqual(DEMO_POLICY);
    expect(parsed.policyVersion).toBe(DEMO_POLICY_VERSION);
  });

  it("pins the version string the acceptance criteria expect to be active for Tenant A", () => {
    expect(DEMO_POLICY.policyVersion).toBe("synthetic-demo-2026.1");
  });

  it("reports every failing path in the thrown error", () => {
    const document = demoClone() as unknown as Record<string, unknown>;
    document.policyVersion = "Not A Version";

    try {
      parsePolicyDocument(document);
      expect.unreachable("expected a PolicyValidationError");
    } catch (error) {
      expect(error).toBeInstanceOf(PolicyValidationError);
      const validationError = error as PolicyValidationError;
      expect(validationError.issues.map((issue) => issue.path)).toContain("policyVersion");
      expect(validationError.message).toContain("policyVersion");
    }
  });
});

describe("documented rejections", () => {
  it("rejects hybrid_load without modeWeight", () => {
    const document = demoClone();
    delete document.criteria[4]!.modeWeight;

    const result = policyDocumentSchema.safeParse(document);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["criteria", 4, "modeWeight"]);
    }
  });

  it("rejects hybrid_load without digitalWeight", () => {
    const document = demoClone();
    delete document.criteria[4]!.digitalWeight;

    expect(policyDocumentSchema.safeParse(document).success).toBe(false);
  });

  it("rejects qualification with a numeric requiredValue", () => {
    const document = demoClone();
    document.criteria[1]!.requiredValue = 3;

    expect(policyDocumentSchema.safeParse(document).success).toBe(false);
  });

  it("rejects modeWeight on a non-hybrid criterion", () => {
    const document = demoClone();
    document.criteria[3]!.modeWeight = 0.5;

    expect(policyDocumentSchema.safeParse(document).success).toBe(false);
  });

  it("rejects digitalWeight on a non-hybrid criterion", () => {
    const document = demoClone();
    document.criteria[0]!.digitalWeight = 0.5;

    expect(policyDocumentSchema.safeParse(document).success).toBe(false);
  });

  it("rejects an unknown top-level property", () => {
    const document = demoClone() as unknown as Record<string, unknown>;
    document.threshold = 5;

    const result = policyDocumentSchema.safeParse(document);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("threshold");
    }
  });

  it("rejects an unknown criterion property", () => {
    const document = demoClone();
    (document.criteria[0] as unknown as Record<string, unknown>).threshold = 5;

    expect(policyDocumentSchema.safeParse(document).success).toBe(false);
  });
});

describe("checks the JSON Schema cannot express", () => {
  it("rejects duplicate criterion ids", () => {
    const document = demoClone();
    document.criteria[1]!.id = document.criteria[0]!.id;

    const result = policyDocumentSchema.safeParse(document);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("Duplicate criterion id");
      expect(result.error.issues[0]?.path).toEqual(["criteria", 1, "id"]);
    }
  });

  it("rejects hybrid weights that do not sum to 1", () => {
    const document = demoClone();
    document.criteria[4]!.modeWeight = 0.6;
    document.criteria[4]!.digitalWeight = 0.5;

    const result = policyDocumentSchema.safeParse(document);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("must equal 1");
    }
  });

  it("accepts hybrid weights within the tolerance", () => {
    const document = demoClone();
    document.criteria[4]!.modeWeight = 0.6;
    document.criteria[4]!.digitalWeight = 1 - 0.6 + HYBRID_WEIGHT_TOLERANCE / 2;

    expect(policyDocumentSchema.safeParse(document).success).toBe(true);
  });

  it("rejects hybrid weights that exceed the tolerance", () => {
    const document = demoClone();
    document.criteria[4]!.modeWeight = 0.6;
    document.criteria[4]!.digitalWeight = 1 - 0.6 + HYBRID_WEIGHT_TOLERANCE * 2;

    expect(policyDocumentSchema.safeParse(document).success).toBe(false);
  });
});

describe("contract shapes", () => {
  it("rejects an empty criteria array", () => {
    const document = demoClone();
    document.criteria = [];

    expect(policyDocumentSchema.safeParse(document).success).toBe(false);
  });

  it("rejects more than 50 criteria", () => {
    const document = demoClone();
    document.criteria = Array.from({ length: 51 }, (_, index) => ({
      ...structuredClone(DEMO_POLICY.criteria[0]!),
      id: `criterion-${index}`,
    }));

    expect(policyDocumentSchema.safeParse(document).success).toBe(false);
  });

  it("rejects a policyVersion that is not lowercase kebab", () => {
    for (const policyVersion of ["Synthetic-Demo", "-leading", "", "synthetic demo"]) {
      const document = demoClone();
      document.policyVersion = policyVersion;

      expect(policyDocumentSchema.safeParse(document).success, policyVersion).toBe(false);
    }
  });

  it("rejects a criterion id outside the pattern", () => {
    for (const id of ["A-upper", "1-leading-digit", "ab", "bad_underscore"]) {
      const document = demoClone();
      document.criteria[0]!.id = id;

      expect(policyDocumentSchema.safeParse(document).success, id).toBe(false);
    }
  });

  it("rejects a malformed sourceRef page", () => {
    for (const page of ["eighteen", "18-", "18,19", ""]) {
      const document = demoClone();
      document.criteria[0]!.sourceRef.page = page;

      expect(policyDocumentSchema.safeParse(document).success, page).toBe(false);
    }
  });

  it("accepts a page range, which the UI uses for a criterion spanning a fold", () => {
    const document = demoClone();
    document.criteria[0]!.sourceRef.page = "18-19";

    expect(policyDocumentSchema.safeParse(document).success).toBe(true);
  });

  it("rejects a non-positive weight", () => {
    const document = demoClone();
    document.criteria[0]!.weight = 0;

    expect(policyDocumentSchema.safeParse(document).success).toBe(false);
  });

  it("rejects a weight above 1", () => {
    const document = demoClone();
    document.criteria[0]!.weight = 1.5;

    expect(policyDocumentSchema.safeParse(document).success).toBe(false);
  });
});

describe("flagged deviation: unranked qualification requirement", () => {
  // docs/policy-format.md does not name this check, but rule 5 ("a criterion
  // that cannot be evaluated is a gap, never a silent pass") leaves no other
  // total behaviour: the engine has no rank for this award, so it could neither
  // meet nor explain the criterion. Reported for Team Lead confirmation.
  it("rejects a qualification criterion requiring an unranked award", () => {
    const document = demoClone();
    document.criteria[1]!.requiredValue = "PGDE";

    const result = policyDocumentSchema.safeParse(document);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("no configured rank");
      expect(result.error.issues[0]?.path).toEqual(["criteria", 1, "requiredValue"]);
    }
  });

  it("accepts every award listed in the contract", () => {
    for (const award of ["BSc", "BEng", "BTech", "BA", "MSc", "MEng", "MA", "MBA", "MPhil", "PhD", "DSc", "DBA", "EdD"]) {
      const document = demoClone();
      document.criteria[1]!.requiredValue = award;

      expect(policyDocumentSchema.safeParse(document).success, award).toBe(true);
    }
  });
});
