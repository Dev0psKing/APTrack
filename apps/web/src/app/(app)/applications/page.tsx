import Link from "next/link";

import { ApplicationsList } from "@/components/features/applications-list";
import { PageHeader } from "@/components/features/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { DEMO_APPLICATIONS, DEMO_SESSION } from "@/lib/ui/demo-data";
import { describeScope } from "@/lib/ui/view-types";

export const metadata = { title: "Promotion Applications" };

export default function ApplicationsPage() {
  /*
   * TODO(backend): replace with the request-scoped read of
   * `promotion_applications` joined to `staff_records`, ordered by submission
   * date. The visible set is whatever RLS returns for the caller's role; this
   * page must not narrow it by department in application code.
   */
  const applications = DEMO_APPLICATIONS;
  const scope = describeScope(DEMO_SESSION);

  const awaitingDecision = applications.filter(
    (application) => application.status === "submitted",
  ).length;

  return (
    <>
      <PageHeader
        eyebrow="Workflow"
        title="Promotion Applications"
        description="Applications move from draft to HoD review, then central review, and end as approved or returned. The policy version an application was judged against is pinned at submission and never changes afterwards."
        meta={
          <>
            <Badge variant="neutral">{scope}</Badge>
            <Badge variant="neutral">
              {applications.length} applications
            </Badge>
            {awaitingDecision > 0 ? (
              <Badge variant="accent">{awaitingDecision} awaiting decision</Badge>
            ) : null}
          </>
        }
        actions={
          <Link href="/applications/new" className={buttonClasses({ variant: "primary" })}>
            New application
          </Link>
        }
      />

      <ApplicationsList applications={applications} scopeNote={scope} />
    </>
  );
}
