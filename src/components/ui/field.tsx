import type { HTMLAttributes, ReactNode } from "react";

import { cn } from "@/lib/ui/cn";

/**
 * Form field scaffolding.
 *
 * The pieces are exported separately on purpose: the error id must be written
 * by the form so `aria-describedby` on the control and the visible message
 * cannot drift apart. Use `aria-invalid` on the control and `data-invalid` on
 * the wrapper together.
 */
export interface FieldProps extends HTMLAttributes<HTMLDivElement> {
  invalid?: boolean;
  children: ReactNode;
}

export function Field({ invalid, className, children, ...props }: FieldProps) {
  return (
    <div
      data-invalid={invalid ? "true" : undefined}
      className={cn("flex flex-col gap-1.5", className)}
      {...props}
    >
      {children}
    </div>
  );
}

export function FieldDescription({
  className,
  ...props
}: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={cn("text-xs leading-relaxed text-ink-muted", className)}
      {...props}
    />
  );
}

/**
 * No `role="alert"` here: several field errors appear at once on submit, and
 * duplicated live regions are noisy. Each error is linked with
 * `aria-describedby`, and React Hook Form focuses the first invalid control.
 * Form-level failures use `<Alert role="alert">` instead.
 */
export function FieldError({
  className,
  ...props
}: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={cn("text-xs font-medium leading-relaxed text-danger", className)}
      {...props}
    />
  );
}

export function FieldRow({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("grid gap-4 sm:grid-cols-2", className)}
      {...props}
    />
  );
}
