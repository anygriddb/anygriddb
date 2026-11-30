import { instanceCallers } from "@anygriddb/core";
import { Button, Input, Label } from "@anygriddb/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  Download,
  KeyRound,
  Mail,
  Smartphone,
  Trash2,
} from "lucide-react";
import { useMemo, useState, type SubmitEvent } from "react";
import { toast } from "sonner";
import { encode } from "uqr";
import { useCopy } from "../../lib/clipboard";
import { datedName, downloadText } from "../../lib/download";
import { useErrorText } from "../../lib/errors";
import { useWhen } from "../../lib/i18n";
import { useSession } from "../../lib/session";
import { trpc, useTRPC } from "../../lib/trpc";
import { registerPasskey } from "../../lib/webauthn";
import { useLingui } from "@lingui/react/macro";
import { qrPath } from "../../lib/qr-path";
import {
  backupCodesFile,
  proofNeeded,
  totpAction,
  type MfaMethod,
} from "./second-factor-model";

function BackupCodes({
  codes,
  onDone,
}: {
  codes: string[];
  onDone: () => void;
}) {
  const { t } = useLingui();
  const copy = useCopy();
  return (
    <div className="rounded-sm border border-primary/40 bg-accent/40 p-4">
      <p className="text-sm font-medium">{t`Backup codes, shown only once.`}</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {t`Each one signs you in once if you lose your authenticator app or your passkey. Keep them somewhere other than this device.`}
      </p>
      <ul className="mt-3 grid grid-cols-2 gap-1 font-mono text-sm">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            downloadText(
              datedName("anygriddb-backup-codes", "txt"),
              backupCodesFile(
                codes,
                window.location.host,
                new Date().toLocaleDateString("sv-SE"),
              ),
            )
          }
        >
          <Download className="h-4 w-4" aria-hidden />
          {t`Download`}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => copy(codes.join("\n"))}
        >
          <Copy className="h-4 w-4" aria-hidden />
          {t`Copy`}
        </Button>
        <Button size="sm" onClick={onDone}>
          {t`I saved the codes`}
        </Button>
      </div>
    </div>
  );
}

/**
 * The authenticator's address as a code to scan. A camera reads dark on
 * light: it stays black on white in both themes.
 */
