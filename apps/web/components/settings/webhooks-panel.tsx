import type { FilterGroup } from "@anygriddb/core";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  Input,
  Label,
  Loading,
  Select,
  SkeletonRows,
  Tooltip,
} from "@anygriddb/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { History, Plus, Send, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { sortRows } from "../../lib/sort-rows";
import { useColumnSort } from "../sort-header";
import { toast } from "sonner";
import { trpc, useTRPC } from "../../lib/trpc";
import type { CatalogColumn, Collaborator } from "../../lib/types";
import { countConditions, FilterBuilder } from "../table/filter-builder";
import { Earlier } from "../history/earlier";
import { ConfirmDialog, Refusal, useRefusal } from "../shell/dialogs";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useErrorText } from "../../lib/errors";
import { useNeeds } from "../../lib/form-needs";
import { useWhen } from "../../lib/i18n";
import { deliveryOutcome } from "./webhook-deliveries";

const EVENTS = ["insert", "update", "delete", "status", "import"] as const;
type HookEvent = (typeof EVENTS)[number];

function useEventLabel() {
  const { t } = useLingui();
  return (event: string) =>
    event === "insert"
      ? t`Creation`
      : event === "update"
        ? t`Edit`
        : event === "delete"
          ? t`Delete`
          : event === "status"
            ? t`Status change`
            : event === "import"
              ? t`Import`
              : event === "test"
                ? t`Test`
                : event;
}

