import type { ButtonHTMLAttributes } from "react";

import { cn } from "@/lib/ui/cn";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "danger";

export type ButtonSize = "sm" | "md" | "icon";

const BASE =
  "inline-flex shrink-0 select-none items-center justify-center gap-2 rounded-md border font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "border-transparent bg-accent text-accent-ink hover:opacity-90",
  secondary:
    "border-line bg-surface-raised text-ink hover:bg-ink/5",
  outline: "border-line bg-transparent text-ink hover:bg-ink/5",
  ghost: "border-transparent bg-transparent text-ink hover:bg-ink/5",
  danger: "border-transparent bg-danger text-bg hover:opacity-90",
};

const SIZE: Record<ButtonSize, string> = {
  sm: "h-8 px-2.5 text-[13px]",
  md: "h-9 px-3.5 text-sm",
  icon: "size-8 p-0",
};

export interface ButtonVariantOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
}

/**
 * Shared class string so a `<Link>` can look like a button without nesting an
 * interactive element inside another one.
 */
export function buttonClasses({
  variant = "secondary",
  size = "md",
  className,
}: ButtonVariantOptions = {}): string {
  return cn(BASE, VARIANT[variant], SIZE[size], className);
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  ButtonVariantOptions;

export function Button({
  variant = "secondary",
  size = "md",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClasses({ variant, size, className })}
      {...props}
    />
  );
}
