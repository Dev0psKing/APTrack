import type { HTMLAttributes } from "react";

import { cn } from "@/lib/ui/cn";

/**
 * Loading placeholder. Hidden from assistive technology: the surrounding
 * region carries `aria-busy` and a status message, so a screen reader is not
 * walked through anonymous boxes.
 */
export function Skeleton({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "animate-pulse rounded-sm bg-ink/10 motion-reduce:animate-none",
        className,
      )}
      {...props}
    />
  );
}
