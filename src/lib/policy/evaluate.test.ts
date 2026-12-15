/**
 * Evaluator tests. Contract: docs/policy-format.md, section "Tests".
 *
 * These are colocated with the module because `tests/**` and `vitest.config.ts`
 * belong to the QA Agent (AGENTS.md ownership map) and Vitest discovers
 * `*.test.ts` with no configuration file. Moving them to `tests/**` is a
 * one-line change for QA; nothing here reads the database, the clock or the
 * filesystem outside the determinism guard.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { DEMO_POLICY } from "./demo";
import { createPolicyEvaluator } from "./evaluate";
import { PolicyEvaluationInputError, PolicyVersionMismatchError } from "./errors";
import type {
  Criterion,
  PromotionApplication,
  PromotionPolicy,
  StaffProfile,
  TeachingLoad,
} from "./types";

// ---------------------------------------------------------------------------
// Synthetic fixtures
// ---------------------------------------------------------------------------

/** The evaluation date used by the worked example in the contract. */
const AS_OF = new Date(Date.UTC(2026, 11, 15));

const BASE_SOURCE_REF = {
  document: "SYNTHETIC TEST Academic Staff Regulations",
  version: "test-1",
  section: "1.1",
  page: "1",
};

type CriterionInput = Pick<Criterion, "id" | "type" | "requiredValue"> &
  Partial<Omit<Criterion, "id" | "type" | "requiredValue">>;

function criterion(input: CriterionInput): Criterion {
  return {
    id: input.id,
    name: input.name ?? input.id,
    description: input.description ?? `Synthetic test criterion ${input.id}.`,
    type: input.type,
    requiredValue: input.requiredValue,
    weight: input.weight,
    modeWeight: input.modeWeight,
    digitalWeight: input.digitalWeight,
    sourceRef: input.sourceRef ?? BASE_SOURCE_REF,
  };
}

type StaffProfileInput = Partial<Omit<StaffProfile, "teachingLoad">> & {
  teachingLoad?: Partial<TeachingLoad>;
};

function staffProfile(input: StaffProfileInput = {}): StaffProfile {
  return {
    id: input.id ?? "staff-1",
    institutionId: input.institutionId ?? "11111111-1111-4111-8111-111111111111",
    departmentId: input.departmentId ?? "22222222-2222-4222-8222-222222222222",
    rank: input.rank ?? "Lecturer",
    appointmentStartDate: input.appointmentStartDate ?? "2020-01-01",
    qualifications: input.qualifications ?? [],
    publications: input.publications ?? [],
    teachingLoad: {
      windowStart: input.teachingLoad?.windowStart ?? "2025-12-15",
      windowEnd: input.teachingLoad?.windowEnd ?? "2026-12-15",
      faceToFaceUnits: input.teachingLoad?.faceToFaceUnits ?? 9,
      digitalUnits: input.teachingLoad?.digitalUnits ?? 4,
    },
  };
}

