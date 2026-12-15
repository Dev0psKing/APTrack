/**
 * View models consumed by the screens.
 *
 * These mirror the column and vocabularies fixed by the contracts, not an
 * invented schema:
 *
 * - roles, scopes and document limits: `docs/permissions-matrix.md`
 * - extraction field names, `validationStatus` and bbox: `docs/ai-extraction-contract.md`
 * - audit action names and chain columns: ADR-003
 * - application stages and statuses: `docs/permissions-matrix.md`
 *
 * The closed unions are copied rather than widened. When the Backend agent
 * lands the request-scoped readers, these become type-only imports from the
 * server modules; the unions must not gain a member here first.
 */

export type Role = "faculty" | "hod" | "central_admin";

export const ROLE_LABEL: Record<Role, string> = {
  faculty: "Faculty",
  hod: "Head of Department",
  central_admin: "Central Admin",
};

/** ADR-003 enumerated actions. The database rejects anything else. */
export type AuditAction =
  | "staff_record.created"
  | "staff_record.updated"
  | "document.uploaded"
  | "document.soft_deleted"
  | "extraction.verified"
  | "extraction.overridden"
  | "extraction.unreadable_confirmed"
  | "application.created"
  | "application.draft_updated"
  | "application.submitted"
  | "application.hod_reviewed"
  | "application.returned"
  | "application.approved"
  | "policy_version.activated"
  | "institution_config.updated"
  | "staff_programme.assigned"
  | "staff_programme.unassigned"
  | "programme_benchmark.created"
  | "programme.benchmark_repointed"
  | "staff_qualification.seed_verified";

export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
  "staff_record.created": "Staff record created",
  "staff_record.updated": "Staff record updated",
  "document.uploaded": "Document uploaded",
  "document.soft_deleted": "Document withdrawn",
  "extraction.verified": "Extraction verified",
  "extraction.overridden": "Extraction corrected",
  "extraction.unreadable_confirmed": "Unreadable confirmed",
  "application.created": "Application created",
  "application.draft_updated": "Draft updated",
  "application.submitted": "Application submitted",
  "application.hod_reviewed": "HoD review recorded",
  "application.returned": "Application returned",
  "application.approved": "Promotion approved",
  "policy_version.activated": "Policy version activated",
  "institution_config.updated": "Institution configuration updated",
  "staff_programme.assigned": "Staff assigned to programme",
  "staff_programme.unassigned": "Staff unassigned from programme",
  "programme_benchmark.created": "Programme benchmark created",
  "programme.benchmark_repointed": "Programme benchmark repointed",
  "staff_qualification.seed_verified": "Seed qualification verified",
};

export type Rank = "Lecturer" | "Senior Lecturer";

export interface Session {
  user: { id: string; name: string; email: string };
  role: Role;
  institution: { id: string; name: string };
  /** `null` for Central Admin, whose scope is the whole institution. */
  department: { id: string; name: string } | null;
}

/**
 * Scope line used wherever the reader needs reminding which rows they can see.
 * The string restates `docs/permissions-matrix.md`; it never grants access.
 */
export function describeScope(session: Session): string {
  if (session.role === "central_admin") return "Institution-wide scope";
  if (session.role === "hod") {
    return session.department
      ? `Department: ${session.department.name}`
      : "Department: unassigned";
  }
  return "Own records only";
}

// ---------------------------------------------------------------------------
// Staff registry
// ---------------------------------------------------------------------------

export interface StaffQualification {
  id: string;
  award: string;
  institution: string;
  year: number;
  verified: boolean;
}

export interface StaffMember {
  id: string;
  staffNumber: string;
  fullName: string;
  email: string;
  rank: Rank;
  departmentName: string;
  appointmentStartDate: string;
  status: "active" | "closed";
  qualifications: StaffQualification[];
  publicationCount: number;
  contact: {
    phone: string | null;
    office: string | null;
    bio: string | null;
  };
}

// ---------------------------------------------------------------------------
// Promotion applications
// ---------------------------------------------------------------------------

export type ApplicationStatus = "draft" | "submitted" | "approved" | "returned";
export type ApplicationStage = "draft" | "hod_review" | "central_review";
export type EvidenceStatus = "complete" | "outstanding" | "flagged";

export const APPLICATION_STATUS_LABEL: Record<ApplicationStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  returned: "Returned",
};

