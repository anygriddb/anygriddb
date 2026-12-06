import {
  Button,
  Checkbox,
  Input,
  Label,
  Loading,
  Select,
  SkeletonRows,
  Textarea,
  useReadOnly,
} from "@anygriddb/ui";
import { JOB_STATUSES, type JobKind, type JobStatus } from "@anygriddb/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Download, Mail } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { datedName, downloadJson } from "../../lib/download";
import { useErrorText } from "../../lib/errors";
import { trpc, useTRPC } from "../../lib/trpc";
import { sortRows } from "../../lib/sort-rows";
import { useWhen } from "../../lib/i18n";
import { useColumnSort } from "../sort-header";
import { ConfirmDialog } from "../shell/dialogs";
import { RuledSection } from "../shell/notebook-page";
import { AdminPager, AdminTable, AdminTableHead } from "./admin-list";
import { useAdminPage, useAdminPageSize } from "./admin-page-size";

type RecipientMode = "all_active" | "ids";

type DeliveryOrigin = "webhook" | "integration";

/**
 * Helping people (ADR 0042): jobs, deliveries that gave up, and
 * what to send to whoever helps, and notices to accounts (ADR 0052).
 * Pending invitations sit beside the accounts (ROADMAP #20), who has
 * access beside the security policy (ROADMAP #49).
 */
