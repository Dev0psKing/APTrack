"use client";

import { useCallback, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ChevronRightIcon, SearchIcon, UsersIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { ApplicationStatusBadge } from "@/components/features/status-badge";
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
import type { ApplicationSummary, StaffMember } from "@/lib/ui/view-types";
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, StaffMember>();

/**
 * Staff registry.
 *
 * Search is applied to the data before the table model is built, which is the
 * client-side equivalent of the server filter the acceptance slice requires.
 * The department scope itself is enforced by RLS; this control only narrows
 * within rows the reader is already allowed to see.
 */
export function StaffRegistry({
  staff,
  applications,
  scopeNote,
}: {
  staff: StaffMember[];
  applications: ApplicationSummary[];
  scopeNote: string;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<StaffMember | null>(null);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return staff;
    return staff.filter((member) =>
      [member.fullName, member.staffNumber, member.departmentName, member.rank]
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }, [query, staff]);

  const open = useCallback((member: StaffMember) => setSelected(member), []);

  const columns = useMemo(
    () =>
      helper.columns([
        helper.accessor("fullName", {
          header: "Staff",
          cell: (info) => (
            <button
              type="button"
              onClick={() => open(info.row.original)}
              className="text-left text-[13px] font-medium text-ink underline-offset-2 hover:underline"
            >
              {info.getValue()}
              <span className="sr-only">, open dossier</span>
            </button>
          ),
        }),
        helper.accessor("staffNumber", {
          header: "Staff number",
          cell: (info) => (
            <span className="ui-hash text-[12px] text-ink-muted">
              {info.getValue()}
            </span>
          ),
        }),
        helper.accessor("rank", { header: "Rank" }),
        helper.accessor("departmentName", { header: "Department" }),
        helper.accessor("appointmentStartDate", {
          header: "Appointed",
          cell: (info) => (
            <span className="whitespace-nowrap text-ink-muted">
              {formatDate(info.getValue())}
            </span>
          ),
        }),
        helper.accessor("qualifications", {
          id: "qualifications",
          header: "Qualifications",
          cell: (info) => {
            const list = info.getValue();
            const verified = list.filter((item) => item.verified).length;
            return (
              <span className="flex items-center gap-1.5">
                <span className="text-ink">{list.length}</span>
                <span className="text-xs text-ink-muted">
                  ({verified} verified)
                </span>
              </span>
            );
          },
        }),
        helper.display({
          id: "open",
          header: () => <span className="sr-only">Open</span>,
          cell: (info) => (
            <button
              type="button"
              onClick={() => open(info.row.original)}
              aria-label={`Open dossier for ${info.row.original.fullName}`}
              className="inline-flex size-7 items-center justify-center rounded-md text-ink-muted transition-colors duration-150 hover:bg-ink/5 hover:text-ink"
            >
              <ChevronRightIcon className="size-4" />
            </button>
          ),
        }),
      ]),
    [open],
  );

  const table = useTable({ features, columns, data: rows });

  const selectedApplications = selected
    ? applications.filter((application) => application.staffId === selected.id)
    : [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-muted" />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name, staff number or department"
            aria-label="Search staff registry"
            className="pl-9"
          />
        </div>
        <p className="text-xs text-ink-muted" aria-live="polite">
          <span aria-hidden="true">
            {rows.length} of {staff.length}{" "}
            {pluralise(staff.length, "record")}
          </span>
          <span className="sr-only">
            {rows.length} of {staff.length}{" "}
            {pluralise(staff.length, "record")} shown. {scopeNote}.
          </span>
        </p>
      </div>

      <TableContainer>
        <Table className="min-w-[52rem]">
          <TableHead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header) => (
                  <TableHeader key={header.id}>
                    {header.isPlaceholder ? null : (
                      <table.FlexRender header={header} />
                    )}
                  </TableHeader>
                ))}
              </tr>
            ))}
          </TableHead>
          <TableBody>
            {table.getRowModel().rows.map((row) => (
              <TableRow key={row.id}>
                {row.getAllCells().map((cell) => (
                  <TableCell key={cell.id}>
                    <table.FlexRender cell={cell} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>

        {rows.length === 0 ? (
          <EmptyState
            icon={<UsersIcon className="size-5" />}
            title="No staff match that search"
            description="Clear the search to return to the full list of records in your scope."
            action={
              <Button variant="outline" size="sm" onClick={() => setQuery("")}>
                Clear search
              </Button>
            }
          />
        ) : null}
      </TableContainer>

      <Sheet
        open={selected !== null}
        onOpenChange={(next) => {
          if (!next) setSelected(null);
        }}
        eyebrow={
          selected ? `Staff record \u00b7 ${selected.staffNumber}` : undefined
        }
        title={selected?.fullName ?? "Staff dossier"}
        description={selected ? scopeNote : undefined}
        footer={
          <Button variant="outline" onClick={() => setSelected(null)}>
            Close
          </Button>
        }
      >
        {selected ? (
          <div className="flex flex-col gap-6">
            <section aria-labelledby="dossier-post" className="flex flex-col gap-2">
              <h3
                id="dossier-post"
                className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted"
              >
                Post
              </h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[13px]">
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Rank</dt>
                  <dd className="font-medium text-ink">{selected.rank}</dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Department</dt>
                  <dd className="text-ink">{selected.departmentName}</dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Appointed</dt>
                  <dd className="text-ink">
                    {formatDate(selected.appointmentStartDate)}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Publications</dt>
                  <dd className="text-ink">{selected.publicationCount}</dd>
                </div>
              </dl>
            </section>

            <section aria-labelledby="dossier-contact" className="flex flex-col gap-2">
              <h3
                id="dossier-contact"
                className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted"
              >
                Contact
              </h3>
              <dl className="flex flex-col gap-2 text-[13px]">
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-xs text-ink-muted">Email</dt>
                  <dd className="text-ink">{selected.email}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-xs text-ink-muted">Phone</dt>
                  <dd className="text-ink">{selected.contact.phone ?? "Not recorded"}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-xs text-ink-muted">Office</dt>
                  <dd className="text-right text-ink">
                    {selected.contact.office ?? "Not recorded"}
                  </dd>
                </div>
              </dl>
              <p className="rounded-md border border-line bg-surface-raised p-3 text-xs leading-relaxed text-ink-muted">
                {selected.contact.bio}
              </p>
            </section>

            <section
              aria-labelledby="dossier-qualifications"
              className="flex flex-col gap-2"
            >
              <h3
                id="dossier-qualifications"
                className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted"
              >
                Qualifications
              </h3>
              <ul className="flex flex-col gap-2">
                {selected.qualifications.map((qualification) => (
                  <li
                    key={qualification.id}
                    className="flex flex-col gap-1 rounded-md border border-line bg-surface-raised p-3"
                  >
                    <span className="flex flex-wrap items-start justify-between gap-2">
                      <span className="text-[13px] font-medium text-ink">
                        {qualification.award}
                      </span>
                      <Badge variant={qualification.verified ? "success" : "warning"}>
                        {qualification.verified ? "Verified" : "Unverified"}
                      </Badge>
                    </span>
                    <span className="text-xs text-ink-muted">
                      {qualification.institution} · {qualification.year}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section
              aria-labelledby="dossier-applications"
              className="flex flex-col gap-2"
            >
              <h3
                id="dossier-applications"
                className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted"
              >
                Promotion applications
              </h3>
              {selectedApplications.length === 0 ? (
                <p className="text-[13px] text-ink-muted">
                  No application has been opened for this record.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {selectedApplications.map((application) => (
                    <li
                      key={application.id}
                      className="flex flex-col gap-1 rounded-md border border-line bg-surface-raised p-3"
                    >
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className="ui-hash text-[12px] font-medium text-ink">
                          {application.reference}
                        </span>
                        <ApplicationStatusBadge status={application.status} />
                      </span>
                      <span className="text-xs text-ink-muted">
                        {application.fromRank} → {application.toRank} ·{" "}
                        {application.policyVersion}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
