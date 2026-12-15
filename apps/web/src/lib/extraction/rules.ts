/**
 * Cross-field rules M1 to M4.
 *
 * Contract: docs/ai-extraction-contract.md, "Cross-field rules". Applied
 * server-side after extraction, against the current staff record. A violation
 * marks the offending field `mismatch`, which the human then resolves.
 *
 * The rules compare, they never correct. A value that fails a rule keeps the
 * model's original `value`, so the audit trail can show what the model claimed
 * and what the human decided.
 */

import type { ExtractedField, FieldName, FieldValue, ModelField } from "./types";

export type CrossFieldRuleId = "M1" | "M2" | "M3" | "M4";

/**
 * The staff-record side of the comparison.
 *
 * Which qualification row a document refers to is decided by the worker before
 * the rules run, so the value arrives resolved. A `null` means "not known", and
 * a rule whose record side is unknown cannot fire: it would be a guess, not a
 * comparison.
 */
export interface CrossFieldContext {
  staffId: string | null;
  appointmentStartDate: string | null;
  qualificationYear: number | null;
}

export interface CrossFieldViolation {
  rule: CrossFieldRuleId;
  fieldName: FieldName;
  message: string;
}

/** Any field collection that exposes a name and a value. */
export type FieldLookup = readonly (Pick<ExtractedField, "fieldName" | "value"> | Pick<ModelField, "fieldName" | "value">)[];

const DATE_ONLY_PREFIX = /^(\d{4}-\d{2}-\d{2})/;
const FIRST_YEAR = /(\d{4})/;

/**
 * Extracts the first four-digit year in a date string.
 *
 * The model returns dates, not timestamps, and the contract does not fix a
 * format, so the year is read from the text rather than from a parsed instant.
 * A string without a four-digit year cannot be compared and yields `null`.
 */
function extractYear(value: string): number | null {
  const match = FIRST_YEAR.exec(value);

  return match === null ? null : Number(match[1]);
}

/** Reads a `YYYY-MM-DD` prefix, ignoring a time component if one is present. */
function extractDateOnly(value: string): string | null {
  const match = DATE_ONLY_PREFIX.exec(value.trim());

  return match === null ? null : match[1] ?? null;
}

function indexByFieldName(fields: FieldLookup): Map<FieldName, FieldValue> {
  const index = new Map<FieldName, FieldValue>();

  for (const field of fields) {
    // The schema rejects duplicate names; last one wins here rather than
    // throwing, so the rules stay total on stored data.
    index.set(field.fieldName, field.value);
  }

  return index;
}

/**
 * Returns every cross-field violation, in fixed M1 to M4 order.
 *
 * Deterministic: the same fields and context always produce the same list,
 * because the rules run in contract order and each rule is independent.
 */
export function findCrossFieldViolations(
  fields: FieldLookup,
  context: CrossFieldContext,
): CrossFieldViolation[] {
  const values = indexByFieldName(fields);
  const violations: CrossFieldViolation[] = [];

  const extractedQualificationYear = values.get("qualification.year");

  // M1: qualification.year against the staff record's qualification year.
  if (
    typeof extractedQualificationYear === "number" &&
    context.qualificationYear !== null &&
    extractedQualificationYear !== context.qualificationYear
  ) {
    violations.push({
      rule: "M1",
      fieldName: "qualification.year",
      message:
        `Extracted qualification year ${extractedQualificationYear} differs from the ` +
        `staff record year ${context.qualificationYear}.`,
    });
  }

  // M2: certificate.issue_date year against qualification.year, both extracted.
  const issueDate = values.get("certificate.issue_date");
  if (typeof issueDate === "string" && typeof extractedQualificationYear === "number") {
    const issueYear = extractYear(issueDate);

    if (issueYear !== null && issueYear !== extractedQualificationYear) {
      violations.push({
        rule: "M2",
        fieldName: "certificate.issue_date",
        message:
          `Certificate issue date year ${issueYear} differs from the extracted ` +
          `qualification year ${extractedQualificationYear}.`,
      });
    }
  }

  // M3: appointment.start_date against the staff record's appointment start.
  const startDate = values.get("appointment.start_date");
  if (typeof startDate === "string" && context.appointmentStartDate !== null) {
    const extractedDate = extractDateOnly(startDate);
    const recordedDate = extractDateOnly(context.appointmentStartDate);

    if (extractedDate !== null && recordedDate !== null && extractedDate !== recordedDate) {
      violations.push({
        rule: "M3",
        fieldName: "appointment.start_date",
        message:
          `Extracted appointment start ${extractedDate} differs from the ` +
          `staff record start ${recordedDate}.`,
      });
    }
  }

  // M4: staff.staff_id against the staff record, trimmed and upper-cased.
  const staffId = values.get("staff.staff_id");
  if (typeof staffId === "string" && context.staffId !== null) {
    const extracted = staffId.trim().toUpperCase();
    const recorded = context.staffId.trim().toUpperCase();

    if (extracted !== recorded) {
      violations.push({
        rule: "M4",
        fieldName: "staff.staff_id",
        message: `Extracted staff id "${extracted}" does not match the staff record "${recorded}".`,
      });
    }
  }

  return violations;
}
