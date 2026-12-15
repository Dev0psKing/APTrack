/**
 * Errors raised by the policy engine.
 *
 * Every message names what went wrong and what the caller should do next. None
 * of these errors is a user-facing eligibility outcome: an ineligible applicant
 * receives `EligibilityResult`, never an exception. These are programming or
 * data-integrity faults and must surface in logs, not as "please try again".
 */

import type { ZodError } from "zod";

/**
 * Thrown when the evaluator is asked to judge an application against a policy
 * version other than the one the application was pinned to.
 *
 * docs/policy-format.md, "Errors": the caller must load the version referenced
 * by `promotion_applications.policy_version_id` and evaluate with that version.
 * Guessing would silently re-judge a case under a newer policy.
 */
export class PolicyVersionMismatchError extends Error {
  readonly applicationPolicyVersion: string;
  readonly evaluatorPolicyVersion: string;

  constructor(applicationPolicyVersion: string, evaluatorPolicyVersion: string) {
    super(
      `Application was judged against policy version "${applicationPolicyVersion}" ` +
        `but the evaluator was given "${evaluatorPolicyVersion}". ` +
        `Load the policy_versions row referenced by the application's policy_version_id ` +
        `and evaluate against that version.`,
    );
    this.name = "PolicyVersionMismatchError";
    this.applicationPolicyVersion = applicationPolicyVersion;
    this.evaluatorPolicyVersion = evaluatorPolicyVersion;
  }
}

/**
 * Thrown when a policy document fails validation on load.
 *
 * A policy that does not match the schema is a configuration fault. It is never
 * coerced into something evaluable, because a coerced policy would produce an
 * eligibility decision nobody authored.
 */
export class PolicyValidationError extends Error {
  readonly issues: { path: string; message: string }[];

  constructor(error: ZodError) {
    const issues = error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));

    const summary = issues
      .slice(0, 10)
      .map((issue) => (issue.path === "" ? issue.message : `${issue.path}: ${issue.message}`))
      .join("; ");

    const overflow = issues.length > 10 ? ` (+${issues.length - 10} more)` : "";

    super(
      `Policy document is invalid and cannot be evaluated: ${summary}${overflow}. ` +
        `Correct the policy JSON, then store it as a new policy_versions row; ` +
        `an existing version is immutable.`,
    );
    this.name = "PolicyValidationError";
    this.issues = issues;
  }
}

/**
 * Thrown when the evaluator receives input that the boundary validation should
 * already have rejected, such as a malformed date or a criterion whose
 * `requiredValue` kind contradicts its `type`.
 *
 * This is never a reason to deny an applicant. It is a defect in the caller or
 * in the stored policy, and it must be fixed rather than reported as a gap.
 */
export class PolicyEvaluationInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyEvaluationInputError";
  }
}
