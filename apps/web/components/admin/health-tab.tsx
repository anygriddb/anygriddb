import {
  Button,
  Checkbox,
  cn,
  Loading,
  SkeletonRows,
  SkeletonText,
} from "@anygriddb/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, RefreshCw, XCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { trpc, useTRPC } from "../../lib/trpc";
import { RuledSection } from "../shell/notebook-page";
import { AlertsSection } from "./alerts-section";
import { useFormatBytes } from "../../lib/format-bytes";
import { useLingui } from "@lingui/react/macro";
import { useErrorText } from "../../lib/errors";
import { known } from "../../lib/known-text";
import { intlLocale } from "../../lib/format";

type ReleaseStatusView = {
  current: string;
  latest: string;
  newer: boolean;
  url: string;
  checkedAt: string;
  dismissedVersion: string | null;
};

export function HealthTab() {
  const { t, i18n } = useLingui();
  const formatBytes = useFormatBytes();
  const errorText = useErrorText();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const health = useQuery({
    ...api.admin.health.queryOptions(),
    refetchInterval: 30_000,
  });
  const usage = useQuery({
    ...api.admin.usage.queryOptions(),
    refetchInterval: 60_000,
  });
  const [loadDays, setLoadDays] = useState<1 | 7 | 30>(7);
  const sourceLoad = useQuery({
    ...api.admin.sourceLoad.queryOptions({ sinceDays: loadDays }),
    refetchInterval: 60_000,
  });
  const settings = useQuery(api.admin.settings.queryOptions());
  const release = useQuery(api.admin.releaseStatus.queryOptions());
  const [checkingRelease, setCheckingRelease] = useState(false);
  const data = health.data;
  const releaseStatus: ReleaseStatusView | null = release.data?.status ?? null;
  const when = (iso: string) =>
    new Date(iso).toLocaleString(intlLocale(i18n.locale), {
      dateStyle: "long",
      timeStyle: "short",
    });
  const usedPercent = data?.disk?.usedPercent ?? 0;
  const freeSpace = data?.disk ? formatBytes(data.disk.availableBytes) : "";
  const checks = data
    ? ([
        [t`Database`, data.checks.database],
        [t`Realtime`, data.checks.realtime],
        [t`File storage`, data.checks.storage],
      ] as const)
    : [];
  const saveReleaseCheck = async (releaseCheck: boolean) => {
    try {
      await trpc.admin.updateSettings.mutate({ releaseCheck });
      await queryClient.invalidateQueries({
        queryKey: api.admin.settings.queryKey(),
      });
      await queryClient.invalidateQueries({
        queryKey: api.admin.releaseStatus.queryKey(),
      });
    } catch (error) {
      toast.error(errorText(error));
    }
  };
  const runReleaseCheck = async () => {
    setCheckingRelease(true);
    try {
      await trpc.admin.checkRelease.mutate();
      await queryClient.invalidateQueries({
        queryKey: api.admin.releaseStatus.queryKey(),
      });
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setCheckingRelease(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button
          reads
          size="sm"
          variant="ghost"
          onClick={() => void health.refetch()}
        >
          <RefreshCw
            className={cn("h-4 w-4", health.isFetching && "animate-spin")}
            aria-hidden
          />
          {t`Refresh`}
        </Button>
      </div>
      {health.isLoading ? (
        <Loading>
          <SkeletonText />
        </Loading>
      ) : null}
      <ul className="grid gap-2 sm:grid-cols-3">
        {checks.map(([name, check]) => (
          <li
            key={name}
            className="flex items-center gap-2 rounded-sm border border-border p-3 text-sm"
          >
            {check.ok ? (
              <CheckCircle2 className="h-4 w-4 text-primary" aria-hidden />
            ) : (
              <XCircle className="h-4 w-4 text-danger" aria-hidden />
            )}
            <span className="flex-1">{name}</span>
            <span className="text-xs text-muted-foreground">
              {check.ok
                ? `${check.ms} ms`
                : check.detail
                  ? t(known(check.detail))
                  : t`Error`}
            </span>
          </li>
        ))}
      </ul>
      {data?.databaseSuperuser ? (
        <p role="status" className="text-sm text-danger">
          {t`AnyGridDB signs in to PostgreSQL as a superuser. It works, but a fault in the application would then reach the whole server. The operations guide says how to move to a limited role.`}
        </p>
      ) : data?.databaseOwnerSuperuser ? (
        <p role="status" className="text-sm text-danger">
          {t`The role that owns AnyGridDB's tables in PostgreSQL is a superuser, as a volume made before the role was limited keeps it. It works, but a fault in a function it owns would then reach the whole server. The operations guide says how to move to a limited role.`}
        </p>
      ) : data?.databaseOwnsTables ? (
        <p role="status" className="text-sm text-danger">
          {t`AnyGridDB signs in to PostgreSQL as the role that owns its tables. It works, but that account could rewrite the change trail and signed rows. The operations guide says how to give the application a role of its own.`}
        </p>
      ) : null}
      <AlertsSection />
      <UsageSection
        usage={usage.data}
        loading={usage.isLoading}
        locale={i18n.locale}
      />
      <SourceLoadSection
        load={sourceLoad.data}
        loading={sourceLoad.isLoading}
        days={loadDays}
        onDays={setLoadDays}
      />
      <TlsCard />
      {data ? (
        <dl className="grid grid-cols-[16rem_1fr] gap-y-1 text-sm">
          <dt className="text-muted-foreground">{t`Version`}</dt>
          <dd>
            <span className="tabular-nums">{data.build.version}</span>
            {" · "}
            {data.build.builtAt === null ? (
              t`from sources`
            ) : (
              <>
                {data.build.commit ? (
                  <code className="font-mono text-xs" title={data.build.commit}>
                    {data.build.commit.slice(0, 12)}
                  </code>
                ) : (
                  t`commit not recorded`
                )}
                {" · "}
                {t`built ${{ date: when(data.build.builtAt) }}`}
              </>
            )}
          </dd>
          <dt className="text-muted-foreground">{t`Newer release`}</dt>
          <dd className="flex flex-col gap-2">
            <label className="flex items-center gap-2">
              <Checkbox
                checked={settings.data?.releaseCheck ?? false}
                disabled={!settings.data}
                onChange={(event) =>
                  void saveReleaseCheck(event.target.checked)
                }
              />
              <span>
                {t`Allow checking GitHub for a newer release (off by default)`}
              </span>
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                disabled={!settings.data?.releaseCheck || checkingRelease}
                onClick={() => void runReleaseCheck()}
              >
                <RefreshCw
                  className={cn("h-4 w-4", checkingRelease && "animate-spin")}
                  aria-hidden
                />
                {t`Check now`}
              </Button>
              {settings.data?.releaseCheck ? (
                releaseStatus ? (
                  releaseStatus.newer ? (
                    <a
                      className="text-sm underline underline-offset-2"
                      href={releaseStatus.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {t`AnyGridDB ${{ latest: releaseStatus.latest }} is available`}
                    </a>
                  ) : (
                    <span className="text-sm text-muted-foreground">
                      {t`This instance is up to date`}
                    </span>
                  )
                ) : (
                  <span className="text-sm text-muted-foreground">
                    {t`Not checked yet`}
                  </span>
                )
              ) : null}
            </div>
            {settings.data?.releaseCheck && releaseStatus ? (
              <p className="text-xs text-muted-foreground">
                {t`Last checked ${{ date: when(releaseStatus.checkedAt) }}`}
              </p>
            ) : null}
          </dd>
          <dt className="text-muted-foreground">{t`Queued events`}</dt>
          <dd className="tabular-nums">{data.queue.events}</dd>
          <dt className="text-muted-foreground">{t`Pending deliveries`}</dt>
          <dd className="tabular-nums">{data.queue.pendingDeliveries}</dd>
          <dt className="text-muted-foreground">{t`Failed deliveries (24 h)`}</dt>
          <dd className="tabular-nums">{data.queue.failedDeliveries24h}</dd>
          <dt className="text-muted-foreground">
            {t`Failed automations (24 h)`}
          </dt>
          <dd className="tabular-nums">{data.queue.failedRuns24h}</dd>
          <dt className="text-muted-foreground">{t`Jobs queued, running`}</dt>
          <dd className="tabular-nums">
            {data.queue.jobsQueued} · {data.queue.jobsRunning}
          </dd>
          <dt className="text-muted-foreground">{t`Failed jobs (24 h)`}</dt>
          <dd className="tabular-nums">{data.queue.failedJobs24h}</dd>
          <dt className="text-muted-foreground">{t`Accounts, bases, tables`}</dt>
          <dd className="tabular-nums">
            {data.counts.users} · {data.counts.bases} · {data.counts.tables}
          </dd>
          <dt className="text-muted-foreground">{t`Open sessions`}</dt>
          <dd className="tabular-nums">{data.counts.activeSessions}</dd>
          <dt className="text-muted-foreground">{t`Files`}</dt>
          <dd className="tabular-nums">
            {data.counts.files} · {formatBytes(data.counts.fileBytes)}
          </dd>
          <dt className="text-muted-foreground">{t`Database size`}</dt>
          <dd className="tabular-nums">
            {data.databaseBytes === null
              ? t`Unknown`
              : formatBytes(data.databaseBytes)}
          </dd>
          <dt className="text-muted-foreground">{t`Disk`}</dt>
          <dd className="tabular-nums">
            {data.disk
              ? t`${usedPercent}% used, ${freeSpace} free`
              : t`Not measured for this file store`}
          </dd>
          <dt className="text-muted-foreground">{t`Integration errors`}</dt>
          <dd>
            {data.integrationErrors.length === 0 ? (
              t`None`
            ) : (
              <ul className="flex flex-col gap-1">
                {data.integrationErrors.map((row) => (
                  <li key={row.id}>
                    {row.name} ({row.provider})
                    {row.lastError ? `: ${errorText(row.lastError)}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </dd>
          <dt className="text-muted-foreground">{t`Memory used`}</dt>
          <dd className="tabular-nums">{formatBytes(data.memory.rssBytes)}</dd>
          <dt className="text-muted-foreground">{t`Node.js, up for`}</dt>
          <dd>
            {data.node} ·{" "}
            {t`${{ hours: Math.floor(data.uptimeSeconds / 3600) }} h`}
          </dd>
        </dl>
      ) : null}
    </div>
  );
}

type UsageView = {
  current: {
    accountsActive30d: number;
    basesActive30d: number;
    accountsTotal: number;
    basesTotal: number;
    asOf: string;
  };
  trend: Array<{
    day: string;
    accountsActive30d: number;
    basesActive30d: number;
  }>;
};

type SourceLoadView = {
  sinceDays: number;
  sources: Array<{
    sourceId: string;
    name: string;
    engine: string;
    ops: number;
    errors: number;
    timeouts: number;
    slow: number;
    totalMs: number;
  }>;
};

/** Accounts and bases active over 30 days, with a short trend (ROADMAP #40). */
function UsageSection({
  usage,
  loading,
  locale,
}: {
  usage: UsageView | undefined;
  loading: boolean;
  locale: string;
}) {
  const { t } = useLingui();
  if (loading && !usage)
    return (
      <Loading>
        <SkeletonRows />
      </Loading>
    );
  if (!usage) return null;
  const { current, trend } = usage;
  const last = trend.slice(-14);
  const maxAccounts = Math.max(
    1,
    ...last.map((point) => point.accountsActive30d),
  );
  const maxBases = Math.max(1, ...last.map((point) => point.basesActive30d));
  const dayLabel = (day: string) =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString(intlLocale(locale), {
      month: "short",
      day: "numeric",
    });
  return (
    <RuledSection title={t`Usage`} className="text-sm">
      <dl className="grid grid-cols-[16rem_1fr] gap-y-1">
        <dt className="text-muted-foreground">
          {t`Accounts active (30 days)`}
        </dt>
        <dd className="tabular-nums">
          {current.accountsActive30d}
          <span className="text-muted-foreground">
            {" "}
            / {current.accountsTotal}
          </span>
        </dd>
        <dt className="text-muted-foreground">{t`Bases active (30 days)`}</dt>
        <dd className="tabular-nums">
          {current.basesActive30d}
          <span className="text-muted-foreground"> / {current.basesTotal}</span>
        </dd>
      </dl>
      {last.length > 1 ? (
        <div className="mt-3 flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            {t`Daily snapshot, last ${{ days: last.length }} days`}
          </p>
          <Sparkline
            label={t`Accounts`}
            points={last.map((point) => ({
              day: dayLabel(point.day),
              value: point.accountsActive30d,
            }))}
            max={maxAccounts}
          />
          <Sparkline
            label={t`Bases`}
            points={last.map((point) => ({
              day: dayLabel(point.day),
              value: point.basesActive30d,
            }))}
            max={maxBases}
          />
        </div>
      ) : null}
    </RuledSection>
  );
}

function Sparkline({
  label,
  points,
  max,
}: {
  label: string;
  points: Array<{ day: string; value: number }>;
  max: number;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium">{label}</span>
      <ul className="flex h-16 items-end gap-0.5" aria-label={label}>
        {points.map((point) => (
          <li
            key={point.day}
            className="flex min-w-0 flex-1 flex-col items-center justify-end gap-0.5"
            title={`${point.day}: ${String(point.value)}`}
          >
            <span
              className="w-full rounded-sm bg-primary/70"
              style={{
                height: `${Math.max(4, Math.round((point.value / max) * 100))}%`,
              }}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Slow queries, errors, and timeouts by source (ROADMAP #41). */
function SourceLoadSection({
  load,
  loading,
  days,
  onDays,
}: {
  load: SourceLoadView | undefined;
  loading: boolean;
  days: 1 | 7 | 30;
  onDays: (days: 1 | 7 | 30) => void;
}) {
  const { t } = useLingui();
  const choices = [
    [1, t`1 day`],
    [7, t`7 days`],
    [30, t`30 days`],
  ] as const;
  return (
    <RuledSection title={t`Load by source`} className="text-sm">
      <div className="mb-2 flex flex-wrap gap-1">
        {choices.map(([value, label]) => (
          <Button
            key={value}
            reads
            size="sm"
            variant={days === value ? "outline" : "ghost"}
            onClick={() => onDays(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      {loading && !load ? (
        <Loading>
          <SkeletonRows />
        </Loading>
      ) : null}
      {load && load.sources.length === 0 ? (
        <p className="text-muted-foreground">
          {t`No source operations recorded in this period.`}
        </p>
      ) : null}
      {load && load.sources.length > 0 ? (
        // Wider than a phone: the table scrolls, by keyboard too, and holds
        // nothing else that takes it.
        <div
          className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-ring"
          role="region"
          aria-label={t`Load by source`}
          tabIndex={0} // NOSONAR: a table wider than the screen scrolls by keyboard
        >
          <table className="w-full min-w-[32rem] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th className="py-1 pr-3 font-medium">{t`Source`}</th>
                <th className="py-1 pr-3 font-medium tabular-nums">{t`Ops`}</th>
                <th className="py-1 pr-3 font-medium tabular-nums">
                  {t`Errors`}
                </th>
                <th className="py-1 pr-3 font-medium tabular-nums">
                  {t`Timeouts`}
                </th>
                <th className="py-1 pr-3 font-medium tabular-nums">{t`Slow`}</th>
                <th className="py-1 font-medium tabular-nums">{t`Avg ms`}</th>
              </tr>
            </thead>
            <tbody>
              {load.sources.map((row) => (
                <tr key={row.sourceId} className="border-b border-border/60">
                  <td className="py-1.5 pr-3">
                    <span className="font-medium">{row.name}</span>
                    <span className="ml-1 text-xs text-muted-foreground">
                      {row.engine}
                    </span>
                  </td>
                  <td className="py-1.5 pr-3 tabular-nums">{row.ops}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{row.errors}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{row.timeouts}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{row.slow}</td>
                  <td className="py-1.5 tabular-nums">
                    {row.ops > 0 ? Math.round(row.totalMs / row.ops) : 0}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="mt-2 text-xs text-muted-foreground">
        {t`Slow means one second or more. Figures come from every process writing to the database, not from Prometheus.`}
      </p>
    </RuledSection>
  );
}

/**
 * The connection's security (ADR 0029): the certificate served, and, when
 * the instance signs it with its own authority, that authority to install
 * on each workstation, with the fingerprint to check it against.
 */
function TlsCard() {
  const { t, i18n } = useLingui();
  const api = useTRPC();
  const tls = useQuery(api.admin.tls.queryOptions());
  const data = tls.data;
  if (!data) return null;
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(intlLocale(i18n.locale), {
      dateStyle: "long",
    });
  return (
    <RuledSection title={t`Encrypted connection (HTTPS)`} className="text-sm">
      {data.authority ? (
        <>
          <p>
            {t`AnyGridDB signs its certificate with its own authority. Install it once on each workstation: the browser will then trust AnyGridDB, without a warning. It is valid for AnyGridDB's addresses only.`}
          </p>
          <div>
            <a
              className="inline-flex items-center gap-1 font-medium text-primary underline"
              href="/tls/authority.crt"
              download
            >
              <Download className="h-4 w-4" aria-hidden />
              {t`Download the authority`}
            </a>
          </div>
          <p className="text-xs text-muted-foreground">
            {t`Before installing it, check that its SHA-256 fingerprint is this one:`}
          </p>
          <code className="rounded bg-muted px-2 py-1 font-mono text-xs break-all">
            {data.authority.fingerprint}
          </code>
          <p className="text-xs text-muted-foreground">
            {t`Valid until ${{ date: date(data.authority.expires) }}, for: ${{ names: data.authority.names.join(", ") }}.`}
          </p>
        </>
      ) : (
        <p>{t`The certificate is the one the operator provided.`}</p>
      )}
      <p className="text-xs text-muted-foreground">
        {t`Certificate served, valid until ${{ date: date(data.server.expires) }}, for: ${{ names: data.server.names.join(", ") }}.`}
      </p>
      {data.passkeysEligible ? (
        <p className="text-xs text-muted-foreground">
          {t`Passkeys are available once this connection is trusted (authority installed or your own certificate).`}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          {t`PUBLIC_URL is an IP address: HTTPS and TOTP work; passkeys need a DNS hostname (or localhost) in PUBLIC_URL that people open. Put the IP in TLS_NAMES if it must stay on the certificate.`}
        </p>
      )}
    </RuledSection>
  );
}
