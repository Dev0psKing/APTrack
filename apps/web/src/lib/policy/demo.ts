/**
 * SYNTHETIC DEMO POLICY - NOT REAL NUC CRITERIA.
 *
 * Verbatim copy of the worked policy in docs/policy-format.md, section
 * "SYNTHETIC DEMO POLICY - NOT REAL NUC CRITERIA". The document name, section
 * numbers, thresholds and page references are fictional. It exists to exercise
 * the engine and the demo, and must never be presented as NUC, UNIPORT, NOUN or
 * any real institution's criteria (invariant 5: synthetic data only).
 *
 * The document is the source of truth. If the two ever disagree, the document
 * wins and this constant is the defect. It lives here rather than under
 * `fixtures/**` because `fixtures/**` is owned by QA, and both the seed script
 * and the unit tests need a single copy.
 */

import type { PromotionPolicy } from "./types";

export const DEMO_POLICY_VERSION = "synthetic-demo-2026.1";

export const DEMO_POLICY: PromotionPolicy = {
  policyVersion: DEMO_POLICY_VERSION,
  effectiveDate: "2026-01-01",
  criteria: [
    {
      id: "years-in-rank",
      name: "Minimum years in current rank",
      description:
        "At least three years of continuous service as Lecturer, counted from the appointment start date to the evaluation date.",
      type: "years_in_rank",
      requiredValue: 3,
      weight: 0.2,
      sourceRef: {
        document: "SYNTHETIC DEMO Academic Staff Regulations",
        version: "2026.1-demo",
        section: "4.2.1",
        page: "17",
      },
    },
    {
      id: "doctorate",
      name: "Doctoral qualification",
      description:
        "A PhD or equivalent doctoral degree in a discipline relevant to the applicant's teaching area.",
      type: "qualification",
      requiredValue: "PhD",
      weight: 0.3,
      sourceRef: {
        document: "SYNTHETIC DEMO Academic Staff Regulations",
        version: "2026.1-demo",
        section: "4.2.2",
        page: "18",
      },
    },
    {
      id: "indexed-publications",
      name: "Indexed publications",
      description:
        "Three human-verified publications in indexed venues, published on or before the evaluation date.",
      type: "publication",
      requiredValue: 3,
      weight: 0.25,
      sourceRef: {
        document: "SYNTHETIC DEMO Academic Staff Regulations",
        version: "2026.1-demo",
        section: "4.3.1",
        page: "21",
      },
    },
    {
      id: "teaching-load",
      name: "Minimum teaching load",
      description:
        "At least eight load units of teaching across face-to-face and digital modes in the twelve months before the evaluation date.",
      type: "teaching_load",
      requiredValue: 8,
      weight: 0.15,
      sourceRef: {
        document: "SYNTHETIC DEMO Academic Staff Regulations",
        version: "2026.1-demo",
        section: "4.4.2",
        page: "24",
      },
    },
    {
      id: "hybrid-delivery",
      name: "Hybrid delivery contribution",
      description:
        "Weighted hybrid load score of at least 6.0, with face-to-face load weighted 0.6 and digital load weighted 0.4.",
      type: "hybrid_load",
      requiredValue: 6,
      weight: 0.1,
      modeWeight: 0.6,
      digitalWeight: 0.4,
      sourceRef: {
        document: "SYNTHETIC DEMO Academic Staff Regulations",
        version: "2026.1-demo",
        section: "4.4.4",
        page: "25",
      },
    },
  ],
};
