import type { HTMLAttributes, ReactNode } from "react";

import { cn } from "@/lib/ui/cn";

import {
  AlertTriangleIcon,
  CheckIcon,
  InfoIcon,
  LockIcon,
} from "./icons";

export type AlertTone = "info" | "success" | "warning" | "danger" | "locked";

const TONE: Record<
  AlertTone,
  { root: string; icon: string; Icon: typeof InfoIcon; label: string }
> = {
  info: {
    root: "border-line bg-surface-raised text-ink",
    icon: "text-accent",
    Icon: InfoIcon,
    label: "Information",
  },
  success: {
    root: "border-success/35 bg-success/10 text-ink",
    icon: "text-success",
    Icon: CheckIcon,
    label: "Success",
  },
  warning: {
    root: "border-warning/40 bg-warning/12 text-ink",
    icon: "text-warning",
    Icon: AlertTriangleIcon,
    label: "Warning",
  },
  danger: {
    root: "border-danger/35 bg-danger/10 text-ink",
    icon: "text-danger",
    Icon: AlertTriangleIcon,
    label: "Error",
  },
  locked: {
    root: "border-line bg-ink/5 text-ink",
    icon: "text-ink-muted",
    Icon: LockIcon,
    label: "Restricted",
  },
};

export interface AlertProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  tone?: AlertTone;
  title?: ReactNode;
  children?: ReactNode;
}

/**
 * Callout. Errors announce themselves immediately; every other tone is a
 * polite status, because it usually accompanies a completed action rather than
 * a failure the user must act on.
 */
export function Alert({
  tone = "info",
  title,
  className,
  children,
  role,
  ...props
}: AlertProps) {
  const { root, icon, Icon: ToneIcon, label } = TONE[tone];

  return (
    <div
      role={role ?? (tone === "danger" ? "alert" : "status")}
      className={cn("flex gap-3 rounded-md border p-3.5", root, className)}
      {...props}
    >
      <ToneIcon className={cn("mt-0.5 size-4 shrink-0", icon)} />
      <div className="flex min-w-0 flex-col gap-1">
        <span className="sr-only">{label}: </span>
        {title ? (
          <p className="text-[13px] font-semibold leading-snug text-ink">
            {title}
          </p>
        ) : null}
        {children ? (
          <div className="text-[13px] leading-relaxed text-ink-muted">
            {children}
          </div>
        ) : null}
      </div>
    </div>
  );
}
