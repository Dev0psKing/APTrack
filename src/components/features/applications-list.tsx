"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import {
  ApplicationStatusBadge,
  EvidenceBadge,
} from "@/components/features/status-badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
  ChevronRightIcon,
  ClipboardIcon,
  SearchIcon,
} from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate, pluralise } from "@/lib/ui/format";
import {
  APPLICATION_STAGE_LABEL,
  APPLICATION_STATUS_LABEL,
  type ApplicationSummary,
} from "@/lib/ui/view-types";

const STATUS_FILTERS = [
  "all",
  "draft",
  "submitted",
  "approved",
  "returned",
] as const;

type StatusFilter = (typeof STATUS_FILTERS)[number];

function filterLabel(value: StatusFilter): string {
  return value === "all" ? "All statuses" : APPLICATION_STATUS_LABEL[value];
}

/**
 * Promotion application queue.
 *
 * Filtering happens over rows the reader already received, so it can only
 * narrow a permitted set. Which application a role may see is decided by RLS
 * from `institution_id`, `department_id` and applicant id — never here.
 *
 * `returned` rows keep their reference: a resubmission reuses the same
 * application, it does not open a second one.
 */
export function ApplicationsList({
  applications,
  scopeNote,
}: {
  applications: ApplicationSummary[];
  scopeNote: string;
}) {
  const [status, setStatus] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return applications.filter((application) => {
      if (status !== "all" && application.status !== status) return false;
      if (!needle) return true;
      return [
        application.reference,
        application.staffName,
        application.departmentName,
        application.toRank,
      ]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [applications, status, query]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative w-full sm:w-64">
            <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-muted" />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search reference or applicant"
              aria-label="Search promotion applications"
              className="pl-9"
            />
          </div>
          <div className="w-full sm:w-44">
            <Select
              value={status}
              onChange={(event) =>
                setStatus(event.target.value as StatusFilter)
              }
              aria-label="Filter by application status"
            >
              {STATUS_FILTERS.map((value) => (
                <option key={value} value={value}>
                  {filterLabel(value)}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <p className="text-xs text-ink-muted" aria-live="polite">
          <span aria-hidden="true">
            {rows.length} of {applications.length}{" "}
            {pluralise(applications.length, "application")}
          </span>
          <span className="sr-only">
            {rows.length} of {applications.length}{" "}
            {pluralise(applications.length, "application")} shown. {scopeNote}.
          </span>
        </p>
      </div>

      <TableContainer>
        <Table className="min-w-[54rem]">
          <TableHead>
            <tr>
              <TableHeader>Reference</TableHeader>
              <TableHeader>Applicant</TableHeader>
              <TableHeader>Transition</TableHeader>
              <TableHeader>Evidence</TableHeader>
              <TableHeader>Status</TableHeader>
              <TableHeader>Submitted</TableHeader>
              <TableHeader>
                <span className="sr-only">Open application</span>
              </TableHeader>
            </tr>
          </TableHead>
          <TableBody>
            {rows.map((application) => {
              const href = {
                pathname: "/applications/[id]" as const,
                params: { id: application.id },
              };

              return (
                <TableRow key={application.id}>
                  <TableCell className="whitespace-nowrap">
                    <Link
                      href={href}
                      className="ui-hash text-[12px] font-medium text-ink underline-offset-2 hover:underline"
                    >
                      {application.reference}
                      <span className="sr-only">
                        , open application for {application.staffName}
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-col gap-0.5">
                      <span className="font-medium text-ink">
                        {application.staffName}
                      </span>
                      <span className="text-xs text-ink-muted">
                        {application.departmentName}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-ink-muted">
                    {application.fromRank} → {application.toRank}
                  </TableCell>
                  <TableCell>
                    <EvidenceBadge status={application.evidenceStatus} />
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-col items-start gap-1">
                      <ApplicationStatusBadge status={application.status} />
                      <span className="text-[11px] text-ink-muted">
                        {APPLICATION_STAGE_LABEL[application.stage]}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-ink-muted">
                    {formatDate(application.submittedAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Link
                      href={href}
                      aria-label={`Open application ${application.reference} for ${application.staffName}`}
                      className="inline-flex size-7 items-center justify-center rounded-md text-ink-muted transition-colors duration-150 hover:bg-ink/5 hover:text-ink"
                    >
                      <ChevronRightIcon className="size-4" />
                    </Link>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>

        {rows.length === 0 ? (
          <EmptyState
            icon={<ClipboardIcon className="size-5" />}
            title="No application matches these filters"
            description="Change the status filter or clear the search. A new application can be opened from this screen at any time."
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setStatus("all");
                  setQuery("");
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : null}
      </TableContainer>
    </div>
  );
}
