import { Badge, type BadgeVariant } from "@/components/ui/badge";
import {
  APPLICATION_STATUS_LABEL,
  DOCUMENT_STATUS_LABEL,
  EVIDENCE_STATUS_LABEL,
  VALIDATION_STATUS_LABEL,
  type ApplicationStatus,
  type DocumentStatus,
  type EvidenceStatus,
  type ValidationStatus,
} from "@/lib/ui/view-types";

/**
 * Status vocabularies in one place.
 *
 * Colour is never the only carrier: each badge has a text label, and the
 * variant only reinforces it. The mappings mirror the contract enums, so a new
 * status cannot be rendered without a label.
 */

const APPLICATION_VARIANT: Record<ApplicationStatus, BadgeVariant> = {
  draft: "neutral",
  submitted: "accent",
  approved: "success",
  returned: "warning",
};

const EVIDENCE_VARIANT: Record<EvidenceStatus, BadgeVariant> = {
  complete: "success",
  outstanding: "warning",
  flagged: "danger",
};

const DOCUMENT_VARIANT: Record<DocumentStatus, BadgeVariant> = {
  processing: "neutral",
  verified: "success",
  flagged: "danger",
  unreadable: "warning",
};

const VALIDATION_VARIANT: Record<ValidationStatus, BadgeVariant> = {
  valid: "success",
  low_confidence: "warning",
  mismatch: "danger",
  unreadable: "neutral",
};

export function ApplicationStatusBadge({ status }: { status: ApplicationStatus }) {
  return (
    <Badge variant={APPLICATION_VARIANT[status]}>
      {APPLICATION_STATUS_LABEL[status]}
    </Badge>
  );
}

export function EvidenceBadge({ status }: { status: EvidenceStatus }) {
  return <Badge variant={EVIDENCE_VARIANT[status]}>{EVIDENCE_STATUS_LABEL[status]}</Badge>;
}

export function DocumentStatusBadge({ status }: { status: DocumentStatus }) {
  return <Badge variant={DOCUMENT_VARIANT[status]}>{DOCUMENT_STATUS_LABEL[status]}</Badge>;
}

export function ValidationBadge({ status }: { status: ValidationStatus }) {
  return (
    <Badge variant={VALIDATION_VARIANT[status]}>
      {VALIDATION_STATUS_LABEL[status]}
    </Badge>
  );
}
