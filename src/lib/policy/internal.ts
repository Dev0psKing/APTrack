/**
 * Deterministic primitives for the policy engine.
 *
 * Not part of the contracted surface: docs/policy-format.md fixes the evaluator
 * signature, the ordering rules and the message templates, and this module
 * supplies exactly those primitives and nothing else.
 *
 * Determinism rules enforced here (docs/policy-format.md, "Determinism"):
 * - dates are parsed as UTC date-only values, never through a locale or zone,
 * - no function reads the system clock,
 * - numbers are rounded to 4 decimal places before comparison,
 * - comparisons use an epsilon of 1e-9.
 */

import { PolicyEvaluationInputError } from "./errors";

export const MS_PER_DAY = 86_400_000;

/** Mean Gregorian year in days, the divisor fixed by the contract. */
export const DAYS_PER_YEAR = 365.2425;

/** Comparison tolerance fixed by the contract. */
export const EPSILON = 1e-9;

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parses a `YYYY-MM-DD` string to a UTC midnight timestamp.
 *
 * `Date.parse` is deliberately avoided: its handling of non-ISO strings is
 * implementation-defined, and any zone-aware path would make the engine depend
 * on the host. Impossible calendar dates are rejected rather than rolled over,
 * so `2026-02-31` cannot silently become 3 March.
 */
export function parseDateOnly(value: string, label: string): number {
  const match = DATE_ONLY.exec(value);

  if (match === null) {
    throw new PolicyEvaluationInputError(
      `${label} must be a UTC date-only string formatted YYYY-MM-DD; received ${JSON.stringify(value)}.`,
    );
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const timestamp = Date.UTC(year, month - 1, day);
  const check = new Date(timestamp);

  const isRealDate =
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day;

  if (!isRealDate) {
    throw new PolicyEvaluationInputError(
      `${label} is not a real calendar date: ${JSON.stringify(value)}.`,
    );
  }

  return timestamp;
}

/**
 * Reduces an injected `asOf` instant to the UTC midnight of its calendar day.
 *
 * The contract states that dates are UTC and date-only, and `asOf` is the only
 * value that arrives as a `Date`. Truncating keeps two calls made minutes apart
 * on the same day byte-identical, which the determinism rule requires.
 */
export function toUtcDateOnly(asOf: Date, label = "asOf"): number {
  if (!(asOf instanceof Date) || Number.isNaN(asOf.getTime())) {
    throw new PolicyEvaluationInputError(
      `${label} must be a valid Date; received ${Object.prototype.toString.call(asOf)}.`,
    );
  }

  return Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate());
}

/** Rounds to 4 decimal places. Applied before every comparison and output. */
export function round4(value: number): number {
  return Math.round((value + Number.EPSILON) * 10_000) / 10_000;
}

/** `actual >= required` with the contract's epsilon, so float noise cannot deny. */
export function meetsMinimum(actual: number, required: number): boolean {
  return actual >= required - EPSILON;
}

/**
 * Formats a number for a contract message template.
 *
 * docs/policy-format.md, "Message templates": `{actual}` uses up to 2 decimal
 * places with trailing zeros removed, so 3 renders as `3`, 3.5 as `3.5` and
 * 2.666… as `2.67`.
 */
export function formatDecimal(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  const normalised = Object.is(rounded, -0) ? 0 : rounded;

  return normalised.toFixed(2).replace(/\.?0+$/, "");
}

/**
 * Qualification ranks, fixed by docs/policy-format.md.
 *
 * This is the complete vocabulary. Adding an award is a contract change, not a
 * code change, so an award outside this table is reported as unrankable rather
 * than guessed at.
 */
export const AWARD_RANKS: Readonly<Record<string, number>> = {
  bsc: 1,
  beng: 1,
  btech: 1,
  ba: 1,
  msc: 2,
  meng: 2,
  ma: 2,
  mba: 2,
  mphil: 2,
  phd: 3,
  dsc: 3,
  dba: 3,
  edd: 3,
};

/**
 * Resolves an award to its configured rank, or `null` when unconfigured.
 * Awards are trimmed and compared case-insensitively, per the contract.
 */
export function resolveAwardRank(award: string): number | null {
  const key = award.trim().toLowerCase();

  return Object.hasOwn(AWARD_RANKS, key) ? AWARD_RANKS[key] : null;
}

/** Ascending code-unit comparison. Locale-aware ordering is forbidden. */
export function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
