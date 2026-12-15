import { PageHeader } from "@/components/features/page-header";
import { StaffRegistry } from "@/components/features/staff-registry";
import { Badge } from "@/components/ui/badge";
import {
  DEMO_APPLICATIONS,
  DEMO_SESSION,
  DEMO_STAFF,
} from "@/lib/ui/demo-data";
import { describeScope } from "@/lib/ui/view-types";

export const metadata = { title: "Staff Registry" };

export default function StaffRegistryPage() {
  /*
   * TODO(backend): replace with the request-scoped read of `staff_records`
   * joined to `staff_qualifications`. The department filter is applied by RLS,
   * not here; this component only narrows within permitted rows.
   */
  const staff = DEMO_STAFF;
  const applications = DEMO_APPLICATIONS;
  const scope = describeScope(DEMO_SESSION);

  return (
    <>
      <PageHeader
        eyebrow="Registry"
        title="Staff Registry"
        description="Every record in your scope, with qualifications and appointment history. A record is closed with an end date, never deleted."
        meta={
          <>
            <Badge variant="neutral">{scope}</Badge>
            <Badge variant="neutral">{staff.length} records</Badge>
          </>
        }
      />
      <StaffRegistry
        staff={staff}
        applications={applications}
        scopeNote={scope}
      />
    </>
  );
}
