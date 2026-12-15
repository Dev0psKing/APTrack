/**
 * The deterministic promotion policy evaluator.
 *
 * Contract: docs/policy-format.md. This module is pure and synchronous. It does
 * not fetch, does not read the clock, does not read a locale, does not touch
 * `src/db` and never calls a model (invariant 2: no model output may influence
 * eligibility).
 *
 * ## Signature
 *
 * The contract fixes
 * `evaluateEligibility(policyVersion, asOf, staffProfile, application)` and also
 * requires that the policy be product of a validated `policy_versions.document`.
 * Those two requirements cannot both be met by a single free function: the
 * signature has no policy parameter, and the evaluator may not fetch one.
 *
 * Rather than add a fifth argument to a documented signature, the policy is
 * injected once through `createPolicyEvaluator`, which returns exactly the
 * documented four-argument function. Eligibility therefore remains a pure
 * function of (policy, version, asOf, profile, application), with no hidden
 * clock and no hidden I/O.
 *
 * ## Evaluator invariants
 *
 * - Every criterion is evaluated; nothing short-circuits and hides a later gap.
 * - A criterion that cannot be evaluated is a gap, never a silent pass.
 * - A warning never rescues a gap.
 * - Gaps are ordered by weight descending, then criterion id ascending.
 * - Warnings are ordered by code ascending, then criterion id ascending.
 */

import { PolicyEvaluationInputError, PolicyVersionMismatchError } from "./errors";
import {
  DAYS_PER_YEAR,
  MS_PER_DAY,
  compareCodeUnits,
  formatDecimal,
  meetsMinimum,
  parseDateOnly,
  resolveAwardRank,
  round4,
  toUtcDateOnly,
} from "./internal";
import type {
  Criterion,
  EligibilityResult,
  Gap,
  PromotionApplication,
  PromotionPolicy,
  SourceRef,
  StaffProfile,
  Warning,
} from "./types";

/** The contracted evaluator shape. Produced by {@link createPolicyEvaluator}. */
export type PolicyEvaluator = (
  policyVersion: string,
  asOf: Date,
  staffProfile: StaffProfile,
  application: PromotionApplication,
) => EligibilityResult;

/** Fixed by docs/policy-format.md, "Evaluation rules" (`teaching_load`). */
const MINIMUM_TEACHING_WINDOW_DAYS = 365;

/** The window of load units a criterion is judged against. */
interface TeachingWindow {
  /** Days the window spans, end minus start. */
  days: number;
  /** True when the window spans fewer than 365 days. */
  short: boolean;
  /** True when the window ends before `asOf`, so it is not current. */
  stale: boolean;
}

interface CriterionOutcome {
  gap: Gap | null;
  warnings: Warning[];
}

interface WeightedGap {
  gap: Gap;
  weight: number;
}

/**
 * Binds a validated policy document to the contracted evaluator signature.
 *
 * Call it with the parsed `policy_versions.document` of the version the
 * application is pinned to:
 *
 * ```ts
 * const evaluator = createPolicyEvaluator(parsePolicyDocument(row.document));
 * const result = evaluator(row.version, asOf, staffProfile, application);
 * ```
 */
export function createPolicyEvaluator(policy: PromotionPolicy): PolicyEvaluator {
  return (policyVersion, asOf, staffProfile, application) =>
    evaluate(policy, policyVersion, asOf, staffProfile, application);
}

function evaluate(
  policy: PromotionPolicy,
  policyVersion: string,
  asOf: Date,
  staffProfile: StaffProfile,
  application: PromotionApplication,
): EligibilityResult {
  if (application.policyVersion !== policyVersion) {
    throw new PolicyVersionMismatchError(application.policyVersion, policyVersion);
  }

  const asOfTimestamp = toUtcDateOnly(asOf);

  const weightedGaps: WeightedGap[] = [];
  const warnings: Warning[] = [];

  for (const criterion of policy.criteria) {
    const outcome = evaluateCriterion(criterion, asOfTimestamp, staffProfile);

    if (outcome.gap !== null) {
      // A missing weight is treated as 1, per the ordering rule.
      weightedGaps.push({ gap: outcome.gap, weight: criterion.weight ?? 1 });
    }

    warnings.push(...outcome.warnings);
  }

  weightedGaps.sort(
    (left, right) =>
      right.weight - left.weight || compareCodeUnits(left.gap.criterionId, right.gap.criterionId),
  );

  warnings.sort(
    (left, right) =>
      compareCodeUnits(left.code, right.code) ||
      compareCodeUnits(left.criterionId, right.criterionId) ||
      // The contract fixes the first two keys. Messages differ per entity, so
      // they give the total order that byte-identical output requires.
      compareCodeUnits(left.message, right.message),
  );

  return {
    eligible: weightedGaps.length === 0,
    gaps: weightedGaps.map((entry) => entry.gap),
    warnings,
  };
}

