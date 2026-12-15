/**
 * QA contract tests for the deterministic policy evaluator.
 *
 * These complement the backend agent's colocated tests with the properties the
 * QA brief calls out directly:
 *   - `asOf` is truncated to its UTC calendar day,
 *   - evaluation is pure and inputs are not mutated,
 *   - results are byte-identical and independent of input ordering,
 *   - every criterion path produces contract-accurate gaps and warnings,
 *   - programming faults raise the documented error types with actionable
 *     messages rather than silently denying or passing.
 *
 * Contract: docs/policy-format.md.
 */

import { describe, expect, it } from "vitest";

import { DEMO_POLICY } from "@/lib/policy/demo";
import { createPolicyEvaluator } from "@/lib/policy/evaluate";
import {
  PolicyEvaluationInputError,
  PolicyVersionMismatchError,
} from "@/lib/policy/errors";
import {
  AWARD_RANKS,
  DAYS_PER_YEAR,
  EPSILON,
  MS_PER_DAY,
  compareCodeUnits,
  formatDecimal,
  meetsMinimum,
  parseDateOnly,
  resolveAwardRank,
  round4,
  toUtcDateOnly,
} from "@/lib/policy/internal";
import type {
  Criterion,
  PromotionApplication,
  PromotionPolicy,
  Qualification,
  StaffProfile,
} from "@/lib/policy/types";

const AS_OF = new Date(Date.UTC(2026, 11, 15));

function criterion(
  input: Pick<Criterion, "id" | "type" | "requiredValue"> & Partial<Criterion>,
): Criterion {
  return {
    name: input.name ?? input.id,
    description: input.description ?? `Synthetic QA test criterion ${input.id}.`,
    ...input,
    sourceRef: input.sourceRef ?? {
      document: "SYNTHETIC QA Regulations",
      version: "qa-1",
      section: "1.1",
      page: "7",
    },
  };
}

function profile(overrides: Partial<StaffProfile> = {}): StaffProfile {
  return {
    id: "staff-qa",
    institutionId: "11111111-1111-4111-8111-111111111111",
    departmentId: "22222222-2222-4222-8222-222222222222",
    rank: "Lecturer",
    appointmentStartDate: "2020-01-01",
    qualifications: [],
    publications: [],
    teachingLoad: {
      windowStart: "2025-12-15",
      windowEnd: "2026-12-15",
      faceToFaceUnits: 9,
      digitalUnits: 4,
    },
    ...overrides,
  };
}

