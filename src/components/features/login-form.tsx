"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";

/**
 * Sign-in form.
 *
 * The action is injected, not imported: authentication is a Backend
 * deliverable, and this component must not invent a session. Validation is
 * local and written to be actionable — it says what to check, not that the
 * input is "invalid".
 */
const schema = z.object({
  email: z.email({
    message:
      "Enter the email address your institution issued, for example name@a.test.",
  }),
  password: z.string().min(8, {
    message:
      "Passwords are at least 8 characters. Check the password and try again.",
  }),
});

type SignInValues = z.infer<typeof schema>;

export function LoginForm({
  signIn,
}: {
  signIn?: (values: SignInValues) => Promise<{ ok: boolean; message?: string }>;
}) {
  const [notice, setNotice] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignInValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", password: "" },
  });

  async function onSubmit(values: SignInValues) {
    setNotice(null);

    if (!signIn) {
      setNotice(
        "Sign-in is not connected in this build. Nothing was sent. The Backend agent wires the Supabase password grant and the access-token hook; until then use the demo screens in the app.",
      );
      return;
    }

    const result = await signIn(values);
    if (!result.ok) {
      setNotice(
        result.message ??
          "That email and password combination was not accepted. Check both and try again.",
      );
    }
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit(onSubmit)}
      className="flex flex-col gap-5"
      aria-describedby={notice ? "sign-in-notice" : undefined}
    >
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight text-ink">
          Sign in
        </h1>
        <p className="text-[13px] leading-relaxed text-ink-muted">
          Use the account your institution created. Your role and department
          come from that account, not from this form.
        </p>
      </div>

      {notice ? (
        <Alert tone="warning" title="Sign-in could not be completed" id="sign-in-notice">
          {notice}
        </Alert>
      ) : null}

      <Field invalid={Boolean(errors.email)}>
        <Label htmlFor="email">Institutional email</Label>
        <Input
          id="email"
          type="email"
          inputMode="email"
          autoComplete="username"
          placeholder="name@a.test"
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? "email-error" : undefined}
          {...register("email")}
        />
        {errors.email ? (
          <FieldError id="email-error">{errors.email.message}</FieldError>
        ) : null}
      </Field>

      <Field invalid={Boolean(errors.password)}>
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          type="password"
          autoComplete="current-password"
          aria-invalid={errors.password ? true : undefined}
          aria-describedby={errors.password ? "password-error" : undefined}
          {...register("password")}
        />
        {errors.password ? (
          <FieldError id="password-error">{errors.password.message}</FieldError>
        ) : (
          <FieldDescription>
            Password resets are handled by your institution&rsquo;s Central
            Admin.
          </FieldDescription>
        )}
      </Field>

      <Button type="submit" variant="primary" disabled={isSubmitting}>
        {isSubmitting ? <Spinner label="Signing in" /> : null}
        {isSubmitting ? "Signing in" : "Sign in"}
      </Button>

      <p className="text-[11px] leading-relaxed text-ink-muted">
        Access is scoped by Row Level Security. A wrong role is an
        administration problem, not something this screen can change.
      </p>
    </form>
  );
}
