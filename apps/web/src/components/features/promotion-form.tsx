"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { DocumentUpload, type PendingDocument } from "@/components/features/document-upload";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldRow } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { formatDate } from "@/lib/ui/format";
import type { MutationResult, StaffMember } from "@/lib/ui/view-types";

/**
 * Open a promotion application.
 *
 * What this form does: it validates the inputs it can see and states which
 * policy version will be pinned on submission.
 *
 * What this form must never do: decide eligibility. There is no score, no
 * threshold and no pass/fail preview here, because those live in the versioned
 * policy engine and the database functions that enforce them. A green tick on
 * this screen would be a claim the UI is not entitled to make.
 *
 * A 20 MB upload is submitted as raw `File` objects: the Backend handler owns
 * the bucket path `{institution_id}/{application_id}/{document_id}.{ext}` and
 * the storage policy that rejects any other prefix.
 */

const schema = z.object({
  staffId: z.string().min(1, "Select the staff member this application is for."),
  declaration: z
    .boolean()
    .refine((value) => value, {
      message:
        "Confirm the declaration before submitting. It records that a human checked the evidence.",
    }),
});

type FormValues = z.infer<typeof schema>;

export interface PromotionSubmission {
  staffId: string;
  documents: File[];
}

export function PromotionForm({
  staff,
  policyVersion,
  onSubmit,
}: {
  staff: StaffMember[];
  policyVersion: string;
  /** Absent until the Backend handler exists; the form then writes nothing. */
  onSubmit?: (input: PromotionSubmission) => Promise<MutationResult>;
}) {
  const prefix = useId();
  const fieldId = (name: string) => `${prefix}-${name}`;
  const errorId = (name: string) => `${prefix}-${name}-error`;

  const [documents, setDocuments] = useState<PendingDocument[]>([]);
  const [documentsError, setDocumentsError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<MutationResult | null>(null);
  const [pending, setPending] = useState(false);

  /** The MVP configures one academic transition, so only those rows qualify. */
  const eligibleStaff = useMemo(
    () => staff.filter((member) => member.rank === "Lecturer"),
    [staff],
  );

  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { staffId: "", declaration: false },
  });

  const selectedStaffId = watch("staffId");
  const selectedStaff =
    eligibleStaff.find((member) => member.id === selectedStaffId) ?? null;

  async function submit(values: FormValues) {
    setOutcome(null);

    if (documents.length === 0) {
      setDocumentsError(
        "Attach at least one evidence document. The application cannot be submitted with an empty evidence set.",
      );
      return;
    }

    setDocumentsError(null);

    if (!onSubmit) {
      setOutcome({
        ok: false,
        message:
          "The form validated and nothing was sent. Creating an application needs the Backend agent's application route handler, which uploads each document to the private bucket and calls create_promotion_application. No record was written and no audit event was appended.",
      });
      return;
    }

    setPending(true);
    try {
      const result = await onSubmit({
        staffId: values.staffId,
        documents: documents.map((document) => document.file),
      });
      setOutcome(result);
      if (result.ok) {
        reset({ staffId: "", declaration: false });
        setDocuments([]);
      }
    } catch {
      setOutcome({
        ok: false,
        message:
          "The request failed before the server confirmed anything. Retry the submission. If it fails again, quote the time of this attempt to your administrator.",
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {outcome ? (
        <Alert
          tone={outcome.ok ? "success" : "warning"}
          title={
            outcome.ok ? "Application submitted" : "Application not submitted"
          }
        >
          {outcome.message}
        </Alert>
      ) : null}

      <form
        noValidate
        onSubmit={handleSubmit(submit)}
        className="flex flex-col gap-6"
      >
        <Card>
          <CardHeader>
            <CardTitle>Applicant</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <Field invalid={Boolean(errors.staffId)} className="max-w-xl">
              <Label htmlFor={fieldId("staffId")}>Staff member</Label>
              <FieldDescription id={`${prefix}-staffId-hint`}>
                Only staff currently at <strong>Lecturer</strong> are listed:
                this build configures the Lecturer → Senior Lecturer transition
                only.
              </FieldDescription>
              <Select
                id={fieldId("staffId")}
                aria-describedby={`${prefix}-staffId-hint${errors.staffId ? ` ${errorId("staffId")}` : ""}`}
                aria-invalid={errors.staffId ? true : undefined}
                disabled={pending}
                {...register("staffId")}
              >
                <option value="">Select a staff record</option>
                {eligibleStaff.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.fullName} · {member.staffNumber} ·{" "}
                    {member.departmentName}
                  </option>
                ))}
              </Select>
              {errors.staffId ? (
                <FieldError id={errorId("staffId")}>
                  {errors.staffId.message}
                </FieldError>
              ) : null}
            </Field>

            {selectedStaff ? (
              <dl className="grid gap-x-6 gap-y-3 rounded-md border border-line bg-surface-raised p-4 text-[13px] sm:grid-cols-2">
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Staff number</dt>
                  <dd className="ui-hash text-ink">
                    {selectedStaff.staffNumber}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Department</dt>
                  <dd className="text-ink">{selectedStaff.departmentName}</dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Appointed</dt>
                  <dd className="text-ink">
                    {formatDate(selectedStaff.appointmentStartDate)}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-muted">Qualifications</dt>
                  <dd className="flex flex-wrap items-center gap-1.5 text-ink">
                    {selectedStaff.qualifications.length} recorded
                    <Badge
                      variant={
                        selectedStaff.qualifications.every(
                          (item) => item.verified,
                        )
                          ? "success"
                          : "warning"
                      }
                    >
                      {selectedStaff.qualifications.filter(
                        (item) => item.verified,
                      ).length}{" "}
                      verified
                    </Badge>
                  </dd>
                </div>
              </dl>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Transition and policy version</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <FieldRow>
              <div className="flex flex-col gap-0.5">
                <span className="text-xs text-ink-muted">From rank</span>
                <span className="text-[13px] font-medium text-ink">Lecturer</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-xs text-ink-muted">To rank</span>
                <span className="text-[13px] font-medium text-ink">
                  Senior Lecturer
                </span>
              </div>
            </FieldRow>
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-ink-muted">
                Policy version to be pinned
              </span>
              <span className="ui-hash text-[13px] text-ink">
                {policyVersion}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-ink-muted">
              The pinned version is recorded on the application and on its audit
              events. It cannot be changed after submission, and a later policy
              activation does not re-judge an application already in the
              workflow.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Evidence</CardTitle>
          </CardHeader>
          <CardContent>
            <DocumentUpload
              documents={documents}
              onChange={(next) => {
                setDocuments(next);
                if (next.length > 0) setDocumentsError(null);
              }}
              disabled={pending}
              invalid={Boolean(documentsError)}
              describedBy={
                documentsError ? `${prefix}-documents-error` : undefined
              }
            />
            {documentsError ? (
              <FieldError id={`${prefix}-documents-error`} className="mt-2">
                {documentsError}
              </FieldError>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Declaration</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <div className="flex items-start gap-2.5">
              <input
                id={fieldId("declaration")}
                type="checkbox"
                disabled={pending}
                aria-describedby={`${prefix}-declaration-hint${errors.declaration ? ` ${errorId("declaration")}` : ""}`}
                aria-invalid={errors.declaration ? true : undefined}
                className="mt-0.5 size-4 shrink-0 rounded-[2px] border border-line accent-accent"
                {...register("declaration")}
              />
              <div className="flex flex-col gap-1">
                <Label htmlFor={fieldId("declaration")}>
                  I confirm the evidence attached to this application belongs to
                  the named staff member.
                </Label>
                <FieldDescription id={`${prefix}-declaration-hint`}>
                  The declaration is recorded as the submitting user. It is not
                  a statement about eligibility: that is decided by the policy
                  engine when the application is reviewed.
                </FieldDescription>
              </div>
            </div>
            {errors.declaration ? (
              <FieldError id={errorId("declaration")}>
                {errors.declaration.message}
              </FieldError>
            ) : null}
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? "Submitting…" : "Submit application"}
          </Button>
          <Link href="/applications" className={buttonClasses({ variant: "outline" })}>
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
