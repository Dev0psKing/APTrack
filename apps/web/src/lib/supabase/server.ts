import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/**
 * Request-scoped Supabase client for server code (ADR-001).
 *
 * The client forwards the caller's cookies so PostgREST evaluates RLS as the
 * `authenticated` role. It is created per request and never cached across
 * requests.
 *
 * `setAll` writes refreshed auth cookies when the caller is a Server Function
 * or Route Handler. During Server Component rendering Next.js does not allow
 * cookie writes, so the documented @supabase/ssr fallback ignores the write and
 * the next mutating request refreshes the session.
 */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (cookiesToSet) => {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // A Server Component cannot write cookies. The session is
            // refreshed on the next Server Function or Route Handler request.
          }
        },
      },
    },
  );
}
