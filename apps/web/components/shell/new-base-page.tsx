import {
  Button,
  cn,
  Input,
  Label,
  Loading,
  Select,
  SkeletonText,
  Spinner,
  Steps,
} from "@anygriddb/ui";
import { useQuery } from "@tanstack/react-query";
import { FileUp } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type SubmitEvent,
} from "react";
import { toast } from "sonner";
import { useTrackJob } from "../../lib/jobs";
import { trpc, useTRPC } from "../../lib/trpc";
import { Refusal, useRefusal } from "./dialogs";
import { useInvalidateCatalog } from "./sidebar";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useErrorText } from "../../lib/errors";
import { known } from "../../lib/known-text";
import { useSnapshotGaps } from "../../lib/snapshot-report";
import { useSession } from "../../lib/session";
import { useLeaveGuard } from "./leave-guard";
import { EmptyState, NotebookPage } from "./notebook-page";
import { stepShown } from "./steps-model";

type Staged = {
  snapshotId: string;
  name: string;
  tables: number;
  dashboards: number;
  rows: number;
  files: number;
  members: number;
};

/** A workbook's sheets, as its first pass found them (ADR 0078). */
type Workbook = {
  importId: string;
  filename: string;
  sheets: Array<{
    sheet: number;
    name: string;
    hidden: boolean;
    rows: number;
    fields: number;
    formulas: number;
    emptyFormulas: number;
  }>;
};

export const NEW_BASE_SOURCES = [
  "start",
  "backup",
  "spreadsheet",
  "airtable",
] as const;
type Source = (typeof NEW_BASE_SOURCES)[number];

export const NEW_BASE_STEPS = ["start", "name"] as const;
export type NewBaseStep = (typeof NEW_BASE_STEPS)[number];

