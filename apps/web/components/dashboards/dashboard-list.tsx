import {
  Button,
  Input,
  Label,
  Loading,
  SkeletonRows,
  Spinner,
  Tooltip,
} from "@anygriddb/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { useCatalog } from "../../lib/session";
import { trpc, useTRPC } from "../../lib/trpc";
import { grants } from "../../lib/types";
import { useLingui } from "@lingui/react/macro";
import { useErrorText } from "../../lib/errors";
import { useNeeds } from "../../lib/form-needs";
import { ConfirmDialog, Refusal } from "../shell/dialogs";
import { LoadFailed } from "../shell/load-failed";
import { EmptyState, NotebookPage } from "../shell/notebook-page";
import { useWhen } from "../../lib/i18n";

export function DashboardList({ baseId }: { baseId: string }) {
  const { t } = useLingui();
  const when = useWhen();
  const errorText = useErrorText();
  const api = useTRPC();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const catalog = useCatalog();
  const base = catalog.data?.find((item) => item.id === baseId);
  const manage = grants(base?.role, "dashboards.manage");
  const list = useQuery(api.dashboards.list.queryOptions({ baseId }));
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const needs = useNeeds();
  // The dashboard about to be deleted, once that is confirmed.
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(
    null,
  );

  if (!base) return null;

  async function create() {
    const named = needs.met([
      {
        missing: !name.trim(),
        say: t`Give the dashboard a name.`,
        field: "dashboard-name",
      },
    ]);
    if (!named) return;
    setBusy(true);
    try {
      const created = await trpc.dashboards.create.mutate({
        baseId,
        name: name.trim(),
      });
      setName("");
      await queryClient.invalidateQueries({
        queryKey: api.dashboards.list.queryKey({ baseId }),
      });
      void navigate({
        to: "/b/$baseId/dashboards/$dashboardId",
        params: { baseId: baseId, dashboardId: created.id },
      });
    } catch (cause) {
      toast.error(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  const dashboards = list.data?.dashboards ?? [];

  async function move(id: string, delta: -1 | 1) {
    const at = dashboards.findIndex((dashboard) => dashboard.id === id);
    const swap = at + delta;
    if (at < 0 || swap < 0 || swap >= dashboards.length) return;
    const order = dashboards.map((dashboard) => dashboard.id);
    const held = order[at];
    const other = order[swap];
    if (held === undefined || other === undefined) return;
    order[at] = other;
    order[swap] = held;
    setBusy(true);
    try {
      await trpc.dashboards.reorder.mutate({ baseId, order });
      await queryClient.invalidateQueries({
        queryKey: api.dashboards.list.queryKey({ baseId }),
      });
    } catch (cause) {
      toast.error(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <NotebookPage
      title={t`Dashboards of ${{ name: base.name }}`}
      description={t`Metrics, charts, and embedded views over this base’s tables.`}
    >
      {manage ? (
        <form
          className="mt-4 flex flex-wrap items-end gap-2 border-b border-rule pb-7"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <div className="flex min-w-60 flex-1 flex-col gap-1">
            <Label htmlFor="dashboard-name">{t`New dashboard`}</Label>
            <Input
              id="dashboard-name"
              aria-invalid={needs.invalid("dashboard-name")}
              value={name}
              maxLength={100}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <Button type="submit" disabled={busy}>
            {busy ? <Spinner /> : <Plus className="h-4 w-4" aria-hidden />}
            {t`Create`}
          </Button>
          <Refusal text={needs.said} className="mt-0 basis-full" />
        </form>
      ) : null}
      {list.isLoading ? (
        <Loading className="mt-6">
          <SkeletonRows rows={3} columns={2} />
        </Loading>
      ) : null}
      {list.isError ? (
        <LoadFailed error={list.error} onRetry={() => void list.refetch()} />
      ) : null}
      {!list.isLoading && !list.isError && dashboards.length === 0 ? (
        <EmptyState
          title={t`No dashboards yet.`}
          description={
            manage
              ? t`Create one to put metrics and charts on this base.`
              : undefined
          }
        />
      ) : null}
      {dashboards.length > 0 ? (
        <ul>
          {dashboards.map((dashboard, index) => (
            <li key={dashboard.id} className="border-b border-rule">
              <div className="flex min-h-12 items-center gap-3 text-sm">
                <Link
                  to="/b/$baseId/dashboards/$dashboardId"
                  params={{ baseId: baseId, dashboardId: dashboard.id }}
                  className="min-w-0 flex-1 font-medium hover:underline"
                >
                  {dashboard.name}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {when.instant(dashboard.updatedAt)}
                </span>
                {manage ? (
                  <>
                    <Tooltip content={t`Move up`}>
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={busy || index === 0}
                        aria-label={t`Move ${{ name: dashboard.name }} up`}
                        onClick={() => void move(dashboard.id, -1)}
                      >
                        <ArrowUp className="h-4 w-4" aria-hidden />
                      </Button>
                    </Tooltip>
                    <Tooltip content={t`Move down`}>
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={busy || index === dashboards.length - 1}
                        aria-label={t`Move ${{ name: dashboard.name }} down`}
                        onClick={() => void move(dashboard.id, 1)}
                      >
                        <ArrowDown className="h-4 w-4" aria-hidden />
                      </Button>
                    </Tooltip>
                    <Tooltip
                      content={t`Delete the dashboard ${{ name: dashboard.name }}`}
                    >
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={busy}
                        aria-label={t`Delete the dashboard ${{ name: dashboard.name }}`}
                        onClick={() =>
                          setRemoving({
                            id: dashboard.id,
                            name: dashboard.name,
                          })
                        }
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </Button>
                    </Tooltip>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {removing ? (
        <ConfirmDialog
          open
          danger
          onOpenChange={(open) => !open && setRemoving(null)}
          title={t`Delete the dashboard “${{ name: removing.name }}”?`}
          description={t`Its widgets go with it. A deleted dashboard cannot be brought back: the tables it reads keep their rows.`}
          confirmLabel={t`Delete`}
          onConfirm={async () => {
            await trpc.dashboards.delete.mutate({
              dashboardId: removing.id,
            });
            await queryClient.invalidateQueries({
              queryKey: api.dashboards.list.queryKey({ baseId }),
            });
          }}
        />
      ) : null}
    </NotebookPage>
  );
}
