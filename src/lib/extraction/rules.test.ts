/**
 * Cross-field rule tests M1 to M4.
 * Contract: docs/ai-extraction-contract.md, "Cross-field rules".
 */

import { describe, expect, it } from "vitest";

import { findCrossFieldViolations, type CrossFieldContext } from "./rules";
import type { FieldName, FieldValue } from "./types";

const CONTEXT: CrossFieldContext = {
  staffId: "STF-001",
  appointmentStartDate: "2018-09-01",
  qualificationYear: 2018,
};

function fields(entries: [FieldName, FieldValue][]) {
  return entries.map(([fieldName, value]) => ({ fieldName, value }));
}

describe("M1: qualification.year against the staff record", () => {
  it("fires when the years differ", () => {
    const violations = findCrossFieldViolations(
      fields([["qualification.year", 2019]]),
      CONTEXT,
    );

    expect(violations).toEqual([
      {
        rule: "M1",
        fieldName: "qualification.year",
        message:
          "Extracted qualification year 2019 differs from the staff record year 2018.",
      },
    ]);
  });

  it("does not fire when the years agree", () => {
    expect(findCrossFieldViolations(fields([["qualification.year", 2018]]), CONTEXT)).toEqual([]);
  });

  it("does not fire when the record side is unknown", () => {
    const violations = findCrossFieldViolations(fields([["qualification.year", 2019]]), {
      ...CONTEXT,
      qualificationYear: null,
    });

    expect(violations).toEqual([]);
  });

  it("does not fire when the field is absent or null", () => {
    expect(findCrossFieldViolations([], CONTEXT)).toEqual([]);
    expect(findCrossFieldViolations(fields([["qualification.year", null]]), CONTEXT)).toEqual([]);
  });
});

describe("M2: certificate.issue_date year against qualification.year", () => {
  it("fires on the acceptance-slice conflict", () => {
    // The mismatch fixture: the certificate says 2019-11-14, the qualification
    // year is 2018.
    const violations = findCrossFieldViolations(
      fields([
        ["certificate.issue_date", "2019-11-14"],
        ["qualification.year", 2018],
      ]),
      CONTEXT,
    );

    expect(violations).toEqual([
      {
        rule: "M2",
        fieldName: "certificate.issue_date",
        message:
          "Certificate issue date year 2019 differs from the extracted qualification year 2018.",
      },
    ]);
  });

  it("reads the year from a written date", () => {
    const violations = findCrossFieldViolations(
      fields([
        ["certificate.issue_date", "14 November 2019"],
        ["qualification.year", 2018],
      ]),
      CONTEXT,
    );

    expect(violations.map((violation) => violation.rule)).toEqual(["M2"]);
  });

  it("does not fire when the issue date carries no four-digit year", () => {
    const violations = findCrossFieldViolations(
      fields([
        ["certificate.issue_date", "14/11/19"],
        ["qualification.year", 2018],
      ]),
      CONTEXT,
    );

    expect(violations).toEqual([]);
  });

  it("does not fire when either year is missing", () => {
    expect(
      findCrossFieldViolations(fields([["certificate.issue_date", "2019-11-14"]]), CONTEXT),
    ).toEqual([]);
    expect(
      findCrossFieldViolations(
        fields([
          ["certificate.issue_date", null],
          ["qualification.year", 2018],
        ]),
        CONTEXT,
      ),
    ).toEqual([]);
  });
});

describe("M3: appointment.start_date against the staff record", () => {
  it("fires when the dates differ by a single day", () => {
    const violations = findCrossFieldViolations(
      fields([["appointment.start_date", "2018-09-02"]]),
      CONTEXT,
    );

    expect(violations).toEqual([
      {
        rule: "M3",
        fieldName: "appointment.start_date",
        message:
          "Extracted appointment start 2018-09-02 differs from the staff record start 2018-09-01.",
      },
    ]);
  });

  it("does not fire when the dates agree", () => {
    expect(
      findCrossFieldViolations(fields([["appointment.start_date", "2018-09-01"]]), CONTEXT),
    ).toEqual([]);
  });

  it("ignores a time component on either side", () => {
    expect(
      findCrossFieldViolations(
        fields([["appointment.start_date", "2018-09-01T00:00:00.000Z"]]),
        { ...CONTEXT, appointmentStartDate: "2018-09-01T12:00:00.000Z" },
      ),
    ).toEqual([]);
  });

  it("does not fire when a date cannot be read", () => {
    expect(
      findCrossFieldViolations(fields([["appointment.start_date", "September 2018"]]), CONTEXT),
    ).toEqual([]);
  });
});

describe("M4: staff.staff_id against the staff record", () => {
  it("fires when the identifiers differ", () => {
    const violations = findCrossFieldViolations(fields([["staff.staff_id", "STF-002"]]), CONTEXT);

    expect(violations.map((violation) => violation.rule)).toEqual(["M4"]);
  });

  it("does not fire when only case and spacing differ", () => {
    expect(
      findCrossFieldViolations(fields([["staff.staff_id", "  stf-001 "]]), CONTEXT),
    ).toEqual([]);
  });
});

describe("ordering", () => {
  it("returns violations in fixed M1 to M4 order", () => {
    const violations = findCrossFieldViolations(
      fields([
        ["staff.staff_id", "OTHER"],
        ["appointment.start_date", "2020-01-01"],
        ["certificate.issue_date", "2020-01-01"],
        ["qualification.year", 2019],
      ]),
      CONTEXT,
    );

    expect(violations.map((violation) => violation.rule)).toEqual(["M1", "M2", "M3", "M4"]);
    expect(violations.map((violation) => violation.fieldName)).toEqual([
      "qualification.year",
      "certificate.issue_date",
      "appointment.start_date",
      "staff.staff_id",
    ]);
  });
});
