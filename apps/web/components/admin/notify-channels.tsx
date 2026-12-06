/**
 * The channels and heartbeats saved, each with what it watches, its
 * state and its last delivery: changed, switched, tested or removed
 * from its line, and its deliveries read below.
 */
import { Button, Loading, SkeletonRows } from "@anygriddb/ui";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { useErrorText } from "../../lib/errors";
import { useWhen } from "../../lib/i18n";
import { trpc, useTRPC, type RouterOutputs } from "../../lib/trpc";
import {
  RemoveIntegrationDialog,
  useProviderLabel,
  useSavedNotice,
  useSystemSchedules,
  useTestText,
} from "./notify-common";
import type {
  Integration,
  Provider,
  ScheduledAutomation,
} from "./notify-model";

export function ChannelTable(props: {
  channels: readonly Integration[];
  providers: readonly Provider[];
  scheduled: readonly ScheduledAutomation[];
  onEdit: (row: Integration) => void;
  onRemoved: (id: string) => void;
}) {
  const { t } = useLingui();
  const when = useWhen();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const errorText = useErrorText();
  const providerLabel = useProviderLabel();
  const statusLabel = useStatusLabel();
  const savedNotice = useSavedNotice();
  const testText = useTestText();
  const systemSchedules = useSystemSchedules();
  const [testOf, setTestOf] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [historyOf, setHistoryOf] = useState<string | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const history = useQuery({
    ...api.admin.notify.deliveries.queryOptions({ id: historyOf ?? "" }),
    enabled: historyOf !== null,
  });

  const scheduleLabel = (id: string): string =>
    systemSchedules.find((job) => job.id === id)?.label ??
    props.scheduled.find((item) => item.id === id)?.name ??
    id;

  function toggle(row: Integration) {
    void trpc.admin.notify.setEnabled
      .mutate({
        id: row.id,
        enabled: !row.enabled || row.status === "error",
      })
      .then(async (saved) => {
        const notice = savedNotice(saved.restartRequired);
        if (notice) toast.message(notice);
        await queryClient.invalidateQueries({
          queryKey: api.admin.notify.list.queryKey(),
        });
        await queryClient.invalidateQueries({
          queryKey: api.admin.notify.failing.queryKey(),
        });
      })
      .catch((error: unknown) => toast.error(errorText(error)));
  }

  function sendTest(id: string) {
    setTestOf(id);
    setTestResult(null);
    void trpc.admin.notify.test
      .mutate({ id })
      .then(async (result) => {
        setTestResult(testText(result));
        await queryClient.invalidateQueries({
          queryKey: api.admin.notify.list.queryKey(),
        });
        if (historyOf === id) {
          await queryClient.invalidateQueries({
            queryKey: api.admin.notify.deliveries.queryKey({ id }),
          });
        }
      })
      .catch((error: unknown) => setTestResult(errorText(error)))
      .finally(() => setTestOf(null));
  }

  return (
    <>
      {props.channels.length === 0 ? (
        <p className="rounded-sm border border-dashed border-border px-3 py-6 text-sm text-muted-foreground">
          {t`No integration yet. Add one above and send a test.`}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-sm border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted text-xs">
              <tr>
                <th className="px-3 py-2 text-left font-medium">{t`Name`}</th>
                <th className="px-3 py-2 text-left font-medium">{t`Provider`}</th>
                <th className="px-3 py-2 text-left font-medium">{t`Watches`}</th>
                <th className="px-3 py-2 text-left font-medium">{t`State`}</th>
                <th className="px-3 py-2 text-left font-medium">{t`Last delivery`}</th>
                <th className="px-3 py-2 text-left font-medium">{t`Last error`}</th>
                <th className="px-3 py-2 text-right font-medium">{t`Actions`}</th>
              </tr>
            </thead>
            <tbody>
              {props.channels.map((row) => {
                const kind = props.providers.find(
                  (item) => item.id === row.provider,
                );
                const watches =
                  kind?.family === "heartbeat"
                    ? row.schedules.length === 0
                      ? t`No schedule`
                      : row.schedules.map(scheduleLabel).join(", ")
                    : row.events.length === 0
                      ? t`No event`
                      : t`${row.events.length} events`;
                return (
                  <tr key={row.id} className="border-t border-border">
                    <td className="px-3 py-2">{row.name}</td>
                    <td className="px-3 py-2">
                      {providerLabel(row.provider, kind?.label ?? row.provider)}
                    </td>
                    <td className="max-w-56 truncate px-3 py-2" title={watches}>
                      {watches}
                    </td>
                    <td className="px-3 py-2">{statusLabel(row.status)}</td>
                    <td className="px-3 py-2">
                      {row.lastDeliveryAt
                        ? when.instant(row.lastDeliveryAt)
                        : t`Never`}
                    </td>
                    <td className="px-3 py-2">
                      {row.lastError ? errorText(row.lastError) : ""}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() => props.onEdit(row)}
                        >
                          {t`Edit`}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() => toggle(row)}
                        >
                          {row.status === "error"
                            ? t`Resume`
                            : row.enabled
                              ? t`Disable`
                              : t`Enable`}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={testOf === row.id}
                          onClick={() => sendTest(row.id)}
                        >
                          {t`Send a test`}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() =>
                            setHistoryOf((current) =>
                              current === row.id ? null : row.id,
                            )
                          }
                        >
                          {t`History`}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="danger"
                          onClick={() => setRemoveId(row.id)}
                        >
                          {t`Remove`}
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {testResult ? (
        <p role="status" className="mt-3 text-sm whitespace-pre-wrap">
          {testResult}
        </p>
      ) : null}
      {historyOf ? (
        <DeliveryHistory
          rows={history.data}
          loading={history.isLoading}
          error={history.error}
        />
      ) : null}
      <RemoveIntegrationDialog
        id={removeId}
        onClose={() => setRemoveId(null)}
        onRemoved={(restartRequired) => {
          const notice = savedNotice(restartRequired);
          if (notice) toast.message(notice);
          if (removeId === null) return;
          props.onRemoved(removeId);
          if (historyOf === removeId) setHistoryOf(null);
        }}
      />
    </>
  );
}

function useStatusLabel() {
  const { t } = useLingui();
  return (status: Integration["status"]): string => {
    if (status === "error") return t`Failing`;
    if (status === "disabled") return t`Off`;
    return t`On`;
  };
}

function DeliveryHistory({
  rows,
  loading,
  error,
}: {
  rows: RouterOutputs["admin"]["notify"]["deliveries"] | undefined;
  loading: boolean;
  error: unknown;
}) {
  const { t } = useLingui();
  const when = useWhen();
  const errorText = useErrorText();
  if (loading)
    return (
      <Loading>
        <SkeletonRows />
      </Loading>
    );
  if (error)
    return <p className="mt-3 text-sm text-danger">{errorText(error)}</p>;
  if (!rows || rows.length === 0) {
    return (
      <p className="mt-3 text-sm text-muted-foreground">{t`No delivery yet.`}</p>
    );
  }
  return (
    <div className="mt-3 overflow-x-auto rounded-sm border border-border">
      <table className="w-full text-sm">
        <thead className="bg-muted text-xs">
          <tr>
            <th className="px-3 py-2 text-left font-medium">{t`When`}</th>
            <th className="px-3 py-2 text-left font-medium">{t`Event`}</th>
            <th className="px-3 py-2 text-left font-medium">{t`State`}</th>
            <th className="px-3 py-2 text-left font-medium">{t`Attempts`}</th>
            <th className="px-3 py-2 text-left font-medium">{t`Error`}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-border">
              <td className="px-3 py-2">{when.instant(row.createdAt)}</td>
              <td className="px-3 py-2">{row.event}</td>
              <td className="px-3 py-2">
                {row.status}
                {row.responseStatus !== null
                  ? ` ${String(row.responseStatus)}`
                  : ""}
              </td>
              <td className="px-3 py-2">{row.attempts}</td>
              <td className="px-3 py-2">
                {row.error ? errorText(row.error) : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
