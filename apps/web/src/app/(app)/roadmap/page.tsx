import { PageHeader } from "@/components/features/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const metadata = { title: "Roadmap" };

export default function RoadmapPage() {
  return (
    <>
      <PageHeader
        eyebrow="Product roadmap"
        title="Roadmap"
        description="What the MVP demonstrates now, and which data sources are deliberately deferred."
        meta={<Badge variant="neutral">Synthetic demo data</Badge>}
      />

      <Alert tone="info" title="Student-staff ratio is not available in this MVP">
        <p>
          Enrolment data is deferred to M3. Until the enrolment module lands,
          the accreditation dashboard shows a missing-data notice instead of
          estimating a student-staff ratio.
        </p>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle>Deferred to later milestones</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="flex list-disc flex-col gap-2 pl-5 text-[13px] leading-relaxed text-ink-muted">
            <li>
              Enrolment module and student-staff ratio calculation (M3).
            </li>
            <li>Live accreditation reporting beyond the synthetic demo policies.</li>
            <li>
              Server-side PDF generation and email notifications.
            </li>
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
