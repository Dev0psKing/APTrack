"use client";

import { useId } from "react";

import { Alert } from "@/components/ui/alert";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";

import { displaySourceDocument, formatMetricValue } from "./format";
import { SyntheticBadge } from "./SyntheticBadge";
import type {
  CountedStaffMember,
  ReadinessGap,
  VerificationStatus,
} from "./types";

const VERIFICATION_BADGE: Record<
  VerificationStatus,
  { label: string; variant: BadgeVariant }
> = {
  verified: { label: "Verified", variant: "success" },
  pending: { label: "Pending verification", variant: "warning" },
  unverified: { label: "Unverified", variant: "neutral" },
};

const UNKNOWN_VERIFICATION = {
  label: "Status unknown",
  variant: "neutral" as const,
};

function statusOf(member: CountedStaffMember): VerificationStatus | string | null {
  if (member.verification_status) return member.verification_status;
  if (member.verificationStatus) return member.verificationStatus;
  if (typeof member.verified === "boolean") {
    return member.verified ? "verified" : "unverified";
  }
  return null;
}

function VerificationBadge({
  status,
}: {
  status: VerificationStatus | string | null;
}) {
  const config =
    status && status in VERIFICATION_BADGE
      ? VERIFICATION_BADGE[status as VerificationStatus]
      : UNKNOWN_VERIFICATION;
  return <Badge variant={config.variant}>{config.label}</Badge>;
}

function safeDocumentUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value, "https://aptrack.invalid");
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return value;
    }
  } catch {
    return null;
  }
  return null;
}

function metricSuffix(gap: ReadinessGap): string {
  if (gap.unit !== undefined && gap.unit !== null) return gap.unit;
  return gap.metric === "phd_pct" || gap.metric === "sl_ratio" ? "%" : "";
}

export interface GapDrillDownProps {
  gap: ReadinessGap | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function GapDrillDown({ gap, open, onOpenChange }: GapDrillDownProps) {
  const id = useId();
  const staffHeadingId = `${id}-staff`;
  const sourceHeadingId = `${id}-source`;
  const staff = Array.isArray(gap?.staff_counted) ? gap.staff_counted : [];
  const sourceRef = gap?.source_ref ?? null;
  const documentUrl = safeDocumentUrl(gap?.source_document_url);
  const suffix = gap ? metricSuffix(gap) : "";

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Compliance gap"
      title={gap?.label?.trim() || "Gap details"}
      description={
        gap
          ? "Staff counted toward this metric, with the source reference behind the threshold."
          : undefined
      }
      footer={
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          Close
        </Button>
      }
    >
      {gap ? (
        <div className="flex flex-col gap-6">
          <Alert tone="danger" title="Compliance gap detected">
            {gap.message?.trim() ? (
              <p className="mb-2">{gap.message}</p>
            ) : null}
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex flex-col gap-0.5">
                <dt className="text-xs text-ink-muted">Current value</dt>
                <dd className="text-[13px] font-medium tabular-nums text-ink">
                  {formatMetricValue(gap.actual, suffix)}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="text-xs text-ink-muted">Required threshold</dt>
                <dd className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium tabular-nums text-ink">
                  <span>
                    {formatMetricValue(
                      gap.required,
                      suffix,
                      "Not configured",
                    )}
                  </span>
                  <SyntheticBadge />
                </dd>
              </div>
            </dl>
          </Alert>

          <section aria-labelledby={staffHeadingId} className="flex flex-col gap-2">
            <h3
              id={staffHeadingId}
              className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted"
            >
              Staff counted
            </h3>
            {staff.length === 0 ? (
              <p className="text-[13px] text-ink-muted">
                No staff list was supplied by the backend for this metric.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {staff.map((member: CountedStaffMember) => (
                  <li
                    key={member.id}
                    className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-line bg-surface-raised p-3"
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="break-words text-[13px] font-medium text-ink">
                        {member.full_name?.trim() ||
                          member.name?.trim() ||
                          "Unnamed staff member"}
                      </span>
                      {member.rank ? (
                        <span className="text-xs text-ink-muted">
                          {member.rank}
                        </span>
                      ) : null}
                    </span>
                    <VerificationBadge status={statusOf(member)} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby={sourceHeadingId} className="flex flex-col gap-2">
            <h3
              id={sourceHeadingId}
              className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted"
            >
              Source document
            </h3>
            {sourceRef ? (
              <dl className="grid grid-cols-1 gap-2 rounded-md border border-line bg-surface-raised p-3 text-[13px] sm:grid-cols-2">
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Document</dt>
                  <dd className="break-words font-medium text-ink">
                    {displaySourceDocument(sourceRef.document)}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Version</dt>
                  <dd className="text-ink">{sourceRef.version}</dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Section</dt>
                  <dd className="text-ink">{sourceRef.section}</dd>
                </div>
                {sourceRef.page ? (
                  <div className="flex flex-col gap-0.5">
                    <dt className="text-xs text-ink-muted">Page</dt>
                    <dd className="text-ink">{sourceRef.page}</dd>
                  </div>
                ) : null}
              </dl>
            ) : (
              <p className="text-[13px] text-ink-muted">
                No source reference was supplied for this threshold.
              </p>
            )}

            {documentUrl ? (
              <div className="flex flex-col gap-1">
                <a
                  href={documentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonClasses({
                    variant: "primary",
                    size: "sm",
                    className: "self-start",
                  })}
                >
                  View Original Document
                </a>
                <p className="text-xs text-ink-muted">Opens in a new tab.</p>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <Button variant="outline" size="sm" disabled className="self-start">
                  View Original Document
                </Button>
                <p className="text-xs text-ink-muted">
                  No document link was supplied by the backend for this source.
                </p>
              </div>
            )}
          </section>
        </div>
      ) : null}
    </Sheet>
  );
}
