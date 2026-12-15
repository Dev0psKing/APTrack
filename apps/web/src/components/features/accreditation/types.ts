import type { Role } from "@/lib/ui/view-types";

/**
 * Accreditation dashboard view types.
 *
 * `ProgrammeReadiness` mirrors the payload validated by
 * `getProgrammeReadiness()` in `src/server/accreditation.ts`: the readiness RPC
 * emits `programme_code`, `phd_pct_*`, `sl_ratio_*` and `gaps` keyed by `type`
 * (`STAFFING.EMPTY`, `PHD.RATIO`, `SL.RATIO`). Every threshold and actual value
 * comes from that response; nothing here may hardcode a benchmark.
 *
 * Additive optional fields are accepted so the UI can use richer backend data
 * (student-staff ratio, counted staff, signed source document URL) as soon as
 * it is supplied, without inventing values when it is absent.
 */

export type MetricValue = number | string | null | undefined;

export type VerificationStatus = "verified" | "pending" | "unverified";

export interface CountedStaffMember {
  id: string;
  full_name?: string;
  name?: string;
  rank?: string | null;
  verification_status?: VerificationStatus | string | null;
  verificationStatus?: VerificationStatus | string | null;
  /** Alternative boolean flag accepted when a backend supplies structured rows. */
  verified?: boolean;
}

/**
 * Source reference shape from `docs/policy-format.md` (`SourceRef`).
 * The readiness RPC currently returns `{ document, version, section }`.
 */
export interface ReadinessSourceRef {
  document: string;
  version: string;
  section: string;
  page?: string;
}

/**
 * Raw gap object returned by `getProgrammeReadiness()`.
 *
 * The current RPC emits `{ type, message, sourceRef }`. The remaining fields
 * are optional additive detail that the UI renders when a backend supplies it.
 */
export interface ProgrammeReadinessGap {
  type?: string;
  message?: string;
  sourceRef?: ReadinessSourceRef;
  source_ref?: ReadinessSourceRef;
  id?: string;
  metric?: string;
  label?: string;
  actual?: MetricValue;
  required?: MetricValue;
  unit?: string | null;
  staff_counted?: CountedStaffMember[] | null;
  staffCounted?: CountedStaffMember[] | null;
  source_document_url?: string | null;
  sourceDocumentUrl?: string | null;
}

/**
 * Raw programme readiness row. Field types are structurally compatible with
 * the backend `ProgrammeReadiness` type.
 */
export interface ProgrammeReadiness {
  programme_code?: string;
  programme_id?: string;
  programme_name?: string;
  department_name?: string | null;
  staff_count?: number | null;
  phd_pct_actual?: MetricValue;
  phd_pct_required?: MetricValue;
  sl_ratio_actual?: MetricValue;
  sl_ratio_required?: MetricValue;
  /** Legacy aliases kept for additive compatibility. */
  phd_pct?: MetricValue;
  sl_ratio?: MetricValue;
  student_staff_ratio?: MetricValue;
  gaps?: ProgrammeReadinessGap[] | null;
}

/**
 * Normalised gap consumed by the card and the slide-over. Its shape is
 * independent of the RPC's gap code so both the current `PHD.RATIO`/`SL.RATIO`
 * payload and richer gap objects render through one path.
 */
export interface ReadinessGap {
  id: string;
  metric: string;
  label: string;
  message?: string;
  actual?: MetricValue;
  required?: MetricValue;
  unit?: string | null;
  staff_counted?: CountedStaffMember[] | null;
  source_ref: ReadinessSourceRef | null;
  source_document_url?: string | null;
}

export interface ProgrammeCardProps {
  programme?: ProgrammeReadiness | null;
  role: Role;
  /** Actionable message supplied by the backend. Rendered verbatim. */
  error?: string | null;
  className?: string;
  onRetry?: () => void;
  onAssignStaff?: () => void;
  assignStaffHref?: string;
  onContactAdministrator?: () => void;
  contactAdministratorHref?: string;
  roadmapHref?: string;
}