function application(
  overrides: Partial<PromotionApplication> = {},
): PromotionApplication {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    institutionId: "11111111-1111-4111-8111-111111111111",
    staffId: "staff-qa",
    fromRank: "Lecturer",
    toRank: "Senior Lecturer",
    policyVersion: "qa-policy-1",
    submittedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function makePolicy(
  criteria: Criterion[],
  version = "qa-policy-1",
): PromotionPolicy {
  return { policyVersion: version, effectiveDate: "2026-01-01", criteria };
}

function evaluate(
  criteria: Criterion[],
  staff: StaffProfile,
  options: { version?: string; asOf?: Date; app?: Partial<PromotionApplication> } = {},
) {
  const version = options.version ?? "qa-policy-1";
  const evaluator = createPolicyEvaluator(makePolicy(criteria, version));
  return evaluator(
    version,
    options.asOf ?? AS_OF,
    staff,
    application({ policyVersion: version, ...options.app }),
  );
}

function qualification(
  id: string,
  award: string,
  verified = true,
): Qualification {
  return {
    id,
    award,
    institution: "Synthetic QA University",
    year: 2019,
    verified,
  };
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  Object.freeze(value);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

// ---------------------------------------------------------------------------
// asOf handling
// ---------------------------------------------------------------------------

describe("asOf is a UTC date-only evaluation instant", () => {
  it("returns identical results for any time of day on the same UTC date", () => {
    const staff = profile({ appointmentStartDate: "2023-09-01" });
    const criteria = [
      criterion({ id: "years", type: "years_in_rank", requiredValue: 3 }),
      criterion({ id: "pubs", type: "publication", requiredValue: 1 }),
    ];
    const early = evaluate(criteria, staff, {
      asOf: new Date("2026-09-01T00:00:00.000Z"),
    });
    const late = evaluate(criteria, staff, {
      asOf: new Date("2026-09-01T23:59:59.999Z"),
    });

    expect(JSON.stringify(late)).toBe(JSON.stringify(early));
    expect(early.gaps.map((gap) => gap.criterionId)).toEqual(["pubs"]);
  });

  it("uses the UTC calendar date, not a local offset date", () => {
    // 2026-09-01T23:30:00-05:00 is 2026-09-02T04:30:00Z, so the UTC date is the 2nd.
    // Appointment on 2023-09-02 gives 1096 elapsed days -> 3.00 years (met).
    // The local calendar date would give 1095 days -> 2.99 years (not met).
    const shifted = new Date("2026-09-01T23:30:00-05:00");
    expect(shifted.toISOString()).toBe("2026-09-02T04:30:00.000Z");
    const criterionInput = [
      criterion({ id: "years", type: "years_in_rank", requiredValue: 3 }),
    ];
    const staff = profile({ appointmentStartDate: "2023-09-02" });

    const result = evaluate(criterionInput, staff, { asOf: shifted });
    const utcMidnight = evaluate(criterionInput, staff, {
      asOf: new Date("2026-09-02T00:00:00.000Z"),
    });

    expect(result.eligible).toBe(true);
    expect(JSON.stringify(result)).toBe(JSON.stringify(utcMidnight));
  });

  it("matches a publication dated on asOf and ignores one dated the next day", () => {
    const pubs = [
      {
        id: "on-date",
        title: "Synthetic on-date paper",
        venue: "Synthetic Indexed Journal",
        indexedVenue: true,
        verified: true,
        publishedOn: "2026-12-15",
      },
      {
        id: "future",
        title: "Synthetic future paper",
        venue: "Synthetic Indexed Journal",
        indexedVenue: true,
        verified: true,
        publishedOn: "2026-12-16",
      },
    ];
    const result = evaluate(
      [criterion({ id: "pubs", type: "publication", requiredValue: 2 })],
      profile({ publications: pubs }),
    );

    expect(result.eligible).toBe(false);
    expect(result.gaps[0]?.message).toBe(
      "1 of 2 required indexed, verified publications found.",
    );
    expect(result.warnings).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Purity, immutability, determinism
// ---------------------------------------------------------------------------

describe("purity and determinism", () => {
  it("evaluates a deeply frozen policy, profile and application without mutating them", () => {
    const frozenPolicy = deepFreeze(structuredClone(DEMO_POLICY));
    const frozenStaff = deepFreeze(
      profile({
        appointmentStartDate: "2023-09-01",
        qualifications: [qualification("q-msc", "MSc")],
        publications: [
          {
            id: "p1",
            title: "Synthetic paper",
            venue: "Synthetic Indexed Journal",
            indexedVenue: true,
            verified: true,
            publishedOn: "2025-01-01",
          },
        ],
      }),
    );
    const frozenApp = deepFreeze(
      application({ policyVersion: DEMO_POLICY.policyVersion }),
    );

    const evaluator = createPolicyEvaluator(frozenPolicy);
    const first = evaluator(
      DEMO_POLICY.policyVersion,
      deepFreeze(new Date(AS_OF.getTime())),
      frozenStaff,
      frozenApp,
    );
    const second = evaluator(
      DEMO_POLICY.policyVersion,
      new Date(AS_OF.getTime()),
      frozenStaff,
      frozenApp,
    );

    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(first.eligible).toBe(false);
  });

  it("returns defensive copies of sourceRefs with and without a page", () => {
    const withPage = criterion({
      id: "with-page",
      type: "publication",
      requiredValue: 1,
      sourceRef: {
        document: "SYNTHETIC QA Regulations",
        version: "qa-1",
        section: "2.1",
        page: "12-13",
      },
    });
    const withoutPage = criterion({
      id: "without-page",
      type: "years_in_rank",
      requiredValue: 99,
      sourceRef: {
        document: "SYNTHETIC QA Regulations",
        version: "qa-1",
        section: "2.2",
      },
    });
    const policyInput = makePolicy([withPage, withoutPage]);
    const evaluator = createPolicyEvaluator(policyInput);
    const result = evaluator(
      "qa-policy-1",
      AS_OF,
      profile({ appointmentStartDate: "2026-01-01" }),
      application(),
    );

    for (const gap of result.gaps) {
      const source = policyInput.criteria.find((entry) => entry.id === gap.criterionId)!
        .sourceRef;
      expect(gap.sourceRef).not.toBe(source);
      expect(gap.sourceRef).toEqual(source);
    }
    expect(result.gaps.find((gap) => gap.criterionId === "with-page")?.sourceRef).toEqual({
      document: "SYNTHETIC QA Regulations",
      version: "qa-1",
      section: "2.1",
      page: "12-13",
    });
    expect(result.gaps.find((gap) => gap.criterionId === "without-page")?.sourceRef).toEqual({
      document: "SYNTHETIC QA Regulations",
      version: "qa-1",
      section: "2.2",
    });

    // Mutating the policy after evaluation cannot reach into a returned gap.
    withPage.sourceRef.page = "999";
    expect(result.gaps.find((gap) => gap.criterionId === "with-page")?.sourceRef.page).toBe(
      "12-13",
    );
  });

  it("produces identical results regardless of criterion order", () => {
    const criteria = [
      criterion({ id: "zulu", type: "publication", requiredValue: 2, weight: 0.4 }),
      criterion({ id: "alpha", type: "qualification", requiredValue: "PhD", weight: 0.9 }),
      criterion({ id: "mike", type: "years_in_rank", requiredValue: 5, weight: 0.4 }),
    ];
    const staff = profile({
      appointmentStartDate: "2023-01-01",
      qualifications: [qualification("q", "MSc")],
      publications: [],
    });

    const forward = evaluate(criteria, staff);
    const reversed = evaluate([...criteria].reverse(), staff);

    expect(JSON.stringify(reversed)).toBe(JSON.stringify(forward));
    expect(forward.gaps.map((gap) => gap.criterionId)).toEqual([
      "alpha",
      "mike",
      "zulu",
    ]);
  });

  it("treats a missing criterion weight as 1 for gap ordering", () => {
    const result = evaluate(
      [
        criterion({ id: "light", type: "publication", requiredValue: 1, weight: 0.1 }),
        criterion({ id: "default-weight", type: "publication", requiredValue: 1 }),
      ],
      profile(),
    );

    expect(result.gaps.map((gap) => gap.criterionId)).toEqual([
      "default-weight",
      "light",
    ]);
  });

  it("orders warnings by code, then criterionId, then message", () => {
    const result = evaluate(
      [
        criterion({ id: "pubs-a", type: "publication", requiredValue: 1 }),
        criterion({ id: "pubs-b", type: "publication", requiredValue: 1 }),
        criterion({ id: "degree", type: "qualification", requiredValue: "PhD" }),
      ],
      profile({
        qualifications: [
          qualification("u1", "PGDE"),
          qualification("u2", "NCE"),
        ],
        publications: [
          {
            id: "unverified",
            title: "Synthetic unverified",
            venue: "Synthetic Indexed Journal",
            indexedVenue: true,
            verified: false,
            publishedOn: "2025-01-01",
          },
          {
            id: "unindexed",
            title: "Synthetic unindexed",
            venue: "Synthetic Trade Magazine",
            indexedVenue: false,
            verified: true,
            publishedOn: "2025-01-01",
          },
        ],
      }),
    );

    expect(
      result.warnings.map((warning) => [warning.code, warning.criterionId]),
    ).toEqual([
      ["PUBLICATION_NOT_INDEXED", "pubs-a"],
      ["PUBLICATION_NOT_INDEXED", "pubs-b"],
      ["PUBLICATION_NOT_VERIFIED", "pubs-a"],
      ["PUBLICATION_NOT_VERIFIED", "pubs-b"],
      ["QUALIFICATION_UNKNOWN", "degree"],
      ["QUALIFICATION_UNKNOWN", "degree"],
    ]);
    // Same code and criterion id: ordered by message code units (NCE before PGDE).
    expect(result.warnings.slice(4).map((warning) => warning.message)).toEqual([
      'Qualification award "NCE" has no configured rank; criterion cannot be met.',
      'Qualification award "PGDE" has no configured rank; criterion cannot be met.',
    ]);
  });

  it("always maintains eligible === (gaps.length === 0)", () => {
    const passing = evaluate(
      [criterion({ id: "load", type: "teaching_load", requiredValue: 8 })],
      profile(),
    );
    const failing = evaluate(
      [
        criterion({ id: "load", type: "teaching_load", requiredValue: 8 }),
        criterion({ id: "pubs", type: "publication", requiredValue: 1 }),
      ],
      profile(),
    );

    expect(passing.eligible).toBe(passing.gaps.length === 0);
    expect(failing.eligible).toBe(failing.gaps.length === 0);
  });

  it("rejects a pinned policy version mismatch with both versions and remediation", () => {
    const evaluator = createPolicyEvaluator(makePolicy([], "loaded-version"));
    let caught: unknown;

    try {
      evaluator("requested-version", AS_OF, profile(), application({
        policyVersion: "app-pinned-version",
      }));
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(PolicyVersionMismatchError);
    const mismatch = caught as PolicyVersionMismatchError;
    expect(mismatch.name).toBe("PolicyVersionMismatchError");
    expect(mismatch.applicationPolicyVersion).toBe("app-pinned-version");
    expect(mismatch.evaluatorPolicyVersion).toBe("requested-version");
    expect(mismatch.message).toContain('"app-pinned-version"');
    expect(mismatch.message).toContain('"requested-version"');
    expect(mismatch.message).toContain("policy_version_id");
  });
});

// ---------------------------------------------------------------------------
// Criterion semantics
// ---------------------------------------------------------------------------

describe("years_in_rank", () => {
  it("meets exactly 3.00 years and fails 2.99 years with the formatted message", () => {
    // 2023-09-01 to 2026-09-01 is 1096 days -> floor(1096 / 365.2425 * 100)/100 = 3.00.
    const met = evaluate(
      [criterion({ id: "years", type: "years_in_rank", requiredValue: 3 })],
      profile({ appointmentStartDate: "2023-09-01" }),
      { asOf: new Date(Date.UTC(2026, 8, 1)) },
    );
    // One day earlier is 1095 days -> 2.99.
    const missed = evaluate(
      [criterion({ id: "years", type: "years_in_rank", requiredValue: 3 })],
      profile({ appointmentStartDate: "2023-09-01" }),
      { asOf: new Date(Date.UTC(2026, 7, 31)) },
    );

    expect(met.eligible).toBe(true);
    expect(missed.eligible).toBe(false);
    expect(missed.gaps[0]?.message).toBe("2.99 years in rank; 3 required.");
  });

  it("rejects a malformed appointment start date with the field label", () => {
    expect(() =>
      evaluate(
        [criterion({ id: "years", type: "years_in_rank", requiredValue: 1 })],
        profile({ appointmentStartDate: "2023/09/01" }),
      ),
    ).toThrowError(/staffProfile\.appointmentStartDate \(staff staff-qa\) must be a UTC date-only string/);
  });
});

describe("qualification", () => {
  it("accepts a higher verified award when a lower award is required", () => {
    const result = evaluate(
      [criterion({ id: "masters", type: "qualification", requiredValue: "MSc" })],
      profile({ qualifications: [qualification("q", "PhD")] }),
    );

    expect(result.eligible).toBe(true);
    expect(result.gaps).toEqual([]);
  });

  it("ignores unverified qualifications and reports rank 0 / none", () => {
    const result = evaluate(
      [
        criterion({
          id: "doctorate",
          type: "qualification",
          requiredValue: " PhD ",
        }),
      ],
      profile({ qualifications: [qualification("q", "PhD", false)] }),
    );

    expect(result.eligible).toBe(false);
    expect(result.gaps[0]?.message).toBe(
      "Highest verified qualification is none (rank 0); PhD (rank 3) is required.",
    );
  });

  it("fails even when a doctorate is held alongside an unranked verified award", () => {
    const result = evaluate(
      [criterion({ id: "doctorate", type: "qualification", requiredValue: "PhD" })],
      profile({
        qualifications: [
          qualification("q-phd", "PhD"),
          qualification("q-unknown", "PGDE"),
        ],
      }),
    );

    expect(result.eligible).toBe(false);
    expect(result.gaps[0]?.message).toBe(
      'Qualification award "PGDE" has no configured rank; criterion cannot be met.',
    );
    expect(result.warnings).toEqual([
      expect.objectContaining({
        criterionId: "doctorate",
        code: "QUALIFICATION_UNKNOWN",
      }),
    ]);
  });

  it("keeps the highest verified award across lower and higher entries", () => {
    const result = evaluate(
      [criterion({ id: "doctorate", type: "qualification", requiredValue: "PhD" })],
      profile({
        qualifications: [
          qualification("q-bsc", "BSc"),
          qualification("q-msc", "MSc"),
          qualification("q-phd", "  PhD  "),
          qualification("q-ma", "MA"),
        ],
      }),
    );

    expect(result.eligible).toBe(true);
  });

  it("throws a PolicyEvaluationInputError for an unranked required award", () => {
    expect(() =>
      evaluate(
        [criterion({ id: "doctorate", type: "qualification", requiredValue: "PGDE" })],
        profile({ qualifications: [qualification("q", "PhD")] }),
      ),
    ).toThrow(PolicyEvaluationInputError);
    expect(() =>
      evaluate(
        [criterion({ id: "doctorate", type: "qualification", requiredValue: "PGDE" })],
        profile(),
      ),
    ).toThrowError(/Criterion "doctorate" requires "PGDE", which has no configured rank/);
  });
});

describe("publication", () => {
  it("warns separately for unverified and unindexed entries and excludes future publications", () => {
    const result = evaluate(
      [criterion({ id: "pubs", type: "publication", requiredValue: 1 })],
      profile({
        publications: [
          {
            id: "ok",
            title: "Synthetic ok",
            venue: "Synthetic Indexed Journal",
            indexedVenue: true,
            verified: true,
            publishedOn: "2024-01-01",
          },
          {
            id: "not-verified",
            title: "Synthetic not verified",
            venue: "Synthetic Indexed Journal",
            indexedVenue: true,
            verified: false,
            publishedOn: "2024-01-01",
          },
          {
            id: "not-indexed",
            title: "Synthetic not indexed",
            venue: "Synthetic Trade Magazine",
            indexedVenue: false,
            verified: true,
            publishedOn: "2024-01-01",
          },
          {
            id: "future",
            title: "Synthetic future",
            venue: "Synthetic Indexed Journal",
            indexedVenue: true,
            verified: true,
            publishedOn: "2027-01-01",
          },
        ],
      }),
    );

    expect(result.eligible).toBe(true);
    expect(result.warnings.map((warning) => warning.message)).toEqual([
      "Publication not-indexed was ignored because its venue is not indexed.",
      "Publication not-verified was ignored because it has not been human-verified.",
    ]);
  });

  it("rejects a malformed publishedOn date on a verified indexed publication", () => {
    expect(() =>
      evaluate(
        [criterion({ id: "pubs", type: "publication", requiredValue: 1 })],
        profile({
          publications: [
            {
              id: "bad-date",
              title: "Synthetic bad date",
              venue: "Synthetic Indexed Journal",
              indexedVenue: true,
              verified: true,
              publishedOn: "2025-02-30",
            },
          ],
        }),
      ),
    ).toThrowError(/staffProfile\.publications\.bad-date\.publishedOn is not a real calendar date/);
  });
});

describe("teaching_load and hybrid_load windows", () => {
  it("meets a 365-day window ending on asOf", () => {
    const result = evaluate(
      [criterion({ id: "load", type: "teaching_load", requiredValue: 8 })],
      profile({
        teachingLoad: {
          windowStart: "2025-12-15",
          windowEnd: "2026-12-15",
          faceToFaceUnits: 8,
          digitalUnits: 0,
        },
      }),
    );

    expect(result.eligible).toBe(true);
  });

  it("fails a 364-day window and warns with the exact short-window message", () => {
    const result = evaluate(
      [criterion({ id: "load", type: "teaching_load", requiredValue: 8 })],
      profile({
        teachingLoad: {
          windowStart: "2025-12-16",
          windowEnd: "2026-12-15",
          faceToFaceUnits: 20,
          digitalUnits: 10,
        },
      }),
    );

    expect(result.eligible).toBe(false);
    expect(result.gaps[0]?.message).toBe(
      "Teaching load window covers 364 days; 365 required.",
    );
    expect(result.warnings).toEqual([
      expect.objectContaining({
        criterionId: "load",
        code: "TEACHING_WINDOW_TOO_SHORT",
        message: "Teaching load window covers 364 days; 365 required.",
      }),
    ]);
  });

  it("fails a stale window even when units are sufficient, without a warning", () => {
    const result = evaluate(
      [criterion({ id: "load", type: "teaching_load", requiredValue: 8 })],
      profile({
        teachingLoad: {
          windowStart: "2024-12-01",
          windowEnd: "2025-12-01",
          faceToFaceUnits: 20,
          digitalUnits: 10,
        },
      }),
    );

    expect(result.eligible).toBe(false);
    expect(result.warnings).toEqual([]);
    expect(result.gaps[0]?.message).toBe("30 load units; 8 required.");
  });

  it("fails teaching_load on insufficient units in a valid current window", () => {
    const result = evaluate(
      [criterion({ id: "load", type: "teaching_load", requiredValue: 8 })],
      profile({
        teachingLoad: {
          windowStart: "2025-12-15",
          windowEnd: "2026-12-15",
          faceToFaceUnits: 2.5,
          digitalUnits: 3,
        },
      }),
    );

    expect(result.gaps[0]?.message).toBe("5.5 load units; 8 required.");
    expect(result.warnings).toEqual([]);
  });

  it("fails hybrid_load below the rounded weighted threshold and formats to 2 decimals", () => {
    const result = evaluate(
      [
        criterion({
          id: "hybrid",
          type: "hybrid_load",
          requiredValue: 6,
          modeWeight: 0.3333,
          digitalWeight: 0.6667,
        }),
      ],
      profile({
        teachingLoad: {
          windowStart: "2025-12-15",
          windowEnd: "2026-12-15",
          faceToFaceUnits: 9,
          digitalUnits: 4,
        },
      }),
    );

    expect(result.eligible).toBe(false);
    expect(result.gaps[0]?.message).toBe("Hybrid load score 5.67; 6 required.");
  });

  it("fails hybrid_load in a stale window even when the score passes", () => {
    const result = evaluate(
      [
        criterion({
          id: "hybrid",
          type: "hybrid_load",
          requiredValue: 1,
          modeWeight: 0.6,
          digitalWeight: 0.4,
        }),
      ],
      profile({
        teachingLoad: {
          windowStart: "2024-12-01",
          windowEnd: "2025-12-01",
          faceToFaceUnits: 9,
          digitalUnits: 4,
        },
      }),
    );

    expect(result.eligible).toBe(false);
    expect(result.gaps[0]?.message).toBe("Hybrid load score 7; 1 required.");
    expect(result.warnings).toEqual([]);
  });

  it("warns for a short hybrid_load window and still fails", () => {
    const result = evaluate(
      [
        criterion({
          id: "hybrid",
          type: "hybrid_load",
          requiredValue: 1,
          modeWeight: 0.6,
          digitalWeight: 0.4,
        }),
      ],
      profile({
        teachingLoad: {
          windowStart: "2026-06-15",
          windowEnd: "2026-12-15",
          faceToFaceUnits: 9,
          digitalUnits: 4,
        },
      }),
    );

    expect(result.eligible).toBe(false);
    expect(result.gaps[0]?.message).toBe(
      "Teaching load window covers 183 days; 365 required.",
    );
    expect(result.warnings[0]).toEqual(
      expect.objectContaining({
        criterionId: "hybrid",
        code: "TEACHING_WINDOW_TOO_SHORT",
      }),
    );
  });

  it.each([
    ["modeWeight missing", { digitalWeight: 0.4 }],
    ["digitalWeight missing", { modeWeight: 0.6 }],
  ])("rejects hybrid_load with %s before evaluating windows", (_label, weights) => {
    expect(() =>
      evaluate(
        [
          {
            ...criterion({ id: "hybrid", type: "hybrid_load", requiredValue: 1 }),
            ...weights,
          },
        ],
        profile(),
      ),
    ).toThrowError(/Criterion "hybrid" is hybrid_load but is missing a numeric modeWeight or digitalWeight/);
  });
});

// ---------------------------------------------------------------------------
// Internal primitives (determinism-critical edge cases)
// ---------------------------------------------------------------------------

describe("internal deterministic primitives", () => {
  it("pins contract constants", () => {
    expect(MS_PER_DAY).toBe(86_400_000);
    expect(DAYS_PER_YEAR).toBe(365.2425);
    expect(EPSILON).toBe(1e-9);
    expect(Object.keys(AWARD_RANKS)).toHaveLength(13);
  });

  it("formats decimals to at most 2 places without trailing zeros", () => {
    expect(formatDecimal(3)).toBe("3");
    expect(formatDecimal(3.5)).toBe("3.5");
    expect(formatDecimal(3.0)).toBe("3");
    expect(formatDecimal(2.666)).toBe("2.67");
    expect(formatDecimal(2.664)).toBe("2.66");
    expect(formatDecimal(0)).toBe("0");
    expect(formatDecimal(-0)).toBe("0");
    expect(formatDecimal(-0.001)).toBe("0");
    expect(formatDecimal(-2.666)).toBe("-2.67");
  });

  it("rounds to 4 decimal places before comparison", () => {
    expect(round4(0.1 + 0.2)).toBe(0.3);
    expect(round4(1.23456)).toBe(1.2346);
    expect(round4(2.000049)).toBe(2);
  });

  it("applies the 1e-9 comparison tolerance", () => {
    expect(meetsMinimum(1, 1)).toBe(true);
    expect(meetsMinimum(1 - 1e-9, 1)).toBe(true);
    expect(meetsMinimum(1 - 1.5e-9, 1)).toBe(false);
    expect(meetsMinimum(0, 0)).toBe(true);
  });

  it("parses valid UTC date-only strings and reports label and value on failure", () => {
    expect(parseDateOnly("2024-02-29", "leap day")).toBe(Date.UTC(2024, 1, 29));

    expect(() => parseDateOnly("2024-2-29", "start")).toThrowError(
      /start must be a UTC date-only string formatted YYYY-MM-DD; received "2024-2-29"/,
    );
    expect(() => parseDateOnly("2023-02-29", "start")).toThrowError(
      /start is not a real calendar date: "2023-02-29"/,
    );
    expect(() => parseDateOnly("2026-13-01", "end")).toThrowError(/not a real calendar date/);
    expect(() => parseDateOnly("2026-04-31", "end")).toThrowError(/not a real calendar date/);
    expect(() => parseDateOnly("", "empty")).toThrowError(/must be a UTC date-only string/);
  });

  it("truncates valid Dates to UTC midnight and rejects non-Dates and Invalid Date", () => {
    expect(toUtcDateOnly(new Date("2026-12-15T23:59:59.999Z"))).toBe(
      Date.UTC(2026, 11, 15),
    );
    expect(toUtcDateOnly(new Date("2026-12-16T00:30:00+02:00"))).toBe(
      Date.UTC(2026, 11, 15),
    );
    expect(toUtcDateOnly(new Date("2026-12-15T23:59:59.999Z"), "custom")).toBe(
      Date.UTC(2026, 11, 15),
    );

    expect(() => toUtcDateOnly("2026-12-15" as unknown as Date)).toThrowError(
      /asOf must be a valid Date; received \[object String\]/,
    );
    expect(() => toUtcDateOnly(null as unknown as Date, "customLabel")).toThrowError(
      /customLabel must be a valid Date; received \[object Null\]/,
    );
    expect(() => toUtcDateOnly(new Date(Number.NaN))).toThrowError(
      /asOf must be a valid Date/,
    );
  });

  it("resolves awards trimmed and case-insensitively and never reads prototype keys", () => {
    expect(resolveAwardRank("  pHd  ")).toBe(3);
    expect(resolveAwardRank("bsc")).toBe(1);
    expect(resolveAwardRank("mphil")).toBe(2);
    expect(resolveAwardRank("EdD")).toBe(3);
    expect(resolveAwardRank("PGDE")).toBeNull();
    expect(resolveAwardRank("toString")).toBeNull();
    expect(resolveAwardRank("constructor")).toBeNull();
    expect(resolveAwardRank("__proto__")).toBeNull();
  });

  it("compares by UTF-16 code units, not locale", () => {
    expect(compareCodeUnits("alpha", "beta")).toBe(-1);
    expect(compareCodeUnits("beta", "alpha")).toBe(1);
    expect(compareCodeUnits("alpha", "alpha")).toBe(0);
    // Locale-aware compare may sort "a" before "ä"; code units put "ä" after "z".
    expect(compareCodeUnits("a", "ä")).toBe(-1);
    expect(compareCodeUnits("ä", "z")).toBe(1);
  });
});
