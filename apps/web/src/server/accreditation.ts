"use server";

import { z } from "zod";

import { getCurrentInstitutionId } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type ProgrammeReadiness = {
  programme_code: string;
  phd_pct_actual: number | null;
  phd_pct_required: number;
  sl_ratio_actual: number | null;
  sl_ratio_required: number;
  gaps: Array<{
    type: string;
    message: string;
    sourceRef: {
      document: string;
      version: string;
      section: string;
    };
  }>;
};

const programmeReadinessSchema: z.ZodType<ProgrammeReadiness> = z.object({
  programme_code: z.string(),
  phd_pct_actual: z.number().nullable(),
  phd_pct_required: z.number(),
  sl_ratio_actual: z.number().nullable(),
  sl_ratio_required: z.number(),
  gaps: z.array(
    z.object({
      type: z.string(),
      message: z.string(),
      sourceRef: z.object({
        document: z.string(),
        version: z.string(),
        section: z.string(),
      }),
    }),
  ),
});

const programmeReadinessListSchema = z.array(programmeReadinessSchema);

/**
 * Read the programme-level accreditation figures for the caller's institution.
 *
 * The tenant comes from the session, never from the caller. The SECURITY
 * DEFINER RPC must re-check `p_institution_id` against
 * `public.current_institution_id()` and the caller's role before returning
 * rows; RLS alone does not protect a function that bypasses it.
 *
 * The RPC payload is validated rather than asserted. A database/TypeScript
 * drift then fails as an explicit integration error instead of reaching the
 * dashboard as a partially shaped object.
 */
export async function getProgrammeReadiness(): Promise<ProgrammeReadiness[]> {
  const supabase = await createSupabaseServerClient();
  const institutionId = await getCurrentInstitutionId(supabase);

  const { data, error } = await supabase.rpc("get_programme_readiness", {
    p_institution_id: institutionId,
  });

  if (error) {
    throw new Error(`ACCREDITATION_QUERY_FAILED: ${error.message}`);
  }

  const parsed = programmeReadinessListSchema.safeParse(data);

  if (!parsed.success) {
    throw new Error(`ACCREDITATION_RESPONSE_INVALID: ${parsed.error.message}`);
  }

  return parsed.data;
}
