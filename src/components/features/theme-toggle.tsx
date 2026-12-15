"use client";

import { useState, useTransition } from "react";

import { MoonIcon, SunIcon } from "@/components/ui/icons";
import { cn } from "@/lib/ui/cn";
import { setThemeMode } from "@/lib/ui/theme-actions";
import type { ThemeMode } from "@/lib/ui/theme-mode";

/**
 * Light/dark switch.
 *
 * The document attribute flips synchronously and the cookie is persisted
 * through a Server Action. There is no `router.refresh()` and no remount, so a
 * half-filled form keeps its values and scroll position (acceptance step 8).
 * If persistence fails, the visual state is rolled back and announced rather
 * than leaving the reader with a theme that will not survive a reload.
 */
export function ThemeToggle({ initialMode }: { initialMode: ThemeMode }) {
  const [mode, setMode] = useState<ThemeMode>(initialMode);
  const [message, setMessage] = useState("");
  const [, startTransition] = useTransition();

  function apply(next: ThemeMode) {
    if (next === mode) return;

    const previous = mode;
    setMode(next);
    document.documentElement.dataset.theme = next;
    setMessage(`Theme set to ${next}.`);

    startTransition(async () => {
      try {
        await setThemeMode(next);
      } catch {
        setMode(previous);
        document.documentElement.dataset.theme = previous;
        setMessage(
          "That choice could not be saved. It is back to the previous theme and will not persist after a reload.",
        );
      }
    });
  }

  return (
    <div
      role="group"
      aria-label="Colour theme"
      className="flex items-center gap-0.5 rounded-md border border-line bg-surface p-0.5"
    >
      {(["light", "dark"] as const).map((value) => {
        const active = mode === value;
        return (
          <button
            key={value}
            type="button"
            onClick={() => apply(value)}
            aria-pressed={active}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-[3px] px-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] transition-colors duration-150",
              active
                ? "bg-ink/10 text-ink"
                : "text-ink-muted hover:bg-ink/5 hover:text-ink",
            )}
          >
            {value === "light" ? (
              <SunIcon className="size-3.5" />
            ) : (
              <MoonIcon className="size-3.5" />
            )}
            {value === "light" ? "Light" : "Dark"}
          </button>
        );
      })}
      <span aria-live="polite" className="sr-only">
        {message}
      </span>
    </div>
  );
}
