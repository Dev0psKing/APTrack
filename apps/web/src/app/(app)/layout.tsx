import type { ReactNode } from "react";

import { AppShell } from "@/components/features/app-shell";
import { DEMO_SESSION } from "@/lib/ui/demo-data";
import { readThemeMode } from "@/lib/ui/theme-server";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const themeMode = await readThemeMode();

  /*
   * TODO(backend): replace `DEMO_SESSION` with the session resolved from the
   * request-scoped Supabase client (`createServerClient` + `getUser`). This
   * layout is the only place that knows where the session comes from; every
   * screen below it already takes role and institution as props.
   */
  const session = DEMO_SESSION;

  return (
    <AppShell session={session} themeMode={themeMode}>
      {children}
    </AppShell>
  );
}
