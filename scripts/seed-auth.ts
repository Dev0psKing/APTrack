// scripts/seed-auth.ts
//
// Provisions the six synthetic demo auth accounts that supabase/seed.sql
// resolves before inserting user_roles and staff_records.
//
// Authorization metadata is deliberately omitted: RLS reads role,
// institution_id and department_id from auth.jwt() -> 'app_metadata', which
// public.custom_access_token_hook() derives from public.user_roles. The seed
// writes user_roles after these accounts exist.
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const DEMO_PASSWORD = "synthetic-password-1";

const DEMO_ACCOUNTS = [
  "admin@a.test",
  "hod@a.test",
  "faculty@a.test",
  "admin@b.test",
  "hod@b.test",
  "faculty@b.test",
] as const;

async function seedAuth(): Promise<void> {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    throw new Error(
      "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set to provision demo auth accounts.",
    );
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  for (const email of DEMO_ACCOUNTS) {
    const { error } = await supabase.auth.admin.createUser({
      email,
      password: DEMO_PASSWORD,
      email_confirm: true,
    });

    if (error) {
      if (error.code === "user_already_exists" || error.code === "email_exists") {
        console.log(`exists  ${email}`);
        continue;
      }
      throw new Error(`Failed to create ${email}: ${error.message}`);
    }

    console.log(`created ${email}`);
  }

  console.log(`Auth accounts provisioned (${DEMO_ACCOUNTS.length} demo accounts).`);
}

seedAuth().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
