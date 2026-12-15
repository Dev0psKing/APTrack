/**
 * Node.js built-in coverage harness for the deterministic policy evaluator.
 *
 * Run through tests/coverage/run-policy-coverage.mjs. This file is deliberately
 * not named *.test.ts so Vitest does not collect it as a duplicate suite. It
 * uses node:test directly and exercises every branch of src/lib/policy/evaluate.ts
 * and src/lib/policy/internal.ts using only production code paths (plus casts
 * for the documented defensive guards that parsePolicyDocument prevents).
 */

import assert from "node:assert/strict";
import test from "node:test";

import { createPolicyEvaluator } from "../../src/lib/policy/evaluate";
import {
  PolicyEvaluationInputError,
  PolicyVersionMismatchError,
} from "../../src/lib/policy/errors";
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
} from "../../src/lib/policy/internal";
import type {
  Criterion,
  PromotionApplication,
  PromotionPolicy,
  Qualification,
  StaffProfile,
} from "../../src/lib/policy/types";

const AS_OF = new Date(Date.UTC(2026, 11, 15));

function criterion(
  input: Pick<Criterion, "id" | "type" | "requiredValue"> & Partial<Criterion>,
): Criterion {
  return {
    id: input.id,
    name: input.id,
    description: `Coverage criterion ${input.id}`,
    type: input.type,
    requiredValue: input.requiredValue,
    weight: input.weight,
    modeWeight: input.modeWeight,
    digitalWeight: input.digitalWeight,
    sourceRef: input.sourceRef ?? {
      document: "SYNTHETIC COVERAGE Regulations",
      version: "coverage-1",
      section: "1.1",
      page: "4",
    },
  };
}

function policy(criteria: Criterion[]): PromotionPolicy {
  return {
    policyVersion: "coverage-policy",
    effectiveDate: "2026-01-01",
    criteria,
  };
}

