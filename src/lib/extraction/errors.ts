/**
 * Errors raised before the extraction pipeline reaches the database.
 *
 * A model response that does not match the contract is rejected, never coerced.
 * It is not a user-facing failure: the worker retries once, then records the
 * extraction as `unreadable`, which is an honest outcome rather than an error
 * to hide.
 */

import type { ZodError } from "zod";

/**
 * Thrown when model output, stored field JSON or a verification request does not
 * match docs/ai-extraction-contract.md.
 *
 * The message lists the failing paths so the worker log names the exact field
 * that broke the contract, and a developer can reproduce it from the fixture.
 */
export class ExtractionValidationError extends Error {
  readonly issues: { path: string; message: string }[];

  constructor(subject: string, error: ZodError) {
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
      `${subject} does not match the extraction contract: ${summary}${overflow}. ` +
        `Compare the payload with docs/ai-extraction-contract.md; ` +
        `if the model shape is wrong, fix the prompt and bump the prompt version.`,
    );
    this.name = "ExtractionValidationError";
    this.issues = issues;
  }
}
