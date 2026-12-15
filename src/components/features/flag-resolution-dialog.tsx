"use client";

import { useId, useMemo, useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError } from "@/components/ui/field";
import { XIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ValidationBadge } from "@/components/features/status-badge";
import { cn } from "@/lib/ui/cn";
import {
  fieldLabel,
  formatConfidence,
  formatDateTime,
  pluralise,
} from "@/lib/ui/format";
import type {
  ExtractionRecord,
  ExtractedField,
  FieldName,
  FieldValue,
  MutationResult,
} from "@/lib/ui/view-types";

/**
 * Flag resolution.
 *
 * The panel never alters the model's `value`. Every human decision is additive:
 * a `humanOverride` plus a reason, exactly as `verify_document_extraction`
 * expects. The model output stays in place so the override can be compared to
 * it afterwards.
 *
 * The rules enforced here are the contract's, not invented ones
 * (`docs/ai-extraction-contract.md`):
 *
 * - `mismatch` and `unreadable` never resolve passively; each needs an explicit
 *   decision with a value, or an explicit rejection (`value: null`).
 * - `low_confidence` and `valid` can be accepted as extracted.
 * - top-level reason: 8 to 500 characters, trimmed.
 * - per-override reason: 4 to 300 characters, trimmed.
 * - bbox is normalised to the page, origin top-left, so the overlay is
 *   positioned as a percentage and never re-projected.
 */

const MIN_REASON = 8;
const MAX_REASON = 500;
const MIN_OVERRIDE_REASON = 4;
const MAX_OVERRIDE_REASON = 300;

type DecisionKind = "accept" | "correct" | "reject";

interface Draft {
  kind: DecisionKind | null;
  value: string;
  reason: string;
}

interface FieldErrors {
  decision?: string;
  value?: string;
  reason?: string;
}

export interface FieldOverrideInput {
  fieldName: FieldName;
  /** `null` rejects the model's suggestion without supplying a replacement. */
  value: FieldValue;
  reason: string;
}

export interface VerificationInput {
  extractionId: string;
  overrides: FieldOverrideInput[];
  reason: string;
}

/** Input affordance per field, mirroring the value type in the contract. */
const FIELD_INPUT: Partial<Record<FieldName, "number" | "date">> = {
  "qualification.year": "number",
  "publication.year": "number",
  "certificate.issue_date": "date",
  "appointment.start_date": "date",
  "staff.date_of_birth": "date",
};

const REQUIRES_EXPLICIT_DECISION = new Set(["mismatch", "unreadable"]);

function displayValue(value: FieldValue): string {
  if (value === null || value === "") return "No value extracted";
  return String(value);
}

function initialDrafts(extraction: ExtractionRecord): Record<string, Draft> {
  const drafts: Record<string, Draft> = {};
  for (const field of extraction.fields) {
    drafts[field.fieldName] = {
      kind: REQUIRES_EXPLICIT_DECISION.has(field.validationStatus)
        ? null
        : "accept",
      value: "",
      reason: "",
    };
  }
  return drafts;
}

function coerce(
  fieldName: FieldName,
  raw: string,
): { value: FieldValue } | { error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      error:
        "Enter the correct value, or choose Reject if the document carries no usable value.",
    };
  }

  const kind = FIELD_INPUT[fieldName] ?? "text";

  if (kind === "number") {
    if (!/^\d+$/.test(trimmed)) {
      return { error: "Enter digits only, for example 2019." };
    }
    return { value: Number(trimmed) };
  }

  if (kind === "date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return { error: "Enter a full date as YYYY-MM-DD." };
    }
    if (Number.isNaN(Date.parse(trimmed))) {
      return { error: "That date does not exist. Check the month and day." };
    }
    return { value: trimmed };
  }

  if (trimmed.length > 500) {
    return { error: "Keep the value to 500 characters or fewer." };
  }
  return { value: trimmed };
}

