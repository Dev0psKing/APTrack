"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { cn } from "@/lib/ui/cn";

export type NavHref =
  | "/staff"
  | "/applications"
  | "/applications/new"
  | "/extractions"
  | "/audit";

/**
 * Navigation link.
 *
 * `aria-current="page"` is what tells a screen reader where it is; the colour
 * change is the visual duplicate of that, never the only signal. Nested routes
 * (`/applications/new`) keep the parent item marked.
 */
export function NavLink({
  href,
  label,
  icon,
  tone = "sidebar",
}: {
  href: NavHref;
  label: string;
  icon: ReactNode;
  tone?: "sidebar" | "inline";
}) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);

  const classes =
    tone === "sidebar"
      ? cn(
          "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium transition-colors duration-150",
          active
            ? "bg-sidebar-ink/15 text-sidebar-ink"
            : "text-sidebar-ink/75 hover:bg-sidebar-ink/10 hover:text-sidebar-ink",
        )
      : cn(
          "inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-150",
          active
            ? "bg-ink/8 text-ink"
            : "text-ink-muted hover:bg-ink/5 hover:text-ink",
        );

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={classes}
    >
      <span className="shrink-0" aria-hidden="true">
        {icon}
      </span>
      <span className="truncate">{label}</span>
    </Link>
  );
}
