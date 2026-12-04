import { useMutation } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router";
import { apiErrorMessage } from "../api/error-message";
import { ApiRequestError } from "../api/request-error";
import { signUpWithEmail } from "../auth/auth-api";
import { AuthLayout } from "../auth/AuthLayout";
import { AuthNotice } from "../auth/AuthNotice";
import { EmailField, PasswordField } from "../auth/fields";
import { FormError } from "../auth/FormError";
import { useTurnstile } from "../auth/use-turnstile";

type SignUpInput = { email: string; password: string; turnstileToken: string };

export default function SignupPage() {
  const { t } = useTranslation();
  const turnstile = useTurnstile();
  const signUp = useMutation({
    mutationFn: ({ email, password, turnstileToken }: SignUpInput) => signUpWithEmail(email, password, turnstileToken),
    // A Turnstile token works once; a new attempt needs a new one.
    onError: turnstile.reset,
  });
  const errorCode = signUp.error instanceof ApiRequestError ? signUp.error.code : null;
  const emailTaken = errorCode === "EMAIL_TAKEN";

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!turnstile.token) return;
    const form = new FormData(event.currentTarget);
    signUp.mutate({ email: String(form.get("email")), password: String(form.get("password")), turnstileToken: turnstile.token });
  }

  if (signUp.isSuccess) {
    return (
      <AuthLayout eyebrow={t("auth.signup.eyebrow")} title={t("pages.signup.title")}>
        <AuthNotice
          title={t("auth.signup.checkEmailTitle")}
          body={t("auth.signup.checkEmailBody", { email: signUp.variables.email })}
        >
          <p className="muted mt-2 mb-0 text-sm">{t("auth.signup.checkEmailHint")}</p>
        </AuthNotice>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout eyebrow={t("auth.signup.eyebrow")} title={t("pages.signup.title")} subtitle={t("auth.signup.subtitle")}>
      <form onSubmit={handleSubmit}>
        <EmailField
          id="email"
          label={t("auth.emailLabel")}
          className="mb-5"
          invalid={emailTaken}
          describedBy={emailTaken ? "email-error" : undefined}
        >
          {emailTaken && <EmailTakenError />}
        </EmailField>
        <PasswordField
          id="password"
          label={t("auth.passwordLabel")}
          autoComplete="new-password"
          describedBy="password-hint"
        >
          <p id="password-hint" className="mono muted mt-2 mb-0 text-[11px]">
            {t("auth.passwordHint")}
          </p>
        </PasswordField>
        <div ref={turnstile.containerRef} className="mt-6 min-h-[65px]" />
        {signUp.isError && !emailTaken && <FormError>{apiErrorMessage(t, signUp.error)}</FormError>}
        <button type="submit" className="btn btn-lg mt-[26px] w-full" disabled={!turnstile.token || signUp.isPending}>
          {t("auth.signup.submit")}
        </button>
      </form>
      <p className="mt-[26px] mb-0 text-center text-[15px]">
        {t("auth.signup.haveAccount")}{" "}
        <Link to="/login" className="font-bold">
          {t("auth.signup.logIn")}
        </Link>
      </p>
    </AuthLayout>
  );
}

function EmailTakenError() {
  return (
    <FormError id="email-error">
      <Trans i18nKey="auth.signup.emailTaken" components={{ login: <Link to="/login" className="font-bold" /> }} />
    </FormError>
  );
}
