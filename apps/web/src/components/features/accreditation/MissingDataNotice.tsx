import Link from "next/link";

import { Alert } from "@/components/ui/alert";

export const MISSING_STUDENT_STAFF_RATIO_MESSAGE =
  "Student-staff ratio: Data not available (enrolment module deferred to M3)";

export function MissingDataNotice({
  message = MISSING_STUDENT_STAFF_RATIO_MESSAGE,
  roadmapHref = "/roadmap",
  showRoadmapLink = true,
}: {
  message?: string;
  roadmapHref?: string;
  showRoadmapLink?: boolean;
}) {
  return (
    <Alert tone="info">
      <p>{message}</p>
      {showRoadmapLink ? (
        <p>
          <Link
            href={roadmapHref}
            className="font-medium text-accent underline underline-offset-2 hover:no-underline"
          >
            View roadmap
          </Link>
        </p>
      ) : null}
    </Alert>
  );
}
