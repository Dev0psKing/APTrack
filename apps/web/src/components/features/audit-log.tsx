"use client";

import { Fragment, useId, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ChevronDownIcon } from "@/components/ui/icons";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/ui/cn";
import {
  formatTimestamp,
  hashesMatch,
  truncateHash,
} from "@/lib/ui/format";
import {
  AUDIT_ACTION_LABEL,
  type AuditChainSummary,
  type AuditEventRow,
} from "@/lib/ui/view-types";

/**
 * Tamper-Evident Audit Log.
 *
 * Two digests arrive from `audit_chain_verification`: the stored `hash` and the
 * `recomputed_hash` Postgres derived from the row's content and its
 * `prev_hash`. This component compares the two strings. It never hashes
 * anything: a JavaScript reimplementation of the chain function would be a
 * second source of truth, and a disagreement between the two would be
 * indistinguishable from tampering.
 *
 * The hash cell is the disclosure control. Its `title` is a supplemental
 * tooltip for pointer users; the expanded row is the accessible equivalent and
 * carries the same three facts (stored, recomputed, verdict) plus the content.
 */
export function AuditLog({
  events,
  summary,
}: {
  events: AuditEventRow[];
  summary: AuditChainSummary;
}) {
  const ids = useId();
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());

  function toggle(seq: number) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(seq)) next.delete(seq);
      else next.add(seq);
      return next;
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div role="status">
        {summary.valid ? (
          <Alert tone="success" title="Chain verified">
            All {summary.checked} events form one intact chain: every stored hash
            matches its recomputed hash, every <code className="ui-hash">prev_hash</code>{" "}
            matches the preceding row, and the sequence runs without a gap.
          </Alert>
        ) : (
          <Alert tone="danger" title="Chain verification failed">
            The chain breaks at seq {summary.firstInvalidSeq ?? "unknown"}. The
            rows below it can no longer be treated as evidence. Preserve the
            database and report this to the administrator; do not edit rows to
            repair the chain.
          </Alert>
        )}
      </div>

      <TableContainer>
        <Table className="min-w-[64rem]">
          <TableCaption>
            Ordered by <span className="ui-hash">seq</span>. Expand a hash to see
            the stored digest, the digest Postgres recomputed, and the content
            that was hashed.
          </TableCaption>
          <TableHead>
            <tr>
              <TableHeader className="w-14">Seq</TableHeader>
              <TableHeader>Event</TableHeader>
              <TableHeader>Actor</TableHeader>
              <TableHeader>Entity</TableHeader>
              <TableHeader>Occurred (UTC)</TableHeader>
              <TableHeader>Hash</TableHeader>
            </tr>
          </TableHead>
          <TableBody>
            {events.map((event) => {
              const isOpen = expanded.has(event.seq);
              const detailId = `${ids}-detail-${event.seq}`;
              const intact = event.hashOk && event.linkOk && event.seqOk;

              return (
                <Fragment key={event.id}>
                  <TableRow className={intact ? undefined : "bg-danger/5"}>
                    <TableHeader
                      scope="row"
                      className="ui-hash align-top text-ink-muted"
                    >
                      {event.seq}
                    </TableHeader>
                    <TableCell>
                      <span className="flex flex-col gap-0.5">
                        <span className="font-medium text-ink">
                          {AUDIT_ACTION_LABEL[event.action]}
                        </span>
                        <span className="ui-hash text-[11px] text-ink-muted">
                          {event.action}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-ink">
                      {event.actorName}
                    </TableCell>
                    <TableCell>
                      <span className="flex flex-col gap-0.5">
                        <span className="text-xs text-ink">
                          {event.entityType.replaceAll("_", " ")}
                        </span>
                        <span className="ui-hash break-all text-[10.5px] text-ink-muted">
                          {event.entityId}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-ink-muted">
                      {formatTimestamp(event.occurredAt)}
                    </TableCell>
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => toggle(event.seq)}
                        aria-expanded={isOpen}
                        aria-controls={detailId}
                        title={`Stored ${event.storedHash}\nRecomputed ${event.recomputedHash}\n${
                          hashesMatch(event.storedHash, event.recomputedHash)
                            ? "Verified"
                            : "Mismatch"
                        }`}
                        className="flex items-center gap-2 rounded-sm py-0.5 text-left hover:bg-ink/5"
                      >
                        <span className="ui-hash text-[11px] text-ink">
                          {truncateHash(event.storedHash)}
                        </span>
                        <Badge variant={intact ? "success" : "danger"}>
                          {intact ? "Verified" : "Broken"}
                        </Badge>
                        <ChevronDownIcon
                          className={cn(
                            "size-3.5 shrink-0 text-ink-muted transition-transform duration-150",
                            isOpen && "rotate-180",
                          )}
                        />
                        <span className="sr-only">
                          {isOpen ? "Hide" : "Show"} hash verification for event{" "}
                          {event.seq}
                        </span>
                      </button>
                    </TableCell>
                  </TableRow>

                  <tr id={detailId} hidden={!isOpen}>
                    <TableCell colSpan={6} className="pb-4">
                      <dl className="grid gap-4 rounded-md border border-line bg-surface-raised p-4 md:grid-cols-2">
                        <div className="flex flex-col gap-1">
                          <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-muted">
                            Stored hash
                          </dt>
                          <dd className="ui-hash break-all text-[11px] text-ink">
                            {event.storedHash}
                          </dd>
                        </div>
                        <div className="flex flex-col gap-1">
                          <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-muted">
                            Recomputed by Postgres
                          </dt>
                          <dd className="ui-hash break-all text-[11px] text-ink">
                            {event.recomputedHash}
                          </dd>
                        </div>
                        <div className="flex flex-col gap-1 md:col-span-2">
                          <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-muted">
                            Previous hash
                          </dt>
                          <dd className="ui-hash break-all text-[11px] text-ink-muted">
                            {event.prevHash}
                          </dd>
                        </div>
                        <div className="flex flex-col gap-1">
                          <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-muted">
                            Link
                          </dt>
                          <dd className="text-xs leading-relaxed text-ink-muted">
                            {event.linkOk
                              ? "prev_hash equals the hash of the preceding event."
                              : "prev_hash does not match the preceding event."}
                          </dd>
                        </div>
                        <div className="flex flex-col gap-1">
                          <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-muted">
                            Sequence
                          </dt>
                          <dd className="text-xs leading-relaxed text-ink-muted">
                            {event.seqOk
                              ? `No gap before seq ${event.seq}.`
                              : `A gap or duplicate exists around seq ${event.seq}.`}
                          </dd>
                        </div>
                        <div className="flex flex-col gap-1 md:col-span-2">
                          <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-muted">
                            Recorded content
                          </dt>
                          <dd>
                            <pre className="ui-hash max-h-64 overflow-auto rounded-sm border border-line bg-surface p-2.5 text-[11px] leading-relaxed text-ink">
                              {JSON.stringify(event.content, null, 2)}
                            </pre>
                          </dd>
                        </div>
                      </dl>
                    </TableCell>
                  </tr>
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>

      <p className="text-xs leading-relaxed text-ink-muted">
        Digests are computed inside Postgres. The browser compares the two values
        the database returns and never recomputes a hash, so a displayed verdict
        cannot be produced by client-side code. Audit rows are insert-only: no
        role holds{" "}
        <span className="ui-hash text-[11px] text-ink">UPDATE</span> or{" "}
        <span className="ui-hash text-[11px] text-ink">DELETE</span> on{" "}
        <span className="ui-hash text-[11px] text-ink">audit_events</span>.
      </p>
    </div>
  );
}
