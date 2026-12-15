"use client";

import { useId, type ReactNode } from "react";

import { cn } from "@/lib/ui/cn";

import { Dialog } from "./dialog";
import { XIcon } from "./icons";

export interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Short context line above the title, for example a record type. */
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}

/**
 * Slide-over for record detail. Same native-dialog foundation as `Dialog`, so
 * focus management and Escape behave identically; only the geometry differs.
 *
 * Focus returns to the control that opened the sheet when it closes, which is
 * what a keyboard user expects after inspecting a table row.
 */
export function Sheet({
  open,
  onOpenChange,
  eyebrow,
  title,
  description,
  footer,
  className,
  children,
}: SheetProps) {
  const titleId = useId();
  const descriptionId = useId();

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      variant="sheet"
      labelledBy={titleId}
      describedBy={description ? descriptionId : undefined}
      className={className}
    >
      <div className="flex h-dvh flex-col">
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="flex min-w-0 flex-col gap-1">
            {eyebrow ? (
              <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-ink-muted">
                {eyebrow}
              </p>
            ) : null}
            <h2
              id={titleId}
              className="text-base font-semibold tracking-tight text-ink"
            >
              {title}
            </h2>
            {description ? (
              <p
                id={descriptionId}
                className="text-[13px] leading-relaxed text-ink-muted"
              >
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close panel"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-transparent text-ink-muted transition-colors duration-150 hover:bg-ink/5 hover:text-ink"
          >
            <XIcon className="size-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4">
          {children}
        </div>

        {footer ? (
          <footer
            className={cn(
              "flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3",
            )}
          >
            {footer}
          </footer>
        ) : null}
      </div>
    </Dialog>
  );
}
