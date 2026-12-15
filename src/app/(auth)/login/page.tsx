import { LoginForm } from "@/components/features/login-form";

export const metadata = { title: "Sign in" };

export default function LoginPage() {
  /*
   * TODO(backend): pass `signIn`, wrapping
   * `supabase.auth.signInWithPassword`. Failures must return
   * `{ ok: false, message }` with the same neutral wording for an unknown
   * account and a wrong password, so the form cannot be used to enumerate
   * accounts.
   */
  return <LoginForm />;
}
