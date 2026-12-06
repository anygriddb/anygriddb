/**
 * A client database's connection, on a page of its own (ADR 0191): a new
 * source at `/admin/sources/new`, a declared one at its id. It is saved
 * only once a connection succeeds; the password is written, never shown
 * again.
 */
import {
  DEFAULT_SOURCE_PORTS,
  SOURCE_ENGINES,
  isCopySourceEngine,
  sourceDatabaseField,
  type SourceEngine,
  type SourceInput,
} from "@anygriddb/core";
import {
  Button,
  Checkbox,
  cn,
  Input,
  Label,
  Loading,
  SkeletonSections,
  Spinner,
  Textarea,
} from "@anygriddb/ui";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState, type SubmitEvent } from "react";
import { toast } from "sonner";
import { ENGINE_NAMES } from "../../lib/limits";
import { useSession } from "../../lib/session";
import { trpc, useTRPC, type RouterOutputs } from "../../lib/trpc";
import { ConfirmDialog, Refusal, useRefusal } from "../shell/dialogs";
import { useLeaveGuard } from "../shell/leave-guard";
import { LoadFailed } from "../shell/load-failed";
import { EngineMark } from "./engine-mark";

type Source = RouterOutputs["admin"]["sources"]["list"][number];

const TIME_ZONES = ["UTC", ...Intl.supportedValuesOf("timeZone")];

export function SourcePage(props: { sourceId: string | null }) {
  const { t } = useLingui();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const list = useQuery({
    ...api.admin.sources.list.queryOptions(),
    enabled: props.sourceId !== null,
  });
  const toList = () => void navigate({ to: "/admin/sources" });
  const back = (
    <Link
      to="/admin/sources"
      className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden />
      {t`Sources`}
    </Link>
  );

  if (props.sourceId !== null && list.isError) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <LoadFailed error={list.error} onRetry={() => void list.refetch()} />
      </div>
    );
  }
  if (props.sourceId !== null && !list.data) {
    return (
      <Loading>
        <SkeletonSections />
      </Loading>
    );
  }
  const source = list.data?.find((item) => item.id === props.sourceId);
  if (props.sourceId !== null && !source) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <p className="text-sm text-muted-foreground">
          {t`This source no longer exists.`}
        </p>
      </div>
    );
  }
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      {back}
      <header className="flex flex-col gap-1">
        <h2 className="text-title font-semibold">
          {source ? source.name : t`Add a source`}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t`An account dedicated to AnyGridDB, never an administrator. The connection uses verified TLS by default.`}
        </p>
      </header>
      <SourceForm
        key={source?.id ?? "new"}
        source={source}
        onClose={toList}
        onSaved={() => {
          void queryClient.invalidateQueries({
            queryKey: api.admin.sources.list.queryKey(),
          });
          toList();
        }}
      />
    </div>
  );
}

