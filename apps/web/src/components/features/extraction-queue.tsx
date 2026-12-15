"use client";

import { useMemo, useState } from "react";

import { FlagResolutionDialog } from "@/components/features/flag-resolution-dialog";
import { DocumentStatusBadge } from "@/components/features/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ScanIcon } from "@/components/ui/icons";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, pluralise } from "@/lib/ui/format";
import type {
  ExtractionRecord,
  MutationResult,
} from "@/lib/ui/view-types";

import type { VerificationInput } from "./flag-resolution-dialog";

/**
 * AI extraction queue.
 *
 * Read-only overview plus the resolution surface. Every value shown here is
 * model output: it is advisory until a Central Admin verifies it, and nothing
 * on this screen writes to a staff record.
 *
 * The active extraction is kept after the dialog closes so the native
 * `<dialog>` can restore focus to the row button instead of the node being
 * unmounted mid-close.
 */
export function ExtractionQueue({
  extractions,
  onVerify,
}: {
  extractions: ExtractionRecord[];
  onVerify?: (input: VerificationInput) => Promise<MutationResult>;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const activeExtraction = useMemo(
    () => extractions.find((record) => record.id === activeId) ?? null,
    [extractions, activeId],
  );

  const flaggedCount = extractions.filter(
    (record) => record.status === "flagged" || record.status === "unreadable",
  ).length;

  const pendingFields = extractions.reduce(
    (total, record) =>
      record.status === "flagged" || record.status === "unreadable"
        ? total +
          record.fields.filter(
            (field) =>
              field.validationStatus === "mismatch" ||
              field.validationStatus === "unreadable",
          ).length
        : total,
    0,
  );

  if (extractions.length === 0) {
    return (
      <div className="rounded-lg border border-line bg-surface">
        <EmptyState
          icon={<ScanIcon className="size-5" />}
          title="The extraction queue is empty"
          description="An extraction appears here after a document is uploaded and the extraction worker has processed it. Nothing is requested from a provider until a document exists."
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="danger">
          {flaggedCount} {pluralise(flaggedCount, "extraction")} flagged
        </Badge>
        <Badge variant="neutral">
          {pendingFields} {pluralise(pendingFields, "field")} awaiting a decision
        </Badge>
        <p className="text-xs text-ink-muted" aria-live="polite">
          {extractions.length}{" "}
          {pluralise(extractions.length, "extraction")} in your institution.
        </p>
      </div>

      <TableContainer>
        <Table className="min-w-[62rem]">
          <TableHead>
            <tr>
              <TableHeader>Document</TableHeader>
              <TableHeader>Applicant</TableHeader>
              <TableHeader>Status</TableHeader>
              <TableHeader>Fields</TableHeader>
              <TableHeader>Prompt</TableHeader>
              <TableHeader>Extracted</TableHeader>
              <TableHeader>
                <span className="sr-only">Action</span>
              </TableHeader>
            </tr>
          </TableHead>
          <TableBody>
            {extractions.map((record) => {
              const unresolved = record.fields.filter(
                (field) =>
                  field.validationStatus === "mismatch" ||
                  field.validationStatus === "unreadable",
              ).length;
              const lowConfidence = record.fields.filter(
                (field) =>
                  field.validationStatus === "low_confidence" ||
                  field.validationStatus === "unreadable",
              ).length;
              const needsDecision =
                record.status === "flagged" || record.status === "unreadable";

              return (
                <TableRow key={record.id}>
                  <TableCell>
                    <span className="flex flex-col gap-0.5">
                      <span className="ui-hash text-[12px] font-medium text-ink">
                        {record.documentName}
                      </span>
                      <span className="text-xs text-ink-muted">
                        {record.documentType.replaceAll("_", " ")}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-col gap-0.5">
                      <span className="text-ink">{record.staffName}</span>
                      <span className="ui-hash text-[11px] text-ink-muted">
                        {record.applicationReference}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>
                    <DocumentStatusBadge status={record.status} />
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-col gap-0.5">
                      <span className="text-ink">
                        {record.fields.length}{" "}
                        {pluralise(record.fields.length, "field")} extracted
                      </span>
                      <span className="text-xs text-ink-muted">
                        {unresolved > 0
                          ? `${unresolved} ${pluralise(unresolved, "field")} still ${
                              unresolved === 1 ? "needs" : "need"
                            } a decision`
                          : lowConfidence > 0
                            ? `${lowConfidence} low-confidence ${pluralise(lowConfidence, "field")}, accepted on verification`
                            : "No field needs attention"}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-col gap-0.5">
                      <span className="ui-hash text-[11px] text-ink">
                        {record.promptVersion}
                      </span>
                      <span className="ui-hash text-[11px] text-ink-muted">
                        {record.model}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-ink-muted">
                    {formatDateTime(record.extractedAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant={needsDecision ? "primary" : "outline"}
                      onClick={() => {
                        setActiveId(record.id);
                        setOpen(true);
                      }}
                      aria-label={`${needsDecision ? "Review" : "View"} extraction for ${record.documentName}`}
                    >
                      {needsDecision ? "Review" : "View"}
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>

      {activeExtraction ? (
        <FlagResolutionDialog
          key={activeExtraction.id}
          extraction={activeExtraction}
          open={open}
          onOpenChange={setOpen}
          onVerify={onVerify}
        />
      ) : null}
    </div>
  );
}
