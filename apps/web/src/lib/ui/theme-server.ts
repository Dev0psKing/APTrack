import { cookies } from "next/headers";

import { isThemeMode, THEME_COOKIE, type ThemeMode } from "@/lib/ui/theme-mode";

/**
 * Server-only theme read.
 *
 * Kept in its own module so `theme-mode.ts` stays importable from client
 * components: pulling `next/headers` into that file would break the browser
 * bundle.
 */
export async function readThemeMode(): Promise<ThemeMode> {
  const store = await cookies();
  const value = store.get(THEME_COOKIE)?.value;
  return isThemeMode(value) ? value : "light";
}
