import { ExtractionQueue } from "@/components/features/extraction-queue";
import { PageHeader } from "@/components/features/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  DEMO_EXTRACTIONS,
  DEMO_SESSION,
} from "@/lib/ui/demo-data";
import { describeScope } from "@/lib/ui/view-types";

export const metadata = { title: "AI Extraction Queue" };

export default function ExtractionsPage() {
  const scope = describeScope(DEMO_SESSION);

  /*
   * A guarded render, not a working permission. Faculty and HoD have no read
   * grant on `document_extractions`, so the request-scoped reader returns zero
   * rows for them and this branch is what the reader sees. The guard must never
   * become the only check.
   */
  if (DEMO_SESSION.role !== "central_admin") {
    return (
      <>
        <PageHeader
          eyebrow="Document intelligence"
          title="AI Extraction Queue"
          description="Extraction results are visible to Central Admin only."
          meta={<Badge variant="neutral">{scope}</Badge>}
        />
        <Alert tone="locked" title="This surface is restricted">
          Your role cannot read extraction rows. The queue is available to
          Central Admin, who verify the model output before it reaches a staff
          record. Your own documents still appear on the application they belong
          to.
        </Alert>
      </>
    );
  }

  /*
   * TODO(backend): replace with the request-scoped read of
   * `document_extractions` joined to `documents` and `promotion_applications`,
   * ordered by status (flagged first) then extraction time. RLS restricts the
   * set to the caller's institution; rows for other tenants must not be
   * fetched and filtered here.
   */
  const extractions = DEMO_EXTRACTIONS;

  return (
    <>
      <PageHeader
        eyebrow="Document intelligence"
        title="AI Extraction Queue"
        description="Every extracted field carries a confidence and the page location it came from. A human decision is required before any value reaches the staff record."
        meta={
          <>
            <Badge variant="neutral">{scope}</Badge>
            <Badge variant="neutral">{DEMO_SESSION.institution.name}</Badge>
          </>
        }
      />

      <Alert tone="info" title="Model output is advisory everywhere">
        An extraction stores the model name, the prompt version, a confidence
        between 0 and 1 and a normalised source box for each field. Verifying it
        records who decided and when, keeps the model&apos;s original value
        beside the human override, and appends one audit event containing every
        reason.
      </Alert>

      <ExtractionQueue extractions={extractions} />
    </>
  );
}