function application(overrides: Partial<PromotionApplication> = {}): PromotionApplication {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    institutionId: "11111111-1111-4111-8111-111111111111",
    staffId: "staff-1",
    fromRank: "Lecturer",
    toRank: "Senior Lecturer",
    policyVersion: "test-policy-1",
    submittedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function policy(criteria: Criterion[], version = "test-policy-1"): PromotionPolicy {
  return { policyVersion: version, effectiveDate: "2026-01-01", criteria };
}

function run(input: {
  policy: PromotionPolicy;
  staff: StaffProfile;
  asOf?: Date;
}): ReturnType<ReturnType<typeof createPolicyEvaluator>> {
  const evaluator = createPolicyEvaluator(input.policy);

  return evaluator(
    input.policy.policyVersion,
    input.asOf ?? AS_OF,
    input.staff,
    application({ policyVersion: input.policy.policyVersion }),
  );
}

/** Profile from the worked example: MSc, four publications, 13 load units. */
function workedExampleProfile(): StaffProfile {
  return staffProfile({
    appointmentStartDate: "2023-09-01",
    qualifications: [
      { id: "q-msc", award: "MSc", institution: "Synthetic University", year: 2020, verified: true },
      { id: "q-bsc", award: "BSc", institution: "Synthetic University", year: 2016, verified: true },
    ],
    publications: [
      {
        id: "pub-1",
        title: "Synthetic indexed paper",
        venue: "Synthetic Indexed Journal",
        indexedVenue: true,
        verified: true,
        publishedOn: "2024-05-01",
      },
      {
        id: "pub-2",
        title: "Second synthetic indexed paper",
        venue: "Synthetic Indexed Journal",
        indexedVenue: true,
        verified: true,
        publishedOn: "2025-03-01",
      },
      {
        id: "pub-3",
        title: "Synthetic unindexed paper",
        venue: "Synthetic Trade Magazine",
        indexedVenue: false,
        verified: true,
        publishedOn: "2025-06-01",
      },
      {
        id: "pub-4",
        title: "Synthetic unverified paper",
        venue: "Synthetic Indexed Journal",
        indexedVenue: true,
        verified: false,
        publishedOn: "2025-07-01",
      },
    ],
    teachingLoad: {
      windowStart: "2025-12-15",
      windowEnd: "2026-12-15",
      faceToFaceUnits: 9,
      digitalUnits: 4,
    },
  });
}

// ---------------------------------------------------------------------------
// Worked example
// ---------------------------------------------------------------------------

describe("worked example (docs/policy-format.md)", () => {
  it("reproduces the documented result byte for byte", () => {
    const result = run({ policy: DEMO_POLICY, staff: workedExampleProfile() });

    expect(result).toEqual({
      eligible: false,
      gaps: [
        {
          criterionId: "doctorate",
          message: "Highest verified qualification is MSc (rank 2); PhD (rank 3) is required.",
          sourceRef: {
            document: "SYNTHETIC DEMO Academic Staff Regulations",
            version: "2026.1-demo",
            section: "4.2.2",
            page: "18",
          },
        },
        {
          criterionId: "indexed-publications",
          message: "2 of 3 required indexed, verified publications found.",
          sourceRef: {
            document: "SYNTHETIC DEMO Academic Staff Regulations",
            version: "2026.1-demo",
            section: "4.3.1",
            page: "21",
          },
        },
      ],
      warnings: [
        {
          criterionId: "indexed-publications",
          code: "PUBLICATION_NOT_INDEXED",
          message: "Publication pub-3 was ignored because its venue is not indexed.",
          sourceRef: {
            document: "SYNTHETIC DEMO Academic Staff Regulations",
            version: "2026.1-demo",
            section: "4.3.1",
            page: "21",
          },
        },
        {
          criterionId: "indexed-publications",
          code: "PUBLICATION_NOT_VERIFIED",
          message: "Publication pub-4 was ignored because it has not been human-verified.",
          sourceRef: {
            document: "SYNTHETIC DEMO Academic Staff Regulations",
            version: "2026.1-demo",
            section: "4.3.1",
            page: "21",
          },
        },
      ],
    });
  });

  it("becomes eligible once the doctorate and the third publication are supplied", () => {
    const profile = workedExampleProfile();

    profile.qualifications.push({
      id: "q-phd",
      award: "PhD",
      institution: "Synthetic University",
      year: 2026,
      verified: true,
    });
    profile.publications.push({
      id: "pub-5",
      title: "Third synthetic indexed paper",
      venue: "Synthetic Indexed Journal",
      indexedVenue: true,
      verified: true,
      publishedOn: "2026-02-01",
    });

    expect(run({ policy: DEMO_POLICY, staff: profile })).toEqual({
      eligible: true,
      gaps: [],
      warnings: [
        expect.objectContaining({ code: "PUBLICATION_NOT_INDEXED" }),
        expect.objectContaining({ code: "PUBLICATION_NOT_VERIFIED" }),
      ],
    });
  });
});

// ---------------------------------------------------------------------------
// years_in_rank
// ---------------------------------------------------------------------------

describe("years_in_rank", () => {
  const yearsCriterion = criterion({ id: "years-in-rank", type: "years_in_rank", requiredValue: 3 });

  it("passes above the threshold", () => {
    const result = run({
      policy: policy([yearsCriterion]),
      staff: staffProfile({ appointmentStartDate: "2023-09-01" }),
    });

    expect(result.eligible).toBe(true);
    expect(result.gaps).toEqual([]);
  });

  it("fails below the threshold with the documented message", () => {
    // 2024-06-01 to 2026-12-15 is 927 days, which the contract formula renders
    // as floor(927 / 365.2425 * 100) / 100 = 2.53.
    const result = run({
      policy: policy([yearsCriterion]),
      staff: staffProfile({ appointmentStartDate: "2024-06-01" }),
    });

    expect(result.eligible).toBe(false);
    expect(result.gaps[0]?.message).toBe("2.53 years in rank; 3 required.");
  });

  it("treats exactly 3.00 years as met", () => {
    // 2023-09-01 + 1096 days = 2026-09-01, which is the first date rendering 3.00.
    const result = run({
      policy: policy([yearsCriterion]),
      staff: staffProfile({ appointmentStartDate: "2023-09-01" }),
      asOf: new Date(Date.UTC(2026, 8, 1)),
    });

    expect(result.gaps).toEqual([]);
  });

  it("treats 2.99 years as not met", () => {
    const result = run({
      policy: policy([yearsCriterion]),
      staff: staffProfile({ appointmentStartDate: "2023-09-01" }),
      asOf: new Date(Date.UTC(2026, 7, 31)),
    });

    expect(result.gaps[0]?.message).toBe("2.99 years in rank; 3 required.");
  });

  it("ignores the time of day on asOf", () => {
    const profile = staffProfile({ appointmentStartDate: "2023-09-01" });
    const morning = run({
      policy: policy([yearsCriterion]),
      staff: profile,
      asOf: new Date("2026-09-01T00:00:01.000Z"),
    });
    const evening = run({
      policy: policy([yearsCriterion]),
      staff: profile,
      asOf: new Date("2026-09-01T23:59:59.000Z"),
    });

    expect(morning).toEqual(evening);
  });
});

// ---------------------------------------------------------------------------
// qualification
// ---------------------------------------------------------------------------

describe("qualification", () => {
  const doctorate = criterion({ id: "doctorate", type: "qualification", requiredValue: "PhD" });

  it("passes when a verified doctoral award is held", () => {
    const result = run({
      policy: policy([doctorate]),
      staff: staffProfile({
        qualifications: [
          { id: "q1", award: "PhD", institution: "Synthetic University", year: 2019, verified: true },
        ],
      }),
    });

    expect(result.eligible).toBe(true);
  });

  it("fails when the highest verified award is below the requirement", () => {
    const result = run({
      policy: policy([doctorate]),
      staff: staffProfile({
        qualifications: [
          { id: "q1", award: "MSc", institution: "Synthetic University", year: 2020, verified: true },
          { id: "q2", award: "BSc", institution: "Synthetic University", year: 2016, verified: true },
        ],
      }),
    });

    expect(result.gaps[0]?.message).toBe(
      "Highest verified qualification is MSc (rank 2); PhD (rank 3) is required.",
    );
  });

  it("compares awards trimmed and case-insensitively", () => {
    const result = run({
      policy: policy([doctorate]),
      staff: staffProfile({
        qualifications: [
          { id: "q1", award: "  phd ", institution: "Synthetic University", year: 2019, verified: true },
        ],
      }),
    });

    expect(result.eligible).toBe(true);
  });

  it("accepts an equivalent doctoral award, not only the literal required string", () => {
    for (const award of ["DSc", "DBA", "EdD"]) {
      const result = run({
        policy: policy([doctorate]),
        staff: staffProfile({
          qualifications: [{ id: "q1", award, institution: "Synthetic University", year: 2019, verified: true }],
        }),
      });

      expect(result.eligible, award).toBe(true);
    }
  });

  it("warns and fails when a verified award has no configured rank", () => {
    const result = run({
      policy: policy([doctorate]),
      staff: staffProfile({
        qualifications: [
          { id: "q1", award: "PhD", institution: "Synthetic University", year: 2019, verified: true },
          { id: "q2", award: "PGDE", institution: "Synthetic University", year: 2018, verified: true },
        ],
      }),
    });

    expect(result.eligible).toBe(false);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        criterionId: "doctorate",
        code: "QUALIFICATION_UNKNOWN",
        message: 'Qualification award "PGDE" has no configured rank; criterion cannot be met.',
      }),
    ]);
    expect(result.gaps[0]?.message).toBe(
      'Qualification award "PGDE" has no configured rank; criterion cannot be met.',
    );
  });

  it("ignores unverified qualifications", () => {
    const result = run({
      policy: policy([doctorate]),
      staff: staffProfile({
        qualifications: [
          { id: "q1", award: "PhD", institution: "Synthetic University", year: 2019, verified: false },
        ],
      }),
    });

    expect(result.eligible).toBe(false);
    expect(result.gaps[0]?.message).toBe(
      "Highest verified qualification is none (rank 0); PhD (rank 3) is required.",
    );
    // No warning code exists for an unverified qualification; the closed
    // WarningCode union must not be extended by an agent.
    expect(result.warnings).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// publication
// ---------------------------------------------------------------------------

describe("publication", () => {
  const threePublications = criterion({
    id: "indexed-publications",
    type: "publication",
    requiredValue: 3,
  });

  function publication(id: string, overrides: Partial<StaffProfile["publications"][number]> = {}) {
    return {
      id,
      title: `Synthetic paper ${id}`,
      venue: "Synthetic Indexed Journal",
      indexedVenue: true,
      verified: true,
      publishedOn: "2025-01-01",
      ...overrides,
    };
  }

  it("counts only verified, indexed publications published on or before asOf", () => {
    const result = run({
      policy: policy([threePublications]),
      staff: staffProfile({
        publications: [
          publication("a"),
          publication("b"),
          publication("c", { indexedVenue: false }),
          publication("d", { verified: false }),
          publication("e", { publishedOn: "2027-01-01" }),
        ],
      }),
    });

    expect(result.eligible).toBe(false);
    expect(result.gaps[0]?.message).toBe(
      "2 of 3 required indexed, verified publications found.",
    );
  });

  it("warns once per ignored publication, ordered by code then criterion id", () => {
    const result = run({
      policy: policy([threePublications]),
      staff: staffProfile({
        publications: [
          publication("not-verified", { verified: false }),
          publication("not-indexed", { indexedVenue: false }),
        ],
      }),
    });

    expect(result.warnings.map((warning) => [warning.code, warning.message])).toEqual([
      ["PUBLICATION_NOT_INDEXED", "Publication not-indexed was ignored because its venue is not indexed."],
      [
        "PUBLICATION_NOT_VERIFIED",
        "Publication not-verified was ignored because it has not been human-verified.",
      ],
    ]);
  });

  it("orders two warnings that share a code and criterion id by message", () => {
    const result = run({
      policy: policy([threePublications]),
      staff: staffProfile({
        publications: [
          publication("zeta", { indexedVenue: false }),
          publication("alpha", { indexedVenue: false }),
        ],
      }),
    });

    expect(result.warnings.map((warning) => warning.message)).toEqual([
      "Publication alpha was ignored because its venue is not indexed.",
      "Publication zeta was ignored because its venue is not indexed.",
    ]);
  });

  it("passes at the exact threshold", () => {
    const result = run({
      policy: policy([threePublications]),
      staff: staffProfile({
        publications: [publication("a"), publication("b"), publication("c")],
      }),
    });

    expect(result.eligible).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// teaching_load and hybrid_load
// ---------------------------------------------------------------------------

describe("teaching_load", () => {
  const loadCriterion = criterion({ id: "teaching-load", type: "teaching_load", requiredValue: 8 });

  it("passes when the window is current and the units are sufficient", () => {
    const result = run({
      policy: policy([loadCriterion]),
      staff: staffProfile({ teachingLoad: { faceToFaceUnits: 9, digitalUnits: 4 } }),
    });

    expect(result.eligible).toBe(true);
  });

  it("fails on insufficient units", () => {
    const result = run({
      policy: policy([loadCriterion]),
      staff: staffProfile({ teachingLoad: { faceToFaceUnits: 4, digitalUnits: 3 } }),
    });

    expect(result.gaps[0]?.message).toBe("7 load units; 8 required.");
  });

  it("fails and warns when the window is shorter than 365 days", () => {
    const result = run({
      policy: policy([loadCriterion]),
      staff: staffProfile({
        teachingLoad: { windowStart: "2026-06-15", windowEnd: "2026-12-15" },
      }),
    });

    expect(result.eligible).toBe(false);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: "TEACHING_WINDOW_TOO_SHORT",
        message: "Teaching load window covers 183 days; 365 required.",
      }),
    ]);
    expect(result.gaps[0]?.message).toBe("Teaching load window covers 183 days; 365 required.");
  });

  it("fails when the window ends before asOf", () => {
    const result = run({
      policy: policy([loadCriterion]),
      staff: staffProfile({
        teachingLoad: { windowStart: "2024-12-15", windowEnd: "2025-12-15" },
      }),
    });

    expect(result.eligible).toBe(false);
    expect(result.warnings).toEqual([]);
  });
});

describe("hybrid_load", () => {
  const hybridCriterion = criterion({
    id: "hybrid-delivery",
    type: "hybrid_load",
    requiredValue: 6,
    modeWeight: 0.6,
    digitalWeight: 0.4,
  });

  it("passes the worked example score of 7", () => {
    const result = run({
      policy: policy([hybridCriterion]),
      staff: staffProfile({ teachingLoad: { faceToFaceUnits: 9, digitalUnits: 4 } }),
    });

    expect(result.eligible).toBe(true);
  });

  it("fails with the documented message", () => {
    const result = run({
      policy: policy([
        criterion({
          id: "hybrid-delivery",
          type: "hybrid_load",
          requiredValue: 7.5,
          modeWeight: 0.6,
          digitalWeight: 0.4,
        }),
      ]),
      staff: staffProfile({ teachingLoad: { faceToFaceUnits: 9, digitalUnits: 4 } }),
    });

    expect(result.gaps[0]?.message).toBe("Hybrid load score 7; 7.5 required.");
  });

  it("formats the score to 2 decimal places inside the message", () => {
    const result = run({
      policy: policy([
        criterion({
          id: "hybrid-delivery",
          type: "hybrid_load",
          requiredValue: 6,
          modeWeight: 0.3333,
          digitalWeight: 0.6667,
        }),
      ]),
      staff: staffProfile({ teachingLoad: { faceToFaceUnits: 9, digitalUnits: 4 } }),
    });

    // 0.3333 * 9 + 0.6667 * 4 = 5.6665, rendered under the {actual} rule as 5.67.
    expect(result.gaps[0]?.message).toBe("Hybrid load score 5.67; 6 required.");
  });

  it("rounds the weighted score to 4 decimal places before comparing", () => {
    // 0.599999 * 10 = 5.99999, which is below 6 unrounded and exactly 6.0 once
    // rounded to 4 places. The contract compares the rounded value.
    const result = run({
      policy: policy([
        criterion({
          id: "hybrid-delivery",
          type: "hybrid_load",
          requiredValue: 6,
          modeWeight: 0.599999,
          digitalWeight: 0.400001,
        }),
      ]),
      staff: staffProfile({ teachingLoad: { faceToFaceUnits: 10, digitalUnits: 0 } }),
    });

    expect(result.eligible).toBe(true);
  });

  it("warns when the window is short, using the same code as teaching_load", () => {
    const result = run({
      policy: policy([hybridCriterion]),
      staff: staffProfile({
        teachingLoad: { windowStart: "2026-06-15", windowEnd: "2026-12-15" },
      }),
    });

    expect(result.eligible).toBe(false);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        criterionId: "hybrid-delivery",
        code: "TEACHING_WINDOW_TOO_SHORT",
      }),
    ]);
    expect(result.gaps[0]?.message).toBe("Teaching load window covers 183 days; 365 required.");
  });
});

