import type { HTMLAttributes } from "react";

import { cn } from "@/lib/ui/cn";

/**
 * Badges carry a status, so they are rectangular, uppercase and monospaced.
 *
 * Contrast: each variant pairs a strong foreground token with a 12% tint of the
 * same token over the surface. Both tokens are contrast-clamped in
 * `src/lib/theme.ts` against every background they can appear on, so every
 * pairing here clears WCAG AA in both modes.
 */
export type BadgeVariant =
  | "neutral"
  | "accent"
  | "success"
  | "warning"
  | "danger";

const BASE =
  "inline-flex items-center gap-1 whitespace-nowrap rounded-[2px] border px-1.5 py-[2px] font-mono text-[10.5px] font-medium uppercase leading-[1.5] tracking-[0.09em]";

const VARIANT: Record<BadgeVariant, string> = {
  neutral: "border-line bg-ink/5 text-ink-muted",
  accent: "border-accent/35 bg-accent/12 text-accent",
  success: "border-success/35 bg-success/12 text-success",
  warning: "border-warning/40 bg-warning/14 text-warning",
  danger: "border-danger/35 bg-danger/12 text-danger",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({ variant = "neutral", className, ...props }: BadgeProps) {
  return (
    <span className={cn(BASE, VARIANT[variant], className)} {...props} />
  );
}