function QrCode({ text, label }: { text: string; label: string }) {
  const modules = useMemo(
    () => encode(text, { ecc: "M", border: 3 }).data,
    [text],
  );
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${modules.length} ${modules.length}`}
      shapeRendering="crispEdges"
      className="h-44 w-44 shrink-0 rounded-sm border border-border bg-white"
    >
      <path d={qrPath(modules)} className="fill-black" />
    </svg>
  );
}

/** The proof a change of second factor asks for, asked only then. */
function ProofField({
  kind,
  value,
  onChange,
}: {
  kind: "password" | "code";
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex max-w-md flex-col gap-2">
      {kind === "password" ? (
        <>
          {/* Not "Current password": the page's password form has that field. */}
          <Label htmlFor="factor-password">
            {t`Your password, to confirm a change of second factor`}
          </Label>
          <Input
            id="factor-password"
            type="password"
            autoComplete="current-password"
            required
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        </>
      ) : (
        <>
          <Label htmlFor="factor-code">{t`Current authenticator code`}</Label>
          <Input
            id="factor-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        </>
      )}
    </div>
  );
}

/**
 * Enrolling a second factor: an authenticator app or a passkey, then the
 * backup codes. The account page and the first-run page share it.
 */
export function SecondFactorSetup({
  onDone,
}: {
  /** The factor is enrolled and its backup codes, if any, acknowledged. */
  onDone?: () => void;
}) {
  const { t } = useLingui();
  const errorText = useErrorText();
  const copy = useCopy();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const session = useSession();
  const instance = useQuery(api.auth.instance.queryOptions());
  const methods = (session.data?.mfaMethods ?? []) as MfaMethod[];
  const account = {
    methods,
    hasPassword: session.data?.hasPassword ?? false,
  };
  const totp = totpAction(methods);
  const mailReady = instance.data?.mailReady === true;
  const passkeysOk =
    window.isSecureContext && (instance.data?.passkeysEligible ?? true);
  const [secret, setSecret] = useState<{ secret: string; url: string } | null>(
    null,
  );
  const [passkeyProof, setPasskeyProof] = useState(false);
  const when = useWhen();
  const passkeys = useQuery({
    ...api.auth.webauthn.list.queryOptions(),
    enabled: methods.includes("webauthn"),
  });
  /** The passkey being taken off, by the words its line shows. */
  const [removing, setRemoving] = useState<{
    id: string;
    label: string;
  } | null>(null);
  // A code by email: the proof asked before one is sent, the code to
  // type once it is, or the proof asked to turn it off.
  const [emailStep, setEmailStep] = useState<
    "proof" | "code" | "disable" | null
  >(null);
  // Their second factor is never a code by email (ADR 0163).
  const administers =
    session.data != null && instanceCallers(session.data).length > 0;
  const [code, setCode] = useState("");
  const [proofValue, setProofValue] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const totpProof = proofNeeded("totp", account);
  const passkeyProofKind = proofNeeded("passkey", account);
  const emailProof = proofNeeded("email", account);
  const emailOffProof = proofNeeded("email_off", account);

  function proofOf(kind: "password" | "code" | null) {
    if (kind === "password") return { password: proofValue };
    if (kind === "code") return { factorCode: proofValue };
    return {};
  }

  async function run(action: () => Promise<void>) {
    try {
      await action();
    } catch (cause) {
      toast.error(errorText(cause));
    }
  }

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: api.session.current.queryKey(),
      }),
      queryClient.invalidateQueries({
        queryKey: api.auth.webauthn.list.queryKey(),
      }),
    ]);
  }

  function close() {
    setSecret(null);
    setPasskeyProof(false);
    setRemoving(null);
    setEmailStep(null);
    setCode("");
    setProofValue("");
  }

  /** Asks for a code at the account's address, with the proof if one is due. */
  async function sendEmailCode() {
    await run(async () => {
      await trpc.auth.email.begin.mutate(proofOf(emailProof));
      setCode("");
      setEmailStep("code");
    });
  }

  async function addPasskey() {
    const codes = await registerPasskey(proofOf(passkeyProofKind));
    toast.success(t`Passkey registered`);
    if (codes.length > 0) setBackupCodes(codes);
    close();
    await refresh();
    if (codes.length === 0) onDone?.();
  }

  const removingLabel = removing?.label ?? "";

  if (backupCodes.length > 0) {
    return (
      <BackupCodes
        codes={backupCodes}
        onDone={() => {
          setBackupCodes([]);
          onDone?.();
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {methods.length > 0 ? (
        <ul className="text-sm text-muted-foreground">
          {methods.includes("totp") ? (
            <li>{t`An authenticator app is set up.`}</li>
          ) : null}
          {methods.includes("webauthn") ? (
            <li>{t`At least one passkey is registered.`}</li>
          ) : null}
          {methods.includes("email") ? (
            <li>{t`A code by email is set up.`}</li>
          ) : null}
        </ul>
      ) : null}
      {methods.includes("webauthn") && passkeys.data?.length ? (
        <ul
          aria-label={t`Your passkeys`}
          className="flex max-w-md flex-col divide-y divide-border rounded-md border border-border text-sm"
        >
          {passkeys.data.map((passkey, index) => {
            const place = index + 1;
            const day = when.day(passkey.createdAt);
            const label = t`Passkey ${place}, added on ${day}`;
            return (
              <li
                key={passkey.id}
                className="flex items-center justify-between gap-2 px-3 py-1"
              >
                <span className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4" aria-hidden />
                  {label}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t`Remove passkey ${place}, added on ${day}`}
                  disabled={removing !== null}
                  onClick={() => {
                    setProofValue("");
                    setRemoving({ id: passkey.id, label });
                  }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {removing ? (
        <form
          className="flex max-w-md flex-col gap-3"
          onSubmit={(event: SubmitEvent) => {
            event.preventDefault();
            void run(async () => {
              await trpc.auth.webauthn.remove.mutate({
                id: removing.id,
                ...proofOf(passkeyProofKind),
              });
              toast.success(t`Passkey removed`);
              close();
              await refresh();
            });
          }}
        >
          <p className="text-sm">
            {methods.length === 1 && passkeys.data?.length === 1
              ? t`${removingLabel} is your only second factor. Your backup codes stop working with it.`
              : t`${removingLabel} will no longer sign you in.`}
          </p>
          {passkeyProofKind ? (
            <ProofField
              kind={passkeyProofKind}
              value={proofValue}
              onChange={setProofValue}
            />
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" variant="danger">
              {t`Remove the passkey`}
            </Button>
            <Button type="button" variant="ghost" onClick={close}>
              {t`Cancel`}
            </Button>
          </div>
        </form>
      ) : null}
      {secret === null && !passkeyProof && !removing && emailStep === null ? (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() =>
                void run(async () => {
                  const result = await trpc.auth.totp.begin.mutate();
                  setSecret({ secret: result.secret, url: result.otpauthUrl });
                })
              }
            >
              <Smartphone className="h-4 w-4" aria-hidden />
              {totp === "replace"
                ? t`Replace the authenticator app`
                : t`Set up an authenticator app`}
            </Button>
            <Button
              variant="outline"
              disabled={!passkeysOk}
              onClick={() => {
                if (passkeyProofKind === null) void run(addPasskey);
                else setPasskeyProof(true);
              }}
            >
              <KeyRound className="h-4 w-4" aria-hidden />
              {methods.includes("webauthn")
                ? t`Add another passkey`
                : t`Register a passkey`}
            </Button>
            {mailReady && !administers && !methods.includes("email") ? (
              <Button
                variant="outline"
                onClick={() => {
                  // Beside another factor, the proof is asked first.
                  if (emailProof) {
                    setEmailStep("proof");
                    return;
                  }
                  void sendEmailCode();
                }}
              >
                <Mail className="h-4 w-4" aria-hidden />
                {t`Set up a code by email`}
              </Button>
            ) : null}
            {methods.includes("email") ? (
              <Button variant="outline" onClick={() => setEmailStep("disable")}>
                <Mail className="h-4 w-4" aria-hidden />
                {t`Turn off the code by email`}
              </Button>
            ) : null}
          </div>
          {!window.isSecureContext ? (
            <p className="text-sm text-muted-foreground">
              {t`Browsers accept passkeys on an HTTPS address only: use an authenticator app, or open AnyGridDB over HTTPS.`}
            </p>
          ) : instance.data && !instance.data.passkeysEligible ? (
            <p className="text-sm text-muted-foreground">
              {t`Passkeys need a hostname in PUBLIC_URL (a DNS name or localhost), not an IP address. Use an authenticator app, or open AnyGridDB at that hostname.`}
            </p>
          ) : null}
          {mailReady && administers ? (
            <p className="text-sm text-muted-foreground">
              {t`A code by email is not offered to someone who holds a role of Administration: it reaches the mailbox a password is reset from.`}
            </p>
          ) : null}
        </>
      ) : null}
      {secret ? (
        <form
          className="flex max-w-2xl flex-col gap-5"
          onSubmit={(event: SubmitEvent) => {
            event.preventDefault();
            void run(async () => {
              const result = await trpc.auth.totp.confirm.mutate({
                secret: secret.secret,
                code,
                ...proofOf(totpProof),
              });
              // The codes take the panel's place before the session reads
              // again, so the buttons never show in between.
              setBackupCodes(result.backupCodes);
              close();
              await refresh();
            });
          }}
        >
          {totp === "replace" ? (
            <p className="text-sm text-muted-foreground">
              {t`Confirming replaces your current authenticator and issues new backup codes. The old app stops working.`}
            </p>
          ) : null}
          <div className="flex flex-col gap-3">
            <p className="text-sm font-medium">
              {t`Scan this code with your authenticator app.`}
            </p>
            <div className="flex flex-wrap items-start gap-6">
              <QrCode
                text={secret.url}
                label={t`Code to scan with your authenticator app`}
              />
              <div className="flex min-w-0 flex-1 basis-60 flex-col gap-2 text-sm">
                <p className="text-muted-foreground">
                  {t`No camera at hand? Type this key in the app instead.`}
                </p>
                <Label htmlFor="totp-secret">{t`Setup key`}</Label>
                <div className="flex gap-2">
                  <Input
                    id="totp-secret"
                    readOnly
                    value={secret.secret}
                    className="font-mono"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    aria-label={t`Copy the key`}
                    onClick={() => copy(secret.secret)}
                  >
                    <Copy className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
                <a
                  href={secret.url}
                  className="self-start text-primary underline-offset-2 hover:underline"
                >
                  {t`On this phone? Open it in your authenticator app.`}
                </a>
              </div>
            </div>
          </div>
          <div className="flex max-w-md flex-col gap-2">
            <Label htmlFor="totp-code">{t`Code shown by the app`}</Label>
            <Input
              id="totp-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              className="max-w-40 font-mono"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>
          {totpProof ? (
            <ProofField
              kind={totpProof}
              value={proofValue}
              onChange={setProofValue}
            />
          ) : null}
          <div className="flex gap-2">
            <Button type="submit">
              {totp === "replace"
                ? t`Replace and confirm`
                : t`Confirm the code`}
            </Button>
            <Button type="button" variant="ghost" onClick={close}>
              {t`Cancel`}
            </Button>
          </div>
        </form>
      ) : null}
      {passkeyProof && passkeyProofKind ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event: SubmitEvent) => {
            event.preventDefault();
            void run(addPasskey);
          }}
        >
          <ProofField
            kind={passkeyProofKind}
            value={proofValue}
            onChange={setProofValue}
          />
          <div className="flex gap-2">
            <Button type="submit">
              <KeyRound className="h-4 w-4" aria-hidden />
              {t`Register the passkey`}
            </Button>
            <Button type="button" variant="ghost" onClick={close}>
              {t`Cancel`}
            </Button>
          </div>
        </form>
      ) : null}
      {emailStep === "proof" && emailProof ? (
        <form
          className="flex max-w-md flex-col gap-3"
          onSubmit={(event: SubmitEvent) => {
            event.preventDefault();
            void sendEmailCode();
          }}
        >
          <p className="text-sm text-muted-foreground">
            {t`A code by email is one more way into this account: confirm it is you before it is added.`}
          </p>
          <ProofField
            kind={emailProof}
            value={proofValue}
            onChange={setProofValue}
          />
          <div className="flex gap-2">
            <Button type="submit">{t`Send the code`}</Button>
            <Button type="button" variant="ghost" onClick={close}>
              {t`Cancel`}
            </Button>
          </div>
        </form>
      ) : null}
      {emailStep === "code" ? (
        <form
          className="flex max-w-md flex-col gap-3"
          onSubmit={(event: SubmitEvent) => {
            event.preventDefault();
            void run(async () => {
              const result = await trpc.auth.email.confirm.mutate({ code });
              toast.success(t`A code by email is set up`);
              if (result.backupCodes.length > 0) {
                setBackupCodes(result.backupCodes);
              }
              close();
              await refresh();
              if (result.backupCodes.length === 0) onDone?.();
            });
          }}
        >
          <p role="status" className="text-sm text-muted-foreground">
            {t`A code was sent to your address. It works once, for ten minutes.`}
          </p>
          <Label htmlFor="email-otp-enroll">{t`Code received by email`}</Label>
          <Input
            id="email-otp-enroll"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            autoFocus
            className="max-w-40 font-mono"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit">{t`Confirm the code`}</Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                // An authenticator's code proves once: it is asked again.
                if (emailProof === "code") {
                  setProofValue("");
                  setEmailStep("proof");
                  return;
                }
                void sendEmailCode();
              }}
            >
              {t`Send another code`}
            </Button>
            <Button type="button" variant="ghost" onClick={close}>
              {t`Cancel`}
            </Button>
          </div>
        </form>
      ) : null}
      {emailStep === "disable" ? (
        <form
          className="flex max-w-md flex-col gap-3"
          onSubmit={(event: SubmitEvent) => {
            event.preventDefault();
            void run(async () => {
              await trpc.auth.email.disable.mutate(proofOf(emailOffProof));
              toast.success(t`The code by email is off`);
              close();
              await refresh();
            });
          }}
        >
          {emailOffProof ? (
            <ProofField
              kind={emailOffProof}
              value={proofValue}
              onChange={setProofValue}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {t`Sign-ins to this account will no longer ask for a code by email.`}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit">{t`Turn off the code by email`}</Button>
            <Button type="button" variant="ghost" onClick={close}>
              {t`Cancel`}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