function application(
  overrides: Partial<PromotionApplication> = {},
): PromotionApplication {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    institutionId: "11111111-1111-4111-8111-111111111111",
    staffId: "coverage-staff",
    fromRank: "Lecturer",
    toRank: "Senior Lecturer",
    policyVersion: "coverage-policy",
    submittedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function staff(overrides: Partial<StaffProfile> = {}): StaffProfile {
  return {
    id: "coverage-staff",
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

function evaluate(
  criteria: Criterion[],
  profile: StaffProfile = staff(),
  options: { asOf?: Date; app?: Partial<PromotionApplication> } = {},
) {
  const evaluator = createPolicyEvaluator(policy(criteria));
  return evaluator(
    "coverage-policy",
    options.asOf ?? AS_OF,
    profile,
    application(options.app),
  );
}

function qualification(id: string, award: string, verified = true): Qualification {
  return {
    id,
    award,
    institution: "Synthetic Coverage University",
    year: 2019,
    verified,
  };
}

test("version guard and pass/fail result construction", () => {
  const evaluator = createPolicyEvaluator(
    policy([criterion({ id: "load", type: "teaching_load", requiredValue: 8 })]),
  );

  assert.throws(
    () =>
      evaluator(
        "coverage-policy",
        AS_OF,
        staff(),
        application({ policyVersion: "other-policy" }),
      ),
    PolicyVersionMismatchError,
  );

  const pass = evaluator("coverage-policy", AS_OF, staff(), application());
  assert.equal(pass.eligible, true);
  assert.equal(pass.gaps.length, 0);

  const fail = evaluator(
    "coverage-policy",
    AS_OF,
    staff({
      teachingLoad: {
        windowStart: "2025-12-15",
        windowEnd: "2026-12-15",
        faceToFaceUnits: 1,
        digitalUnits: 0,
      },
    }),
    application(),
  );
  assert.equal(fail.eligible, false);
  assert.equal(fail.gaps.length, 1);
});

test("years_in_rank covers pass, fail, gap ordering and input fault", () => {
  const years = criterion({
    id: "years",
    type: "years_in_rank",
    requiredValue: 3,
  });

  assert.equal(evaluate([years], staff({ appointmentStartDate: "2020-01-01" })).eligible, true);

  const fail = evaluate(
    [years],
    staff({ appointmentStartDate: "2025-01-01" }),
  );
  assert.equal(fail.eligible, false);
  assert.match(fail.gaps[0]!.message, /years in rank; 3 required\.$/);

  assert.throws(
    () =>
      evaluate(
        [criterion({ id: "bad-years", type: "years_in_rank", requiredValue: "3" })],
        staff(),
      ),
    PolicyEvaluationInputError,
  );

  // Gap sorting: differing weights exercise the weight subtraction, equal
  // weights exercise the criterion-id tie-break in both directions.
  const sorted = evaluate(
    [
      criterion({
        id: "zulu",
        type: "years_in_rank",
        requiredValue: 99,
        weight: 0.5,
        sourceRef: { document: "SYNTHETIC", version: "v1", section: "1" },
      }),
      criterion({
        id: "alpha",
        type: "years_in_rank",
        requiredValue: 99,
        weight: 0.5,
      }),
      criterion({
        id: "heavy",
        type: "years_in_rank",
        requiredValue: 99,
        weight: 1,
      }),
    ],
    staff({ appointmentStartDate: "2025-01-01" }),
  );
  assert.deepEqual(
    sorted.gaps.map((gap) => gap.criterionId),
    ["heavy", "alpha", "zulu"],
  );
  // Criterion without page exercises the other copySourceRef arm.
  assert.equal("page" in sorted.gaps[2]!.sourceRef, false);
});

test("qualification covers verification skip, ranking, unknown awards and guards", () => {
  assert.throws(
    () =>
      evaluate(
        [criterion({ id: "degree", type: "qualification", requiredValue: 3 })],
        staff(),
      ),
    PolicyEvaluationInputError,
  );
  assert.throws(
    () =>
      evaluate(
        [criterion({ id: "degree", type: "qualification", requiredValue: "PGDE" })],
        staff(),
      ),
    PolicyEvaluationInputError,
  );

  const doctorate = criterion({
    id: "doctorate",
    type: "qualification",
    requiredValue: "PhD",
  });

  const unknown = evaluate(
    [doctorate],
    staff({
      qualifications: [
        qualification("unverified", "PhD", false),
        qualification("bsc", "BSc"),
        qualification("msc", "MSc"),
        qualification("unknown-1", "PGDE"),
        qualification("unknown-2", "NCE"),
      ],
    }),
  );
  assert.equal(unknown.eligible, false);
  assert.equal(unknown.gaps[0]!.message, 'Qualification award "PGDE" has no configured rank; criterion cannot be met.');
  assert.equal(unknown.warnings.length, 2);
  // Same code + criterion id is sorted by message (NCE before PGDE).
  assert.match(unknown.warnings[0]!.message, /"NCE"/);
  assert.match(unknown.warnings[1]!.message, /"PGDE"/);

  const pass = evaluate(
    [criterion({ id: "masters", type: "qualification", requiredValue: "MSc" })],
    staff({
      qualifications: [
        qualification("phd", " PhD "),
        qualification("bsc", "BSc"),
      ],
    }),
  );
  assert.equal(pass.eligible, true);
  assert.equal(pass.gaps.length, 0);

  const below = evaluate(
    [criterion({ id: "doctorate-plain", type: "qualification", requiredValue: "PhD" })],
    staff({ qualifications: [qualification("msc", "MSc")] }),
  );
  assert.equal(below.eligible, false);
  assert.equal(
    below.gaps[0]!.message,
    "Highest verified qualification is MSc (rank 2); PhD (rank 3) is required.",
  );
});

test("publication covers warning precedence, future exclusion, counts and ordering", () => {
  assert.throws(
    () =>
      evaluate(
        [criterion({ id: "pubs-bad", type: "publication", requiredValue: "1" })],
        staff(),
      ),
    PolicyEvaluationInputError,
  );

  const profile = staff({
    publications: [
      {
        id: "not-verified",
        title: "Synthetic",
        venue: "Synthetic",
        indexedVenue: true,
        verified: false,
        publishedOn: "2024-01-01",
      },
      {
        id: "not-indexed",
        title: "Synthetic",
        venue: "Synthetic",
        indexedVenue: false,
        verified: true,
        publishedOn: "2024-01-01",
      },
      {
        id: "future",
        title: "Synthetic",
        venue: "Synthetic Indexed Journal",
        indexedVenue: true,
        verified: true,
        publishedOn: "2027-01-01",
      },
      {
        id: "counted",
        title: "Synthetic",
        venue: "Synthetic Indexed Journal",
        indexedVenue: true,
        verified: true,
        publishedOn: "2024-01-01",
      },
    ],
  });

  const fail = evaluate(
    [
      criterion({ id: "pubs-b", type: "publication", requiredValue: 2 }),
      criterion({ id: "pubs-a", type: "publication", requiredValue: 2 }),
    ],
    profile,
  );
  assert.equal(fail.eligible, false);
  assert.equal(fail.gaps.length, 2);
  assert.match(fail.gaps[0]!.message, /^1 of 2 required indexed, verified publications found\.$/);
  // Two criteria with the same warning code exercise code-equality +
  // criterion-id ordering; NOT_INDEXED vs NOT_VERIFIED exercises code ordering.
  assert.deepEqual(
    fail.warnings.map((warning) => [warning.code, warning.criterionId]),
    [
      ["PUBLICATION_NOT_INDEXED", "pubs-a"],
      ["PUBLICATION_NOT_INDEXED", "pubs-b"],
      ["PUBLICATION_NOT_VERIFIED", "pubs-a"],
      ["PUBLICATION_NOT_VERIFIED", "pubs-b"],
    ],
  );

  const pass = evaluate(
    [criterion({ id: "pubs-ok", type: "publication", requiredValue: 1 })],
    staff({
      publications: [
        {
          id: "counted",
          title: "Synthetic",
          venue: "Synthetic Indexed Journal",
          indexedVenue: true,
          verified: true,
          publishedOn: "2024-01-01",
        },
      ],
    }),
  );
  assert.equal(pass.eligible, true);
  assert.equal(pass.warnings.length, 0);
});

test("teaching_load covers all four window/value outcomes and guard", () => {
  assert.throws(
    () =>
      evaluate(
        [criterion({ id: "load-bad", type: "teaching_load", requiredValue: "8" })],
        staff(),
      ),
    PolicyEvaluationInputError,
  );

  const load = criterion({ id: "load", type: "teaching_load", requiredValue: 8 });

  // Short window (183 days) with sufficient units: gap + warning.
  const short = evaluate([load], staff({
    teachingLoad: {
      windowStart: "2026-06-15",
      windowEnd: "2026-12-15",
      faceToFaceUnits: 20,
      digitalUnits: 0,
    },
  }));
  assert.match(short.gaps[0]!.message, /^Teaching load window covers 183 days; 365 required\.$/);
  assert.equal(short.warnings[0]!.code, "TEACHING_WINDOW_TOO_SHORT");

  // 365-day window that ended before asOf: stale gap, no short warning.
  const stale = evaluate([load], staff({
    teachingLoad: {
      windowStart: "2024-12-15",
      windowEnd: "2025-12-15",
      faceToFaceUnits: 20,
      digitalUnits: 0,
    },
  }));
  assert.equal(stale.warnings.length, 0);
  assert.equal(stale.gaps[0]!.message, "20 load units; 8 required.");

  // Current 365-day window with insufficient units.
  const low = evaluate([load], staff({
    teachingLoad: {
      windowStart: "2025-12-15",
      windowEnd: "2026-12-15",
      faceToFaceUnits: 2,
      digitalUnits: 1,
    },
  }));
  assert.equal(low.warnings.length, 0);
  assert.equal(low.gaps[0]!.message, "3 load units; 8 required.");

  // Current 365-day window ending exactly on asOf with sufficient units.
  const pass = evaluate([load], staff());
  assert.equal(pass.eligible, true);
  assert.equal(pass.gaps.length, 0);
});

test("hybrid_load covers missing weights, all window/value outcomes and guard", () => {
  assert.throws(
    () =>
      evaluate(
        [criterion({ id: "hybrid", type: "hybrid_load", requiredValue: "6", modeWeight: 0.6, digitalWeight: 0.4 })],
        staff(),
      ),
    PolicyEvaluationInputError,
  );
  assert.throws(
    () =>
      evaluate(
        [criterion({ id: "hybrid-no-mode", type: "hybrid_load", requiredValue: 6, digitalWeight: 0.4 })],
        staff(),
      ),
    PolicyEvaluationInputError,
  );
  assert.throws(
    () =>
      evaluate(
        [criterion({ id: "hybrid-no-digital", type: "hybrid_load", requiredValue: 6, modeWeight: 0.6 })],
        staff(),
      ),
    PolicyEvaluationInputError,
  );

  const hybrid = criterion({
    id: "hybrid",
    type: "hybrid_load",
    requiredValue: 6,
    modeWeight: 0.6,
    digitalWeight: 0.4,
  });

  const short = evaluate([hybrid], staff({
    teachingLoad: {
      windowStart: "2026-06-15",
      windowEnd: "2026-12-15",
      faceToFaceUnits: 20,
      digitalUnits: 0,
    },
  }));
  assert.match(short.gaps[0]!.message, /^Teaching load window covers 183 days; 365 required\.$/);
  assert.equal(short.warnings[0]!.code, "TEACHING_WINDOW_TOO_SHORT");

  const stale = evaluate([hybrid], staff({
    teachingLoad: {
      windowStart: "2024-12-15",
      windowEnd: "2025-12-15",
      faceToFaceUnits: 20,
      digitalUnits: 0,
    },
  }));
  assert.equal(stale.warnings.length, 0);
  assert.equal(stale.gaps[0]!.message, "Hybrid load score 12; 6 required.");

  const low = evaluate([hybrid], staff({
    teachingLoad: {
      windowStart: "2025-12-15",
      windowEnd: "2026-12-15",
      faceToFaceUnits: 1,
      digitalUnits: 1,
    },
  }));
  assert.equal(low.gaps[0]!.message, "Hybrid load score 1; 6 required.");

  const pass = evaluate([hybrid], staff());
  assert.equal(pass.eligible, true);
  assert.equal(pass.gaps.length, 0);
});

test("unsupported criterion type on a hand-built policy throws", () => {
  const unsupported = {
    ...criterion({ id: "mystery", type: "years_in_rank", requiredValue: 1 }),
    type: "mystery_type" as unknown as Criterion["type"],
  };

  assert.throws(
    () => evaluate([unsupported], staff()),
    (error: unknown) =>
      error instanceof PolicyEvaluationInputError &&
      /unsupported type/.test(error.message),
  );
});

test("internal date, award, formatting and comparison primitives cover every branch", () => {
  assert.equal(MS_PER_DAY, 86_400_000);
  assert.equal(DAYS_PER_YEAR, 365.2425);
  assert.equal(EPSILON, 1e-9);
  assert.equal(Object.keys(AWARD_RANKS).length, 13);

  // parseDateOnly: valid, regex reject, impossible calendar dates.
  assert.equal(parseDateOnly("2024-02-29", "label"), Date.UTC(2024, 1, 29));
  assert.throws(() => parseDateOnly("2024-2-29", "label"), PolicyEvaluationInputError);
  assert.throws(() => parseDateOnly("2023-02-29", "label"), PolicyEvaluationInputError);
  assert.throws(() => parseDateOnly("2026-13-01", "label"), PolicyEvaluationInputError);
  assert.throws(() => parseDateOnly("2026-04-31", "label"), PolicyEvaluationInputError);
  assert.throws(() => parseDateOnly("2026-01-00", "label"), PolicyEvaluationInputError);

  // toUtcDateOnly: valid with default and explicit label, non-Date, Invalid Date.
  assert.equal(toUtcDateOnly(new Date("2026-12-15T23:59:59.999Z")), Date.UTC(2026, 11, 15));
  assert.equal(
    toUtcDateOnly(new Date("2026-12-15T01:02:03.000Z"), "explicit"),
    Date.UTC(2026, 11, 15),
  );
  assert.throws(
    () => toUtcDateOnly("2026-12-15" as unknown as Date),
    PolicyEvaluationInputError,
  );
  assert.throws(
    () => toUtcDateOnly(null as unknown as Date, "explicitLabel"),
    PolicyEvaluationInputError,
  );
  assert.throws(
    () => toUtcDateOnly(new Date(Number.NaN)),
    PolicyEvaluationInputError,
  );

  // formatDecimal: negative zero normalisation, positives, negatives, rounding.
  assert.equal(formatDecimal(3), "3");
  assert.equal(formatDecimal(3.5), "3.5");
  assert.equal(formatDecimal(2.666), "2.67");
  assert.equal(formatDecimal(-0), "0");
  assert.equal(formatDecimal(-0.001), "0");
  assert.equal(formatDecimal(-2.666), "-2.67");

  assert.equal(round4(0.1 + 0.2), 0.3);
  assert.equal(round4(1.23456), 1.2346);

  assert.equal(meetsMinimum(1, 1), true);
  assert.equal(meetsMinimum(1 - 1e-9, 1), true);
  assert.equal(meetsMinimum(1 - 1.5e-9, 1), false);

  // resolveAwardRank: known, trimmed/case-insensitive, unknown, prototype key.
  assert.equal(resolveAwardRank("  pHd  "), 3);
  assert.equal(resolveAwardRank("mphil"), 2);
  assert.equal(resolveAwardRank("PGDE"), null);
  assert.equal(resolveAwardRank("toString"), null);

  // compareCodeUnits: less, greater, equal.
  assert.equal(compareCodeUnits("alpha", "beta"), -1);
  assert.equal(compareCodeUnits("beta", "alpha"), 1);
  assert.equal(compareCodeUnits("alpha", "alpha"), 0);
});
