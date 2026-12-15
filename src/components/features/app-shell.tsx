import type { ReactNode } from "react";

import { NavLink, type NavHref } from "@/components/features/nav-link";
import { ThemeToggle } from "@/components/features/theme-toggle";
import { Badge } from "@/components/ui/badge";
import {
  ClipboardIcon,
  ScanIcon,
  ShieldCheckIcon,
  UsersIcon,
} from "@/components/ui/icons";
import { initialsOf } from "@/lib/ui/format";
import type { ThemeMode } from "@/lib/ui/theme-mode";
import {
  describeScope,
  ROLE_LABEL,
  type Role,
  type Session,
} from "@/lib/ui/view-types";

interface NavItem {
  href: NavHref;
  label: string;
  icon: ReactNode;
  /** Copy of the roles column in `docs/permissions-matrix.md`. */
  roles: Role[];
}

/**
 * Navigation is the first place the permissions matrix becomes visible. A
 * surface a role cannot read is not rendered, not merely disabled: hiding it
 * keeps the count of "no" answers identical to the contract, and RLS still
 * enforces the same rule at the database.
 */
const NAV_ITEMS: NavItem[] = [
  {
    href: "/staff",
    label: "Staff Registry",
    icon: <UsersIcon className="size-4" />,
    roles: ["faculty", "hod", "central_admin"],
  },
  {
    href: "/applications",
    label: "Promotion Applications",
    icon: <ClipboardIcon className="size-4" />,
    roles: ["faculty", "hod", "central_admin"],
  },
  {
    href: "/extractions",
    label: "AI Extraction Queue",
    icon: <ScanIcon className="size-4" />,
    roles: ["central_admin"],
  },
  {
    href: "/audit",
    label: "Tamper-Evident Audit Log",
    icon: <ShieldCheckIcon className="size-4" />,
    roles: ["central_admin"],
  },
];

function scopeLabel(session: Session): string {
  return describeScope(session);
}

export function AppShell({
  session,
  themeMode,
  children,
}: {
  session: Session;
  themeMode: ThemeMode;
  children: ReactNode;
}) {
  const items = NAV_ITEMS.filter((item) => item.roles.includes(session.role));

  return (
    <div className="min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:border focus:border-line focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-ink"
      >
        Skip to content
      </a>

      <div className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className="hidden border-r border-line bg-sidebar text-sidebar-ink lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
          <div className="flex items-center gap-2.5 px-4 py-4">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-sidebar-ink/15">
              <ShieldCheckIcon className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold leading-tight">
                {session.institution.name}
              </p>
              <p className="text-[11px] text-sidebar-ink/70">
                Staff governance
              </p>
            </div>
          </div>

          <nav aria-label="Primary" className="flex-1 overflow-y-auto px-2 py-2">
            <ul className="flex flex-col gap-0.5">
              {items.map((item) => (
                <li key={item.href}>
                  <NavLink
                    href={item.href}
                    label={item.label}
                    icon={item.icon}
                  />
                </li>
              ))}
            </ul>
          </nav>

          <div className="border-t border-sidebar-ink/15 px-4 py-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-sidebar-ink/60">
              Scope
            </p>
            <p className="mt-1 text-xs leading-relaxed text-sidebar-ink/80">
              {scopeLabel(session)}
            </p>
          </div>
        </aside>

        <div className="flex min-w-0 flex-col">
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-bg px-4 sm:px-6">
            <p className="min-w-0 truncate text-[13px] font-semibold text-ink lg:hidden">
              {session.institution.name}
            </p>

            <div className="ml-auto flex items-center gap-3">
              {/*
                The wrapper carries the responsive display, not the Badge:
                `cn()` joins classes and cannot resolve `inline-flex` against
                `hidden`, so the badge itself must keep one display value.
              */}
              <span className="hidden sm:block">
                <Badge variant="neutral">Synthetic demo data</Badge>
              </span>
              <ThemeToggle initialMode={themeMode} />
              <span aria-hidden="true" className="h-6 w-px bg-line" />
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="flex size-8 items-center justify-center rounded-md border border-line bg-surface-raised font-mono text-[11px] font-semibold text-ink-muted"
                >
                  {initialsOf(session.user.name)}
                </span>
                <span className="hidden flex-col leading-tight md:flex">
                  <span className="text-[13px] font-medium text-ink">
                    {session.user.name}
                  </span>
                  <span className="text-[11px] text-ink-muted">
                    {ROLE_LABEL[session.role]}
                  </span>
                </span>
              </div>
            </div>
          </header>

          <nav
            aria-label="Primary"
            className="border-b border-line bg-surface px-3 py-2 lg:hidden"
          >
            <ul className="flex items-center gap-1 overflow-x-auto">
              {items.map((item) => (
                <li key={item.href}>
                  <NavLink
                    href={item.href}
                    label={item.label}
                    icon={item.icon}
                    tone="inline"
                  />
                </li>
              ))}
            </ul>
          </nav>

          <main
            id="main"
            className="flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8"
          >
            <div className="mx-auto flex w-full max-w-[86rem] flex-col gap-6">
              {children}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
