import Link from "next/link";
import { notFound } from "next/navigation";

import { DecisionPanel } from "@/components/features/decision-panel";
import { PageHeader } from "@/components/features/page-header";
import {
  ApplicationStatusBadge,
  DocumentStatusBadge,
  EvidenceBadge,
} from "@/components/features/status-badge";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DEMO_APPLICATIONS,
  DEMO_EXTRACTIONS,
  DEMO_SESSION,
  DEMO_STAFF,
  DEMO_TIMELINE,
} from "@/lib/ui/demo-data";
import {
  formatDate,
  formatDateTime,
  pluralise,
} from "@/lib/ui/format";
import {
  APPLICATION_STAGE_LABEL,
  type TimelineEntry,
} from "@/lib/ui/view-types";

type PageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: PageProps) {
  const { id } = await params;
  const application = DEMO_APPLICATIONS.find((row) => row.id === id);
  return {
    title: application
      ? `${application.reference} · ${application.staffName}`
      : "Application not found",
  };
}

/** Fields on a flagged extraction that still need a human decision. */
function unresolvedCount(
  fields: { validationStatus: string }[],
): number {
  return fields.filter(
    (field) =>
      field.validationStatus === "mismatch" ||
      field.validationStatus === "unreadable",
  ).length;
}

export default async function ApplicationDetailPage({ params }: PageProps) {
  const { id } = await params;

  /*
   * TODO(backend): replace with the request-scoped read of a single
   * `promotion_applications` row plus its documents and its derived timeline.
   * A row outside the caller's scope must return `null` here, which renders the
   * same not-found page as a bad id: existence is not leaked across tenants.
   */
  const application = DEMO_APPLICATIONS.find((row) => row.id === id);
  if (!application) notFound();

  const staffMember =
    DEMO_STAFF.find((member) => member.id === application.staffId) ?? null;
  const extractions = DEMO_EXTRACTIONS.filter(
    (record) => record.applicationId === application.id,
  );

  /*
   * The timeline is derived from application rows, never from `audit_events`:
   * Faculty and HoD have no read grant on the audit table. The fixture only
   * carries activity for the flagged application, so the card is omitted
   * rather than invented for the others.
   */
  const timeline: TimelineEntry[] =
    application.id === DEMO_APPLICATIONS[0]?.id ? DEMO_TIMELINE : [];

  const isCentralAdmin = DEMO_SESSION.role === "central_admin";
  const isOpen = application.status === "submitted";

  /*
   * Mirror only. `approve_promotion_application()` re-checks the caller's
   * institution, the application's status and whether any extraction is still
   * flagged; this text exists so the reader is not offered a button that is
   * certain to fail. It must not grow into a second copy of the rule.
   */
  const blockedReason = !isOpen
    ? null
    : application.evidenceStatus === "flagged"
      ? "The extraction for this application is still flagged: at least one field needs a human decision. The approval function will reject the request until the extraction is verified."
      : application.evidenceStatus === "outstanding"
        ? "Evidence is outstanding. A required document is missing or has not been verified, and the approval function will reject the request until it is supplied."
        : null;

  const blockedAction =
    application.evidenceStatus === "flagged" ? (
      <Link
        href="/extractions"
        className={buttonClasses({ variant: "secondary", size: "sm" })}
      >
        Open the extraction queue
      </Link>
    ) : null;

  return (
    <>
      <PageHeader
        eyebrow={
          <span className="ui-hash text-[11px] tracking-[0.08em]">
            {application.reference}
          </span>
        }
        title={application.staffName}
        description={`${application.fromRank} → ${application.toRank} · ${application.departmentName}`}
        meta={
          <>
            <ApplicationStatusBadge status={application.status} />
            <EvidenceBadge status={application.evidenceStatus} />
            <Badge variant="neutral">
              {APPLICATION_STAGE_LABEL[application.stage]}
            </Badge>
            <Badge variant="neutral">
              {application.documentCount}{" "}
              {pluralise(application.documentCount, "document")}
            </Badge>
          </>
        }
        actions={
          <Link
            href="/applications"
            className={buttonClasses({ variant: "outline" })}
          >
            Back to applications
          </Link>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Application record</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-x-6 gap-y-4 text-[13px] sm:grid-cols-2">
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Reference</dt>
                  <dd className="ui-hash text-ink">
                    {application.reference}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Staff number</dt>
                  <dd className="ui-hash text-ink">
                    {staffMember?.staffNumber ?? "Not recorded"}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Transition</dt>
                  <dd className="text-ink">
                    {application.fromRank} → {application.toRank}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Department</dt>
                  <dd className="text-ink">{application.departmentName}</dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">
                    Policy version judged
                  </dt>
                  <dd className="ui-hash text-ink">
                    {application.policyVersion}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Submitted</dt>
                  <dd className="text-ink">
                    {formatDateTime(application.submittedAt)}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Evidence documents</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {extractions.length === 0 ? (
                <p className="text-[13px] leading-relaxed text-ink-muted">
                  No extraction has been recorded for this application in the
                  fixture. {application.documentCount}{" "}
                  {pluralise(application.documentCount, "document")} are
                  attached to the record.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {extractions.map((record) => {
                    const pending = unresolvedCount(record.fields);
                    return (
                      <li
                        key={record.id}
                        className="flex flex-col gap-2 rounded-md border border-line bg-surface-raised p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="ui-hash truncate text-[12px] font-medium text-ink">
                            {record.documentName}
                          </span>
                          <DocumentStatusBadge status={record.status} />
                        </div>
                        <p className="text-xs leading-relaxed text-ink-muted">
                          {record.documentType.replaceAll("_", " ")} ·{" "}
                          {record.fields.length} fields extracted ·{" "}
                          {pending === 0
                            ? "no field needs an explicit decision"
                            : `${pending} ${pluralise(pending, "field")} ${pending === 1 ? "needs" : "need"} an explicit decision`}
                        </p>
                        <div>
                          <Link
                            href="/extractions"
                            className={buttonClasses({
                              variant: "outline",
                              size: "sm",
                            })}
                          >
                            Review extraction
                          </Link>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {extractions.length > 0 &&
              application.documentCount > extractions.length ? (
                <p className="text-xs leading-relaxed text-ink-muted">
                  {extractions.length} of {application.documentCount}{" "}
                  {pluralise(application.documentCount, "document")} shown. The
                  remaining documents are attached to the same application.
                </p>
              ) : null}
            </CardContent>
          </Card>

          {timeline.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Activity</CardTitle>
              </CardHeader>
              <CardContent>
                <ol className="flex flex-col">
                  {timeline.map((entry, index) => (
                    <li key={entry.id} className="flex gap-3">
                      <div className="flex flex-col items-center">
                        <span
                          aria-hidden="true"
                          className="mt-1 size-2 shrink-0 rounded-full border border-accent bg-accent/30"
                        />
                        {index < timeline.length - 1 ? (
                          <span
                            aria-hidden="true"
                            className="mt-1 w-px flex-1 bg-line"
                          />
                        ) : null}
                      </div>
                      <div className="flex flex-col gap-0.5 pb-4">
                        <span className="text-[13px] font-medium text-ink">
                          {entry.label}
                        </span>
                        <span className="text-xs text-ink-muted">
                          {entry.actorName} · {formatDateTime(entry.occurredAt)}
                        </span>
                        {entry.detail ? (
                          <span className="text-xs text-ink-muted">
                            {entry.detail}
                          </span>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ol>
                <p className="text-xs leading-relaxed text-ink-muted">
                  Activity is derived from the application record. The audit log
                  is a separate, insert-only table and is not readable from this
                  screen.
                </p>
              </CardContent>
            </Card>
          ) : null}
        </div>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-[4.5rem]">
          {isCentralAdmin && isOpen ? (
            <Card>
              <CardContent className="pt-4">
                <DecisionPanel
                  applicationId={application.id}
                  reference={application.reference}
                  canApprove={blockedReason === null}
                  blockedReason={blockedReason}
                  blockedAction={blockedAction}
                />
              </CardContent>
            </Card>
          ) : null}

          {!isOpen ? (
            <Card>
              <CardHeader>
                <CardTitle>Decision</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs text-ink-muted">Recorded</span>
                  <span className="text-[13px] text-ink">
                    {formatDateTime(application.decisionAt)}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs text-ink-muted">Comment</span>
                  <p className="text-[13px] leading-relaxed text-ink">
                    {application.decisionComment ?? "No comment recorded."}
                  </p>
                </div>
                <p className="text-xs leading-relaxed text-ink-muted">
                  The decision is terminal. The policy version shown above is
                  the one the application was judged against, not the version
                  active today.
                </p>
              </CardContent>
            </Card>
          ) : null}

          {!isCentralAdmin ? (
            <Alert tone="locked" title="Decision restricted">
              Only Central Admin can approve or return an application. Your role
              can read this record and its evidence status.
            </Alert>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Policy context</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              <p className="text-[13px] leading-relaxed text-ink-muted">
                Eligibility for this application was computed by the policy
                engine under{" "}
                <span className="ui-hash text-[12px] text-ink">
                  {application.policyVersion}
                </span>
                . The result is stored with the version that produced it; this
                screen displays the record and does not re-score it.
              </p>
              <p className="text-xs leading-relaxed text-ink-muted">
                Submitted {formatDate(application.submittedAt)} ·{" "}
                {application.departmentName}
              </p>
            </CardContent>
          </Card>
        </aside>
      </div>
    </>
  );
}
