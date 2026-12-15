import { AuditLog } from "@/components/features/audit-log";
import { PageHeader } from "@/components/features/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  DEMO_AUDIT_EVENTS,
  DEMO_AUDIT_SUMMARY,
  DEMO_SESSION,
} from "@/lib/ui/demo-data";
import { describeScope } from "@/lib/ui/view-types";

export const metadata = { title: "Tamper-Evident Audit Log" };

export default function AuditLogPage() {
  const scope = describeScope(DEMO_SESSION);

  /*
   * Faculty and HoD hold no read grant on `audit_events`; they use the
   * application timeline instead. The request-scoped reader returns zero rows
   * for those roles, so this branch is a courtesy, not the control.
   */
  if (DEMO_SESSION.role !== "central_admin") {
    return (
      <>
        <PageHeader
          eyebrow="Compliance"
          title="Tamper-Evident Audit Log"
          description="The audit log is readable by Central Admin only."
          meta={<Badge variant="neutral">{scope}</Badge>}
        />
        <Alert tone="locked" title="This surface is restricted">
          Your role cannot read audit events. Open an application to see its
          activity, which is derived from the application record and is not the
          same table.
        </Alert>
      </>
    );
  }

  /*
   * TODO(backend): replace both reads with the request-scoped query of
   * `audit_events` for the caller's institution joined to
   * `audit_chain_verification`, ordered by `seq`. The summary comes from
   * `verify_audit_chain(institution_id)`; it is never derived in the browser.
   */
  const events = DEMO_AUDIT_EVENTS;
  const summary = DEMO_AUDIT_SUMMARY;

  return (
    <>
      <PageHeader
        eyebrow="Compliance"
        title="Tamper-Evident Audit Log"
        description="Every consequential action appends one event. Rows are insert-only, each event carries the hash of the one before it, and verification recomputes the chain in the database."
        meta={
          <>
            <Badge variant="neutral">{scope}</Badge>
            <Badge variant="neutral">{events.length} events</Badge>
            <Badge variant={summary.valid ? "success" : "danger"}>
              {summary.valid ? "Chain verified" : "Chain broken"}
            </Badge>
          </>
        }
      />

      <AuditLog events={events} summary={summary} />
    </>
  );
}
