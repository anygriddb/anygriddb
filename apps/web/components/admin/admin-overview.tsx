import { Button, Loading, SkeletonText } from "@anygriddb/ui";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckCircle2 } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { useErrorText } from "../../lib/errors";
import { useSession } from "../../lib/session";
import { trpc, useTRPC } from "../../lib/trpc";
import type { AccountsSearch } from "./accounts-search";
import { useReadsAll } from "./admin-access";
import { useAlertText } from "./alerts-section";
import { LoadFailed } from "../shell/load-failed";

/** Counting only: the total comes back with the first row. */
const COUNT = { offset: 0, limit: 1 } as const;

/**
 * Administration's first page (ROADMAP #26): what needs action, from what
 * the instance already counts. A card shows only while its count is not
 * zero, and opens the list that holds what it counts. A newer release
 * (ADR 0048) and the channels paused after failing (ADR 0092) are lines
 * of it too, not banners over every page (ADR 0190).
 */
export function AdminOverview() {
  const { t } = useLingui();
  const readsAll = useReadsAll();
  const isAdmin = useSession().data?.isAdmin === true;
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const api = useTRPC();
  const alertText = useAlertText();
  const locked = useQuery(
    api.admin.users.queryOptions({ ...COUNT, status: "locked" }),
  );
  const unprotected = useQuery({
    ...api.admin.users.queryOptions({
      ...COUNT,
      status: "active",
      admin: true,
      mfa: false,
    }),
    enabled: readsAll,
  });
  const invitations = useQuery({
    ...api.admin.invitations.queryOptions(),
    enabled: readsAll,
  });
  const health = useQuery({
    ...api.admin.health.queryOptions(),
    enabled: readsAll,
    refetchInterval: 30_000,
  });
  const usage = useQuery({
    ...api.admin.usage.queryOptions(),
    enabled: readsAll,
    refetchInterval: 60_000,
  });
  const ownerless = useQuery({
    ...api.admin.baseOverview.ownerlessCount.queryOptions(),
    enabled: readsAll,
  });
  const alerts = useQuery({
    ...api.admin.alerts.queryOptions(),
    enabled: readsAll,
    refetchInterval: 60_000,
  });
  // Neither holds the page back: a notice that cannot be read is not
  // shown, as the banners were not.
  const failing = useQuery({
    ...api.admin.notify.failing.queryOptions(),
    enabled: readsAll,
  });
  const release = useQuery({
    ...api.admin.releaseStatus.queryOptions(),
    enabled: isAdmin,
    refetchInterval: 60_000,
  });
  const queries = readsAll
    ? [locked, unprotected, invitations, health, usage, ownerless, alerts]
    : [locked];
  const cards: ReactNode[] = [];
  const card = (
    count: number,
    title: string,
    detail: string,
    link: ReactNode,
  ) => {
    if (count > 0) {
      cards.push(
        <li
          key={title}
          className="flex flex-col gap-1 rounded-sm border border-warning/40 bg-warning-surface px-4 py-3"
        >
          <span className="text-sm font-medium">
            <span className="tabular-nums">{count}</span> {title}
          </span>
          <span className="text-xs text-muted-foreground">{detail}</span>
          {link}
        </li>,
      );
    }
  };
  const open = "mt-1 w-fit text-xs font-medium text-primary hover:underline";
  const accounts = (search: AccountsSearch, text: string) => (
    <Link to="/admin/people/accounts" search={search} className={open}>
      {text}
    </Link>
  );

  const lockedCount = locked.data?.total ?? 0;
  card(
    lockedCount,
    plural(lockedCount, { one: "locked account", other: "locked accounts" }),
    t`Too many failed sign-ins. They wait for the lock to end, or for you to unlock them.`,
    accounts({ status: "locked" }, t`See the locked accounts`),
  );
  if (readsAll) {
    const unprotectedCount = unprotected.data?.total ?? 0;
    card(
      unprotectedCount,
      plural(unprotectedCount, {
        one: "administrator without a second factor",
        other: "administrators without a second factor",
      }),
      t`An administrator's password alone opens every account and setting of the instance.`,
      accounts(
        { status: "active", admin: "yes", mfa: "no" },
        t`See who they are`,
      ),
    );
    const pending = invitations.data?.invitations.length ?? 0;
    card(
      pending,
      plural(pending, {
        one: "invitation waiting",
        other: "invitations waiting",
      }),
      t`Sent to people who have not joined yet. Send one again, or withdraw it.`,
      <Link
        to="/admin/people/accounts"
        hash="invitations"
        className={open}
      >{t`See the invitations`}</Link>,
    );
    const queue = health.data?.queue;
    const failures =
      (queue?.failedJobs24h ?? 0) +
      (queue?.failedDeliveries24h ?? 0) +
      (queue?.failedRuns24h ?? 0);
    card(
      failures,
      plural(failures, {
        one: "failure in the last 24 hours",
        other: "failures in the last 24 hours",
      }),
      t`Background jobs, deliveries of webhooks and notification channels, or automation runs that did not go through.`,
      <Link to="/admin/instance/support" className={open}>
        {t`See what failed`}
      </Link>,
    );
    // Failures have their card above, whatever their number.
    const openAlerts = (alerts.data?.alerts ?? []).filter(
      (alert) => alert.kind !== "failures",
    );
    const firstAlert = openAlerts[0];
    const alertCount = openAlerts.length;
    card(
      alertCount,
      plural(alertCount, { one: "alert is open", other: "alerts are open" }),
      firstAlert ? alertText(firstAlert) : "",
      <Link to="/admin/instance/health" className={open}>
        {t`See the alerts`}
      </Link>,
    );
    const failingCount = failing.data?.count ?? 0;
    card(
      failingCount,
      plural(failingCount, {
        one: "integration has stopped receiving events",
        other: "integrations have stopped receiving events",
      }),
      t`A channel that failed often enough is paused, so that nothing piles up behind it.`,
      <Link to="/admin/connections/notifications" className={open}>
        {t`Review integrations`}
      </Link>,
    );
    const ownerlessCount = ownerless.data?.count ?? 0;
    card(
      ownerlessCount,
      plural(ownerlessCount, {
        one: "base without an active owner",
        other: "bases without an active owner",
      }),
      t`Nobody can manage them: every owner's account is disabled, or there is none.`,
      <Link to="/admin/bases" className={open}>
        {t`See the bases`}
      </Link>,
    );
  }

  const newer = release.data?.notify ? release.data.status : null;
  if (newer) {
    const dismiss = async () => {
      try {
        await trpc.admin.dismissRelease.mutate();
        await queryClient.invalidateQueries({
          queryKey: api.admin.releaseStatus.queryKey(),
        });
      } catch (error) {
        toast.error(errorText(error));
      }
    };
    cards.push(
      <li
        key="release"
        className="flex flex-col gap-1 rounded-sm border border-warning/40 bg-warning-surface px-4 py-3"
      >
        <span className="text-sm font-medium">
          {t`AnyGridDB ${{ latest: newer.latest }} is available`}
        </span>
        <span className="text-xs text-muted-foreground">
          {t`Read the release notes before you upgrade.`}
        </span>
        <span className="mt-1 flex items-center gap-3">
          <a
            href={newer.url}
            target="_blank"
            rel="noreferrer"
            className="text-xs font-medium text-primary hover:underline"
          >
            {t`Read the release notes`}
          </a>
          <Button size="xs" variant="ghost" onClick={() => void dismiss()}>
            {t`Dismiss`}
          </Button>
        </span>
      </li>,
    );
  }

  if (queries.some((query) => query.isLoading))
    return (
      <Loading>
        <SkeletonText lines={4} />
      </Loading>
    );
  // A read that failed is no count of zero: nothing below may then say
  // that all is well.
  const failed = queries.find((query) => query.isError);
  if (failed) {
    return (
      <LoadFailed
        error={failed.error}
        onRetry={() => {
          for (const query of queries) {
            if (query.isError) void query.refetch();
          }
        }}
      />
    );
  }
  const usageNow = usage.data?.current;
  return (
    <div className="flex flex-col gap-4">
      {readsAll && usageNow ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          <li className="rounded-sm border border-border px-4 py-3 text-sm">
            <span className="tabular-nums font-medium">
              {usageNow.accountsActive30d}
            </span>
            <span className="text-muted-foreground">
              {" "}
              / {usageNow.accountsTotal}
            </span>
            <p className="mt-1 text-xs text-muted-foreground">
              {t`Accounts active in the last 30 days`}
            </p>
            <Link
              to="/admin/instance/health"
              className="mt-1 inline-block text-xs font-medium text-primary hover:underline"
            >
              {t`See usage and load`}
            </Link>
          </li>
          <li className="rounded-sm border border-border px-4 py-3 text-sm">
            <span className="tabular-nums font-medium">
              {usageNow.basesActive30d}
            </span>
            <span className="text-muted-foreground">
              {" "}
              / {usageNow.basesTotal}
            </span>
            <p className="mt-1 text-xs text-muted-foreground">
              {t`Bases active in the last 30 days`}
            </p>
            <Link
              to="/admin/instance/health"
              className="mt-1 inline-block text-xs font-medium text-primary hover:underline"
            >
              {t`See usage and load`}
            </Link>
          </li>
        </ul>
      ) : null}
      {cards.length > 0 ? (
        <ul className="grid gap-3 sm:grid-cols-2">{cards}</ul>
      ) : (
        <p className="flex items-center gap-2 rounded-sm border border-border px-4 py-3 text-sm">
          <CheckCircle2 className="h-4 w-4 text-primary" aria-hidden />
          {t`Nothing needs your attention.`}
        </p>
      )}
    </div>
  );
}
