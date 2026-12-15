import Link from "next/link";

import { PageHeader } from "@/components/features/page-header";
import { PromotionForm } from "@/components/features/promotion-form";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DEMO_POLICY_VERSION,
  DEMO_SESSION,
  DEMO_STAFF,
} from "@/lib/ui/demo-data";
import { describeScope } from "@/lib/ui/view-types";

export const metadata = { title: "New promotion application" };

export default function NewApplicationPage() {
  /*
   * TODO(backend): replace `DEMO_STAFF` with the request-scoped staff read and
   * `DEMO_POLICY_VERSION` with the version the evaluator will pin for this
   * institution (`policy_versions` where `activated_at` is the latest active
   * row). Both are reads; neither is a decision.
   */
  const staff = DEMO_STAFF;
  const policyVersion = DEMO_POLICY_VERSION;
  const scope = describeScope(DEMO_SESSION);

  return (
    <>
      <PageHeader
        eyebrow="Workflow"
        title="New promotion application"
        description="Open an application for an existing staff record, attach the evidence, and submit it for central review. Evidence can be added afterwards while the application is a draft."
        meta={
          <>
            <Badge variant="neutral">{scope}</Badge>
            <Badge variant="neutral">{DEMO_SESSION.institution.name}</Badge>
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

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <PromotionForm
          staff={staff}
          policyVersion={policyVersion}
        />

        <aside className="flex flex-col gap-4 lg:sticky lg:top-[4.5rem]">
          <Card>
            <CardHeader>
              <CardTitle>What happens on submit</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="flex flex-col gap-3 text-[13px] leading-relaxed text-ink-muted">
                <li className="flex gap-2.5">
                  <span className="mt-px shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-ink-muted">
                    01
                  </span>
                  <span>
                    The application row is created in{" "}
                    <span className="text-ink">draft</span>, scoped to your
                    institution.
                  </span>
                </li>
                <li className="flex gap-2.5">
                  <span className="mt-px shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-ink-muted">
                    02
                  </span>
                  <span>
                    Each document is stored in a private bucket at the path
                    <span className="ui-hash mt-1 block break-all text-[11px] text-ink">
                      {"{institution_id}/{application_id}/{document_id}.{ext}"}
                    </span>
                  </span>
                </li>
                <li className="flex gap-2.5">
                  <span className="mt-px shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-ink-muted">
                    03
                  </span>
                  <span>
                    Submission sets the status to{" "}
                    <span className="text-ink">submitted</span> at{" "}
                    <span className="text-ink">central review</span> and appends
                    the audit events.
                  </span>
                </li>
                <li className="flex gap-2.5">
                  <span className="mt-px shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-ink-muted">
                    04
                  </span>
                  <span>
                    Extractions are queued for a human decision. Nothing from a
                    model reaches this record without verification.
                  </span>
                </li>
              </ol>
            </CardContent>
          </Card>

          <Alert tone="locked" title="Eligibility is not decided here">
            This screen collects and checks inputs. Whether the application
            meets the {policyVersion} criteria is computed by the policy engine
            at review time, and the result is stored with the version that
            produced it.
          </Alert>
        </aside>
      </div>
    </>
  );
}
