import type { ReactNode } from "react";

import { cn } from "@/lib/ui/cn";

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-3 px-6 py-14 text-center",
        className,
      )}
    >
      {icon ? (
        <span className="flex size-10 items-center justify-center rounded-md border border-line bg-surface-raised text-ink-muted">
          {icon}
        </span>
      ) : null}
      <p className="text-sm font-semibold tracking-tight text-ink">{title}</p>
      <div className="max-w-sm text-[13px] leading-relaxed text-ink-muted">
        {description}
      </div>
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  );
}