// ---------------------------------------------------------------------------
// Input guards
//
// These are programming and data-integrity faults, not eligibility outcomes.
// Each must throw with a message that names the fix, never render as a gap, and
// never deny an applicant silently.
// ---------------------------------------------------------------------------

describe("input guards", () => {
  it("rejects a malformed appointment date", () => {
    expect(() =>
      run({
        policy: policy([criterion({ id: "years-in-rank", type: "years_in_rank", requiredValue: 1 })]),
        staff: staffProfile({ appointmentStartDate: "01/09/2023" }),
      }),
    ).toThrow(PolicyEvaluationInputError);
  });

  it("rejects a date that does not exist in the calendar", () => {
    expect(() =>
      run({
        policy: policy([criterion({ id: "years-in-rank", type: "years_in_rank", requiredValue: 1 })]),
        staff: staffProfile({ appointmentStartDate: "2023-02-30" }),
      }),
    ).toThrow(/not a real calendar date/);
  });

  it("rejects an invalid asOf", () => {
    expect(() =>
      run({
        policy: policy([criterion({ id: "years-in-rank", type: "years_in_rank", requiredValue: 1 })]),
        staff: staffProfile(),
        asOf: new Date(Number.NaN),
      }),
    ).toThrow(/asOf must be a valid Date/);
  });

  it("rejects an unsupported criterion type from a hand-built policy", () => {
    expect(() =>
      run({
        policy: policy([
          criterion({
            id: "mystery",
            type: "mystery_type" as unknown as Criterion["type"],
            requiredValue: 1,
          }),
        ]),
        staff: staffProfile(),
      }),
    ).toThrow(/unsupported type/);
  });

  it("rejects a numeric criterion whose requiredValue is a string", () => {
    expect(() =>
      run({
        policy: policy([criterion({ id: "years-in-rank", type: "years_in_rank", requiredValue: "3" })]),
        staff: staffProfile(),
      }),
    ).toThrow(/needs a numeric requiredValue/);
  });

  it("rejects a qualification criterion whose requiredValue is a number", () => {
    expect(() =>
      run({
        policy: policy([criterion({ id: "doctorate", type: "qualification", requiredValue: 3 })]),
        staff: staffProfile(),
      }),
    ).toThrow(/needs a string requiredValue/);
  });

  it("rejects a qualification criterion requiring an unranked award", () => {
    expect(() =>
      run({
        policy: policy([criterion({ id: "doctorate", type: "qualification", requiredValue: "PGDE" })]),
        staff: staffProfile(),
      }),
    ).toThrow(/no configured rank/);
  });

  it("rejects a hybrid criterion with no weights", () => {
    expect(() =>
      run({
        policy: policy([criterion({ id: "hybrid", type: "hybrid_load", requiredValue: 6 })]),
        staff: staffProfile(),
      }),
    ).toThrow(/missing a numeric modeWeight or digitalWeight/);
  });

  it("omits page from a gap sourceRef when the criterion has none", () => {
    const result = run({
      policy: policy([
        criterion({
          id: "pubs",
          type: "publication",
          requiredValue: 1,
          sourceRef: { document: "SYNTHETIC TEST Regulations", version: "test-1", section: "9.9" },
        }),
      ]),
      staff: staffProfile(),
    });

    expect(result.gaps[0]?.sourceRef).toEqual({
      document: "SYNTHETIC TEST Regulations",
      version: "test-1",
      section: "9.9",
    });
  });

  it("warns once for each unknown award but raises a single gap", () => {
    const result = run({
      policy: policy([criterion({ id: "doctorate", type: "qualification", requiredValue: "PhD" })]),
      staff: staffProfile({
        qualifications: [
          { id: "q1", award: "PGDE", institution: "Synthetic University", year: 2018, verified: true },
          { id: "q2", award: "NCE", institution: "Synthetic University", year: 2014, verified: true },
        ],
      }),
    });

    expect(result.warnings).toHaveLength(2);
    expect(result.gaps).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Ordering, determinism and the version guard
// ---------------------------------------------------------------------------

describe("ordering", () => {
  it("orders gaps by weight descending, then by criterion id", () => {
    const result = run({
      policy: policy([
        criterion({ id: "zulu", type: "publication", requiredValue: 1, weight: 0.1 }),
        criterion({ id: "alpha", type: "publication", requiredValue: 1, weight: 0.9 }),
        criterion({ id: "mike", type: "publication", requiredValue: 1, weight: 0.5 }),
        criterion({ id: "bravo", type: "publication", requiredValue: 1, weight: 0.9 }),
      ]),
      staff: staffProfile(),
    });

    expect(result.gaps.map((gap) => gap.criterionId)).toEqual(["alpha", "bravo", "mike", "zulu"]);
  });

  it("treats a missing weight as 1 when ordering", () => {
    const result = run({
      policy: policy([
        criterion({ id: "weighted", type: "publication", requiredValue: 1, weight: 0.5 }),
        criterion({ id: "unweighted", type: "publication", requiredValue: 1 }),
      ]),
      staff: staffProfile(),
    });

    expect(result.gaps.map((gap) => gap.criterionId)).toEqual(["unweighted", "weighted"]);
  });

  it("orders warnings by code ascending, then criterion id", () => {
    const result = run({
      policy: policy([
        criterion({ id: "zulu-pubs", type: "publication", requiredValue: 1 }),
        criterion({ id: "alpha-pubs", type: "publication", requiredValue: 1 }),
      ]),
      staff: staffProfile({
        publications: [
          {
            id: "p1",
            title: "Synthetic",
            venue: "Synthetic",
            indexedVenue: false,
            verified: true,
            publishedOn: "2025-01-01",
          },
          {
            id: "p2",
            title: "Synthetic",
            venue: "Synthetic",
            indexedVenue: true,
            verified: false,
            publishedOn: "2025-01-01",
          },
        ],
      }),
    });

    expect(result.warnings.map((warning) => [warning.code, warning.criterionId])).toEqual([
      ["PUBLICATION_NOT_INDEXED", "alpha-pubs"],
      ["PUBLICATION_NOT_INDEXED", "zulu-pubs"],
      ["PUBLICATION_NOT_VERIFIED", "alpha-pubs"],
      ["PUBLICATION_NOT_VERIFIED", "zulu-pubs"],
    ]);
  });

  it("evaluates every criterion, so a later gap is never hidden", () => {
    const result = run({
      policy: policy([
        criterion({ id: "first", type: "publication", requiredValue: 1 }),
        criterion({ id: "second", type: "years_in_rank", requiredValue: 99 }),
      ]),
      staff: staffProfile({ appointmentStartDate: "2025-01-01" }),
    });

    expect(result.gaps.map((gap) => gap.criterionId)).toEqual(["first", "second"]);
  });
});

describe("determinism", () => {
  it("produces byte-identical output for identical inputs", () => {
    const first = run({ policy: DEMO_POLICY, staff: workedExampleProfile() });
    const second = run({ policy: DEMO_POLICY, staff: workedExampleProfile() });

    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("does not mutate the policy or the profile it is given", () => {
    const policyInput = structuredClone(DEMO_POLICY);
    const profileInput = workedExampleProfile();
    const policySnapshot = JSON.stringify(policyInput);
    const profileSnapshot = JSON.stringify(profileInput);

    run({ policy: policyInput, staff: profileInput });

    expect(JSON.stringify(policyInput)).toBe(policySnapshot);
    expect(JSON.stringify(profileInput)).toBe(profileSnapshot);
  });

  it("reads no clock and no locale", () => {
    const sources = ["./evaluate.ts", "./internal.ts"].map((relative) =>
      readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8"),
    );

    for (const source of sources) {
      expect(source).not.toMatch(/Date\.now\s*\(/);
      expect(source).not.toMatch(/new Date\(\s*\)/);
      expect(source).not.toMatch(/performance\.now\s*\(/);
      expect(source).not.toMatch(/toLocale/);
    }
  });
});

describe("policy version guard", () => {
  it("throws PolicyVersionMismatchError when the application is pinned elsewhere", () => {
    const evaluator = createPolicyEvaluator(policy([], "policy-a"));

    expect(() =>
      evaluator("policy-b", AS_OF, staffProfile(), application({ policyVersion: "policy-a" })),
    ).toThrow(PolicyVersionMismatchError);
  });

  it("names both versions in the error message so the caller can fix the load", () => {
    try {
      createPolicyEvaluator(policy([], "policy-a"))(
        "policy-b",
        AS_OF,
        staffProfile(),
        application({ policyVersion: "policy-a" }),
      );
      expect.unreachable("expected a PolicyVersionMismatchError");
    } catch (error) {
      expect(error).toBeInstanceOf(PolicyVersionMismatchError);
      expect((error as PolicyVersionMismatchError).message).toContain("policy_version_id");
    }
  });
});

// ---------------------------------------------------------------------------
// Property: eligible is exactly "no gaps"
// ---------------------------------------------------------------------------

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

describe("property: eligible === (gaps.length === 0)", () => {
  it("holds across 200 generated policies and profiles", () => {
    const criterionTypes = [
      "years_in_rank",
      "qualification",
      "publication",
      "teaching_load",
      "hybrid_load",
    ] as const;
    const awards = ["BSc", "MSc", "PhD", "PGDE"] as const;
    // A policy may only require an award that has a configured rank, so the
    // generator draws requirements from the ranked subset while held awards may
    // include an unranked one, which exercises QUALIFICATION_UNKNOWN.
    const requiredAwards = ["BSc", "MSc", "PhD"] as const;
    const appointmentDates = ["2019-01-01", "2023-09-01", "2025-06-01"] as const;

    for (let index = 0; index < 200; index += 1) {
      const random = seededRandom(9001 + index);
      const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
      const criteria: Criterion[] = [];
      const criterionCount = 1 + Math.floor(random() * 4);

      for (let position = 0; position < criterionCount; position += 1) {
        const id = `criterion-${position}`;
        const type = pick(criterionTypes);
        const weight = Number((0.05 + random() * 0.9).toFixed(2));

        switch (type) {
          case "years_in_rank":
            criteria.push(criterion({ id, type, requiredValue: Math.floor(random() * 6), weight }));
            break;
          case "qualification":
            criteria.push(criterion({ id, type, requiredValue: pick(requiredAwards), weight }));
            break;
          case "publication":
            criteria.push(criterion({ id, type, requiredValue: Math.floor(random() * 4), weight }));
            break;
          case "teaching_load":
            criteria.push(criterion({ id, type, requiredValue: Math.floor(random() * 16), weight }));
            break;
          case "hybrid_load": {
            const modeWeight = Number(random().toFixed(2));
            criteria.push(
              criterion({
                id,
                type,
                requiredValue: Number((random() * 10).toFixed(2)),
                weight,
                modeWeight,
                digitalWeight: Number((1 - modeWeight).toFixed(2)),
              }),
            );
            break;
          }
        }
      }

      const generatedPolicy = policy(criteria, `generated-${index}`);
      const profile = staffProfile({
        appointmentStartDate: pick(appointmentDates),
        qualifications: Array.from({ length: Math.floor(random() * 3) }, (_, position) => ({
          id: `q-${position}`,
          award: pick(awards),
          institution: "Synthetic University",
          year: 2015 + position,
          verified: random() > 0.3,
        })),
        publications: Array.from({ length: Math.floor(random() * 4) }, (_, position) => ({
          id: `p-${position}`,
          title: `Synthetic paper ${position}`,
          venue: "Synthetic Indexed Journal",
          indexedVenue: random() > 0.3,
          verified: random() > 0.3,
          publishedOn: "2024-01-01",
        })),
      });

      const first = run({ policy: generatedPolicy, staff: profile });

      expect(first.eligible, `policy ${index}`).toBe(first.gaps.length === 0);

      for (const gap of first.gaps) {
        expect(criteria.some((entry) => entry.id === gap.criterionId)).toBe(true);
        expect(gap.sourceRef.document).toBeTruthy();
        expect(gap.message.length).toBeGreaterThan(0);
      }

      for (const warning of first.warnings) {
        expect(criteria.some((entry) => entry.id === warning.criterionId)).toBe(true);
      }

      const second = run({ policy: generatedPolicy, staff: profile });
      expect(JSON.stringify(second), `policy ${index}`).toBe(JSON.stringify(first));
    }
  });
});