function DeliveriesDialog(props: { webhookId: string; onClose: () => void }) {
  const { t } = useLingui();
  const when = useWhen();
  const errorText = useErrorText();
  const refusal = useRefusal();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const eventLabel = useEventLabel();
  const options = api.catalog.webhookDeliveries.queryOptions({
    webhookId: props.webhookId,
    limit: 50,
  });
  // A delivery is written a moment after its row, then tried, and tried
  // again when it fails: the log is read again while it is open.
  const deliveries = useQuery({ ...options, refetchInterval: 5_000 });
  const columns = useColumnSort<"date" | "event" | "result" | "attempts">();
  const rows = sortRows(
    deliveries.data?.deliveries ?? [],
    columns.sort,
    (delivery, key) => {
      if (key === "date") return delivery.createdAt;
      if (key === "event") return delivery.event;
      if (key === "result") return delivery.status;
      return delivery.attempts;
    },
    (delivery) => delivery.id,
  );
  const outcomeText = (delivery: (typeof rows)[number]) => {
    const error = delivery.error ? errorText(delivery.error) : "—";
    switch (deliveryOutcome(delivery)) {
      case "sent":
        return t`Sent (${{ status: delivery.responseStatus ?? "—" }})`;
      case "waiting":
        return t`Waiting to be sent`;
      case "retry":
        return t`Retry scheduled (${{ error }})`;
      case "failed":
        return t`Failed (${{ error }})`;
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        title={t`Delivery log`}
        description={t`Deliveries are kept for 30 days. A failed delivery is retried three times.`}
        wide
      >
        {deliveries.isLoading ? (
          <Loading>
            <SkeletonRows />
          </Loading>
        ) : null}
        <div className="max-h-[56vh] overflow-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-muted text-left">
              <tr>
                {columns.header("date", t`Date`, "px-2 py-1")}
                {columns.header("event", t`Event`, "px-2 py-1")}
                {columns.header("result", t`Result`, "px-2 py-1")}
                {columns.header("attempts", t`Attempts`, "px-2 py-1")}
                <th className="px-2 py-1" />
              </tr>
            </thead>
            <tbody>
              {rows.map((delivery) => (
                <tr key={delivery.id} className="border-t border-border">
                  <td className="px-2 py-1 whitespace-nowrap">
                    {when.instant(delivery.createdAt)}
                  </td>
                  <td className="px-2 py-1">{eventLabel(delivery.event)}</td>
                  <td className="px-2 py-1">{outcomeText(delivery)}</td>
                  <td className="px-2 py-1 tabular-nums">
                    {delivery.attempts}
                  </td>
                  <td className="px-2 py-1 text-right">
                    {delivery.status === "failed" && delivery.retryable ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          refusal.clear();
                          try {
                            await trpc.catalog.retryDelivery.mutate({
                              deliveryId: delivery.id,
                            });
                            toast.success(t`Delivery queued again`);
                            await queryClient.invalidateQueries({
                              queryKey: options.queryKey,
                            });
                          } catch (cause) {
                            refusal.say(cause);
                          }
                        }}
                      >
                        {t`Send again`}
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {deliveries.data?.deliveries.length === 0 ? (
            <p className="p-3 text-sm text-muted-foreground">
              {t`No deliveries yet.`}
            </p>
          ) : null}
        </div>
        <Refusal text={refusal.text} />
        <DialogFooter>
          <Button onClick={props.onClose}>{t`Close`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NewWebhookForm(props: {
  tableId: string;
  columns: readonly CatalogColumn[];
  people: ReadonlyMap<string, Collaborator>;
  /** With the secret its calls are signed with; none for one by email. */
  onCreated: (secret: string) => void;
}) {
  const { t } = useLingui();
  const errorText = useErrorText();
  const eventLabel = useEventLabel();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"http" | "smtp">("http");
  const [target, setTarget] = useState("");
  const [events, setEvents] = useState<HookEvent[]>([
    "insert",
    "update",
    "delete",
  ]);
  const [watch, setWatch] = useState<string[]>([]);
  const [filter, setFilter] = useState<FilterGroup>({
    conjunction: "and",
    conditions: [],
  });
  const [includeValues, setIncludeValues] = useState(false);
  const [headerName, setHeaderName] = useState("");
  const [headerValue, setHeaderValue] = useState("");
  const [busy, setBusy] = useState(false);
  const needs = useNeeds();
  return (
    <form
      className="flex flex-col gap-3 rounded-sm border border-dashed border-border p-3"
      onSubmit={async (event) => {
        event.preventDefault();
        const ready = needs.met([
          {
            missing: !target.trim(),
            say:
              kind === "http"
                ? t`Give the HTTPS address it calls.`
                : t`Give the address it writes to.`,
            field: `hook-target-${props.tableId}`,
          },
          {
            missing: events.length === 0,
            say: t`Tick at least one event.`,
            field: `hook-event-${EVENTS[0]}-${props.tableId}`,
          },
        ]);
        if (!ready) return;
        setBusy(true);
        try {
          const created = await trpc.catalog.createWebhook.mutate({
            tableId: props.tableId,
            name: name.trim() || undefined,
            kind,
            target: target.trim(),
            events,
            watchColumns: watch.length > 0 ? watch : undefined,
            filter: countConditions(filter) > 0 ? filter : undefined,
            includeValues,
            headers:
              kind === "http" && headerName.trim()
                ? { [headerName.trim()]: headerValue }
                : undefined,
          });
          // A mail carries no signature: its secret would sign nothing.
          props.onCreated(kind === "http" ? created.secret : "");
          setName("");
          setTarget("");
          setWatch([]);
          setFilter({ conjunction: "and", conditions: [] });
          setHeaderName("");
          setHeaderValue("");
        } catch (cause) {
          toast.error(errorText(cause));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`hook-name-${props.tableId}`}>{t`Name`}</Label>
          <Input
            id={`hook-name-${props.tableId}`}
            className="w-40"
            value={name}
            maxLength={100}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`hook-kind-${props.tableId}`}>{t`Channel`}</Label>
          <Select
            id={`hook-kind-${props.tableId}`}
            className="w-28"
            value={kind}
            onChange={(event) =>
              setKind(event.target.value === "smtp" ? "smtp" : "http")
            }
          >
            <option value="http">HTTPS</option>
            <option value="smtp">{t`Email`}</option>
          </Select>
        </div>
        <div className="flex min-w-56 flex-1 flex-col gap-1">
          <Label htmlFor={`hook-target-${props.tableId}`}>{t`Target`}</Label>
          <Input
            id={`hook-target-${props.tableId}`}
            aria-invalid={needs.invalid(`hook-target-${props.tableId}`)}
            placeholder={
              kind === "http" ? "https://example.com/hook" : "ops@example.com"
            }
            value={target}
            onChange={(event) => setTarget(event.target.value)}
          />
        </div>
      </div>
      <fieldset className="flex flex-wrap gap-3 text-xs">
        <legend className="mb-1 text-xs font-medium text-muted-foreground">
          {t`Events`}
        </legend>
        {EVENTS.map((item) => (
          <label key={item} className="flex items-center gap-1">
            <Checkbox
              id={`hook-event-${item}-${props.tableId}`}
              checked={events.includes(item)}
              onChange={(change) =>
                setEvents((current) =>
                  change.target.checked
                    ? [...current, item]
                    : current.filter((value) => value !== item),
                )
              }
            />
            {eventLabel(item)}
          </label>
        ))}
      </fieldset>
      {events.includes("update") ? (
        <fieldset className="flex flex-wrap gap-3 text-xs">
          <legend className="mb-1 text-xs font-medium text-muted-foreground">
            {t`Watched fields (none checked: all)`}
          </legend>
          {props.columns.map((column) => (
            <label key={column.name} className="flex items-center gap-1">
              <Checkbox
                checked={watch.includes(column.name)}
                onChange={(change) =>
                  setWatch((current) =>
                    change.target.checked
                      ? [...current, column.name]
                      : current.filter((value) => value !== column.name),
                  )
                }
              />
              {column.label}
            </label>
          ))}
        </fieldset>
      ) : null}
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">
          {t`Row condition (creations, updates, statuses)`}
        </span>
        <FilterBuilder
          group={filter}
          columns={props.columns}
          people={props.people}
          onChange={setFilter}
        />
      </div>
      <label className="flex items-center gap-2 text-xs">
        <Checkbox
          checked={includeValues}
          onChange={(event) => setIncludeValues(event.target.checked)}
        />
        {t`Include the row's values, read with your access`}
      </label>
      {kind === "http" ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`hook-header-${props.tableId}`}>
              {t`HTTP header`}
            </Label>
            <Input
              id={`hook-header-${props.tableId}`}
              className="w-44"
              placeholder="Authorization"
              value={headerName}
              onChange={(event) => setHeaderName(event.target.value)}
            />
          </div>
          <Input
            aria-label={t`Header value`}
            className="min-w-48 flex-1"
            type="password"
            autoComplete="off"
            value={headerValue}
            onChange={(event) => setHeaderValue(event.target.value)}
          />
        </div>
      ) : null}
      <Refusal text={needs.said} className="mt-0" />
      <div>
        <Button type="submit" size="sm" disabled={busy}>
          <Plus className="h-4 w-4" aria-hidden />
          {t`Add webhook`}
        </Button>
      </div>
    </form>
  );
}

/** Webhooks of one table: list, switch, test, delivery log, and creation. */
export function WebhooksPanel(props: {
  tableId: string;
  columns: readonly CatalogColumn[];
  people: ReadonlyMap<string, Collaborator>;
}) {
  const { t } = useLingui();
  const errorText = useErrorText();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const eventLabel = useEventLabel();
  const hooks = useQuery(
    api.catalog.webhooks.queryOptions({ tableId: props.tableId }),
  );
  const [secret, setSecret] = useState("");
  const [journal, setJournal] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [openEarlier, setOpenEarlier] = useState<string | null>(null);
  // The webhook about to be deleted, once its deletion is confirmed.
  const [removing, setRemoving] = useState<{
    id: string;
    label: string;
  } | null>(null);
  const labels = useMemo(
    () => new Map(props.columns.map((column) => [column.name, column.label])),
    [props.columns],
  );
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: api.catalog.webhooks.queryKey({ tableId: props.tableId }),
    });
  async function act(action: () => Promise<unknown>) {
    try {
      await action();
      await refresh();
    } catch (cause) {
      toast.error(errorText(cause));
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <ul className="divide-y divide-border text-sm">
        {(hooks.data?.webhooks ?? []).map((hook) => (
          <li key={hook.id} className="flex flex-col gap-1 py-2">
            <div className="flex items-center gap-2">
              <span className="rounded bg-muted px-1.5 text-xs">
                {hook.kind === "smtp" ? t`Email` : "HTTPS"}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {hook.name ? (
                  <strong className="mr-1">{hook.name}</strong>
                ) : null}
                <span className="text-muted-foreground">{hook.target}</span>
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() =>
                  setOpenEarlier(openEarlier === hook.id ? null : hook.id)
                }
              >
                {t`Earlier`}
              </Button>
              <label className="flex items-center gap-1 text-xs">
                <Checkbox
                  checked={hook.active}
                  onChange={(event) =>
                    void act(() =>
                      trpc.catalog.updateWebhook.mutate({
                        webhookId: hook.id,
                        active: event.target.checked,
                      }),
                    )
                  }
                />
                {t`Active`}
              </label>
              <Tooltip content={t`Send a test`}>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t`Send a test`}
                  onClick={async () => {
                    try {
                      const result = await trpc.catalog.testWebhook.mutate({
                        webhookId: hook.id,
                      });
                      if (result.ok)
                        toast.success(
                          t`Test sent (${{ status: result.status ?? "—" }})`,
                        );
                      else
                        toast.error(
                          t`Test failed: ${{ error: result.error ? errorText(result.error) : "—" }}`,
                        );
                    } catch (cause) {
                      toast.error(errorText(cause));
                    }
                  }}
                >
                  <Send className="h-4 w-4" aria-hidden />
                </Button>
              </Tooltip>
              <Tooltip content={t`Delivery log`}>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t`Delivery log`}
                  onClick={() => setJournal(hook.id)}
                >
                  <History className="h-4 w-4" aria-hidden />
                </Button>
              </Tooltip>
              <Tooltip content={t`Delete`}>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t`Delete`}
                  onClick={() =>
                    setRemoving({
                      id: hook.id,
                      label: hook.name || hook.target,
                    })
                  }
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              </Tooltip>
            </div>
            <p className="text-xs text-muted-foreground">
              {hook.events.map(eventLabel).join(", ")}
              {hook.watchColumns?.length
                ? ` · ${t`when changed: ${{
                    fields: hook.watchColumns
                      .map((name) => labels.get(name) ?? name)
                      .join(", "),
                  }}`}`
                : ""}
              {hook.filter ? ` · ${t`with a condition`}` : ""}
              {hook.hasHeaders ? ` · ${t`custom headers`}` : ""}
              {!hook.includeValues ? ` · ${t`without values`}` : ""}
              {hook.createdBy
                ? ` · ${t`created by ${{ name: hook.createdBy }}`}`
                : ""}
            </p>
            {hook.filterBroken ? (
              <p className="text-xs text-danger">
                {t`Its condition names a field that was deleted or changed: it sends nothing until it is set again.`}
              </p>
            ) : null}
            {!hook.active && hook.disabledReason ? (
              <p className="text-xs text-danger">
                {t`Turned off after ${{ count: hook.failureCount }} failures in a row.`}
              </p>
            ) : hook.failureCount > 0 ? (
              <p className="text-xs text-warning">
                {plural(hook.failureCount, {
                  one: "# failure",
                  other: "# failures in a row",
                })}
              </p>
            ) : null}
            {openEarlier === hook.id ? (
              <Earlier
                kind="webhook"
                id={hook.id}
                seen={() => ({
                  name: hook.name,
                  active: hook.active,
                  events: hook.events,
                  filter: hook.filter,
                  watchColumns: hook.watchColumns,
                  includeValues: hook.includeValues,
                  target: hook.target,
                })}
                onReverted={() => void refresh()}
              />
            ) : null}
          </li>
        ))}
      </ul>
      {adding ? (
        <NewWebhookForm
          tableId={props.tableId}
          columns={props.columns}
          people={props.people}
          onCreated={(value) => {
            setSecret(value);
            setAdding(false);
            void refresh();
          }}
        />
      ) : (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" aria-hidden />
            {t`New webhook`}
          </Button>
        </div>
      )}
      {secret ? (
        <p className="text-xs">
          {t`Signing secret, shown once:`} <code>{secret}</code>
        </p>
      ) : null}
      {journal ? (
        <DeliveriesDialog
          webhookId={journal}
          onClose={() => setJournal(null)}
        />
      ) : null}
      {removing ? (
        <ConfirmDialog
          open
          danger
          onOpenChange={(open) => !open && setRemoving(null)}
          title={t`Delete the webhook “${{ name: removing.label }}”?`}
          description={t`It stops at once, and its delivery log goes with it. A deleted webhook cannot be brought back.`}
          confirmLabel={t`Delete`}
          onConfirm={async () => {
            await trpc.catalog.deleteWebhook.mutate({
              webhookId: removing.id,
            });
            await refresh();
          }}
        />
      ) : null}
    </div>
  );
}
