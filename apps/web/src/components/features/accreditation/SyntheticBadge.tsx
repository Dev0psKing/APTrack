"use client";

import { useId } from "react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/ui/cn";

/**
 * Synthetic benchmark marker.
 *
 * The UI constraint forbids naming the regulator in the interface, so the
 * explanation says "not official accreditation criteria". The wording stays
 * overridable so the caller can supply approved copy without changing the
 * component.
 */
export const SYNTHETIC_BADGE_LABEL = "SYNTHETIC";
export const SYNTHETIC_BADGE_TOOLTIP =
  "These thresholds are for MVP demonstration only. Not official accreditation criteria.";
export const SYNTHETIC_BADGE_ARIA_LABEL =
  "Synthetic benchmark value - not official accreditation criteria";

export interface SyntheticBadgeProps {
  className?: string;
  tooltip?: string;
  ariaLabel?: string;
}

export function SyntheticBadge({
  className,
  tooltip = SYNTHETIC_BADGE_TOOLTIP,
  ariaLabel = SYNTHETIC_BADGE_ARIA_LABEL,
}: SyntheticBadgeProps) {
  const tooltipId = useId();

  return (
    <span className={cn("group relative inline-flex align-middle", className)}>
      <Badge
        variant="warning"
        role="img"
        aria-label={ariaLabel}
        aria-describedby={tooltipId}
        tabIndex={0}
        className="cursor-help"
      >
        {SYNTHETIC_BADGE_LABEL}
      </Badge>
      <span
        id={tooltipId}
        role="tooltip"
        className="pointer-events-none absolute left-0 top-full z-50 mt-1.5 w-56 max-w-[min(14rem,calc(100vw-2rem))] rounded-md border border-line bg-surface-raised px-2.5 py-2 text-[11px] font-normal normal-case leading-relaxed tracking-normal text-ink opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none"
      >
        {tooltip}
      </span>
    </span>
  );
}