/** Synthetic page render, positioned from the stored bbox percentages. */
function SourcePreview({
  fields,
  activeField,
  onSelect,
  registerRef,
}: {
  fields: ExtractedField[];
  activeField: FieldName | null;
  onSelect: (fieldName: FieldName) => void;
  registerRef: (fieldName: FieldName, node: HTMLButtonElement | null) => void;
}) {
  return (
    <div
      className="relative w-full overflow-hidden rounded-md border border-line bg-surface-raised"
      style={{ aspectRatio: "210 / 297" }}
    >
      <p
        aria-hidden="true"
        className="absolute inset-x-4 top-[7%] text-center font-mono text-[7px] uppercase tracking-[0.18em] text-ink-muted"
      >
        Synthetic fixture · award certificate
      </p>
      <div
        aria-hidden="true"
        className="absolute inset-x-[18%] top-[11%] h-px bg-line"
      />
      <div
        aria-hidden="true"
        className="absolute bottom-[9%] left-1/2 size-[16%] -translate-x-1/2 rounded-full border border-line"
      />
      <div
        aria-hidden="true"
        className="absolute bottom-[14%] left-1/2 size-[9%] -translate-x-1/2 rounded-full border border-dashed border-line"
      />

      {fields.map((field) => {
        const active = activeField === field.fieldName;
        return (
          <button
            key={field.fieldName}
            ref={(node) => registerRef(field.fieldName, node)}
            type="button"
            onClick={() => onSelect(field.fieldName)}
            aria-pressed={active}
            aria-label={`${fieldLabel(field.fieldName)}: ${displayValue(field.value)}, page ${field.sourcePage}`}
            style={{
              left: `${field.sourceBbox.x * 100}%`,
              top: `${field.sourceBbox.y * 100}%`,
              width: `${field.sourceBbox.w * 100}%`,
              height: `${field.sourceBbox.h * 100}%`,
            }}
            className={cn(
              "absolute overflow-hidden border px-1 py-0.5 text-left align-top text-[8px] leading-[1.1] transition-colors duration-150",
              active
                ? "z-10 border-solid border-accent bg-accent/20 text-ink"
                : "border-dashed border-ink-muted/50 text-ink-muted hover:border-accent hover:bg-accent/10 hover:text-ink",
            )}
          >
            <span aria-hidden="true" className="line-clamp-2">
              {displayValue(field.value)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function FlagResolutionDialog({
  extraction,
  open,
  onOpenChange,
  onVerify,
}: {
  extraction: ExtractionRecord;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onVerify?: (input: VerificationInput) => Promise<MutationResult>;
}) {
  const ids = useId();
  const titleId = `${ids}-title`;
  const descriptionId = `${ids}-description`;

  const editable =
    extraction.status === "flagged" || extraction.status === "unreadable";

  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    initialDrafts(extraction),
  );
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{
    reason?: string;
    fields: Record<string, FieldErrors>;
  }>({ fields: {} });
  const [outcome, setOutcome] = useState<MutationResult | null>(null);
  const [pending, setPending] = useState(false);
  const [activeField, setActiveField] = useState<FieldName | null>(null);

  const rectRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const pageFields = useMemo(
    () => extraction.fields.filter((field) => field.sourcePage === 1),
    [extraction.fields],
  );

  const requiredFields = extraction.fields.filter((field) =>
    REQUIRES_EXPLICIT_DECISION.has(field.validationStatus),
  );
  const decidedFields = requiredFields.filter(
    (field) => drafts[field.fieldName]?.kind !== null,
  );

  function selectField(fieldName: FieldName) {
    setActiveField(fieldName);
    rectRefs.current[fieldName]?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }

  function clearFieldErrors(fieldName: FieldName, keys: (keyof FieldErrors)[]) {
    setErrors((current) => {
      const existing = current.fields[fieldName];
      if (!existing) return current;

      const nextField: FieldErrors = { ...existing };
      let changed = false;
      for (const key of keys) {
        if (nextField[key] !== undefined) {
          delete nextField[key];
          changed = true;
        }
      }
      if (!changed) return current;

      const nextFields = { ...current.fields };
      if (Object.keys(nextField).length === 0) {
        delete nextFields[fieldName];
      } else {
        nextFields[fieldName] = nextField;
      }
      return { ...current, fields: nextFields };
    });
  }

  function clearReasonError() {
    setErrors((current) => {
      if (current.reason === undefined) return current;
      const next = { ...current };
      delete next.reason;
      return next;
    });
  }

  function setDraft(fieldName: FieldName, patch: Partial<Draft>) {
    setActiveField(fieldName);
    setDrafts((current) => ({
      ...current,
      [fieldName]: {
        ...current[fieldName],
        ...patch,
      },
    }));

    if (patch.kind !== undefined) {
      clearFieldErrors(fieldName, ["decision", "value", "reason"]);
    }
    if (patch.value !== undefined) {
      clearFieldErrors(fieldName, ["value"]);
    }
    if (patch.reason !== undefined) {
      clearFieldErrors(fieldName, ["reason"]);
    }
  }

  function buildOverrides():
    | { overrides: FieldOverrideInput[] }
    | { fieldErrors: Record<string, FieldErrors> } {
    const overrides: FieldOverrideInput[] = [];
    const fieldErrors: Record<string, FieldErrors> = {};

    for (const field of extraction.fields) {
      const draft = drafts[field.fieldName];
      if (!draft) continue;

      if (draft.kind === null) {
        fieldErrors[field.fieldName] = {
          decision:
            "This field cannot be accepted as extracted. Correct it or reject it.",
        };
        continue;
      }

      if (draft.kind === "accept") continue;

      const fieldError: FieldErrors = {};

      if (draft.kind === "correct") {
        const result = coerce(field.fieldName, draft.value);
        if ("error" in result) {
          fieldError.value = result.error;
        }
      }

      const overrideReason = draft.reason.trim();
      if (overrideReason.length < MIN_OVERRIDE_REASON) {
        fieldError.reason = `Explain this decision in at least ${MIN_OVERRIDE_REASON} characters.`;
      } else if (overrideReason.length > MAX_OVERRIDE_REASON) {
        fieldError.reason = `Keep this reason to ${MAX_OVERRIDE_REASON} characters or fewer.`;
      }

      if (Object.keys(fieldError).length > 0) {
        fieldErrors[field.fieldName] = fieldError;
        continue;
      }

      if (draft.kind === "reject") {
        overrides.push({
          fieldName: field.fieldName,
          value: null,
          reason: overrideReason,
        });
        continue;
      }

      const coerced = coerce(field.fieldName, draft.value);
      if ("error" in coerced) {
        fieldErrors[field.fieldName] = { value: coerced.error };
        continue;
      }
      overrides.push({
        fieldName: field.fieldName,
        value: coerced.value,
        reason: overrideReason,
      });
    }

    if (Object.keys(fieldErrors).length > 0) return { fieldErrors };
    return { overrides };
  }

  async function submit() {
    setOutcome(null);

    const trimmedReason = reason.trim();
    const nextErrors: { reason?: string; fields: Record<string, FieldErrors> } =
      { fields: {} };

    if (trimmedReason.length < MIN_REASON) {
      nextErrors.reason = `Record a reason of at least ${MIN_REASON} characters. It is stored in the audit event verbatim.`;
    } else if (trimmedReason.length > MAX_REASON) {
      nextErrors.reason = `Keep the reason to ${MAX_REASON} characters or fewer.`;
    }

    const built = buildOverrides();
    if ("fieldErrors" in built) nextErrors.fields = built.fieldErrors;
    const overrides = "overrides" in built ? built.overrides : [];

    if (nextErrors.reason || Object.keys(nextErrors.fields).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setErrors({ fields: {} });

    if (!onVerify) {
      setOutcome({
        ok: false,
        message:
          "The form validated and nothing was sent. Verifying an extraction needs the Backend agent's verify_document_extraction RPC wrapper. The model values are unchanged and no audit event was appended.",
      });
      return;
    }

    setPending(true);
    try {
      const result = await onVerify({
        extractionId: extraction.id,
        overrides,
        reason: trimmedReason,
      });
      setOutcome(result);
    } catch {
      setOutcome({
        ok: false,
        message:
          "The request failed before the server confirmed the verification. Reload the queue to check the extraction's current status before retrying.",
      });
    } finally {
      setPending(false);
    }
  }

  const overrideCount = extraction.fields.filter((field) => {
    const draft = drafts[field.fieldName];
    return draft && (draft.kind === "correct" || draft.kind === "reject");
  }).length;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      labelledBy={titleId}
      describedBy={descriptionId}
      size="wide"
    >
      <div className="flex max-h-[calc(100dvh-4rem)] flex-col">
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-ink-muted">
              Flagged extraction · page 1
            </p>
            <h2
              id={titleId}
              className="truncate text-base font-semibold tracking-tight text-ink"
            >
              {extraction.documentName}
            </h2>
            <p
              id={descriptionId}
              className="text-[13px] leading-relaxed text-ink-muted"
            >
              {extraction.staffName} · {extraction.applicationReference} ·{" "}
              <span className="ui-hash text-[11px]">
                {extraction.model} / {extraction.promptVersion}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close flag resolution"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-transparent text-ink-muted transition-colors duration-150 hover:bg-ink/5 hover:text-ink"
          >
            <XIcon className="size-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto overscroll-contain">
          <div className="grid gap-5 px-5 py-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted">
                  Source · page 1
                </h3>
                <Badge variant="neutral">
                  {pageFields.length} {pluralise(pageFields.length, "field")}
                </Badge>
              </div>

              <SourcePreview
                fields={pageFields}
                activeField={activeField}
                onSelect={selectField}
                registerRef={(fieldName, node) => {
                  rectRefs.current[fieldName] = node;
                }}
              />

              <p className="text-xs leading-relaxed text-ink-muted">
                Rectangles are drawn from the stored normalised bbox, with the
                origin at the top-left of the page. Select a field on either side
                to highlight it here.
              </p>
              <p className="rounded-md border border-line bg-surface px-3 py-2 text-xs leading-relaxed text-ink-muted">
                This is a synthetic render of the fixture, not the stored file.
                The stored document is served through a signed URL scoped to this
                institution.
              </p>

              {activeField ? (
                <p className="text-xs text-ink-muted" aria-live="polite">
                  Selected:{" "}
                  <span className="text-ink">{fieldLabel(activeField)}</span>
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted">
                  Extracted fields
                </h3>
                <p className="text-xs text-ink-muted" aria-live="polite">
                  {decidedFields.length} of {requiredFields.length} required{" "}
                  {pluralise(requiredFields.length, "decision")} made
                </p>
              </div>

              {!editable ? (
                <Alert tone="success" title="Extraction already verified">
                  Verified by {extraction.verifiedBy} on{" "}
                  {formatDateTime(extraction.verifiedAt)}. The model's original
                  values are still below; any human override sits beside them.
                </Alert>
              ) : null}

              {outcome ? (
                <Alert
                  tone={outcome.ok ? "success" : "warning"}
                  title={
                    outcome.ok
                      ? "Verification recorded"
                      : "Verification not recorded"
                  }
                >
                  {outcome.message}
                </Alert>
              ) : null}

              <ol className="flex flex-col gap-2">
                {extraction.fields.map((field, index) => {
                  const draft = drafts[field.fieldName] ?? {
                    kind: null,
                    value: "",
                    reason: "",
                  };
                  const fieldError = errors.fields[field.fieldName];
                  const active = activeField === field.fieldName;
                  const inputKind = FIELD_INPUT[field.fieldName] ?? "text";
                  const explicit = REQUIRES_EXPLICIT_DECISION.has(
                    field.validationStatus,
                  );
                  const valueId = `${ids}-value-${index}`;
                  const reasonId = `${ids}-override-reason-${index}`;
                  const decisionLabel = fieldLabel(field.fieldName);

                  return (
                    <li
                      key={field.fieldName}
                      className={cn(
                        "flex flex-col gap-2.5 rounded-md border p-3",
                        active
                          ? "border-accent/60 bg-accent/5"
                          : "border-line bg-surface",
                      )}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <p className="text-[13px] font-medium text-ink">
                            {decisionLabel}
                          </p>
                          <p className="ui-hash text-[12px] text-ink-muted">
                            {displayValue(field.value)}
                          </p>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <ValidationBadge status={field.validationStatus} />
                          <span className="text-[11px] text-ink-muted">
                            Confidence {formatConfidence(field.confidence)}
                          </span>
                        </div>
                      </div>

                      <div
                        aria-hidden="true"
                        className="h-1 w-full overflow-hidden rounded-full bg-ink/10"
                      >
                        <span
                          className={cn(
                            "block h-full rounded-full",
                            field.validationStatus === "valid" && "bg-success",
                            field.validationStatus === "low_confidence" &&
                              "bg-warning",
                            field.validationStatus === "mismatch" && "bg-danger",
                            field.validationStatus === "unreadable" &&
                              "bg-ink-muted",
                          )}
                          style={{ width: `${field.confidence * 100}%` }}
                        />
                      </div>

                      {editable ? (
                        <div className="flex flex-col gap-2.5">
                          <div
                            role="group"
                            aria-label={`Decision for ${decisionLabel}`}
                            className="flex flex-wrap items-center gap-1.5"
                          >
                            <Button
                              size="sm"
                              variant={
                                draft.kind === "accept" ? "primary" : "outline"
                              }
                              aria-pressed={draft.kind === "accept"}
                              disabled={explicit || pending}
                              title={
                                explicit
                                  ? "A mismatch or unreadable field needs an explicit value or rejection."
                                  : undefined
                              }
                              onClick={() =>
                                setDraft(field.fieldName, { kind: "accept" })
                              }
                            >
                              Accept as extracted
                            </Button>
                            <Button
                              size="sm"
                              variant={
                                draft.kind === "correct" ? "primary" : "outline"
                              }
                              aria-pressed={draft.kind === "correct"}
                              disabled={pending}
                              onClick={() =>
                                setDraft(field.fieldName, { kind: "correct" })
                              }
                            >
                              Correct
                            </Button>
                            <Button
                              size="sm"
                              variant={
                                draft.kind === "reject" ? "primary" : "outline"
                              }
                              aria-pressed={draft.kind === "reject"}
                              disabled={pending}
                              onClick={() =>
                                setDraft(field.fieldName, { kind: "reject" })
                              }
                            >
                              Reject
                            </Button>
                          </div>

                          {explicit && draft.kind === null ? (
                            <p className="text-xs text-ink-muted">
                              {field.validationStatus === "mismatch"
                                ? "The extracted value conflicts with the staff record. Choose which value is correct, or reject the suggestion."
                                : "No value could be read. Enter one, or reject the suggestion."}
                            </p>
                          ) : null}

                          {draft.kind === "correct" ? (
                            <Field invalid={Boolean(fieldError?.value)}>
                              <Label htmlFor={valueId}>
                                Correct value for {decisionLabel}
                              </Label>
                              <Input
                                id={valueId}
                                type={inputKind === "text" ? "text" : inputKind}
                                value={draft.value}
                                disabled={pending}
                                aria-invalid={
                                  fieldError?.value ? true : undefined
                                }
                                aria-describedby={
                                  fieldError?.value
                                    ? `${ids}-value-error-${index}`
                                    : undefined
                                }
                                onChange={(event) =>
                                  setDraft(field.fieldName, {
                                    value: event.target.value,
                                  })
                                }
                                placeholder={
                                  inputKind === "number"
                                    ? String(field.value ?? "")
                                    : inputKind === "date"
                                      ? "YYYY-MM-DD"
                                      : "Corrected value"
                                }
                              />
                              {fieldError?.value ? (
                                <FieldError id={`${ids}-value-error-${index}`}>
                                  {fieldError.value}
                                </FieldError>
                              ) : null}
                            </Field>
                          ) : null}

                          {draft.kind === "reject" ? (
                            <p className="text-xs text-ink-muted">
                              The suggestion is rejected and no replacement is
                              recorded. The field is stored with a null value.
                            </p>
                          ) : null}

                          {draft.kind === "correct" ||
                          draft.kind === "reject" ? (
                            <Field invalid={Boolean(fieldError?.reason)}>
                              <Label htmlFor={reasonId}>
                                Reason for this decision
                              </Label>
                              <FieldDescription>
                                At least {MIN_OVERRIDE_REASON} characters. Stored
                                on the override and copied into the audit event.
                              </FieldDescription>
                              <Input
                                id={reasonId}
                                value={draft.reason}
                                maxLength={MAX_OVERRIDE_REASON}
                                disabled={pending}
                                aria-invalid={
                                  fieldError?.reason ? true : undefined
                                }
                                aria-describedby={
                                  fieldError?.reason
                                    ? `${ids}-override-error-${index}`
                                    : undefined
                                }
                                onChange={(event) =>
                                  setDraft(field.fieldName, {
                                    reason: event.target.value,
                                  })
                                }
                                placeholder="For example: the certificate prints the award year, not the issue year."
                              />
                              {fieldError?.reason ? (
                                <FieldError
                                  id={`${ids}-override-error-${index}`}
                                >
                                  {fieldError.reason}
                                </FieldError>
                              ) : null}
                            </Field>
                          ) : null}

                          {fieldError?.decision ? (
                            <FieldError>{fieldError.decision}</FieldError>
                          ) : null}
                        </div>
                      ) : (
                        <dl className="flex flex-col gap-1 text-xs text-ink-muted">
                          <div className="flex items-baseline justify-between gap-3">
                            <dt>Human override</dt>
                            <dd className="ui-hash text-ink">
                              {field.humanOverride === undefined
                                ? "None"
                                : displayValue(field.humanOverride)}
                            </dd>
                          </div>
                        </dl>
                      )}
                    </li>
                  );
                })}
              </ol>

              {editable ? (
                <Field invalid={Boolean(errors.reason)}>
                  <Label htmlFor={`${ids}-reason`}>
                    Reason for verifying this extraction
                  </Label>
                  <FieldDescription>
                    At least {MIN_REASON} characters, at most {MAX_REASON}. This
                    string is written to the{" "}
                    <span className="ui-hash text-[11px]">
                      {overrideCount > 0
                        ? "extraction.overridden"
                        : "extraction.verified"}
                    </span>{" "}
                    audit event verbatim.
                  </FieldDescription>
                  <Textarea
                    id={`${ids}-reason`}
                    value={reason}
                    maxLength={MAX_REASON}
                    disabled={pending}
                    aria-invalid={errors.reason ? true : undefined}
                    aria-describedby={
                      errors.reason ? `${ids}-reason-error` : undefined
                    }
                    onChange={(event) => {
                      setReason(event.target.value);
                      if (errors.reason) clearReasonError();
                    }}
                    placeholder="For example: compared the certificate against the staff record; the printed award year is correct and the issue date is 2019."
                  />
                  <div className="flex items-center justify-between gap-2">
                    {errors.reason ? (
                      <FieldError id={`${ids}-reason-error`}>
                        {errors.reason}
                      </FieldError>
                    ) : (
                      <span />
                    )}
                    <span className="text-[11px] text-ink-muted">
                      {reason.trim().length}/{MAX_REASON}
                    </span>
                  </div>
                </Field>
              ) : null}
            </div>
          </div>
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3">
          <p className="text-xs text-ink-muted">
            {overrideCount === 0
              ? "No overrides: the model's values will be accepted."
              : `${overrideCount} ${pluralise(overrideCount, "override")} will be recorded.`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              {editable ? "Cancel" : "Close"}
            </Button>
            {editable ? (
              <Button variant="primary" disabled={pending} onClick={submit}>
                {pending ? "Recording…" : "Verify extraction"}
              </Button>
            ) : null}
          </div>
        </footer>
      </div>
    </Dialog>
  );
}
