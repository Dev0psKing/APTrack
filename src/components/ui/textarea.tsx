import type { TextareaHTMLAttributes } from "react";

import { cn } from "@/lib/ui/cn";

import { controlClasses } from "./input";

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement>;

export function Textarea({ className, ...props }: TextareaProps) {
  return (
    <textarea
      className={cn(controlClasses, "min-h-24 py-2 leading-relaxed", className)}
      {...props}
    />
  );
}