function SourceForm(props: {
  source: Source | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useLingui();
  const refusal = useRefusal();
  const existing = props.source;
  const [engine, setEngine] = useState<SourceEngine>(
    existing?.engine ?? "postgres",
  );
  const [name, setName] = useState(existing?.name ?? "");
  const [host, setHost] = useState(existing?.host ?? "");
  const [port, setPort] = useState(
    String(existing?.port ?? DEFAULT_SOURCE_PORTS.postgres),
  );
  const [database, setDatabase] = useState(existing?.database ?? "");
  const [username, setUsername] = useState(existing?.username ?? "");
  const [password, setPassword] = useState("");
  const [certificate, setCertificate] = useState(existing?.tlsCa ?? "");
  const [allowPlaintext, setAllowPlaintext] = useState(
    existing?.allowPlaintext ?? false,
  );
  const [plaintextAsk, setPlaintextAsk] = useState(false);
  // Only an administrator of the instance relaxes TLS (ADR 0140); whoever
  // manages sources keeps a source relaxed, or takes it back.
  const mayRelax =
    useSession().data?.isAdmin === true || existing?.allowPlaintext === true;
  const [timeout, setTimeoutSeconds] = useState(
    String((existing?.queryTimeoutMs ?? 15_000) / 1000),
  );
  const [limit, setLimit] = useState(String(existing?.connectionLimit ?? 5));
  const [timeZone, setTimeZone] = useState(existing?.timeZone ?? "UTC");
  const [sideSchema, setSideSchema] = useState(existing?.sideSchema ?? "");
  const [replicaHost, setReplicaHost] = useState(existing?.replicaHost ?? "");
  const [replicaPort, setReplicaPort] = useState(
    existing?.replicaPort != null ? String(existing.replicaPort) : "",
  );
  const [replicaDatabase, setReplicaDatabase] = useState(
    existing?.replicaDatabase ?? "",
  );
  const [replicaUsername, setReplicaUsername] = useState(
    existing?.replicaUsername ?? "",
  );
  const [replicaPassword, setReplicaPassword] = useState("");
  const [busy, setBusy] = useState(false);

  // A store read from a copy (ADR 0088): no field of AnyGridDB's is kept
  // there, no replica is read, and its dates carry their zone.
  const copyOnly = isCopySourceEngine(engine);
  // A saved password goes only where it went: a new address, engine, or
  // a connection in clear takes it typed again.
  const retype =
    existing !== undefined &&
    (engine !== existing.engine ||
      host.trim() !== existing.host ||
      Number(port) !== existing.port ||
      (allowPlaintext && !existing.allowPlaintext));

  function input(): SourceInput {
    const primaryPort = Number(port);
    const replica = copyOnly ? "" : replicaHost.trim();
    return {
      name: name.trim(),
      engine,
      host: host.trim(),
      port: primaryPort,
      database: database.trim(),
      username: username.trim(),
      password,
      tlsCa: allowPlaintext ? null : certificate.trim() || null,
      allowPlaintext,
      connectionLimit: Number(limit),
      queryTimeoutMs: Math.round(Number(timeout) * 1000),
      timeZone: copyOnly ? "UTC" : timeZone.trim() || "UTC",
      sideSchema: copyOnly ? null : sideSchema.trim() || null,
      replicaHost: replica || null,
      replicaPort: replica
        ? replicaPort.trim()
          ? Number(replicaPort)
          : primaryPort
        : null,
      replicaDatabase: replicaDatabase.trim() || null,
      replicaUsername: replicaUsername.trim() || null,
      replicaPassword: replicaPassword || null,
    };
  }

  // What the page holds that was not saved: leaving it asks first.
  const shown = JSON.stringify(input());
  const [kept] = useState(shown);
  const leave = useLeaveGuard(shown !== kept);

  async function run(action: () => Promise<void>) {
    refusal.clear();
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      refusal.say(cause);
    }
    setBusy(false);
  }

  async function test() {
    await run(async () => {
      if (existing && !password && !retype) {
        const result = await trpc.admin.sources.check.mutate({
          id: existing.id,
        });
        toast.success(
          result.replicaServerVersion
            ? t`Connected (primary ${{ version: result.serverVersion }}, replica ${{ replica: result.replicaServerVersion }})`
            : t`Connected (version ${{ version: result.serverVersion }})`,
        );
        return;
      }
      const result = await trpc.admin.sources.test.mutate(input());
      toast.success(
        result.replicaServerVersion
          ? t`Connected (primary ${{ version: result.serverVersion }}, replica ${{ replica: result.replicaServerVersion }})`
          : t`Connected (version ${{ version: result.serverVersion }})`,
      );
    });
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    void run(async () => {
      if (existing) {
        const next = input();
        await trpc.admin.sources.update.mutate({
          id: existing.id,
          name: next.name,
          engine: next.engine,
          host: next.host,
          port: next.port,
          database: next.database,
          username: next.username,
          tlsCa: next.tlsCa,
          allowPlaintext: next.allowPlaintext,
          connectionLimit: next.connectionLimit,
          queryTimeoutMs: next.queryTimeoutMs,
          timeZone: next.timeZone,
          sideSchema: next.sideSchema,
          replicaHost: next.replicaHost,
          replicaPort: next.replicaPort,
          replicaDatabase: next.replicaDatabase,
          replicaUsername: next.replicaUsername,
          ...(password ? { password } : {}),
          ...(replicaPassword ? { replicaPassword } : {}),
        });
      } else {
        await trpc.admin.sources.create.mutate(input());
      }
      leave.release();
      props.onSaved();
    });
  }

  const complete =
    name.trim() &&
    database.trim() &&
    host.trim() &&
    username.trim() &&
    (password || (existing && !retype));
  const databaseField = sourceDatabaseField(engine);
  return (
    <form onSubmit={submit} className="grid grid-cols-2 gap-3">
      {leave.guard}
      <div className="col-span-2 flex flex-col gap-1">
        <Label htmlFor="source-name">{t`Name`}</Label>
        <Input
          id="source-name"
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <fieldset className="col-span-2 flex flex-col gap-1">
        <legend className="text-xs font-medium text-muted-foreground">
          {t`Engine`}
        </legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {SOURCE_ENGINES.map((value) => {
            const selected = engine === value;
            return (
              <label
                key={value}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-left text-sm hover:bg-muted focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring",
                  selected
                    ? "border-primary ring-1 ring-primary"
                    : "border-border",
                )}
              >
                <input
                  type="radio"
                  name="source-engine"
                  className="sr-only"
                  value={value}
                  checked={selected}
                  onChange={() => {
                    setEngine(value);
                    setPort(String(DEFAULT_SOURCE_PORTS[value]));
                  }}
                />
                <EngineMark engine={value} className="h-6 w-6" />
                <span className="min-w-0 truncate font-medium">
                  {ENGINE_NAMES[value]}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="flex flex-col gap-1">
        <Label htmlFor="source-database">
          {databaseField === "service"
            ? t`Service name`
            : databaseField === "indices"
              ? t`Indices`
              : t`Database`}
        </Label>
        <Input
          id="source-database"
          value={database}
          onChange={(event) => setDatabase(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="source-host">{t`Host`}</Label>
        <Input
          id="source-host"
          placeholder="db.internal"
          value={host}
          onChange={(event) => setHost(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="source-port">{t`Port`}</Label>
        <Input
          id="source-port"
          inputMode="numeric"
          value={port}
          onChange={(event) => setPort(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="source-username">{t`Account`}</Label>
        <Input
          id="source-username"
          autoComplete="off"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="source-password">{t`Password`}</Label>
        <Input
          id="source-password"
          type="password"
          autoComplete="new-password"
          placeholder={existing && !retype ? t`Unchanged` : undefined}
          aria-describedby={retype ? "source-password-help" : undefined}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {retype ? (
          <p
            id="source-password-help"
            className="text-xs text-muted-foreground"
          >
            {t`Type it again: a saved password goes only to the address, the engine and the encryption it was given for.`}
          </p>
        ) : null}
      </div>
      <div className="col-span-2 flex flex-col gap-2 rounded-md border border-border p-3">
        <label className="flex items-start gap-2 text-sm">
          <Checkbox
            checked={allowPlaintext}
            disabled={!mayRelax && !allowPlaintext}
            onChange={(event) => {
              if (event.target.checked) {
                setPlaintextAsk(true);
                return;
              }
              setAllowPlaintext(false);
            }}
            aria-describedby="source-plaintext-help"
          />
          <span>
            <span className="font-medium">{t`Allow an unencrypted connection`}</span>
            <span
              id="source-plaintext-help"
              className="mt-0.5 block text-xs text-muted-foreground"
            >
              {t`Only when the database offers no TLS. The password and every row then travel in clear on the network. Prefer pasting a certificate below.`}
              {mayRelax
                ? null
                : ` ${t`Only an administrator of the instance can allow it.`}`}
            </span>
          </span>
        </label>
        <ConfirmDialog
          open={plaintextAsk}
          onOpenChange={setPlaintextAsk}
          title={t`Connect without encryption?`}
          description={t`This source will not use TLS. Anyone who can listen on the path between AnyGridDB and the database can read the password and every row. Continue only if you accept that risk for this source.`}
          confirmLabel={t`Connect without encryption`}
          danger
          onConfirm={() => {
            setAllowPlaintext(true);
            setCertificate("");
          }}
        />
      </div>
      {allowPlaintext ? null : (
        <div className="col-span-2 flex flex-col gap-1">
          <Label htmlFor="source-certificate">{t`Certificate (optional)`}</Label>
          <Textarea
            id="source-certificate"
            aria-describedby="source-certificate-help"
            className="min-h-24 font-mono text-xs"
            placeholder="-----BEGIN CERTIFICATE-----"
            value={certificate}
            onChange={(event) => setCertificate(event.target.value)}
          />
          <p
            id="source-certificate-help"
            className="text-xs text-muted-foreground"
          >
            {t`The server's internal certificate authority, or its self-signed certificate. Without one, the system's authorities are trusted.`}
          </p>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor="source-timeout">{t`Time limit per query (seconds)`}</Label>
        <Input
          id="source-timeout"
          inputMode="numeric"
          value={timeout}
          onChange={(event) => setTimeoutSeconds(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="source-limit">{t`Connections at most`}</Label>
        <Input
          id="source-limit"
          inputMode="numeric"
          value={limit}
          onChange={(event) => setLimit(event.target.value)}
        />
      </div>
      {copyOnly ? (
        <p className="col-span-2 text-xs text-muted-foreground">
          {t`AnyGridDB reads this source from a copy: each table you expose is read whole, once per interval, and people read the copy. Nothing is ever written to the source. Give the account the right to read its database, and nothing more.`}
        </p>
      ) : (
        <>
          <div className="col-span-2 flex flex-col gap-1">
            <Label htmlFor="source-time-zone">{t`Time zone`}</Label>
            <Input
              id="source-time-zone"
              list="source-time-zones"
              aria-describedby="source-time-zone-help"
              value={timeZone}
              onChange={(event) => setTimeZone(event.target.value)}
            />
            <datalist id="source-time-zones">
              {TIME_ZONES.map((zone) => (
                <option key={zone} value={zone} />
              ))}
            </datalist>
            <p
              id="source-time-zone-help"
              className="text-xs text-muted-foreground"
            >
              {t`The zone of the dates and times the database stores without one.`}
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="source-side-schema">{t`Schema kept for AnyGridDB (optional)`}</Label>
            <Input
              id="source-side-schema"
              value={sideSchema}
              placeholder="anygriddb"
              aria-describedby="source-side-schema-help"
              onChange={(event) => setSideSchema(event.target.value)}
            />
            <p
              id="source-side-schema-help"
              className="text-xs text-muted-foreground"
            >
              {t`Fields people add to this source's tables are kept there, one side table per exposed table (a database on MySQL and MariaDB, the account's own schema on Oracle). Left empty, AnyGridDB keeps them in its own database: they filter a view, but cannot sort or group it. The client's tables are never changed.`}
            </p>
          </div>
          <div className="col-span-2 flex flex-col gap-1">
            <Label htmlFor="source-replica-host">{t`Read replica host (optional)`}</Label>
            <div className="grid grid-cols-[1fr_6rem_1fr] gap-2">
              <Input
                id="source-replica-host"
                value={replicaHost}
                placeholder={t`Same as primary when empty`}
                onChange={(event) => setReplicaHost(event.target.value)}
              />
              <Input
                aria-label={t`Replica port`}
                value={replicaPort}
                placeholder={port}
                onChange={(event) => setReplicaPort(event.target.value)}
              />
              <Input
                aria-label={t`Replica database`}
                value={replicaDatabase}
                placeholder={database || t`Database`}
                onChange={(event) => setReplicaDatabase(event.target.value)}
              />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Input
                aria-label={t`Replica username`}
                value={replicaUsername}
                placeholder={username || t`Username`}
                onChange={(event) => setReplicaUsername(event.target.value)}
              />
              <Input
                type="password"
                aria-label={t`Replica password`}
                value={replicaPassword}
                placeholder={
                  existing?.replicaHost
                    ? t`Leave blank to keep the stored password`
                    : t`Same as primary when empty`
                }
                onChange={(event) => setReplicaPassword(event.target.value)}
                autoComplete="new-password"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {t`Grid and API reads use the replica when set; writes stay on the primary. If the replica is unreachable, reads fall back to the primary.`}
            </p>
          </div>
        </>
      )}
      <Refusal text={refusal.text} className="col-span-2" />
      <div className="col-span-2 flex flex-wrap items-center justify-end gap-2">
        <Button
          variant="ghost"
          onClick={() => {
            // Cancel leaves what was changed on purpose: nothing to ask.
            leave.release();
            props.onClose();
          }}
        >
          {t`Cancel`}
        </Button>
        <Button
          variant="outline"
          disabled={busy || !complete}
          onClick={() => void test()}
        >
          {t`Test the connection`}
        </Button>
        <Button type="submit" disabled={busy || !complete}>
          {busy ? <Spinner /> : null}
          {t`Save`}
        </Button>
      </div>
    </form>
  );
}