export function SupportTab() {
  // The two native choices of the notice follow the kit: off for a reader.
  const readsOnly = useReadOnly();
  const { t } = useLingui();
  const date = useWhen().instant;
  const errorText = useErrorText();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<JobStatus | "">("");
  const [origin, setOrigin] = useState<DeliveryOrigin | "">("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [mode, setMode] = useState<RecipientMode>("all_active");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Map<string, string>>(
    () => new Map(),
  );
  const [confirmSend, setConfirmSend] = useState(false);
  const [busyMail, setBusyMail] = useState(false);
  const [pageSize, setPageSize] = useAdminPageSize();
  const jobsPage = useAdminPage(pageSize);
  const deliveriesPage = useAdminPage(pageSize);
  const jobs = useQuery({
    ...api.admin.jobs.queryOptions({
      status: status || undefined,
      limit: pageSize,
      offset: jobsPage.offset,
    }),
    placeholderData: (previous) => previous,
  });
  const deliveries = useQuery({
    ...api.admin.failedDeliveries.queryOptions({
      limit: pageSize,
      offset: deliveriesPage.offset,
      origin: origin || undefined,
    }),
    placeholderData: (previous) => previous,
  });
  const jobSort = useColumnSort<
    "started" | "person" | "kind" | "table" | "status"
  >();
  const deliverySort = useColumnSort<
    "date" | "destination" | "event" | "attempts" | "error"
  >();
  const jobRows = sortRows(
    jobs.data?.jobs ?? [],
    jobSort.sort,
    (job, key) => {
      if (key === "started") return job.createdAt;
      if (key === "person") return job.userName;
      if (key === "kind") return job.kind;
      if (key === "table") return job.tableName;
      return job.status;
    },
    (job) => job.id,
  );
  const deliveryRows = sortRows(
    deliveries.data?.deliveries ?? [],
    deliverySort.sort,
    (delivery, key) => {
      if (key === "date") return delivery.createdAt;
      if (key === "destination") return delivery.name ?? delivery.host;
      if (key === "event") return delivery.event;
      if (key === "attempts") return delivery.attempts;
      return delivery.error;
    },
    (delivery) => delivery.id,
  );
  const smtp = useQuery(api.admin.smtp.get.queryOptions());
  const accounts = useQuery({
    ...api.admin.users.queryOptions({
      search: search || undefined,
      offset: 0,
      limit: 50,
    }),
    enabled: mode === "ids",
  });
  const allActivePreview = useQuery({
    ...api.admin.operatorMailPreview.queryOptions({
      recipients: { mode: "all_active" },
    }),
    enabled: mode === "all_active" && Boolean(smtp.data?.ready),
  });
  const recipientCount = useMemo(() => {
    if (mode === "ids") return selected.size;
    return allActivePreview.data?.recipientCount ?? null;
  }, [mode, selected, allActivePreview.data?.recipientCount]);
  const canCompose =
    Boolean(smtp.data?.ready) &&
    subject.trim().length > 0 &&
    body.trim().length > 0 &&
    (mode === "all_active" ? (recipientCount ?? 0) > 0 : selected.size > 0);
  async function run(action: () => Promise<unknown>, done?: string) {
    try {
      await action();
      await queryClient.invalidateQueries({
        queryKey: api.admin.jobs.queryKey(),
      });
      await queryClient.invalidateQueries({
        queryKey: api.admin.failedDeliveries.queryKey(),
      });
      if (done) toast.success(done);
    } catch (cause) {
      toast.error(errorText(cause));
    }
  }
  const kindLabel = (value: JobKind) =>
    ({
      import: t`Import`,
      export: t`Export`,
      duplicate_table: t`Table copy`,
      trash_purge: t`Permanent deletion`,
      export_snapshot: t`Base export`,
      import_snapshot: t`Base import`,
      import_airtable: t`Import from Airtable`,
      duplicate_base: t`Base copy`,
      restore_point: t`Restore point`,
      restore_base: t`Base restore`,
      import_workbook: t`Spreadsheet import`,
      convert_column: t`Field conversion`,
      account_export: t`Account data export`,
    })[value];
  const statusLabel = (value: JobStatus) =>
    ({
      queued: t`Queued`,
      running: t`Running`,
      done: t`Done`,
      failed: t`Failed`,
      cancelled: t`Cancelled`,
    })[value];
  return (
    <div className="flex flex-col gap-4">
      <RuledSection
        title={t`For whoever helps you`}
        description={t`The bundle holds the version, health checks, counts, and which features are set up: no data, no address, no secret. Who has access is exported from Security.`}
      >
        <div className="flex flex-wrap gap-2">
          <Button
            reads
            size="sm"
            variant="outline"
            onClick={() =>
              void run(async () => {
                const bundle = await trpc.admin.supportBundle.query();
                downloadJson(datedName("anygriddb-support", "json"), bundle);
              })
            }
          >
            <Download className="h-4 w-4" aria-hidden />
            {t`Download the support bundle`}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void run(async () => {
                const sent = await trpc.admin.sendTestMail.mutate();
                toast.success(t`Test email sent to ${{ to: sent.to }}`);
              })
            }
          >
            <Mail className="h-4 w-4" aria-hidden />
            {t`Send me a test email`}
          </Button>
        </div>
      </RuledSection>

      <RuledSection
        title={t`Message accounts`}
        description={t`Email a plain-text notice about maintenance, a policy change, or an incident. This is not a newsletter: it ignores each person's notification preference.`}
      >
        {!smtp.data?.ready ? (
          <p className="text-sm text-muted-foreground">
            {t`Set up email under Connections before you can send a notice.`}
          </p>
        ) : null}
        <div className="flex flex-col gap-3 max-w-xl">
          <div className="flex flex-col gap-1">
            <Label htmlFor="operator-mail-subject">{t`Subject`}</Label>
            <Input
              id="operator-mail-subject"
              maxLength={200}
              value={subject}
              disabled={!smtp.data?.ready}
              onChange={(event) => setSubject(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="operator-mail-body">{t`Message`}</Label>
            <Textarea
              id="operator-mail-body"
              rows={6}
              maxLength={5_000}
              value={body}
              disabled={!smtp.data?.ready}
              onChange={(event) => setBody(event.target.value)}
            />
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium">{t`Recipients`}</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="operator-mail-mode"
                checked={mode === "all_active"}
                disabled={!smtp.data?.ready || readsOnly}
                onChange={() => setMode("all_active")}
              />
              {t`All active accounts`}
              {mode === "all_active" && recipientCount !== null ? (
                <span className="text-muted-foreground tabular-nums">
                  ({recipientCount})
                </span>
              ) : null}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="operator-mail-mode"
                checked={mode === "ids"}
                disabled={!smtp.data?.ready || readsOnly}
                onChange={() => setMode("ids")}
              />
              {t`Selected accounts`}
              {mode === "ids" ? (
                <span className="text-muted-foreground tabular-nums">
                  ({selected.size})
                </span>
              ) : null}
            </label>
          </fieldset>
          {mode === "ids" ? (
            <div className="flex flex-col gap-2">
              <Input
                aria-label={t`Search accounts`}
                placeholder={t`Name or email`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {accounts.isLoading ? (
                <Loading>
                  <SkeletonRows />
                </Loading>
              ) : null}
              <div className="max-h-48 overflow-y-auto rounded-sm border border-border">
                <ul className="divide-y divide-border text-sm">
                  {(accounts.data?.users ?? []).map((user) => {
                    const checked = selected.has(user.id);
                    return (
                      <li key={user.id} className="px-2 py-1.5">
                        <label className="flex items-start gap-2">
                          <Checkbox
                            checked={checked}
                            onChange={(event) => {
                              setSelected((current) => {
                                const next = new Map(current);
                                if (event.target.checked) {
                                  next.set(user.id, user.email);
                                } else {
                                  next.delete(user.id);
                                }
                                return next;
                              });
                            }}
                          />
                          <span>
                            <span className="block">{user.displayName}</span>
                            <span className="block text-xs text-muted-foreground">
                              {user.email}
                              {user.disabledAt ? ` · ${t`Disabled`}` : ""}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          ) : null}
          <div>
            <Button
              size="sm"
              disabled={!canCompose || busyMail}
              onClick={() => setConfirmSend(true)}
            >
              <Mail className="h-4 w-4" aria-hidden />
              {t`Send notice`}
            </Button>
          </div>
        </div>
      </RuledSection>

      <RuledSection title={t`Jobs`}>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="support-job-status">{t`Status`}</Label>
            <Select
              reads
              id="support-job-status"
              className="w-40"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as JobStatus | "");
                jobsPage.setPage(1);
              }}
            >
              <option value="">{t`All`}</option>
              {JOB_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {statusLabel(value)}
                </option>
              ))}
            </Select>
          </div>
        </div>
        {jobs.isLoading ? (
          <Loading>
            <SkeletonRows />
          </Loading>
        ) : null}
        <AdminTable tableClassName="text-xs">
          <AdminTableHead>
            <tr>
              {jobSort.header("started", t`Started`, "px-2 py-1.5")}
              {jobSort.header("person", t`Person`, "px-2 py-1.5")}
              {jobSort.header("kind", t`Kind`, "px-2 py-1.5")}
              {jobSort.header("table", t`Table`, "px-2 py-1.5")}
              {jobSort.header("status", t`Status`, "px-2 py-1.5")}
              <th className="px-2 py-1.5">
                <span className="sr-only">{t`Actions`}</span>
              </th>
            </tr>
          </AdminTableHead>
          <tbody>
            {jobs.data?.jobs.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-2 py-3 text-muted-foreground">
                  {status
                    ? t`No job with this status.`
                    : t`No job yet. Imports, exports, and copies of tables and bases show here as people start them.`}
                </td>
              </tr>
            ) : null}
            {jobRows.map((job) => (
              <tr key={job.id} className="border-t border-border">
                <td className="px-2 py-1.5 whitespace-nowrap">
                  {date(job.createdAt)}
                </td>
                <td className="px-2 py-1.5">{job.userName ?? "—"}</td>
                <td className="px-2 py-1.5">{kindLabel(job.kind)}</td>
                <td className="px-2 py-1.5">{job.tableName ?? "—"}</td>
                <td className="px-2 py-1.5">
                  {statusLabel(job.status)}
                  {job.status === "running" && job.total ? (
                    <span className="text-muted-foreground tabular-nums">
                      {" "}
                      · {job.done}/{job.total}
                    </span>
                  ) : null}
                </td>
                <td className="px-2 py-1.5 text-right">
                  {job.status === "queued" || job.status === "running" ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        void run(() =>
                          trpc.admin.cancelJob.mutate({ jobId: job.id }),
                        )
                      }
                    >
                      {t`Cancel`}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </AdminTable>
        {(jobs.data?.total ?? 0) > 0 ? (
          <AdminPager
            total={jobs.data?.total ?? 0}
            offset={jobsPage.offset}
            pageSize={pageSize}
            onPageSize={setPageSize}
            onPrev={() => jobsPage.setPage(jobsPage.page - 1)}
            onNext={() => jobsPage.setPage(jobsPage.page + 1)}
          />
        ) : null}
      </RuledSection>

      <RuledSection title={t`Deliveries that failed`}>
        <div className="flex flex-col gap-1">
          <Label htmlFor="support-delivery-origin">{t`Sent by`}</Label>
          <Select
            reads
            id="support-delivery-origin"
            className="w-56"
            value={origin}
            onChange={(event) => {
              setOrigin(event.target.value as DeliveryOrigin | "");
              deliveriesPage.setPage(1);
            }}
          >
            <option value="">{t`All`}</option>
            <option value="webhook">{t`Webhooks`}</option>
            <option value="integration">{t`Notification channels`}</option>
          </Select>
        </div>
        {deliveries.isLoading ? (
          <Loading>
            <SkeletonRows />
          </Loading>
        ) : null}
        {deliveries.data?.deliveries.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t`No delivery has failed. A webhook's or a notification channel's delivery shows here once it gives up after its retries, with the error it got.`}
          </p>
        ) : (
          <>
            <AdminTable tableClassName="text-xs">
              <AdminTableHead>
                <tr>
                  {deliverySort.header("date", t`Date`, "px-2 py-1.5")}
                  {deliverySort.header(
                    "destination",
                    t`Sent to`,
                    "px-2 py-1.5",
                  )}
                  {deliverySort.header("event", t`Event`, "px-2 py-1.5")}
                  {deliverySort.header("attempts", t`Attempts`, "px-2 py-1.5")}
                  {deliverySort.header("error", t`Error`, "px-2 py-1.5")}
                  <th className="px-2 py-1.5">
                    <span className="sr-only">{t`Actions`}</span>
                  </th>
                </tr>
              </AdminTableHead>
              <tbody>
                {deliveryRows.map((delivery) => (
                  <tr key={delivery.id} className="border-t border-border">
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      {date(delivery.createdAt)}
                    </td>
                    <td className="px-2 py-1.5">
                      {delivery.name ?? delivery.host ?? "—"}
                      <span className="block text-muted-foreground">
                        {delivery.origin === "webhook"
                          ? t`Webhook, table ${{ table: delivery.context ?? "—" }}`
                          : t`Notification channel (${{ kind: delivery.context ?? "—" }})`}
                        {delivery.origin === "webhook" &&
                        delivery.host &&
                        delivery.name
                          ? ` · ${delivery.host}`
                          : null}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 font-mono">{delivery.event}</td>
                    <td className="px-2 py-1.5 tabular-nums">
                      {delivery.attempts}
                    </td>
                    <td className="px-2 py-1.5">
                      {delivery.error ? errorText(delivery.error) : "—"}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {delivery.retryable ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            void run(
                              () =>
                                trpc.admin.retryDelivery.mutate({
                                  deliveryId: delivery.id,
                                }),
                              t`Delivery queued again`,
                            )
                          }
                        >
                          {t`Try again`}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </AdminTable>
            <AdminPager
              total={deliveries.data?.total ?? 0}
              offset={deliveriesPage.offset}
              pageSize={pageSize}
              onPageSize={setPageSize}
              onPrev={() => deliveriesPage.setPage(deliveriesPage.page - 1)}
              onNext={() => deliveriesPage.setPage(deliveriesPage.page + 1)}
            />
          </>
        )}
      </RuledSection>

      {confirmSend && recipientCount !== null && recipientCount > 0 ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setConfirmSend(false)}
          title={t`Send to ${plural(recipientCount, { one: "# account", other: "# accounts" })}?`}
          description={t`Each person receives this plain-text notice by email. The sign-in trail records that you sent it.`}
          confirmLabel={t`Send notice`}
          onConfirm={async () => {
            setBusyMail(true);
            try {
              const result = await trpc.admin.sendOperatorMail.mutate({
                subject: subject.trim(),
                body: body.trim(),
                recipients:
                  mode === "all_active"
                    ? { mode: "all_active" }
                    : {
                        mode: "ids",
                        userIds: [...selected.keys()],
                      },
              });
              toast.success(
                t`Notice queued for ${plural(result.recipientCount, { one: "# account", other: "# accounts" })}`,
              );
              setSubject("");
              setBody("");
              setSelected(new Map());
              setConfirmSend(false);
              await queryClient.invalidateQueries({
                queryKey: api.admin.operatorMailPreview.queryKey(),
              });
            } catch (cause) {
              toast.error(errorText(cause));
            } finally {
              setBusyMail(false);
            }
          }}
        />
      ) : null}
    </div>
  );
}
