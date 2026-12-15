import type {
  HTMLAttributes,
  TableHTMLAttributes,
  TdHTMLAttributes,
  ThHTMLAttributes,
} from "react";

import { cn } from "@/lib/ui/cn";

/**
 * Dense table primitives.
 *
 * `type="button"` is not relevant here, but `scope` is: every header cell
 * declares `scope="col"` by default so screen readers announce the column for
 * each datum without a hand-written `headers` attribute.
 */

export function TableContainer({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  /*
   * `contain:paint` is not decorative. Chromium counts the overflow of a
   * horizontal scroll container towards the document scroll width, so a wide
   * `min-w-[64rem]` table made the whole page pannable into empty space. Making
   * the container a paint container bounds that overflow at the container while
   * leaving its own horizontal scroll intact.
   */
  return (
    <div
      className={cn(
        "w-full overflow-x-auto contain-paint rounded-lg border border-line bg-surface",
        className,
      )}
      {...props}
    />
  );
}

export function Table({
  className,
  ...props
}: TableHTMLAttributes<HTMLTableElement>) {
  return <table className={cn("ui-table", className)} {...props} />;
}

export function TableHead({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={className} {...props} />;
}

export function TableBody({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={className} {...props} />;
}

export function TableRow({
  className,
  ...props
}: HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      className={cn("transition-colors duration-100 hover:bg-ink/5", className)}
      {...props}
    />
  );
}

export function TableHeader({
  scope = "col",
  className,
  ...props
}: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope={scope}
      className={cn("px-3 py-2.5 text-left align-bottom", className)}
      {...props}
    />
  );
}

export function TableCell({
  className,
  ...props
}: TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td className={cn("px-3 py-2.5 align-top", className)} {...props} />
  );
}

export function TableCaption({
  className,
  ...props
}: HTMLAttributes<HTMLTableCaptionElement>) {
  return (
    <caption
      className={cn("px-3 py-2.5 text-left text-xs text-ink-muted", className)}
      {...props}
    />
  );
}
