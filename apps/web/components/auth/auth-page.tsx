import type { SignOnRefusal } from "@anygriddb/core";
import { Button, Input, Label, Loading, Skeleton } from "@anygriddb/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Mail } from "lucide-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { useSession } from "../../lib/session";
import { trpc, useTRPC } from "../../lib/trpc";
import { signInWithPasskey } from "../../lib/webauthn";
import { useLingui } from "@lingui/react/macro";
import { useErrorText } from "../../lib/errors";
import { looksLikeAddress, useNeeds } from "../../lib/form-needs";
import { AuthFrame } from "./auth-frame";

/**
 * A path of this app to come back to. Anything else goes home: another
 * site (`//host`, or `/\host`, which browsers read as `//host`), text with
 * control characters, or the sign-in pages themselves, which would nest
 * `/login?next=/login?next=…` without end.
 */
export function safeNext(value: string | undefined): string {
  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\\\p{Cc}]/u.test(value)
  ) {
    return "/";
  }
  const path = value.split(/[?#]/, 1)[0] ?? "";
  return onSignIn(path) ? "/" : value;
}

/** Whether a path is a sign-in page, where `next` never points. */
export function onSignIn(pathname: string): boolean {
  return pathname === "/login" || pathname === "/signup";
}

type SignupPolicy = "open" | "invite" | "closed";

/**
 * What the sign-up page shows. Nothing until the instance's policy is
 * read, so that no form appears and then goes; a closed instance, or one
 * whose accounts come from single sign-on, a notice and no form, since
 * nothing typed in it could succeed (an invitation does not open a closed
 * instance); without email, the notice that says so.
 */
export function signupView(input: {
  policy: SignupPolicy | undefined;
  ssoOnly: boolean;
  needsMail: boolean;
}): "wait" | "closed" | "sso-only" | "needs-mail" | "form" {
  if (input.policy === undefined) return "wait";
  if (input.ssoOnly) return "sso-only";
  if (input.policy === "closed") return "closed";
  return input.needsMail ? "needs-mail" : "form";
}

/**
 * Whether the sign-in page offers to create an account: only once the
 * policy is read, and only where a sign-up can succeed.
 */
export function offersSignup(input: {
  policy: SignupPolicy | undefined;
  ssoOnly: boolean;
}): boolean {
  return (
    input.policy !== undefined && input.policy !== "closed" && !input.ssoOnly
  );
}

/**
 * The invitation a sign-up comes from, when the person followed its link:
 * that link reached the address, which needs no other proof (ADR 0058).
 */
export function invitationToken(next: string): string | undefined {
  return /^\/invite\/([A-Za-z0-9_-]{32,64})$/.exec(next)?.[1];
}

/**
 * Whether a sign-up from this page would be refused for want of email:
 * without it, a sign-up of one's own cannot prove its address, and only an
 * invitation's link brings someone in (ADR 0058). The page says so at once
 * instead of offering a form that cannot succeed.
 */
export function signupNeedsMail(
  instanceNeedsMail: boolean | undefined,
  next: string,
): boolean {
  return instanceNeedsMail === true && invitationToken(next) === undefined;
}

export function AuthPage({
  mode,
  next: requested,
  secondStep = false,
  refused,
}: {
  mode: "login" | "signup";
  /** The `next` search parameter, unchecked. */
  next?: string;
  /** Back from single sign-on, with AnyGridDB's own second step to do. */
  secondStep?: boolean;
  /** Back from single sign-on refused, and why. */
  refused?: SignOnRefusal;
}) {
  const { t } = useLingui();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const next = safeNext(requested);
  const queryClient = useQueryClient();
  const api = useTRPC();
  const session = useSession();
  const providers = useQuery(api.session.providers.queryOptions());
  const instance = useQuery(api.auth.instance.queryOptions());
  // Unread, the policy is unknown; if it cannot be read, the forms show
  // and the server decides, as before.
  const policy =
    instance.data?.signup ?? (instance.isError ? "open" : undefined);
  const ssoOnly = instance.data?.ssoOnly === true;
  // No account yet: this sign-up makes the instance's administrator, and
  // takes the token its operator asks for (ADR 0080).
  const firstAccount = instance.data?.firstAccount === true;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [installToken, setInstallToken] = useState("");
  const [methods, setMethods] = useState<Array<"totp" | "webauthn" | "email">>(
    [],
  );
  const [code, setCode] = useState("");
  const [backup, setBackup] = useState("");
  /** A code by email: whether one was asked for, and what is typed. */
  const [emailSent, setEmailSent] = useState(false);
  const [mailCode, setMailCode] = useState("");
  /** Recovery path: hide TOTP/passkey and show the backup-code form alone. */
  const [useBackup, setUseBackup] = useState(false);
  const [error, setError] = useState("");
  const needs = useNeeds();
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [sent, setSent] = useState(false);
  /** The address a sign-up's link was mailed to (ADR 0058). */
  const [awaiting, setAwaiting] = useState("");
  const finishing = useRef(false);
  const shownError =
    needs.said ??
    (error || (refused ? errorText({ reason: { code: refused } }) : ""));
  const minLength = instance.data?.passwordMinLength ?? 12;
  // The sign-in form never waits on the policy; the sign-up form does.
  const view =
    mode === "signup"
      ? signupView({
          policy,
          ssoOnly,
          needsMail: signupNeedsMail(instance.data?.signupNeedsMail, next),
        })
      : "form";

  // The second step a single sign-on left to do (ADR 0043).
  useEffect(() => {
    if (!secondStep) return;
    void trpc.auth.challenge.query().then((challenge) => {
      if (challenge && challenge.methods.length > 0) {
        setMethods(challenge.methods);
      }
    });
  }, [secondStep]);

  useEffect(() => {
    if (session.data && !finishing.current) {
      void navigate({ href: next, replace: true });
    }
  }, [session.data, next, navigate]);

  async function finish() {
    finishing.current = true;
    await queryClient.invalidateQueries();
    // A new account starts with the first-run page: secure it, bring data.
    await (mode === "signup" && next === "/"
      ? navigate({ to: "/welcome", replace: true })
      : navigate({ href: next, replace: true }));
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  /** The address first: an empty field said by the page, not the browser. */
  function addressNeeds(field: string) {
    const address = email.trim();
    return [
      { missing: !address, say: t`Enter your email address.`, field },
      {
        missing: !looksLikeAddress(address),
        say: t`Enter an address such as name@example.com.`,
        field,
      },
    ];
  }

  function onSubmit(event: SubmitEvent) {
    event.preventDefault();
    const signup = mode === "signup";
    const ready = needs.met([
      ...addressNeeds("email"),
      {
        missing: signup && !displayName.trim(),
        say: t`Enter the name others will see.`,
        field: "name",
      },
      signup
        ? {
            missing: password.length < minLength,
            say: t`Choose a password of at least ${{ minLength }} characters.`,
            field: "password",
          }
        : {
            missing: !password,
            say: t`Enter your password.`,
            field: "password",
          },
      {
        missing: signup && firstAccount && !installToken.trim(),
        say: t`Enter the install token.`,
        field: "install-token",
      },
    ]);
    if (!ready) return;
    void run(async () => {
      if (mode === "signup") {
        const invitation = invitationToken(next);
        const result = await trpc.auth.signup.mutate({
          email,
          password,
          displayName,
          ...(invitation ? { invitation } : {}),
          ...(firstAccount ? { installToken } : {}),
        });
        if (result.status === "verify") {
          setAwaiting(email);
          return;
        }
        await finish();
        return;
      }
      const result = await trpc.auth.login.mutate({ email, password });
      if (result.status === "mfa") {
        setMethods(result.methods);
        return;
      }
      await finish();
    });
  }

  return (
    <AuthFrame>
      {awaiting ? (
        <div className="flex flex-col gap-3">
          <h1 className="text-display font-semibold">{t`Check your email`}</h1>
          <p role="status" className="text-sm">
            {t`A message is on its way to ${awaiting}. Open the link it holds to finish: it works for a day.`}
          </p>
          <Link className="text-sm text-primary hover:underline" to="/login">
            {t`Back to sign-in`}
          </Link>
        </div>
      ) : forgot ? (
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!needs.met(addressNeeds("forgot-email"))) return;
            void run(async () => {
              await trpc.auth.requestPasswordReset.mutate({ email });
              setSent(true);
            });
          }}
        >
          <h1 className="text-display font-semibold">{t`Forgot your password?`}</h1>
          {sent ? (
            <p role="status" className="text-sm">
              {t`If an account uses this address, a link to choose a new password is on its way. It works once, for an hour.`}
            </p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {t`Enter your address: we send a link to choose a new password. Your second factor stays as it is.`}
              </p>
              <Label htmlFor="forgot-email">{t`Email`}</Label>
              <Input
                id="forgot-email"
                type="email"
                autoComplete="email"
                required
                aria-invalid={needs.invalid("forgot-email")}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
              <Button type="submit" disabled={busy}>
                {t`Send the link`}
              </Button>
            </>
          )}
          <button
            type="button"
            className="text-center text-sm text-primary hover:underline"
            onClick={() => {
              setForgot(false);
              setSent(false);
              setError("");
              needs.clear();
            }}
          >
            {t`Back to sign-in`}
          </button>
        </form>
      ) : methods.length > 0 ? (
        useBackup ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await trpc.auth.backup.verify.mutate({ code: backup });
                await finish();
              });
            }}
          >
            <h1 className="text-display font-semibold">{t`Backup code`}</h1>
            <p className="text-sm text-muted-foreground">
              {t`Use one of the one-time codes you saved when you set up your second factor.`}
            </p>
            <Label htmlFor="backup">{t`Backup code`}</Label>
            <Input
              id="backup"
              autoComplete="off"
              autoFocus
              value={backup}
              onChange={(event) => setBackup(event.target.value)}
            />
            <Button type="submit" disabled={busy}>
              {t`Use the backup code`}
            </Button>
            <button
              type="button"
              className="text-center text-sm text-primary hover:underline"
              onClick={() => {
                setUseBackup(false);
                setBackup("");
                setError("");
              }}
            >
              {t`Back`}
            </button>
          </form>
        ) : (
          <div className="flex flex-col gap-4">
            <h1 className="text-display font-semibold">{t`Second factor`}</h1>
            {methods.includes("totp") ? (
              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void run(async () => {
                    await trpc.auth.totp.verify.mutate({ code });
                    await finish();
                  });
                }}
              >
                <Label htmlFor="totp">{t`Authenticator code`}</Label>
                <Input
                  id="totp"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
                <Button type="submit" disabled={busy}>
                  {t`Verify`}
                </Button>
              </form>
            ) : null}
            {methods.includes("email") ? (
              // Nothing is mailed until the person asks: the field for
              // the code comes with the code.
              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void run(async () => {
                    await trpc.auth.email.verify.mutate({ code: mailCode });
                    await finish();
                  });
                }}
              >
                {emailSent ? (
                  <>
                    <p role="status" className="text-sm text-muted-foreground">
                      {t`A code was sent to your address. It works once, for ten minutes.`}
                    </p>
                    <Label htmlFor="email-otp">{t`Code received by email`}</Label>
                    <Input
                      id="email-otp"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      autoFocus
                      value={mailCode}
                      onChange={(event) => setMailCode(event.target.value)}
                    />
                    <Button type="submit" disabled={busy}>
                      {t`Verify`}
                    </Button>
                  </>
                ) : null}
                <Button
                  type="button"
                  variant={
                    emailSent || methods.length > 1 ? "outline" : "default"
                  }
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await trpc.auth.email.send.mutate();
                      setEmailSent(true);
                      setMailCode("");
                    })
                  }
                >
                  <Mail className="h-4 w-4" aria-hidden />
                  {emailSent
                    ? t`Send another code`
                    : t`Send a code to my address`}
                </Button>
              </form>
            ) : null}
            {methods.includes("webauthn") ? (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await signInWithPasskey();
                    await finish();
                  })
                }
              >
                <KeyRound className="h-4 w-4" aria-hidden />
                {t`Use a passkey`}
              </Button>
            ) : null}
            <button
              type="button"
              className="text-center text-sm text-primary hover:underline"
              onClick={() => {
                setUseBackup(true);
                setCode("");
                setError("");
              }}
            >
              {methods.includes("totp")
                ? t`Lost your authenticator? Use a backup code`
                : t`Cannot get a code? Use a backup code`}
            </button>
          </div>
        )
      ) : (
        <form className="flex flex-col gap-3" noValidate onSubmit={onSubmit}>
          <h1 className="text-display font-semibold">
            {mode === "login" ? t`Sign in` : t`Create an account`}
          </h1>
          {instance.data?.maintenance ? (
            <p
              role="status"
              className="rounded-md border border-warning/40 bg-warning-surface p-2 text-xs"
            >
              {t`The instance is under maintenance: only administrators can sign in for now.`}
              {instance.data.banner ? (
                <span className="mt-1 block whitespace-pre-line">
                  {instance.data.banner}
                </span>
              ) : null}
            </p>
          ) : null}
          {view === "wait" ? (
            <Loading className="flex flex-col gap-3">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-9" />
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-9" />
              <Skeleton className="h-9" />
            </Loading>
          ) : view !== "form" ? (
            <p
              role="status"
              className="rounded-md border border-warning/40 bg-warning-surface p-2 text-sm"
            >
              {view === "closed"
                ? t`Sign-up is closed on this instance. Ask an administrator for access.`
                : view === "sso-only"
                  ? t`Accounts on this instance come from your organization's sign-in: use it to get in.`
                  : t`This instance sends no email, so it cannot confirm a new address. Open the invitation link you were sent, or ask an administrator to add you.`}
            </p>
          ) : (
            <>
              <Label htmlFor="email">{t`Email`}</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                aria-invalid={needs.invalid("email")}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
              {mode === "signup" ? (
                <>
                  <Label htmlFor="name">{t`Display name`}</Label>
                  <Input
                    id="name"
                    required
                    aria-invalid={needs.invalid("name")}
                    autoComplete="name"
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                  />
                </>
              ) : null}
              <Label htmlFor="password">{t`Password`}</Label>
              <Input
                id="password"
                type="password"
                required
                aria-invalid={needs.invalid("password")}
                minLength={mode === "signup" ? minLength : undefined}
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              {mode === "signup" ? (
                <p className="text-xs text-muted-foreground">
                  {t`At least ${{ minLength }} characters, and not a common password.`}
                </p>
              ) : null}
              {mode === "signup" && firstAccount ? (
                <>
                  <Label htmlFor="install-token">{t`Install token`}</Label>
                  <Input
                    id="install-token"
                    required
                    aria-invalid={needs.invalid("install-token")}
                    autoComplete="off"
                    spellCheck={false}
                    aria-describedby="install-token-help"
                    value={installToken}
                    onChange={(event) => setInstallToken(event.target.value)}
                  />
                  <p
                    id="install-token-help"
                    className="text-xs text-muted-foreground"
                  >
                    {t`This first account will administer the instance. Whoever runs it asks for the token where it runs, with the command anygriddb install-token: it works once, for an hour.`}
                  </p>
                </>
              ) : null}
              {mode === "login" && ssoOnly ? (
                <p className="text-xs text-muted-foreground">
                  {t`This instance uses single sign-on. A password works only for administrators.`}
                </p>
              ) : null}
              {mode === "login" && instance.data?.selfReset ? (
                <button
                  type="button"
                  className="self-end text-xs text-primary hover:underline"
                  onClick={() => {
                    setForgot(true);
                    setError("");
                    needs.clear();
                  }}
                >
                  {t`Forgot your password?`}
                </button>
              ) : null}
              {mode === "signup" && policy === "invite" ? (
                <p className="rounded-md border border-warning/40 bg-warning-surface p-2 text-xs">
                  {t`Sign-up is by invitation: use the address that received it.`}
                </p>
              ) : null}
              <Button type="submit" disabled={busy}>
                {mode === "login" ? t`Sign in` : t`Create an account`}
              </Button>
            </>
          )}
          {providers.data?.oidc ? (
            <Button variant="outline" asChild>
              <a href={`/auth/oidc/start`}>{t`Sign in with OIDC`}</a>
            </Button>
          ) : null}
          {providers.data?.saml ? (
            <Button variant="outline" asChild>
              <a href={`/auth/saml/start`}>{t`Sign in with SAML`}</a>
            </Button>
          ) : null}
          <p className="text-center text-sm text-muted-foreground">
            {mode === "login" &&
            !offersSignup({ policy, ssoOnly }) ? null : mode === "login" ? (
              <Link
                className="text-primary hover:underline"
                to="/signup"
                search={{ next }}
              >
                {t`No account yet? Create one`}
              </Link>
            ) : (
              <Link
                className="text-primary hover:underline"
                to="/login"
                search={{ next }}
              >
                {t`Already have an account? Sign in`}
              </Link>
            )}
          </p>
        </form>
      )}
      {shownError ? (
        <p role="alert" className="mt-4 text-sm text-danger">
          {shownError}
        </p>
      ) : null}
    </AuthFrame>
  );
}