export const APPLICATION_STAGE_LABEL: Record<ApplicationStage, string> = {
  draft: "Not submitted",
  hod_review: "HoD review",
  central_review: "Central review",
};

export const EVIDENCE_STATUS_LABEL: Record<EvidenceStatus, string> = {
  complete: "Evidence complete",
  outstanding: "Evidence outstanding",
  flagged: "Needs review",
};

export interface ApplicationSummary {
  id: string;
  reference: string;
  staffId: string;
  staffName: string;
  departmentName: string;
  fromRank: Rank;
  toRank: Rank;
  policyVersion: string;
  status: ApplicationStatus;
  stage: ApplicationStage;
  submittedAt: string | null;
  decisionAt: string | null;
  decisionComment: string | null;
  evidenceStatus: EvidenceStatus;
  documentCount: number;
}

/**
 * The application timeline is derived from application rows, never from
 * `audit_events`: HoD and Faculty have no read grant on the audit table
 * (`docs/permissions-matrix.md`).
 */
export interface TimelineEntry {
  id: string;
  label: string;
  actorName: string;
  occurredAt: string;
  detail?: string;
}

// ---------------------------------------------------------------------------
// AI extraction (docs/ai-extraction-contract.md)
// ---------------------------------------------------------------------------

export type DocumentStatus =
  | "processing"
  | "verified"
  | "flagged"
  | "unreadable";

export type ValidationStatus =
  | "valid"
  | "low_confidence"
  | "unreadable"
  | "mismatch";

export type FieldValue = string | number | null;

export type FieldName =
  | "staff.full_name"
  | "staff.staff_id"
  | "staff.date_of_birth"
  | "appointment.rank"
  | "appointment.start_date"
  | "qualification.award"
  | "qualification.institution"
  | "qualification.year"
  | "certificate.issue_date"
  | "certificate.serial"
  | "publication.title"
  | "publication.venue"
  | "publication.year";

/** Normalised to the page: 0..1, origin top-left, 4 decimal places. */
export interface SourceBbox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ExtractedField {
  fieldName: FieldName;
  /** The model's value. Never mutated; a human decision is additive. */
  value: FieldValue;
  confidence: number;
  validationStatus: ValidationStatus;
  sourcePage: number;
  sourceBbox: SourceBbox;
  humanOverride?: FieldValue;
}

export interface ExtractionRecord {
  id: string;
  documentId: string;
  documentName: string;
  documentType: string;
  applicationId: string;
  applicationReference: string;
  staffName: string;
  model: string;
  promptVersion: string;
  extractedAt: string;
  status: DocumentStatus;
  verifiedAt: string | null;
  verifiedBy: string | null;
  fields: ExtractedField[];
}

export const DOCUMENT_STATUS_LABEL: Record<DocumentStatus, string> = {
  processing: "Processing",
  verified: "Verified",
  flagged: "Flagged",
  unreadable: "Unreadable",
};

export const VALIDATION_STATUS_LABEL: Record<ValidationStatus, string> = {
  valid: "Valid",
  low_confidence: "Low confidence",
  unreadable: "Unreadable",
  mismatch: "Mismatch",
};

// ---------------------------------------------------------------------------
// Tamper-evident audit log (ADR-003)
// ---------------------------------------------------------------------------

export interface AuditEventRow {
  seq: number;
  id: string;
  action: AuditAction;
  actorName: string;
  entityType: string;
  entityId: string;
  occurredAt: string;
  prevHash: string;
  /** `audit_chain_verification.stored_hash`. */
  storedHash: string;
  /** `audit_chain_verification.recomputed_hash`, computed by Postgres. */
  recomputedHash: string;
  hashOk: boolean;
  linkOk: boolean;
  seqOk: boolean;
  content: Record<string, unknown>;
}

export interface AuditChainSummary {
  valid: boolean;
  firstInvalidSeq: number | null;
  checked: number;
}

// ---------------------------------------------------------------------------
// Injected mutations
// ---------------------------------------------------------------------------

/**
 * Result of a mutation supplied by the Backend agent.
 *
 * Screens render `message` verbatim: a reason such as "a mismatch must be
 * corrected or rejected before the extraction can be verified" belongs to the
 * database function that enforces it, not to a second copy of the rule here.
 */
export interface MutationResult {
  ok: boolean;
  message: string;
}
