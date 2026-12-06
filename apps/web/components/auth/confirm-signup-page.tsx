import { Button, Input, Label, Loading, SkeletonText } from "@anygriddb/ui";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useErrorText } from "../../lib/errors";
import { trpc, useTRPC } from "../../lib/trpc";
import { LoadFailed } from "../shell/load-failed";
import { AuthFrame } from "./auth-frame";

/**
 * Opening the link a sign-up mailed (ADR 0058). The address is proved by
 * the link, the person by the password chosen at sign-up: the account is
 * made then, and the person signed in. Whoever holds the mailbox may
 * instead choose a password and a name here (ADR 0176): a sign-up someone
 * else made with the address does not keep its holder out. A link the
 * instance's policy now refuses says so at once.
 */
export function ConfirmSignupPage({ token }: { token: string }) {
  const { t } = useLingui();
  const errorText = useErrorText();
  const api = useTRPC();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const link = useQuery({
    ...api.auth.signupLink.queryOptions({ token }),
    retry: false,
  });
  const [choosing, setChoosing] = useState(false);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const email = link.data?.valid ? link.data.email : "";
  const minLength = link.data?.valid ? link.data.passwordMinLength : 12;
  return (
    <AuthFrame>
      <h1 className="mb-6 text-display font-semibold">{t`Confirm your address`}</h1>
      {link.isLoading ? (
        <Loading>
          <SkeletonText />
        </Loading>
      ) : null}
      {link.isError ? (
        <LoadFailed error={link.error} onRetry={() => void link.refetch()} />
      ) : null}
      {link.data && !link.data.valid ? (
        <div className="flex flex-col gap-3">
          <p role="alert" className="text-sm">
            {t`This link no longer works: it was used, it expired, or the account exists already. Sign in, or create an account again.`}
          </p>
          <Link className="text-sm text-primary hover:underline" to="/login">
            {t`Back to sign-in`}
          </Link>
        </div>
      ) : link.data?.valid && link.data.refusal ? (
        // The policy holds when the account is made: the link says why it
        // would now be refused before a password is asked for nothing.
        <div className="flex flex-col gap-3">
          <p role="alert" className="text-sm">
            {link.data.refusal === "signup_closed"
              ? t`Sign-up has closed on this instance since you asked, so this link can no longer create your account. An administrator can create it for you.`
              : link.data.refusal === "signup_domain_not_allowed"
                ? t`This instance now takes sign-ups only from its organization's addresses, so this link can no longer create your account. An administrator can create it for you.`
                : t`Accounts on this instance now come from your organization's sign-in, so this link can no longer create one. Sign in with it.`}
          </p>
          <Link className="text-sm text-primary hover:underline" to="/login">
            {t`Back to sign-in`}
          </Link>
        </div>
      ) : link.data?.valid ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (choosing && password !== again) {
              setError(t`The two passwords differ`);
              return;
            }
            setBusy(true);
            setError("");
            trpc.auth.confirmSignup
              .mutate(
                choosing
                  ? { token, newPassword: password, displayName: name }
                  : { token, password },
              )
              .then(async () => {
                await queryClient.invalidateQueries();
                await navigate({ to: "/welcome", replace: true });
              })
              .catch((cause: unknown) => setError(errorText(cause)))
              .finally(() => setBusy(false));
          }}
        >
          {choosing ? (
            <>
              <p className="text-sm">
                {t`To create the account of ${email}, choose its display name and password. Any password given when signing up is not kept.`}
              </p>
              <Label htmlFor="confirm-name">{t`Display name`}</Label>
              <Input
                id="confirm-name"
                autoComplete="name"
                required
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <Label htmlFor="confirm-new-password">{t`New password`}</Label>
              <Input
                id="confirm-new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={minLength}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <Label htmlFor="confirm-again">{t`New password, again`}</Label>
              <Input
                id="confirm-again"
                type="password"
                autoComplete="new-password"
                required
                minLength={minLength}
                value={again}
                onChange={(event) => setAgain(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                {t`At least ${{ minLength }} characters, and not a common password.`}
              </p>
            </>
          ) : (
            <>
              <p className="text-sm">
                {t`To create the account of ${email}, enter the password you chose when signing up.`}
              </p>
              <Label htmlFor="confirm-password">{t`Password`}</Label>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </>
          )}
          <Button type="submit" disabled={busy}>
            {t`Create my account`}
          </Button>
          <button
            type="button"
            className="self-start text-sm text-primary hover:underline"
            onClick={() => {
              setChoosing(!choosing);
              setPassword("");
              setAgain("");
              setError("");
            }}
          >
            {choosing
              ? t`Enter the password given when signing up instead`
              : t`Signed up by someone else, or forgot that password? Choose one here`}
          </button>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="mt-4 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </AuthFrame>
  );
}
