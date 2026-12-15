/**
 * Theme cookie contract.
 *
 * Kept out of the `"use server"` module because a server-action file may only
 * export async functions. The root layout and the toggle action both import the
 * name from here, so the cookie cannot drift between the two.
 */

export type ThemeMode = "light" | "dark";

export const THEME_COOKIE = "theme";

export const THEME_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export function isThemeMode(value: string | undefined): value is ThemeMode {
  return value === "light" || value === "dark";
}
