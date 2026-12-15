"use client";

import { useId, useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription } from "@/components/ui/field";
import { FileTextIcon, UploadIcon, XIcon } from "@/components/ui/icons";
import { Label } from "@/components/ui/label";
import { formatFileSize } from "@/lib/ui/format";

/**
 * Document picker for evidence upload.
 *
 * The accepted types and the 20 MB ceiling are copied from
 * `docs/permissions-matrix.md` (`documents` → Upload). This is a mirror, not
 * the authority: the bucket policy and `documents` insert rule reject the same
 * cases server-side, and this control only spares the reader a failed upload.
 *
 * Nothing is sent from here. The form owns the submit, and when no mutation is
 * injected it reports that the upload path is not connected instead of
 * pretending a file was stored.
 */

export const ACCEPTED_DOCUMENT_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
] as const;

export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

export const ACCEPT_ATTRIBUTE = ACCEPTED_DOCUMENT_TYPES.join(",");

export interface PendingDocument {
  /** Client-side key only. The server assigns the real document id. */
  key: string;
  file: File;
}

const TYPE_LABEL: Record<string, string> = {
  "application/pdf": "PDF",
  "image/png": "PNG",
  "image/jpeg": "JPEG",
};

/** Kept as a `Set<string>` so `File.type` needs no literal-type cast. */
const ACCEPTED_TYPE_SET: ReadonlySet<string> = new Set(ACCEPTED_DOCUMENT_TYPES);

function rejectionFor(file: File): string | null {
  if (!ACCEPTED_TYPE_SET.has(file.type)) {
    return `“${file.name}” is ${file.type || "an unrecognised type"}. Only PDF, PNG and JPEG can be attached.`;
  }
  if (file.size === 0) {
    return `“${file.name}” is empty. Export the document again, then choose the new file.`;
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    return `“${file.name}” is ${formatFileSize(file.size)}. The limit is 20 MB per file.`;
  }
  return null;
}

export function DocumentUpload({
  documents,
  onChange,
  disabled = false,
  describedBy,
  invalid = false,
}: {
  documents: PendingDocument[];
  onChange: (next: PendingDocument[]) => void;
  disabled?: boolean;
  describedBy?: string;
  invalid?: boolean;
}) {
  const inputId = useId();
  const helperId = useId();
  const [rejected, setRejected] = useState<string[]>([]);
  const counter = useRef(0);

  function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;

    const accepted: PendingDocument[] = [];
    const problems: string[] = [];

    for (const file of Array.from(fileList)) {
      const problem = rejectionFor(file);
      if (problem) {
        problems.push(problem);
        continue;
      }
      counter.current += 1;
      accepted.push({ key: `pending-${counter.current}`, file });
    }

    setRejected(problems);
    if (accepted.length > 0) onChange([...documents, ...accepted]);
  }

  return (
    <Field invalid={invalid} className="gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={inputId}>Evidence documents</Label>
        <FieldDescription id={helperId}>
          PDF, PNG or JPEG, up to 20 MB each. A certificate supplied as a
          photograph is accepted; a screenshot of a portal is not evidence.
        </FieldDescription>
      </div>

      <input
        id={inputId}
        type="file"
        multiple
        accept={ACCEPT_ATTRIBUTE}
        disabled={disabled}
        aria-describedby={describedBy ?? helperId}
        aria-invalid={invalid ? true : undefined}
        onChange={(event) => {
          handleFiles(event.target.files);
          // Reset so choosing the same file again still fires `change`.
          event.target.value = "";
        }}
        className="block w-full cursor-pointer rounded-md border border-dashed border-line bg-surface-raised px-3 py-2.5 text-[13px] text-ink-muted file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-accent file:px-3 file:py-1.5 file:text-[13px] file:font-medium file:text-accent-ink disabled:cursor-not-allowed disabled:opacity-60"
      />

      {rejected.length > 0 ? (
        <Alert
          tone="danger"
          title={`${rejected.length === 1 ? "One file was" : `${rejected.length} files were`} not attached`}
        >
          <ul className="flex list-disc flex-col gap-1 pl-4">
            {rejected.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
          <p className="mt-1">
            Remove the file or export it in an accepted format, then choose it
            again.
          </p>
        </Alert>
      ) : null}

      <div aria-live="polite" className="flex flex-col gap-2">
        <p className="text-xs text-ink-muted">
          {documents.length === 0
            ? "No documents attached yet."
            : `${documents.length} ${documents.length === 1 ? "document" : "documents"} attached.`}
        </p>
        {documents.length === 0 ? null : (
          <ul className="flex flex-col gap-2">
            {documents.map((document) => (
              <li
                key={document.key}
                className="flex items-center gap-3 rounded-md border border-line bg-surface px-3 py-2"
              >
                <FileTextIcon className="size-4 shrink-0 text-ink-muted" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[13px] font-medium text-ink">
                    {document.file.name}
                  </span>
                  <span className="text-xs text-ink-muted">
                    {formatFileSize(document.file.size)}
                  </span>
                </span>
                <Badge variant="neutral">
                  {TYPE_LABEL[document.file.type] ?? document.file.type}
                </Badge>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={disabled}
                  onClick={() =>
                    onChange(
                      documents.filter((item) => item.key !== document.key),
                    )
                  }
                  aria-label={`Remove ${document.file.name}`}
                >
                  <XIcon className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {documents.length === 0 ? (
        <p className="flex items-center gap-2 text-xs text-ink-muted">
          <UploadIcon className="size-3.5" />
          At least one document is needed before the application can be
          submitted.
        </p>
      ) : null}
    </Field>
  );
}