function evaluateCriterion(
  criterion: Criterion,
  asOf: number,
  staffProfile: StaffProfile,
): CriterionOutcome {
  switch (criterion.type) {
    case "years_in_rank":
      return evaluateYearsInRank(criterion, asOf, staffProfile);
    case "qualification":
      return evaluateQualification(criterion, staffProfile);
    case "publication":
      return evaluatePublication(criterion, asOf, staffProfile);
    case "teaching_load":
      return evaluateTeachingLoad(criterion, asOf, staffProfile);
    case "hybrid_load":
      return evaluateHybridLoad(criterion, asOf, staffProfile);
    default: {
      // Only reachable with a policy that bypassed parsePolicyDocument().
      const unreachable: never = criterion.type;
      throw new PolicyEvaluationInputError(
        `Criterion "${criterion.id}" has unsupported type ${JSON.stringify(unreachable)}. ` +
          `Validate the policy with parsePolicyDocument() before evaluating it.`,
      );
    }
  }
}

function evaluateYearsInRank(
  criterion: Criterion,
  asOf: number,
  staffProfile: StaffProfile,
): CriterionOutcome {
  const required = requireNumber(criterion);
  const start = parseDateOnly(
    staffProfile.appointmentStartDate,
    `staffProfile.appointmentStartDate (staff ${staffProfile.id})`,
  );

  // Contract formula, unmodified: floor((days / 365.2425) * 100) / 100.
  const elapsedDays = (asOf - start) / MS_PER_DAY;
  const years = round4(Math.floor((elapsedDays / DAYS_PER_YEAR) * 100) / 100);

  if (meetsMinimum(years, required)) {
    return { gap: null, warnings: [] };
  }

  return {
    gap: gapFor(
      criterion,
      `${formatDecimal(years)} years in rank; ${formatDecimal(required)} required.`,
    ),
    warnings: [],
  };
}

function evaluateQualification(
  criterion: Criterion,
  staffProfile: StaffProfile,
): CriterionOutcome {
  const requiredAward = requireString(criterion);
  const requiredRank = resolveAwardRank(requiredAward);

  if (requiredRank === null) {
    // parsePolicyDocument() rejects this, so reaching it means the policy was
    // hand-built. Failing loudly beats inventing an eligibility outcome.
    throw new PolicyEvaluationInputError(
      `Criterion "${criterion.id}" requires "${requiredAward}", which has no configured rank. ` +
        `Use an award from docs/policy-format.md ("Qualification ranks").`,
    );
  }

  const warnings: Warning[] = [];
  let highestRank = 0;
  let highestAward = "none";
  let unresolvableAward: string | null = null;

  for (const qualification of staffProfile.qualifications) {
    // Unverified evidence is ignored: only a human may assert a qualification.
    if (!qualification.verified) continue;

    const rank = resolveAwardRank(qualification.award);

    if (rank === null) {
      // The contract: an unknown award warns and the criterion is not met. It is
      // not met even when a doctorate is also held, because an unranked award
      // could outrank the highest known one, making "highest" undecidable.
      if (unresolvableAward === null) unresolvableAward = qualification.award;

      warnings.push(
        warningFor(
          criterion,
          "QUALIFICATION_UNKNOWN",
          `Qualification award ${JSON.stringify(qualification.award)} has no configured rank; criterion cannot be met.`,
        ),
      );
      continue;
    }

    if (rank > highestRank) {
      highestRank = rank;
      highestAward = qualification.award.trim();
    }
  }

  if (unresolvableAward !== null) {
    return {
      gap: gapFor(
        criterion,
        `Qualification award ${JSON.stringify(unresolvableAward)} has no configured rank; criterion cannot be met.`,
      ),
      warnings,
    };
  }

  if (highestRank >= requiredRank) {
    return { gap: null, warnings };
  }

  return {
    gap: gapFor(
      criterion,
      `Highest verified qualification is ${highestAward} (rank ${highestRank}); ` +
        `${requiredAward.trim()} (rank ${requiredRank}) is required.`,
    ),
    warnings,
  };
}

function evaluatePublication(
  criterion: Criterion,
  asOf: number,
  staffProfile: StaffProfile,
): CriterionOutcome {
  const required = requireNumber(criterion);
  const warnings: Warning[] = [];
  let counted = 0;

  for (const publication of staffProfile.publications) {
    // Precedence mirrors the extraction contract's "highest first" style: report
    // the most fundamental reason a publication was ignored, once.
    if (!publication.verified) {
      warnings.push(
        warningFor(
          criterion,
          "PUBLICATION_NOT_VERIFIED",
          `Publication ${publication.id} was ignored because it has not been human-verified.`,
        ),
      );
      continue;
    }

    if (!publication.indexedVenue) {
      warnings.push(
        warningFor(
          criterion,
          "PUBLICATION_NOT_INDEXED",
          `Publication ${publication.id} was ignored because its venue is not indexed.`,
        ),
      );
      continue;
    }

    const publishedOn = parseDateOnly(
      publication.publishedOn,
      `staffProfile.publications.${publication.id}.publishedOn`,
    );

    if (publishedOn > asOf) continue;

    counted += 1;
  }

  if (meetsMinimum(counted, required)) {
    return { gap: null, warnings };
  }

  return {
    gap: gapFor(
      criterion,
      `${formatDecimal(counted)} of ${formatDecimal(required)} required indexed, verified publications found.`,
    ),
    warnings,
  };
}

