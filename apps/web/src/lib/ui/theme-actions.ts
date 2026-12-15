"use server";

import { cookies } from "next/headers";

import {
  THEME_COOKIE,
  THEME_COOKIE_MAX_AGE_SECONDS,
  type ThemeMode,
} from "@/lib/ui/theme-mode";

/**
 * Persist the light/dark choice (ADR-002 decision 6).
 *
 * Called from the toggle through `startTransition`. The client flips
 * `data-theme` on the document element at the same time, so the tree is never
 * remounted and a half-filled form keeps its values and scroll position
 * (acceptance step 8). No route is revalidated for the same reason; the next
 * full request reads the cookie server-side and paints the right tokens.
 */
export async function setThemeMode(mode: ThemeMode): Promise<void> {
  const store = await cookies();

  store.set(THEME_COOKIE, mode === "dark" ? "dark" : "light", {
    path: "/",
    maxAge: THEME_COOKIE_MAX_AGE_SECONDS,
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  });
}
