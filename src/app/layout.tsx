import type { Metadata } from "next";
import type { ReactNode } from "react";

import { DEFAULT_BRAND, resolveTheme, toCssBlock } from "@/lib/theme";
import { readThemeMode } from "@/lib/ui/theme-server";
import "@/styles/globals.css";

export const metadata: Metadata = {
  title: {
    default: "APTrack",
    template: "%s · APTrack",
  },
  description:
    "Staff governance and accreditation readiness for Nigerian universities.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const mode = await readThemeMode();

  // Until the institution config lands in the request path, the shell resolves
  // against the neutral default rather than impersonating a tenant. ADR-002
  // decision 2 keeps the brand in the `institutions` row, not in a preset list.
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