const ACCEPT: Partial<Record<Source, string>> = {
  backup: ".json,.zip,application/json,application/zip",
  spreadsheet:
    ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/**
 * A new base, at `/bases/new`, in two steps each at its own address: where
 * it starts (empty, a built-in template, a backup, a workbook, an Airtable
 * base), then its name and what it keeps. A snapshot (`.anygriddb.json`,
 * its schema alone or an older file, or `.anygriddb.zip` with its rows and
 * files) becomes a base, and so does a workbook (`.xlsx`), each sheet kept
 * a table. A user without a second factor is sent to the settings first,
 * as the API would refuse.
 */
export function NewBasePage(props: { step?: NewBaseStep; from?: Source }) {
  const { t } = useLingui();
  const session = useSession();
  const user = session.data;
  if (!user) return null;
  return (
    <div className="flex-1 overflow-y-auto">
      <NotebookPage title={t`New base`}>
        {user.canCreateBases ? (
          <NewBaseForm
            step={props.step}
            from={props.from ?? "start"}
            mfaEnrolled={user.mfaEnrolled || !user.mfaForBases}
          />
        ) : (
          <EmptyState
            title={t`This page is not open to you.`}
            description={t`Your account may not create bases. An administrator can change that.`}
          />
        )}
      </NotebookPage>
    </div>
  );
}

function NewBaseForm(props: {
  step: NewBaseStep | undefined;
  from: Source;
  mfaEnrolled: boolean;
}) {
  const { t } = useLingui();
  const errorText = useErrorText();
  const refusal = useRefusal();
  const api = useTRPC();
  const navigate = useNavigate();
  const invalidate = useInvalidateCatalog();
  const track = useTrackJob();
  const snapshotGaps = useSnapshotGaps();
  const fileRef = useRef<HTMLInputElement>(null);
  // Where the base comes from, as the address says: a starting point
  // (empty or a template), a backup file, a workbook, or an Airtable base
  // read with a token the person gives.
  const source = props.from;
  const airtable = source === "airtable";
  const [airtableBase, setAirtableBase] = useState("");
  const [airtableToken, setAirtableToken] = useState("");
  const templates = useQuery({
    ...api.catalog.templates.queryOptions(),
    staleTime: Infinity,
  });
  const [name, setName] = useState("");
  const [home, setHome] = useState("");
  const homes = useQuery(api.catalog.sourceHomes.queryOptions());
  const [template, setTemplate] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [staged, setStaged] = useState<Staged | null>(null);
  const dashboards = staged?.dashboards ?? 0;
  const [restoreMembers, setRestoreMembers] = useState(false);
  const [workbook, setWorkbook] = useState<Workbook | null>(null);
  const [link, setLink] = useState("");
  const [sheets, setSheets] = useState<ReadonlySet<number>>(new Set());
  /** An import queued: the jobs menu follows it from there. */
  const [queued, setQueued] = useState(false);
  const leave = useLeaveGuard(
    !queued &&
      (name.trim() !== "" ||
        staged !== null ||
        workbook !== null ||
        airtableToken !== ""),
  );
  // Once its base exists the page opens it, unless it was left meanwhile.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const go = (step: NewBaseStep, from: Source = source) =>
    void navigate({ to: "/bases/new", search: { step, from } });
  const open = (baseId: string | undefined) => {
    if (baseId && here.current)
      void navigate({ to: "/b/$baseId", params: { baseId } });
  };

  function pick(id: string, label: string) {
    setStaged(null);
    setTemplate(id);
    // Suggest the template's name until the user types their own.
    setName((current) =>
      current === "" ||
      templates.data?.some((item) => t(known(item.name)) === current)
        ? id
          ? label
          : ""
        : current,
    );
  }

  function requireMfa(): boolean {
    if (props.mfaEnrolled) return true;
    toast.error(
      t`Enable a second factor in your settings before creating a base.`,
    );
    void navigate({ to: "/settings" });
    return false;
  }

  /**
   * A workbook's sheets, sent as a file or read from a link, for the
   * person to choose: the shown ones kept.
   */
  async function readWorkbook(
    path: "/api/import/workbook" | "/api/import/workbook/link",
    init: RequestInit,
  ) {
    if (!requireMfa()) return;
    refusal.clear();
    setBusy(true);
    try {
      const response = await fetch(path, { method: "POST", ...init });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        refusal.show(
          response.status === 413
            ? t`File too large: a spreadsheet takes 64 MB at most.`
            : errorText(json ?? { code: "invalid_import" }),
        );
        return;
      }
      const parsed = json as Workbook;
      setStaged(null);
      setWorkbook(parsed);
      setSheets(
        new Set(
          parsed.sheets
            .filter((sheet) => !sheet.hidden)
            .map((sheet) => sheet.sheet),
        ),
      );
      setTemplate("");
      setName(parsed.filename.replace(/\.xlsx$/i, "").slice(0, 100));
      go("name", "spreadsheet");
    } catch (cause) {
      refusal.say(cause);
    } finally {
      setBusy(false);
    }
  }

  function uploadWorkbook(file: File) {
    const body = new FormData();
    body.append("file", file, file.name);
    return readWorkbook("/api/import/workbook", { body });
  }

  /** A Google Sheet's share link reads as its whole workbook (ADR 0192). */
  async function readWorkbookLink() {
    if (!link.trim()) return;
    await readWorkbook("/api/import/workbook/link", {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: link.trim() }),
    });
  }

  /** A dropped or chosen file, read as what it says it is. */
  function take(file: File) {
    if (/\.xlsx$/i.test(file.name)) void uploadWorkbook(file);
    else void upload(file);
  }

  async function upload(file: File) {
    if (!requireMfa()) return;
    refusal.clear();
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file, file.name);
      const response = await fetch(`/api/snapshot/upload`, {
        method: "POST",
        body,
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        refusal.show(
          errorText(
            json ?? {
              code:
                response.status === 413
                  ? "too_large_snapshot"
                  : "invalid_snapshot",
            },
          ),
        );
        return;
      }
      const parsed = json as Staged;
      setWorkbook(null);
      setStaged(parsed);
      setTemplate("");
      setName(parsed.name);
      go("name", "backup");
    } catch (cause) {
      refusal.say(cause);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    if (!requireMfa()) return;
    refusal.clear();
    setBusy(true);
    try {
      if (airtable) {
        const { jobId } = await trpc.catalog.importAirtable.mutate({
          base: airtableBase.trim(),
          token: airtableToken.trim(),
          name: name.trim(),
        });
        leave.release();
        setQueued(true);
        const job = await track(jobId, {
          label: t`Import from Airtable`,
          onDone: () => ({ message: t`Base imported from Airtable` }),
        });
        const baseId =
          typeof job.result?.baseId === "string"
            ? job.result.baseId
            : undefined;
        await invalidate();
        open(baseId);
        return;
      }
      if (source === "spreadsheet" && workbook) {
        const { jobId } = await trpc.catalog.importWorkbook.mutate({
          importId: workbook.importId,
          name: name.trim(),
          sheets: [...sheets].sort((a, b) => a - b),
        });
        leave.release();
        setQueued(true);
        const job = await track(jobId, {
          label: t`Spreadsheet import`,
          onDone: (finished) => {
            const failed = workbookFailures(finished.result);
            if (failed > 0) {
              toast.warning(
                plural(failed, {
                  one: "# row did not fit its field and was left out",
                  other: "# rows did not fit their fields and were left out",
                }),
              );
            }
            return { message: t`Base created` };
          },
        });
        const baseId =
          typeof job.result?.baseId === "string"
            ? job.result.baseId
            : undefined;
        await invalidate();
        open(baseId);
        return;
      }
      if (staged) {
        const { jobId } = await trpc.catalog.importSnapshot.mutate({
          snapshotId: staged.snapshotId,
          name: name.trim(),
          restoreMembers,
        });
        leave.release();
        setQueued(true);
        const job = await track(jobId, {
          label: t`Base import`,
          onDone: (finished) => {
            const baseId =
              typeof finished.result?.baseId === "string"
                ? finished.result.baseId
                : undefined;
            // What did not come over is said, not left to be found.
            const gaps = snapshotGaps(finished.result);
            if (gaps.length > 0) toast.warning(gaps.join(" · "));
            return baseId
              ? {
                  message: t`Base created`,
                  action: {
                    label: t`Open`,
                    onClick: () => {
                      void invalidate().then(
                        () =>
                          void navigate({
                            to: "/b/$baseId",
                            params: { baseId: baseId },
                          }),
                      );
                    },
                  },
                }
              : { message: t`Base created` };
          },
        });
        const baseId =
          typeof job.result?.baseId === "string"
            ? job.result.baseId
            : undefined;
        await invalidate();
        open(baseId);
        return;
      }
      const created = await trpc.catalog.createBase.mutate({
        name: name.trim(),
        template: template || undefined,
        sourceId: home || undefined,
      });
      await invalidate();
      leave.release();
      void navigate({ to: "/b/$baseId", params: { baseId: created.id } });
    } catch (cause) {
      refusal.say(cause);
    } finally {
      setBusy(false);
    }
  }

  const choices = [
    {
      id: "",
      name: t`Empty base`,
      description: t`Start with no table, or import a file.`,
      tables: [] as string[],
    },
    ...(templates.data ?? []).map((item) => ({
      ...item,
      name: t(known(item.name)),
      description: t(known(item.description)),
      tables: item.tables.map((table) => t(known(table))),
    })),
  ];

  function choose(next: Source) {
    if (next !== "backup") setStaged(null);
    if (next !== "spreadsheet") setWorkbook(null);
    go("start", next);
  }

  const dropFile = {
    onDragOver: (event: DragEvent) => {
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setDragging(false);
      const file = event.dataTransfer.files[0];
      if (file) take(file);
    },
  };

  const backToStart = (
    <button
      type="button"
      className="self-start text-sm text-primary underline-offset-2 hover:underline"
      onClick={() => choose("start")}
    >
      {t`Back to the starting points`}
    </button>
  );

  const reachable = (step: NewBaseStep) =>
    !queued &&
    (step === "start" ||
      source === "start" ||
      (source === "backup" && staged !== null) ||
      (source === "spreadsheet" && workbook !== null) ||
      (airtable && airtableBase.trim() !== "" && airtableToken.trim() !== ""));
  const current = stepShown(NEW_BASE_STEPS, props.step, reachable);
  const chosen = choices.find((choice) => choice.id === template);

  return (
    <form
      onSubmit={(event) => {
        // Enter on the first step goes on to the name; only the last one
        // makes the base.
        if (current === "name") {
          void submit(event);
          return;
        }
        event.preventDefault();
        if (reachable("name")) go("name");
      }}
      className="flex flex-col gap-6"
    >
      {leave.guard}
      <Steps
        label={t`Steps of the new base`}
        steps={[
          { id: "start", label: t`Starting point` },
          { id: "name", label: t`Name and contents` },
        ]}
        current={current}
        reachable={reachable}
        onStep={(step) => go(step)}
      />
      {current === "name" ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="new-base-name">{t`Base name`}</Label>
          <Input
            id="new-base-name"
            autoFocus
            value={name}
            maxLength={100}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
      ) : null}
      {current === "name" && source === "start" ? (
        <p className="text-sm text-muted-foreground">
          {home
            ? homes.data?.find((item) => item.id === home)?.name
            : [chosen?.name, ...(chosen?.tables ?? [])].join(" · ")}
        </p>
      ) : null}
      {current === "start" &&
      source === "start" &&
      (homes.data?.length ?? 0) > 0 ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="new-base-home">{t`Where the tables live`}</Label>
          <Select
            id="new-base-home"
            aria-describedby="new-base-home-hint"
            value={home}
            onChange={(event) => {
              const next = event.target.value;
              setHome(next);
              if (next) setTemplate("");
            }}
          >
            <option value="">{t`AnyGridDB`}</option>
            {homes.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </Select>
          <p id="new-base-home-hint" className="text-xs text-muted-foreground">
            {home
              ? t`Tables you create, and the columns you add to them, are written in a schema of this source. Members, views, dashboards, files, and history stay in AnyGridDB.`
              : t`Tables stay in AnyGridDB. A source without SQL is not listed: it is read from a copy and cannot hold a new base.`}
          </p>
        </div>
      ) : null}
      {current === "start" && source === "start" ? (
        <>
          {!home ? (
            <fieldset className="flex min-h-0 flex-col gap-1">
              <legend className="mb-1 text-xs font-medium text-muted-foreground">
                {t`Starting point`}
              </legend>
              {templates.isLoading ? (
                <Loading>
                  <SkeletonText />
                </Loading>
              ) : null}
              <div
                role="radiogroup"
                className="grid grid-cols-1 gap-2 sm:grid-cols-2"
              >
                {choices.map((choice) => (
                  <button
                    key={choice.id || "empty"}
                    type="button"
                    role="radio"
                    aria-checked={template === choice.id}
                    onClick={() => pick(choice.id, choice.name)}
                    className={cn(
                      "flex flex-col gap-1 rounded-sm border p-3 text-left text-sm hover:bg-muted",
                      template === choice.id
                        ? "border-primary ring-1 ring-primary"
                        : "border-border",
                    )}
                  >
                    <span className="font-medium">{choice.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {choice.description}
                    </span>
                    {choice.tables.length > 0 ? (
                      <span className="text-xs text-muted-foreground">
                        {choice.tables.join(" · ")}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}
          {/* A backup dropped here is read at once. */}
          <div
            className={cn(
              "flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm border border-dashed px-3 py-2 text-sm",
              dragging
                ? "border-primary bg-accent/40"
                : "border-border text-muted-foreground",
            )}
            {...dropFile}
          >
            <FileUp className="h-4 w-4 shrink-0" aria-hidden />
            <span>{t`Or import a base:`}</span>
            <button
              type="button"
              className="text-primary underline-offset-2 hover:underline"
              onClick={() => choose("backup")}
            >
              {t`from a backup file`}
            </button>
            <button
              type="button"
              className="text-primary underline-offset-2 hover:underline"
              onClick={() => choose("spreadsheet")}
            >
              {t`from a spreadsheet (.xlsx)`}
            </button>
            <button
              type="button"
              className="text-primary underline-offset-2 hover:underline"
              onClick={() => choose("airtable")}
            >
              {t`from Airtable`}
            </button>
          </div>
        </>
      ) : null}
      {source === "backup" && current === "start" ? (
        <div className="flex flex-col gap-2">
          <div
            className={cn(
              "flex flex-col items-center gap-2 rounded-sm border border-dashed p-4 text-center text-sm",
              dragging
                ? "border-primary bg-accent/40"
                : "border-border text-muted-foreground",
            )}
            {...dropFile}
          >
            <FileUp className="h-4 w-4" aria-hidden />
            <p>
              {t`Drop a backup (.anygriddb.json or .anygriddb.zip) to import a base.`}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              {busy ? <Spinner /> : null}
              {t`Choose a file`}
            </Button>
          </div>
          {backToStart}
        </div>
      ) : null}
      {source === "backup" && current === "name" && staged ? (
        <div className="flex flex-col gap-2 text-sm">
          <p>
            {t`File ready: ${{
              summary: [
                plural(staged.tables, {
                  one: `# table`,
                  other: `# tables`,
                }),
                // Named when the file holds some: one written
                // before they were kept has none to count.
                ...(dashboards > 0
                  ? [
                      plural(dashboards, {
                        one: `# dashboard`,
                        other: `# dashboards`,
                      }),
                    ]
                  : []),
                plural(staged.rows, { one: `# row`, other: `# rows` }),
                plural(staged.files, {
                  one: `# file`,
                  other: `# files`,
                }),
              ].join(", "),
            }}. You can change the name above.`}
          </p>
          {staged.members > 0 ? (
            <label className="flex items-center gap-2 text-left text-xs text-foreground">
              <input
                type="checkbox"
                checked={restoreMembers}
                onChange={(event) => setRestoreMembers(event.target.checked)}
              />
              {plural(staged.members, {
                one: "Give the member their role back, if they have an account here",
                other: `Give their role back to the # members who have an account here`,
              })}
            </label>
          ) : null}
        </div>
      ) : null}
      {source === "spreadsheet" && current === "start" ? (
        <div className="flex flex-col gap-2">
          <div
            className={cn(
              "flex flex-col items-center gap-2 rounded-sm border border-dashed p-4 text-center text-sm",
              dragging
                ? "border-primary bg-accent/40"
                : "border-border text-muted-foreground",
            )}
            {...dropFile}
          >
            <FileUp className="h-4 w-4" aria-hidden />
            <p>{t`Drop a workbook (.xlsx) to make a base of its sheets.`}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              {busy ? <Spinner /> : null}
              {t`Choose a file`}
            </Button>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="workbook-link">{t`Or read it from a link`}</Label>
            <div className="flex gap-2">
              <Input
                id="workbook-link"
                type="url"
                inputMode="url"
                className="min-w-0 flex-1"
                placeholder="https://"
                aria-describedby="workbook-link-hint"
                maxLength={2000}
                value={link}
                onChange={(event) => setLink(event.target.value)}
                onKeyDown={(event) => {
                  // The page is one form: Enter here reads the link.
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  if (!busy) void readWorkbookLink();
                }}
              />
              <Button
                type="button"
                variant="outline"
                disabled={busy || !link.trim()}
                onClick={() => void readWorkbookLink()}
              >
                {t`Read the link`}
              </Button>
            </div>
            <span
              id="workbook-link-hint"
              className="text-xs text-muted-foreground"
            >
              {t`A Google Sheet's share link, or a public HTTPS address that downloads an .xlsx file, from Google Drive, Dropbox, SharePoint, GitHub, or GitLab too. The file must be shared with anyone who has the link. It is read once: the base does not follow it.`}
            </span>
          </div>
          {backToStart}
        </div>
      ) : null}
      {source === "spreadsheet" && current === "name" && workbook ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm">
            {t`Each sheet you keep becomes a table, its first row that holds something naming its fields. You can change the name above.`}
          </p>
          <fieldset className="flex flex-col gap-1 text-sm">
            <legend className="mb-1 text-xs font-medium text-muted-foreground">
              {t`Sheets to keep`}
            </legend>
            <ul className="flex flex-col gap-1">
              {workbook.sheets.map((sheet) => (
                <li key={sheet.sheet}>
                  <label // NOSONAR: name is the sheet's title in the span
                    className="flex items-start gap-2"
                  >
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={sheets.has(sheet.sheet)}
                      onChange={(event) => {
                        const next = new Set(sheets);
                        if (event.target.checked) next.add(sheet.sheet);
                        else next.delete(sheet.sheet);
                        setSheets(next);
                      }}
                    />
                    <span className="min-w-0">
                      <span className="font-medium">{sheet.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {[
                          plural(sheet.rows, {
                            one: "# row",
                            other: "# rows",
                          }),
                          plural(sheet.fields, {
                            one: "# field",
                            other: "# fields",
                          }),
                          sheet.hidden ? t`hidden in the workbook` : null,
                          sheet.formulas > 0
                            ? plural(sheet.formulas, {
                                one: "# formula, imported as its value",
                                other: "# formulas, imported as their values",
                              })
                            : null,
                          sheet.emptyFormulas > 0
                            ? plural(sheet.emptyFormulas, {
                                one: "# formula with no stored value, left empty",
                                other:
                                  "# formulas with no stored value, left empty",
                              })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        </div>
      ) : null}
      <input
        ref={fileRef}
        type="file"
        accept={ACCEPT[source] ?? ACCEPT.backup}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) take(file);
        }}
      />
      {airtable && current === "start" ? (
        <div className="flex flex-col gap-2 text-sm">
          <div className="flex flex-col gap-1">
            <Label htmlFor="airtable-base">{t`Airtable base (address or app… id)`}</Label>
            <Input
              id="airtable-base"
              value={airtableBase}
              placeholder="https://airtable.com/app…"
              onChange={(event) => setAirtableBase(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="airtable-token">{t`Personal access token`}</Label>
            <Input
              id="airtable-token"
              type="password"
              autoComplete="off"
              value={airtableToken}
              placeholder="pat…"
              onChange={(event) => setAirtableToken(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {t`Create it in Airtable with data.records:read and schema.bases:read on this base. AnyGridDB uses it, encrypted, for the import only, then forgets it. Attachments, view filters, and rollup calculations do not come over: the report will say so.`}
            </p>
          </div>
          {backToStart}
        </div>
      ) : null}
      <Refusal text={refusal.text} />
      {queued ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t`Importing… You can leave this page: the import goes on in the jobs menu, and the base opens here once it is in.`}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        {current === "start" ? (
          <>
            <Button
              key="cancel"
              variant="ghost"
              onClick={() => void navigate({ to: "/" })}
            >
              {t`Cancel`}
            </Button>
            {/* Keyed apart from the step's submit, which takes its place:
                a button that became one during its click would send the
                form. */}
            <Button
              key="next"
              onClick={() => go("name")}
              disabled={!reachable("name")}
            >
              {t`Next`}
            </Button>
          </>
        ) : (
          <>
            <Button
              key="back"
              variant="ghost"
              onClick={() => go("start")}
              disabled={busy || queued}
            >
              {t`Back`}
            </Button>
            <Button
              key="submit"
              type="submit"
              disabled={
                busy ||
                queued ||
                !name.trim() ||
                (source === "spreadsheet" && sheets.size === 0)
              }
            >
              {busy ? <Spinner /> : null}
              {source === "start" ? t`Create` : t`Import`}
            </Button>
          </>
        )}
      </div>
    </form>
  );
}

/** Rows a finished workbook import left out, all its sheets together. */
function workbookFailures(result: unknown): number {
  if (!result || typeof result !== "object" || !("report" in result)) return 0;
  const report = result.report;
  if (!report || typeof report !== "object" || !("sheets" in report)) return 0;
  const { sheets } = report;
  if (!Array.isArray(sheets)) return 0;
  return sheets.reduce(
    (sum: number, sheet: unknown) =>
      sum +
      (sheet &&
      typeof sheet === "object" &&
      "failed" in sheet &&
      typeof sheet.failed === "number"
        ? sheet.failed
        : 0),
    0,
  );
}
