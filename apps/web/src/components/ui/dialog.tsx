"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";

import { cn } from "@/lib/ui/cn";

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Id of the element that names the dialog. Required. */
  labelledBy: string;
  /** Id of the element that describes the dialog, when one exists. */
  describedBy?: string;
  variant?: "modal" | "sheet";
  /** `wide` is for surfaces that need two columns, such as flag resolution. */
  size?: "default" | "wide";
  /** Element to focus after `showModal()`, overriding the first focusable. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
}

/**
 * Modal surface built on the native `<dialog>` element.
 *
 * `showModal()` gives us the top layer, an inert background, Escape handling,
 * a real focus trap and focus restoration to the trigger — behaviour that is
 * easy to get subtly wrong when written by hand. The skin lives in
 * `src/styles/themes.css`; this component only owns the lifecycle.
 *
 * A `<dialog>` without `open` is `display: none`, so nothing flashes on first
 * paint and closed content is already out of the accessibility tree.
 */
export function Dialog({
  open,
  onOpenChange,
  labelledBy,
  describedBy,
  variant = "modal",
  size = "default",
  initialFocusRef,
  className,
  children,
}: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;

    if (open) {
      if (!node.open) node.showModal();
      // `showModal()` focuses the first focusable descendant. A caller that
      // wants the primary control focused instead can say so explicitly.
      initialFocusRef?.current?.focus();
      return;
    }

    if (node.open) node.close();
  }, [open, initialFocusRef]);

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;

    const handleCancel = (event: Event) => {
      // Escape is a close request, not a browser navigation. The owner of
      // `open` decides what closing means for unsaved input.
      event.preventDefault();
      onOpenChange(false);
    };

    node.addEventListener("cancel", handleCancel);
    return () => node.removeEventListener("cancel", handleCancel);
  }, [onOpenChange]);

  return (
    <dialog
      ref={dialogRef}
      className={cn("ui-dialog", className)}
      data-variant={variant}
      data-size={size}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
    >
      {children}
    </dialog>
  );
}
