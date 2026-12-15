"use client";

import Link from "next/link";

import { PageHeader } from "@/components/features/page-header";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClasses } from "@/components/ui/button";

/**
 * Route-level error boundary.
 *
 * The copy states what happened, what it means for the work in progress, and
 * what to do next. `error.message` is deliberately not rendered: it is a server
 * string that may name internal identifiers, and a reader cannot act on it. The
 * digest is the reference an administrator can trace in the deployment logs.
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <>
      <PageHeader
        eyebrow="Something went wrong"
        title="This screen could not be loaded"
        description="Your data is unchanged. The request failed before the page was assembled, so nothing was submitted and no audit event was written."
      />

      <Alert
        tone="danger"
        title="The request failed before the page could render"
      >
        <p>
          Retrying re-runs the same request. If the failure repeats, give the
          reference below to your administrator along with roughly what time
          this happened.
        </p>
        {error.digest ? (
          <p className="mt-2">
            Reference:{" "}
            <span className="ui-hash text-[12px] text-ink">{error.digest}</span>
          </p>
        ) : (
          <p className="mt-2">
            No reference was issued. The failure happened before the server
            logged a digest.
          </p>
        )}
      </Alert>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={reset}>
          Try again
        </Button>
        <Link href="/staff" className={buttonClasses({ variant: "outline" })}>
          Go to the Staff Registry
        </Link>
      </div>

      <p className="max-w-2xl text-xs leading-relaxed text-ink-muted">
        Nothing on this screen can be recovered by reloading a draft: form
        values live in the page that failed. If you were part-way through an
        application, reopen it from the applications list and check whether the
        last step was recorded.
      </p>
    </>
  );
}
