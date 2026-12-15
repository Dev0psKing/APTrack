import type { LabelHTMLAttributes } from "react";

import { cn } from "@/lib/ui/cn";

export type LabelProps = LabelHTMLAttributes<HTMLLabelElement>;

export function Label({ className, ...props }: LabelProps) {
  return (
    <label
      className={cn("text-[13px] font-medium leading-snug text-ink", className)}
      {...props}
    />
  );
}
