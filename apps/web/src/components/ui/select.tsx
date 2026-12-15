import type { SelectHTMLAttributes } from "react";

import { cn } from "@/lib/ui/cn";

import { ChevronDownIcon } from "./icons";
import { controlClasses } from "./input";

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement>;

/**
 * A native `<select>`. It keeps the platform picker, keyboard behaviour and
 * mobile affordance instead of reimplementing a listbox, which is the
 * accessible default for a short, fixed option set.
 */
export function Select({ className, children, ...props }: SelectProps) {
  return (
    <div className="relative">
      <select
        className={cn(
          controlClasses,
          "h-9 appearance-none pr-9",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDownIcon className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted" />
    </div>
  );
}
