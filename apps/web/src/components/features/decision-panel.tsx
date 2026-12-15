"use client";

import { useId, useState, type ReactNode } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
} from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { MutationResult } from "@/lib/ui/view-types";

/**
 * Decision panel for a submitted application.
 *
 * `canApprove` and `blockedReason` are props, never derivations done here. The
 * authoritative rule lives inside `approve_promotion_application()`, which
 * re-checks the caller's institution, the application's status and whether any
 * extraction is still flagged. This panel mirrors the answer it was given so a
 * reader is not offered an action that is certain to fail; it must not become
 * a second implementation of the rule.
 *
 * Approval is terminal, so it is confirmed in a modal with the consequences
 * spelled out. Return is reversible by resubmission, so its comment box is
 * inline. Both need a written reason: the permissions matrix requires at least
 * eight characters for a return comment, and the same minimum applies here to
 * the approval comment so the audit event is never empty.
 */

export type Decision = "approve" | "return";

export interface DecisionInput {
  applicationId: string;
  decision: Decision;
  comment: string;
}

export const MIN_DECISION_COMMENT = 8;

export function DecisionPanel({
  applicationId,
  reference,
  canApprove,
  blockedReason,
  blockedAction,
  onDecide,
}: {
  applicationId: string;
  reference: string;
  canApprove: boolean;
  blockedReason: string | null;
  blockedAction?: ReactNode;
  /** Absent until the Backend decision handler exists. */
  onDecide?: (input: DecisionInput) => Promise<MutationResult>;
}) {
  const ids = useId();
  const approveTitleId = `${ids}-approve-title`;
  const approveBodyId = `${ids}-approve-body`;
  const approvalCommentId = `${ids}-approval-comment`;
  const approvalErrorId = `${ids}-approval-error`;
  const returnCommentId = `${ids}-return-comment`;
  const returnErrorId = `${ids}-return-error`;
  const blockedId = `${ids}-blocked`;

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [approvalComment, setApprovalComment] = useState("");
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnComment, setReturnComment] = useState("");
  const [returnError, setReturnError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{
    decision: Decision;
    result: MutationResult;
  } | null>(null);
  const [pending, setPending] = useState(false);

  function notConnected(action: string): MutationResult {
    return {
      ok: false,
      message: `Nothing was written. ${action} needs the Backend agent's decision handler, which calls the SECURITY DEFINER function that re-checks scope, status and evidence and appends the audit event in the same transaction.`,
    };
  }

  async function decide(
    decision: Decision,
    comment: string,
  ): Promise<MutationResult> {
    if (!onDecide) {
      return notConnected(
        decision === "approve"
          ? "Recording the approval decision"
          : "Recording the return decision",
      );
    }

    setPending(true);
    try {
      return await onDecide({ applicationId, decision, comment });
    } catch {
      return {
        ok: false,
        message:
          "The request failed before the server confirmed the decision. Reload the application to check its current status before retrying.",
      };
    } finally {
      setPending(false);
    }
  }

  async function confirmApproval() {
    const trimmed = approvalComment.trim();
    if (trimmed.length < MIN_DECISION_COMMENT) {
      setApprovalError(
        `Write at least ${MIN_DECISION_COMMENT} characters. The comment is stored on the decision record and in the audit event.`,
      );
      return;
    }

    setApprovalError(null);
    setOutcome(null);
    const result = await decide("approve", trimmed);
    setOutcome({ decision: "approve", result });
    if (result.ok) {
      setConfirmOpen(false);
      setApprovalComment("");
    }
  }

  async function submitReturn() {
    const trimmed = returnComment.trim();
    if (trimmed.length < MIN_DECISION_COMMENT) {
      setReturnError(
        `Write at least ${MIN_DECISION_COMMENT} characters. The applicant sees this comment, and it is stored on the decision record.`,
      );
      document.getElementById(returnCommentId)?.focus();
      return;
    }

    setReturnError(null);
    setOutcome(null);
    const result = await decide("return", trimmed);
    setOutcome({ decision: "return", result });
    if (result.ok) {
      setReturnOpen(false);
      setReturnComment("");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold tracking-tight text-ink">
          Decision
        </h2>
        <p className="text-[13px] leading-relaxed text-ink-muted">
          Central Admin only. Both outcomes are recorded against your account
          and appended to the audit log in the same transaction as the decision.
        </p>
      </div>

      {!canApprove && blockedReason ? (
        <Alert tone="warning" title="Approval is blocked">
          <p id={blockedId}>{blockedReason}</p>
          {blockedAction ? <div className="mt-2">{blockedAction}</div> : null}
        </Alert>
      ) : null}

      {outcome && !(confirmOpen && outcome.decision === "approve") ? (
        <Alert
          tone={outcome.result.ok ? "success" : "warning"}
          title={outcome.result.ok ? "Decision recorded" : "Decision not recorded"}
        >
          {outcome.result.message}
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          disabled={!canApprove || pending}
          aria-describedby={!canApprove && blockedReason ? blockedId : undefined}
          onClick={() => {
            setApprovalError(null);
            setOutcome(null);
            setConfirmOpen(true);
          }}
        >
          Approve promotion
        </Button>
        <Button
          variant="outline"
          disabled={pending}
          aria-expanded={returnOpen}
          aria-controls={`${ids}-return`}
          onClick={() => {
            setReturnError(null);
            setOutcome(null);
            setReturnOpen((open) => !open);
          }}
        >
          Return for correction
        </Button>
      </div>

      <div id={`${ids}-return`} hidden={!returnOpen}>
        {returnOpen ? (
          <div className="flex flex-col gap-3">
            <Field invalid={Boolean(returnError)}>
              <Label htmlFor={returnCommentId}>Reason for returning</Label>
              <FieldDescription>
                State what is wrong and what the applicant must supply. This
                text is visible to the applicant and stored with the decision.
              </FieldDescription>
              <Textarea
                id={returnCommentId}
                value={returnComment}
                maxLength={2000}
                disabled={pending}
                aria-invalid={returnError ? true : undefined}
                aria-describedby={returnError ? returnErrorId : undefined}
                onChange={(event) => {
                  setReturnComment(event.target.value);
                  if (returnError) setReturnError(null);
                }}
                placeholder="For example: the degree certificate is for a different award title. Upload the certificate that matches the recorded qualification."
              />
              {returnError ? (
                <FieldError id={returnErrorId}>{returnError}</FieldError>
              ) : null}
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" disabled={pending} onClick={submitReturn}>
                {pending ? "Recording…" : "Record return"}
              </Button>
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() => {
                  setReturnOpen(false);
                  setReturnError(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <Dialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!pending) setConfirmOpen(open);
        }}
        labelledBy={approveTitleId}
        describedBy={approveBodyId}
      >
        <div className="flex max-h-[calc(100dvh-4rem)] flex-col">
          <div className="flex flex-col gap-1 border-b border-line px-5 py-4">
            <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-ink-muted">
              Terminal decision
            </p>
            <h2
              id={approveTitleId}
              className="text-base font-semibold tracking-tight text-ink"
            >
              Approve {reference}?
            </h2>
          </div>

          <div
            id={approveBodyId}
            className="flex flex-col gap-4 overflow-y-auto px-5 py-4"
          >
            <p className="text-[13px] leading-relaxed text-ink-muted">
              Approval sets the application to <strong>approved</strong>, stamps
              the decision time and appends{" "}
              <span className="ui-hash text-[11px] text-ink">
                application.approved
              </span>{" "}
              to the Tamper-Evident Audit Log. The application cannot be
              reopened; a later promotion needs a new application.
            </p>
            <p className="text-[13px] leading-relaxed text-ink-muted">
              The policy version the application was judged against stays
              attached to it and is copied into the audit event.
            </p>

            <Field invalid={Boolean(approvalError)}>
              <Label htmlFor={approvalCommentId}>
                Decision comment
              </Label>
              <FieldDescription>
                At least {MIN_DECISION_COMMENT} characters. Record what you
                checked, so the decision can be defended without re-reading the
                file.
              </FieldDescription>
              <Textarea
                id={approvalCommentId}
                value={approvalComment}
                maxLength={2000}
                disabled={pending}
                aria-invalid={approvalError ? true : undefined}
                aria-describedby={approvalError ? approvalErrorId : undefined}
                onChange={(event) => {
                  setApprovalComment(event.target.value);
                  if (approvalError) setApprovalError(null);
                }}
                placeholder="For example: qualification and issue date verified against the certificate; no overrides were needed."
              />
              {approvalError ? (
                <FieldError id={approvalErrorId}>
                  {approvalError}
                </FieldError>
              ) : null}
            </Field>
          </div>

          <div className="flex flex-col gap-3 border-t border-line px-5 py-3">
            {confirmOpen && outcome?.decision === "approve" && !outcome.result.ok ? (
              <Alert tone="warning" title="Decision not recorded">
                {outcome.result.message}
              </Alert>
            ) : null}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="outline"
                disabled={pending}
                onClick={() => setConfirmOpen(false)}
              >
                Cancel
              </Button>
              <Button variant="primary" disabled={pending} onClick={confirmApproval}>
                {pending ? "Approving…" : "Approve application"}
              </Button>
            </div>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
