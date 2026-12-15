import type { ReactNode } from "react";

import { ThemeToggle } from "@/components/features/theme-toggle";
import { ShieldCheckIcon } from "@/components/ui/icons";
import { readThemeMode } from "@/lib/ui/theme-server";

/**
 * Authentication shell.
 *
 * Deliberately outside `(app)`: no navigation is rendered before a session
 * exists, so there is nothing to click that would fail authorisation. The theme
 * toggle is present here too, because ADR-002 applies to every role and every
 * screen, including the one before sign-in.
 */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const themeMode = await readThemeMode();

  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <aside className="hidden flex-col justify-between bg-sidebar p-10 text-sidebar-ink lg:flex">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-md bg-sidebar-ink/15">
            <ShieldCheckIcon className="size-5" />
          </span>
          <div>
            <p className="text-sm font-semibold leading-tight">APTrack</p>
            <p className="text-[11px] text-sidebar-ink/70">Staff governance</p>
          </div>
        </div>

        <div className="flex max-w-md flex-col gap-5">
          <p className="text-2xl font-semibold leading-snug tracking-tight">
            Promotion decisions that can be defended, years after the fact.
          </p>
          <ul className="flex flex-col gap-3 text-[13px] leading-relaxed text-sidebar-ink/80">
            <li className="border-l border-sidebar-ink/25 pl-3">
              A versioned policy engine decides eligibility. No model output is involved.
            </li>
            <li className="border-l border-sidebar-ink/25 pl-3">
              Extracted document fields stay advisory until a named reviewer confirms them.
            </li>
            <li className="border-l border-sidebar-ink/25 pl-3">
              Every critical action is written to a tamper-evident, hash-chained audit log.
            </li>
          </ul>
        </div>

        <p className="text-[11px] leading-relaxed text-sidebar-ink/60">
          Synthetic demonstration environment. No real staff records and no real
          institutional documents.
        </p>
      </aside>

      <div className="relative flex items-center justify-center px-4 py-12 sm:px-8">
        <div className="absolute right-4 top-4">
          <ThemeToggle initialMode={themeMode} />
        </div>
        <div className="w-full max-w-sm">{children}</div>
      </div>
    </div>
  );
}