function evaluateTeachingLoad(
  criterion: Criterion,
  asOf: number,
  staffProfile: StaffProfile,
): CriterionOutcome {
  const required = requireNumber(criterion);
  const window = teachingWindow(staffProfile, asOf);
  const units = round4(staffProfile.teachingLoad.faceToFaceUnits + staffProfile.teachingLoad.digitalUnits);
  const warnings = window.short ? [shortWindowWarning(criterion, window)] : [];

  const valueMet = meetsMinimum(units, required);

  if (!window.short && !window.stale && valueMet) {
    return { gap: null, warnings };
  }

  // Contract gap: docs/policy-format.md gives a message for a short window and
  // for insufficient units, but none for a window that ends before asOf. The
  // load-unit template is used there so the numbers stay honest; the stale
  // window is still reported as not met rather than silently passing.
  const message = window.short
    ? shortWindowMessage(window)
    : `${formatDecimal(units)} load units; ${formatDecimal(required)} required.`;

  return { gap: gapFor(criterion, message), warnings };
}

function evaluateHybridLoad(
  criterion: Criterion,
  asOf: number,
  staffProfile: StaffProfile,
): CriterionOutcome {
  const required = requireNumber(criterion);
  const { modeWeight, digitalWeight } = criterion;

  if (typeof modeWeight !== "number" || typeof digitalWeight !== "number") {
    throw new PolicyEvaluationInputError(
      `Criterion "${criterion.id}" is hybrid_load but is missing a numeric modeWeight or digitalWeight. ` +
        `Validate the policy with parsePolicyDocument() before evaluating it.`,
    );
  }

  const window = teachingWindow(staffProfile, asOf);
  const warnings = window.short ? [shortWindowWarning(criterion, window)] : [];

  const score = round4(
    modeWeight * staffProfile.teachingLoad.faceToFaceUnits +
      digitalWeight * staffProfile.teachingLoad.digitalUnits,
  );

  const valueMet = meetsMinimum(score, required);

  if (!window.short && !window.stale && valueMet) {
    return { gap: null, warnings };
  }

  // Same contract gap as teaching_load: no template exists for a stale window.
  const message = window.short
    ? shortWindowMessage(window)
    : `Hybrid load score ${formatDecimal(score)}; ${formatDecimal(required)} required.`;

  return { gap: gapFor(criterion, message), warnings };
}

function teachingWindow(staffProfile: StaffProfile, asOf: number): TeachingWindow {
  const start = parseDateOnly(staffProfile.teachingLoad.windowStart, "staffProfile.teachingLoad.windowStart");
  const end = parseDateOnly(staffProfile.teachingLoad.windowEnd, "staffProfile.teachingLoad.windowEnd");
  const days = (end - start) / MS_PER_DAY;

  return {
    days,
    short: days < MINIMUM_TEACHING_WINDOW_DAYS,
    stale: end < asOf,
  };
}

function shortWindowMessage(window: TeachingWindow): string {
  return `Teaching load window covers ${formatDecimal(window.days)} days; ${MINIMUM_TEACHING_WINDOW_DAYS} required.`;
}

function shortWindowWarning(criterion: Criterion, window: TeachingWindow): Warning {
  return warningFor(criterion, "TEACHING_WINDOW_TOO_SHORT", shortWindowMessage(window));
}

function gapFor(criterion: Criterion, message: string): Gap {
  return {
    criterionId: criterion.id,
    message,
    sourceRef: copySourceRef(criterion.sourceRef),
  };
}

function warningFor(criterion: Criterion, code: Warning["code"], message: string): Warning {
  return {
    criterionId: criterion.id,
    code,
    message,
    sourceRef: copySourceRef(criterion.sourceRef),
  };
}

/** Defensive copy: a caller mutating the policy must not reach into a result. */
function copySourceRef(sourceRef: SourceRef): SourceRef {
  return sourceRef.page === undefined
    ? { document: sourceRef.document, version: sourceRef.version, section: sourceRef.section }
    : {
        document: sourceRef.document,
        version: sourceRef.version,
        section: sourceRef.section,
        page: sourceRef.page,
      };
}

function requireNumber(criterion: Criterion): number {
  if (typeof criterion.requiredValue !== "number") {
    throw new PolicyEvaluationInputError(
      `Criterion "${criterion.id}" (${criterion.type}) needs a numeric requiredValue; ` +
        `received ${JSON.stringify(criterion.requiredValue)}. ` +
        `Validate the policy with parsePolicyDocument() before evaluating it.`,
    );
  }

  return criterion.requiredValue;
}

function requireString(criterion: Criterion): string {
  if (typeof criterion.requiredValue !== "string") {
    throw new PolicyEvaluationInputError(
      `Criterion "${criterion.id}" (${criterion.type}) needs a string requiredValue; ` +
        `received ${JSON.stringify(criterion.requiredValue)}. ` +
        `Validate the policy with parsePolicyDocument() before evaluating it.`,
    );
  }

  return criterion.requiredValue;
}
