import { createSupabaseServerClient } from "@/lib/supabase/server";

type ServerSupabaseClient = Awaited<
  ReturnType<typeof createSupabaseServerClient>
>;

/**
 * Resolve the caller's institution from the JWT through the database helper
 * `public.current_institution_id()`.
 *
 * The helper returns null for a missing or malformed claim. An unauthenticated
 * request fails here instead of being passed to an RPC as a null uuid, so a
 * caller without a tenant never reaches the data layer.
 */
export async function getCurrentInstitutionId(
  client?: ServerSupabaseClient,
): Promise<string> {
  const supabase = client ?? (await createSupabaseServerClient());
  const { data, error } = await supabase.rpc("current_institution_id");

  if (error) {
    throw new Error(`SESSION_QUERY_FAILED: ${error.message}`);
  }

  if (typeof data !== "string" || data.length === 0) {
    throw new Error("SESSION_MISSING_INSTITUTION");
  }

  return data;
}
