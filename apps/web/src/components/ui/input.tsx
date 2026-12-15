import type { InputHTMLAttributes } from "react";

import { cn } from "@/lib/ui/cn";

const CONTROL =
  "w-full rounded-md border border-line bg-surface px-3 text-sm text-ink shadow-none transition-colors duration-150 placeholder:text-ink-muted/70 disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-danger aria-invalid:ring-1 aria-invalid:ring-danger/40";

export type InputProps = InputHTMLAttributes<HTMLInputElement>;

export function Input({ className, ...props }: InputProps) {
  return <input className={cn(CONTROL, "h-9", className)} {...props} />;
}

export { CONTROL as controlClasses };
