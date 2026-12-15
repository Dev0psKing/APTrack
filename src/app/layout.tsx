import type { Metadata } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";

import { DEFAULT_BRAND, resolveTheme, toCssBlock, type ThemeMode } from "@/lib/theme";
import "@/styles/globals.css";

export const metadata: Metadata = {
  title: "APTrack",
  description:
    "Staff governance and accreditation readiness for Nigerian universities.",
};

const THEME_COOKIE = "theme";

/**
 * ADR-002 decision 1: light is the default and the active mode is read from a
 * cookie on the server, so the first paint already has the right tokens. There
 * is no client-side theme fetch and therefore no flash of the wrong theme.
 */
async function activeMode(): Promise<ThemeMode> {
  const store = await cookies();
  return store.get(THEME_COOKIE)?.value === "dark" ? "dark" : "light";
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const mode = await activeMode();

  // Until the staff registry lands, no institution is connected, so the shell
  // resolves against the neutral default rather than impersonating a tenant.
  const brand = DEFAULT_BRAND;
  const light = resolveTheme(brand, "light");
  const dark = resolveTheme(brand, "dark");

  const themeCss = [
    `:root[data-theme="light"]{${toCssBlock(light)}}`,
    `:root[data-theme="dark"]{${toCssBlock(dark)}}`,
    // Print forces the light set regardless of the active theme.
    `@media print{:root[data-theme="dark"]{${toCssBlock(light)}}}`,
  ].join("");

  return (
    <html lang="en" data-theme={mode} suppressHydrationWarning>
      <head>
        <style dangerouslySetInnerHTML={{ __html: themeCss }} />
      </head>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
