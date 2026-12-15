/**
 * Contract types for the promotion policy engine.
 *
 * Source of truth: docs/policy-format.md, sections "TypeScript types" and
 * "Input types". These declarations are copied from the contract rather than
 * inferred, so that a drift between document and code fails the compiler.
 *
 * The engine is deterministic and versioned (invariant 2). No type here may
 * carry model output: eligibility is never influenced by advisory extraction.
 */

export type CriterionType =
  | "years_in_rank"
  | "qualification"
  | "publication"
  | "teaching_load"
  | "hybrid_load";

export interface SourceRef {
  document: string;
  version: string;
  section: string;
  page?: string;
}

export interface Criterion {
  id: string;
  name: string;
  description: string;
  type: CriterionType;
  requiredValue: number | string;
  weight?: number;
  modeWeight?: number;
  digitalWeight?: number;
  sourceRef: SourceRef;
}

export interface PromotionPolicy {
  policyVersion: string;
  effectiveDate: string;
  criteria: Criterion[];
}

export interface Gap {
  criterionId: string;
  message: string;
  sourceRef: SourceRef;
}

export type WarningCode =
  | "PUBLICATION_NOT_INDEXED"
  | "PUBLICATION_NOT_VERIFIED"
  | "QUALIFICATION_UNKNOWN"
  | "TEACHING_WINDOW_TOO_SHORT";

export interface Warning {
  criterionId: string;
  code: WarningCode;
  message: string;
  sourceRef: SourceRef;
}

export interface EligibilityResult {
  eligible: boolean;
  gaps: Gap[];
  warnings: Warning[];
}

export type Rank = "Lecturer" | "Senior Lecturer";

export interface Qualification {
  id: string;
  award: string;
  institution: string;
  year: number;
  verified: boolean;
}

export interface Publication {
  id: string;
  title: string;
  venue: string;
  indexedVenue: boolean;
  verified: boolean;
  publishedOn: string;
}

export interface TeachingLoad {
  windowStart: string;
  windowEnd: string;
  faceToFaceUnits: number;
  digitalUnits: number;
}

export interface StaffProfile {
  id: string;
  institutionId: string;
  departmentId: string;
  rank: Rank;
  appointmentStartDate: string;
  qualifications: Qualification[];
  publications: Publication[];
  teachingLoad: TeachingLoad;
}

export interface PromotionApplication {
  id: string;
  institutionId: string;
  staffId: string;
  fromRank: Rank;
  toRank: Rank;
  policyVersion: string;
  submittedAt: string | null;
}
