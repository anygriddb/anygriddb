import { randomBytes, randomUUID } from "node:crypto";
import {
  AppError,
  type AutomationAction,
  automationActionSchema,
  type AutomationSecretInfo,
  type AutomationSecretInput,
  type AutomationStep,
  type AutomationTrigger,
  automationFieldsGone,
  automationTables,
  automationTriggerSchema,
  checkFilter,
  type FieldsGone,
  type TableFields,
  withoutScriptMarks,
  cellText,
  type CellValue,
  readCellValue,
  refusalDetail,
  type FilterGroup,
  effectiveTableRole,
  type EngineCatalog,
  hasScript,
  isEmail,
  isWritableType,
  MAX_EVENT_DEPTH,
  MAX_LOOP_ROWS,
  nextScheduleRun,
  renderTemplate,
  type RowEvent,
  scriptTemplateValues,
  tablesTakenOut,
  touchesWatched,
  webhookTemplateValues,
  writeSlackMessage,
  writeTeamsMessage,
  jsonCellText,
  ceilingOf,
  takingOut,
} from "@anygriddb/core";
import { granted } from "./access/declaration.js";
import type { AutomationRow, Database, DB } from "@anygriddb/db";
import type { UpdateQueryBuilder, UpdateResult } from "kysely";
import { hashSecret, liveAccess } from "./auth/delegated.js";
import type { Bus } from "./realtime/bus.js";
import { z } from "zod";
import { authorBindings } from "./auth/access.js";
import { decryptSecret, encryptSecret } from "./auth/crypto.js";
import type { KeyRing } from "./auth/key-ring.js";
import { type ScriptSecret, scriptHost } from "./automation-scripts/host.js";
import { ScriptFailure, ScriptRunner } from "./automation-scripts/sandbox.js";
import { readerEngine } from "./data/acl.js";
import { withAudit, type AuditTx } from "./data/audit-context.js";
import { loadEngine, type TableRow } from "./data/engine.js";
import { loadTableCircuit } from "./data/status-circuits.js";
import {
  listCollaborators,
  readPage,
  writeColumns,
  type RowRecord,
} from "./data/rows.js";
import { sendMail, type SmtpConfig } from "./mail.js";
import { notify, type NotifyDeps } from "./notifications.js";
import { postOutbound, type requestOutbound } from "./outbound/index.js";
import { assertPublicHttps, failureText } from "./webhooks.js";
import { type Actor, presentRecord } from "./public-api/index.js";
import { madeNamesFor, readGateSettings, readMailVoice } from "./settings.js";
import { liveBase, liveTable } from "./data/live.js";
import {
  firstDropToTell,
  nextMinute,
  paceIn,
  releaseWaitingRuns,
  reserveMinute,
  startRun,
} from "./automation-pace.js";
import {
  automationFieldsGoneCounted,
  automationRunPaced,
  automationScriptCounted,
} from "./observability.js";
import { addJob, TASKS } from "./queue/jobs.js";
import { acquireLock } from "./realtime/locks.js";
import {
  createRows,
  deleteRows,
  findLiveTable,
  loadRowScope,
  updateRows,
  type RowScope,
  type RowServiceDeps,
} from "./services/rows.js";

export type AutomationDeps = {
  db: Database;
  bus: Bus;
  smtp: SmtpConfig;
  webOrigin: string;
  log: (error: unknown, message: string) => void;
  /**
   * Opens what the instance keeps sealed: a schedule's monitor, and the
   * secrets of an automation's scripts.
   */
  key?: KeyRing;
  /** How a script's call leaves the instance, when a test says otherwise. */
  request?: typeof requestOutbound;
  /** The time the limit of runs is held on, when a test says otherwise. */
  clock?: () => Date;
};

const RUN_RETENTION_DAYS = ceilingOf("retention.automation_runs_days");
const MAX_EMAIL_RECIPIENTS = ceilingOf("automation.email_recipients");

/* ------------------------------------------------------------------ */
/* Records                                                             */
/* ------------------------------------------------------------------ */

function parseStored(row: AutomationRow): {
  trigger: AutomationTrigger;
  actions: AutomationAction[];
} | null {
  const trigger = automationTriggerSchema.safeParse(row.trigger);
  const actions = z.array(automationActionSchema).safeParse(row.actions);
  return trigger.success && actions.success
    ? { trigger: trigger.data, actions: actions.data }
    : null;
}

/**
 * The fields of these tables by name, outside the trash and in it: what an
 * automation's names are read against (`automationFieldsGone`).
 */
async function tableFields(
  db: Database,
  tableIds: readonly string[],
): Promise<(tableId: string) => TableFields | undefined> {
  const rows =
    tableIds.length === 0
      ? []
      : await db
          .selectFrom("dataColumns")
          .select(["tableId", "name", "deletedAt"])
          .where("tableId", "in", [...new Set(tableIds)])
          .execute();
  const known = new Map<string, { live: Set<string>; trashed: Set<string> }>();
  for (const row of rows) {
    const table = known.get(row.tableId) ?? {
      live: new Set<string>(),
      trashed: new Set<string>(),
    };
    (row.deletedAt === null ? table.live : table.trashed).add(row.name);
    known.set(row.tableId, table);
  }
  return (tableId) => known.get(tableId);
}

/** Whether a stored automation names a field that went, and which. */
async function fieldsGoneOf(
  db: Database,
  automation: Pick<AutomationRow, "tableId">,
  parsed: { trigger: AutomationTrigger; actions: AutomationAction[] },
): Promise<FieldsGone> {
  const parts = { tableId: automation.tableId, ...parsed };
  return automationFieldsGone(
    parts,
    await tableFields(db, automationTables(parts)),
  );
}

const held = (gone: FieldsGone) => gone.fields || gone.script.length > 0;

/** What a held automation's run says: the history shows it translated. */
const heldError = (gone: FieldsGone) =>
  gone.fields ? "Field gone" : "Script field gone";

/** What each automation was last logged as held for: one entry each. */
const LOGGED_HELD = new Map<string, string>();

/**
 * An automation that names a field that went does not run: counted each
 * time, and logged once for what it names. Its settings say it to whoever
 * may change it (`listAutomations`).
 */
function heldBack(
  deps: Pick<AutomationDeps, "log">,
  automation: Pick<AutomationRow, "id" | "trigger" | "actions">,
): void {
  automationFieldsGoneCounted();
  const named = JSON.stringify([automation.trigger, automation.actions]);
  if (LOGGED_HELD.get(automation.id) === named) return;
  LOGGED_HELD.set(automation.id, named);
  deps.log(null, "automation held: a field it names went");
}

/**
 * Checks names against the table: watched columns and filters, written
 * columns, the target table of a new record, and the button column. A
 * text that puts in a field deleted, or in the trash, is refused too: the
 * automation would not run.
 */
export async function assertAutomation(
  db: Database,
  table: TableRow,
  input: { trigger: AutomationTrigger; actions: AutomationAction[] },
): Promise<void> {
  const { engine, rows } = await loadEngine(db, table.id, () => true);
  const own = new Map(
    engine.table.columns.map((column) => [column.name, column]),
  );
  const trigger = input.trigger;
  if (
    trigger.type === "row_updated" &&
    trigger.columns?.some((name) => !own.has(name))
  ) {
    throw new AppError("invalid_automation");
  }
  /**
   * A filter its run will read as it is written: a condition without the
   * value its field takes is refused by name, as a row rule's is, since a
   * condition left out would let every row through.
   */
  const assertFilter = (on: EngineCatalog, filter: FilterGroup) => {
    try {
      checkFilter(on, filter, "rule");
    } catch (error) {
      if (error instanceof AppError && error.code === "invalid_filter") {
        throw error;
      }
      throw new AppError("invalid_automation", { cause: error });
    }
  };
  if (trigger.type === "enters_filter") assertFilter(engine, trigger.filter);
  if (
    trigger.type === "button" &&
    own.get(trigger.column)?.fieldType !== "button"
  ) {
    throw new AppError("invalid_automation");
  }
  /** The live table `tableId`, in the automation's base. */
  const baseTable = async (tableId: string): Promise<TableRow> => {
    const known = rows.tables.find((item) => item.id === tableId);
    const [other] = known
      ? [known]
      : await db
          .selectFrom("dataTables")
          .selectAll()
          .where("id", "=", tableId)
          .where(liveTable())
          .limit(1)
          .execute();
    if (!other || other.baseId !== table.baseId) {
      throw new AppError("invalid_automation");
    }
    return other;
  };
  /** Actions about the rows of `writes`: its fields must be writable. */
  const assertSteps = async (
    list: readonly AutomationStep[],
    writes: EngineCatalog,
  ) => {
    const columns = new Map(
      writes.table.columns.map((column) => [column.name, column]),
    );
    for (const action of list) {
      if (action.type === "update_record") {
        for (const name of Object.keys(action.values)) {
          const column = columns.get(name);
          if (!column || !isWritableType(column.fieldType)) {
            throw new AppError("invalid_automation");
          }
        }
      }
      if (action.type === "create_record") {
        const other = await baseTable(action.tableId);
        const loaded = await loadEngine(db, other.id, () => true);
        const writable = new Set(
          writeColumns(loaded.engine).map((column) => column.name),
        );
        if (Object.keys(action.values).some((name) => !writable.has(name))) {
          throw new AppError("invalid_automation");
        }
      }
    }
  };
  for (const action of input.actions) {
    if (action.type === "branch") {
      assertFilter(engine, action.when);
      await assertSteps([...action.then, ...(action.otherwise ?? [])], engine);
    } else if (action.type === "for_each") {
      const other = await baseTable(action.tableId);
      const loaded = await loadEngine(db, other.id, () => true);
      if (action.filter) assertFilter(loaded.engine, action.filter);
      await assertSteps(action.actions, loaded.engine);
    } else {
      await assertSteps([action], engine);
    }
  }
  // Whoever saves a script has read it: what it may name is theirs.
  const saved = { trigger, actions: withoutScriptMarks(input.actions) };
  if (held(await fieldsGoneOf(db, { tableId: table.id }, saved))) {
    throw new AppError("invalid_automation");
  }
}

/** What a stored automation says of its secrets: never a value. */
function secretInfo(stored: unknown): AutomationSecretInfo[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((item: unknown) => {
    if (!item || typeof item !== "object") return [];
    const { name, host, setAt } = item as Record<string, unknown>;
    return typeof name === "string" &&
      typeof host === "string" &&
      typeof setAt === "string"
      ? [{ name, host, setAt }]
      : [];
  });
}

/** An automation's secrets, opened: for the run that sends them. */
function openSecrets(
  row: Pick<AutomationRow, "secretsCiphertext" | "secretsNonce">,
  key: KeyRing,
): Map<string, ScriptSecret> {
  const opened = new Map<string, ScriptSecret>();
  if (!row.secretsCiphertext || !row.secretsNonce) return opened;
  const kept: unknown = JSON.parse(
    decryptSecret(row.secretsCiphertext, row.secretsNonce, key, "automation"),
  );
  if (!kept || typeof kept !== "object") return opened;
  for (const [name, secret] of Object.entries(kept)) {
    const { host, value } = (secret ?? {}) as Record<string, unknown>;
    if (typeof host === "string" && typeof value === "string") {
      opened.set(name, { host, value });
    }
  }
  return opened;
}

/**
 * The secrets an automation keeps once `asked` is applied to those it
 * has (ADR 0101). A secret named without a value keeps the one it has,
 * for the same host only: sent elsewhere, it is given again, or anyone
 * who may edit the automation could point it at a host of their own.
 * One that is not named is dropped.
 */
function mergeSecrets(
  asked: readonly AutomationSecretInput[],
  kept: ReadonlyMap<string, ScriptSecret>,
  info: readonly AutomationSecretInfo[],
  now: Date,
): { values: Map<string, ScriptSecret>; info: AutomationSecretInfo[] } {
  const values = new Map<string, ScriptSecret>();
  const said: AutomationSecretInfo[] = [];
  for (const secret of asked) {
    const before = kept.get(secret.name);
    // A host is compared as a request's is read: in lower case.
    const host = secret.host.toLowerCase();
    if (secret.value !== undefined) {
      values.set(secret.name, { host, value: secret.value });
      said.push({ name: secret.name, host, setAt: now.toISOString() });
      continue;
    }
    if (!before || before.host !== host) {
      throw new AppError("secret_value_required", secret.name);
    }
    values.set(secret.name, before);
    said.push({
      name: secret.name,
      host,
      setAt:
        info.find((item) => item.name === secret.name)?.setAt ??
        now.toISOString(),
    });
  }
  return { values, info: said };
}

/**
 * A table's automations, each saying whether a field it names went
 * (`fieldsGone`: in the trash, deleted) and which fields deleted for good
 * its scripts may name (`scriptFields`): either holds it until it is put
 * right.
 */
export async function listAutomations(db: Database, tableId: string) {
  const rows = await db
    .selectFrom("automations as a")
    .leftJoin("users as u", "u.id", "a.createdBy")
    .selectAll("a")
    .select("u.displayName as createdByName")
    .where("a.tableId", "=", tableId)
    .orderBy("a.createdAt", "asc")
    .execute();
  const parsed = rows.map((row) => parseStored(row));
  const fields = await tableFields(
    db,
    parsed.flatMap((parts) =>
      parts ? automationTables({ tableId, ...parts }) : [],
    ),
  );
  return rows.map(({ createdByName: createdBy, ...automation }, index) => {
    const parts = parsed[index];
    const gone = parts
      ? automationFieldsGone({ tableId, ...parts }, fields)
      : { fields: false, script: [] };
    return {
      id: automation.id,
      name: automation.name,
      enabled: automation.enabled,
      trigger: automation.trigger as AutomationTrigger,
      actions: automation.actions as AutomationAction[],
      // Their names and hosts, for whoever edits it: no value leaves.
      secrets: secretInfo(automation.secrets),
      createdBy,
      nextRunAt: automation.nextRunAt?.toISOString() ?? null,
      lastRunAt: automation.lastRunAt?.toISOString() ?? null,
      fieldsGone: gone.fields,
      scriptFields: gone.script,
    };
  });
}

export async function automationTableId(
  db: Database,
  automationId: string,
): Promise<string> {
  const row = await db
    .selectFrom("automations")
    .select("tableId")
    .where("id", "=", automationId)
    .executeTakeFirst();
  if (!row) {
    throw new AppError("no_row");
  }
  return row.tableId;
}

function scheduleFor(
  trigger: AutomationTrigger,
  enabled: boolean,
): Date | null {
  return trigger.type === "schedule" && enabled
    ? nextScheduleRun(trigger, new Date())
    : null;
}

/** A webhook trigger's token: what its secret address ends with. */
const HOOK_TOKEN = /^aghook_[A-Za-z0-9_-]{43}$/;

function newHookToken(): string {
  return `aghook_${randomBytes(32).toString("base64url")}`;
}

/**
 * An automation's inbound secret after a save, in its transaction (ADR
 * 0131, §5): a webhook trigger keeps its live secret, now its saver's, or
 * gets one, returned once; any other trigger revokes it.
 */
async function keepInboundHook(
  tx: AuditTx,
  automationId: string,
  authorId: string,
  wanted: boolean,
): Promise<string | undefined> {
  const live = (
    query: UpdateQueryBuilder<
      DB,
      "delegatedAccesses",
      "delegatedAccesses",
      UpdateResult
    >,
  ) =>
    query
      .where("kind", "=", "inbound_hook")
      .where("automationId", "=", automationId)
      .where("revokedAt", "is", null);
  if (!wanted) {
    await live(
      tx.updateTable("delegatedAccesses").set({ revokedAt: new Date() }),
    ).execute();
    return undefined;
  }
  const kept = await live(tx.updateTable("delegatedAccesses").set({ authorId }))
    .returning("id")
    .executeTakeFirst();
  if (kept) return undefined;
  const token = newHookToken();
  await tx
    .insertInto("delegatedAccesses")
    .values({
      kind: "inbound_hook",
      name: "",
      authorId,
      automationId,
      secretHash: hashSecret(token),
    })
    .execute();
  return token;
}

/**
 * The tables an automation's actions write, nested ones included: its
 * author needs write access to each.
 */
export function writtenTables(actions: readonly AutomationAction[]): string[] {
  const ids = new Set<string>();
  const visit = (list: readonly AutomationStep[]) => {
    for (const step of list) {
      if (step.type === "create_record") ids.add(step.tableId);
    }
  };
  for (const action of actions) {
    if (action.type === "branch")
      visit([...action.then, ...(action.otherwise ?? [])]);
    else if (action.type === "for_each") {
      ids.add(action.tableId);
      visit(action.actions);
    } else visit([action]);
  }
  return [...ids];
}

/**
 * A new secret address for a webhook automation; the old one stops. Only
 * the token's hash is kept: the address shows once.
 */
export async function renewAutomationWebhook(
  db: Database,
  actorId: string,
  automationId: string,
): Promise<string> {
  const row = await db
    .selectFrom("automations")
    .select(["trigger", "tableId", "createdBy"])
    .where("id", "=", automationId)
    .executeTakeFirst();
  const trigger = automationTriggerSchema.safeParse(row?.trigger);
  if (!row || !trigger.success || trigger.data.type !== "webhook") {
    throw new AppError("invalid_automation");
  }
  const token = newHookToken();
  await withAudit(
    db,
    { userId: actorId, tableId: row.tableId, source: "web" },
    async (tx) => {
      // The live secret takes the new value; with none, one is made, the
      // automation's author's, who it runs as.
      const renewed = await tx
        .updateTable("delegatedAccesses")
        .set({ secretHash: hashSecret(token) })
        .where("kind", "=", "inbound_hook")
        .where("automationId", "=", automationId)
        .where("revokedAt", "is", null)
        .returning("id")
        .executeTakeFirst();
      if (!renewed) {
        await tx
          .insertInto("delegatedAccesses")
          .values({
            kind: "inbound_hook",
            name: "",
            authorId: row.createdBy ?? actorId,
            automationId,
            secretHash: hashSecret(token),
          })
          .execute();
      }
      await tx
        .updateTable("automations")
        .set({ updatedAt: new Date() })
        .where("id", "=", automationId)
        .execute();
    },
  );
  return token;
}

/**
 * A call to a webhook automation's address: queues one run with the
 * body's fields as values. False when the token names no enabled one, so
 * the answer is the same whatever the reason.
 */
export async function queueWebhookRun(
  db: Database,
  token: string,
  body: unknown,
): Promise<boolean> {
  if (!HOOK_TOKEN.test(token)) return false;
  const automation = await db
    .selectFrom("delegatedAccesses as a")
    .innerJoin("automations as m", "m.id", "a.automationId")
    .select(["m.id", "m.trigger"])
    .where("a.kind", "=", "inbound_hook")
    .where("a.secretHash", "=", hashSecret(token))
    .where(liveAccess)
    .where("m.enabled", "=", true)
    .executeTakeFirst();
  const trigger = automationTriggerSchema.safeParse(automation?.trigger);
  if (!automation || !trigger.success || trigger.data.type !== "webhook") {
    return false;
  }
  await addJob(
    db,
    TASKS.automationRun,
    { automationId: automation.id, values: webhookTemplateValues(body) },
    // Actions send mail and call URLs: a run is never repeated.
    { maxAttempts: 1 },
  );
  return true;
}

async function assertPublicWebhookActions(
  actions: readonly (AutomationAction | AutomationStep)[],
): Promise<void> {
  for (const action of actions) {
    if (
      action.type === "call_webhook" ||
      action.type === "send_slack" ||
      action.type === "send_teams"
    ) {
      await assertPublicHttps(action.url);
      continue;
    }
    if (action.type === "branch") {
      await assertPublicWebhookActions(action.then);
      if (action.otherwise) await assertPublicWebhookActions(action.otherwise);
      continue;
    }
    if (action.type === "for_each") {
      await assertPublicWebhookActions(action.actions);
    }
  }
}

export async function saveAutomation(
  db: Database,
  input: {
    id?: string;
    tableId: string;
    createdBy: string;
    name: string;
    enabled: boolean;
    trigger: AutomationTrigger;
    actions: AutomationAction[];
    /** The secrets to keep; absent, those it has stay as they are. */
    secrets?: AutomationSecretInput[] | undefined;
    source?: string;
  },
  /** Seals the secrets: needed only when `secrets` is given. */
  key?: KeyRing,
): Promise<{ id: string; webhookToken?: string }> {
  // Same public-HTTPS check as table webhooks: refuse private targets at
  // save time, not only when the action runs.
  await assertPublicWebhookActions(input.actions);
  // A script runs only where an administrator allowed scripts (ADR 0099).
  if (
    hasScript(input.actions) &&
    !(await readGateSettings(db)).automationScripts
  ) {
    throw new AppError("scripts_disabled");
  }
  // A webhook trigger keeps its address; a new one gets one, shown once.
  const hook = input.trigger.type === "webhook";
  const current = input.id
    ? await db
        .selectFrom("automations")
        .select(["secrets", "secretsCiphertext", "secretsNonce"])
        .where("id", "=", input.id)
        .executeTakeFirst()
    : undefined;
  const secrets = sealSecrets(input.secrets, current, key);
  const values = {
    ...secrets,
    name: input.name,
    enabled: input.enabled,
    trigger: input.trigger,
    // Saved, a script has been read: what it may name is its author's.
    actions: withoutScriptMarks(input.actions),
    nextRunAt: scheduleFor(input.trigger, input.enabled),
    updatedAt: new Date(),
  };
  if (input.id) {
    // Whoever saves an automation answers for it: it runs with their rights.
    const id = input.id;
    // A changed automation starts over: rows already inside its filter
    // will trigger it again when they enter anew.
    const token = await withAudit(
      db,
      {
        userId: input.createdBy,
        tableId: input.tableId,
        source: input.source ?? "web",
      },
      async (tx) => {
        const updated = await tx
          .updateTable("automations")
          .set({ ...values, createdBy: input.createdBy })
          .where("id", "=", id)
          .returning("id")
          .execute();
        if (updated.length === 0) throw new AppError("no_row");
        await tx
          .deleteFrom("automationMatches")
          .where("automationId", "=", id)
          .execute();
        return keepInboundHook(tx, id, input.createdBy, hook);
      },
    );
    return { id, ...(token ? { webhookToken: token } : {}) };
  }
  const created = await withAudit(
    db,
    { userId: input.createdBy, tableId: input.tableId, source: "web" },
    async (tx) => {
      const row = await tx
        .insertInto("automations")
        .values({
          ...values,
          tableId: input.tableId,
          createdBy: input.createdBy,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      const token = await keepInboundHook(tx, row.id, input.createdBy, hook);
      return { id: row.id, token };
    },
  );
  return {
    id: created.id,
    ...(created.token ? { webhookToken: created.token } : {}),
  };
}

/**
 * The columns that hold an automation's secrets after a save: nothing
 * when the save does not speak of them, the list of their names and the
 * sealed values otherwise.
 */
function sealSecrets(
  asked: readonly AutomationSecretInput[] | undefined,
  current:
    | Pick<AutomationRow, "secrets" | "secretsCiphertext" | "secretsNonce">
    | undefined,
  key: KeyRing | undefined,
): {
  secrets?: AutomationSecretInfo[];
  secretsCiphertext?: Buffer | null;
  secretsNonce?: Buffer | null;
} {
  if (asked === undefined) return {};
  if (asked.length === 0) {
    return { secrets: [], secretsCiphertext: null, secretsNonce: null };
  }
  if (!key) throw new AppError("internal_error");
  const merged = mergeSecrets(
    asked,
    current ? openSecrets(current, key) : new Map(),
    secretInfo(current?.secrets),
    new Date(),
  );
  const sealed = encryptSecret(
    JSON.stringify(Object.fromEntries(merged.values)),
    key,
    "automation",
  );
  return {
    secrets: merged.info,
    secretsCiphertext: sealed.ciphertext,
    secretsNonce: sealed.nonce,
  };
}

export async function setAutomationEnabled(
  db: Database,
  actorId: string,
  automationId: string,
  enabled: boolean,
): Promise<void> {
  const row = await db
    .selectFrom("automations")
    .selectAll()
    .where("id", "=", automationId)
    .executeTakeFirst();
  if (!row) throw new AppError("no_row");
  const parsed = parseStored(row);
  await withAudit(
    db,
    { userId: actorId, tableId: row.tableId, source: "web" },
    async (tx) => {
      await tx
        .updateTable("automations")
        .set({
          enabled,
          nextRunAt: parsed ? scheduleFor(parsed.trigger, enabled) : null,
          updatedAt: new Date(),
        })
        .where("id", "=", automationId)
        .execute();
      if (!enabled) await releaseWaitingRuns(tx, automationId);
    },
  );
}

export async function deleteAutomation(
  db: Database,
  actorId: string,
  automationId: string,
): Promise<void> {
  const row = await db
    .selectFrom("automations")
    .select("tableId")
    .where("id", "=", automationId)
    .executeTakeFirst();
  if (!row) throw new AppError("no_row");
  const deleted = await withAudit(
    db,
    { userId: actorId, tableId: row.tableId, source: "web" },
    (tx) =>
      tx
        .deleteFrom("automations")
        .where("id", "=", automationId)
        .returning("id")
        .execute(),
  );
  if (deleted.length === 0) throw new AppError("no_row");
}

/**
 * A run's steps as told to someone who may not read its row: each one's
 * kind and whether it held, not what it said or its scripts wrote.
 */
export function stepsOutline(
  steps: readonly { type: string; ok: boolean }[] | null,
): { type: string; ok: boolean }[] | null {
  return steps?.map(({ type, ok }) => ({ type, ok })) ?? null;
}

export async function listRuns(
  db: Database,
  automationId: string,
  limit: number,
) {
  const rows = await db
    .selectFrom("automationRuns as r")
    .leftJoin("users as u", "u.id", "r.triggeredBy")
    .select([
      "r.id",
      "r.rowId",
      "r.trigger",
      "r.status",
      "r.steps",
      "r.error",
      "r.startedAt",
      "r.finishedAt",
      "u.displayName as triggeredBy",
    ])
    .where("r.automationId", "=", automationId)
    .orderBy("r.startedAt", "desc")
    .limit(limit)
    .execute();
  return rows.map((row) => ({
    ...row,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  }));
}

/* ------------------------------------------------------------------ */
/* Running                                                             */
/* ------------------------------------------------------------------ */

/**
 * The creator's view of a table, or null when they may no longer write it
 * or their account is disabled: the automation then does nothing, and
 * stays.
 */
async function creatorEngine(
  db: Database,
  userId: string,
  tableId: string,
): Promise<RowScope | null> {
  const bindings = await authorBindings(db, userId);
  const table = await findLiveTable(db, tableId);
  if (
    !table ||
    !granted(effectiveTableRole(bindings, tableId, table.baseId), "rows.write")
  ) {
    return null;
  }
  return loadRowScope(db, { userId, bindings }, table);
}

/**
 * What reads a table's values for an automation that takes values out:
 * its author's roles that let rows out, and no other (ADR 0129). One
 * whose values stay where they are reads as its author does.
 */
async function valuesEngine(
  db: Database,
  userId: string,
  scope: RowScope,
  out: boolean,
): Promise<EngineCatalog> {
  if (!out) return scope.engine;
  const bindings = takingOut(await authorBindings(db, userId));
  return (await readerEngine(db, scope.table.id, { userId, bindings })).engine;
}

/**
 * The automation's author as the public API's operations take a caller:
 * their roles as they are now, and nothing of Administration, whoever
 * they are.
 */
async function authorActor(db: Database, userId: string): Promise<Actor> {
  const user = await db
    .selectFrom("users")
    .select(["id", "email", "displayName"])
    .where("id", "=", userId)
    .executeTakeFirst();
  if (!user) throw new AppError("access_denied");
  return {
    user: {
      ...user,
      isAdmin: false,
      isSupport: false,
      isAuditor: false,
      instanceRoles: [],
    },
    bindings: await authorBindings(db, userId),
  };
}

/**
 * Whether the author may still export each table their automation takes
 * values out of (`tablesTakenOut`): asked when it is saved, and at each
 * run, of their roles as they are then.
 */
async function authorExports(
  db: Database,
  userId: string,
  tableIds: readonly string[],
): Promise<boolean> {
  if (tableIds.length === 0) return true;
  const bindings = await authorBindings(db, userId);
  const tables = await db
    .selectFrom("dataTables")
    .select(["id", "baseId"])
    .where("id", "in", [...tableIds])
    .execute();
  return (
    tables.length === new Set(tableIds).size &&
    tables.every((table) =>
      granted(
        effectiveTableRole(bindings, table.id, table.baseId),
        "data.export",
      ),
    )
  );
}

/** Template values: every column as display text, plus the run's own keys. */
export function templateValues(
  engine: EngineCatalog,
  row: RowRecord | null,
  people: ReadonlyMap<string, string>,
  extra: { table: string; recordUrl: string },
): Record<string, string> {
  const values: Record<string, string> = {
    table: extra.table,
    now: new Date().toISOString(),
    record_id: row?.id ?? "",
    record_url: row ? extra.recordUrl : "",
  };
  if (!row) return values;
  for (const column of engine.table.columns) {
    const value = row[column.name];
    if (
      column.fieldType === "user" ||
      column.fieldType === "created_by" ||
      column.fieldType === "last_modified_by"
    ) {
      const ids = Array.isArray(value) ? value : value ? [value] : [];
      values[column.name] = ids
        .map((id) => people.get(String(id)) ?? "")
        .join(", ");
    } else {
      values[column.name] = cellText(value);
    }
  }
  return values;
}

/** Turns templated text into cell values; a value that does not fit fails the step. */
function coerceAll(
  engine: EngineCatalog,
  templates: Record<string, string>,
  values: Record<string, string>,
  resolveUser: (text: string) => string | undefined,
): Record<string, CellValue> {
  const columns = new Map(
    writeColumns(engine).map((column) => [column.name, column]),
  );
  const out: Record<string, CellValue> = {};
  for (const [name, template] of Object.entries(templates)) {
    const column = columns.get(name);
    if (!column) throw new AppError("unknown_column", name);
    const reading = readCellValue(column, renderTemplate(template, values), {
      resolveUser,
    });
    if ("refused" in reading) {
      const { refused } = reading;
      const detail = refusalDetail(refused);
      throw refused.code === "invalid_cell" ||
        refused.code === "ambiguous_point"
        ? new AppError("invalid_value", name)
        : new AppError(
            refused.code,
            detail === undefined ? name : `${name}: ${detail}`,
          );
    }
    out[name] = reading.value;
  }
  return out;
}

type Step = {
  type: string;
  ok: boolean;
  error?: string;
  /** What a script wrote with `console.log`. */
  log?: string[];
};

/** Short, displayable reason for a failed step. */
export function stepError(error: unknown): string {
  // A script's own error, or the ceiling it reached, in its own words.
  if (error instanceof ScriptFailure) return error.message.slice(0, 300);
  // A public error keeps its words, which the app translates from its code:
  // a client's database refusing a value, a locked row, a missing field.
  if (error instanceof AppError && error.code !== "internal_error") {
    return error.message.slice(0, 200);
  }
  if (error instanceof Error) {
    if (/^(Unknown column|Invalid value): /.test(error.message))
      return error.message.slice(0, 120);
    if (
      [
        "Row locked",
        "Reason required",
        "No row",
        "Invalid automation",
        "Access denied",
      ].includes(error.message)
    ) {
      return error.message;
    }
    if (error.message === "Invalid webhook") return "Invalid email settings";
  }
  return failureText(error);
}

/**
 * Posts what an action sends, to a public address only (`postOutbound`),
 * and fails the action on any answer that is not a success.
 */
async function postFromAutomation(
  automationId: string,
  url: string,
  body: string,
  json: boolean,
): Promise<void> {
  const status = await postOutbound(url, body, {
    "content-type": json ? "application/json" : "text/plain; charset=utf-8",
    "user-agent": "AnyGridDB-Automation/1",
    "x-anygrid-automation": automationId,
  });
  if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`);
}

/** What a run is asked to do, and where it came from. */
type RunRequest = {
  rowId?: string;
  depth: number;
  trigger: string;
  triggeredBy?: string;
  /**
   * Whom it acts as, when not its author: a run started now acts as
   * whoever started it, with their rights, rules and exports.
   */
  as?: string;
  /** A row deleted: it is not read; the trail's entry gives its values. */
  deleted?: { auditId?: string };
  /** Template values of their own: a webhook call's body. */
  extra?: Readonly<Record<string, string>>;
  /** When it took its place in the automation's limit, if it already did. */
  startedAt?: Date;
  /** It waited past the limit of a delay: it is logged, and does nothing. */
  dropped?: boolean;
};

type RunStatus = "success" | "failed" | "skipped";

/** What every action of one run reads and writes with. */
type Run = {
  deps: AutomationDeps;
  automation: AutomationRow;
  request: RunRequest;
  actions: readonly AutomationAction[];
  /**
   * Whom it acts as, with their rights as they are now: its author, or
   * whoever started it now.
   */
  creatorId: string;
  /** The automation's table, as its author writes it. */
  own: RowScope;
  /** What reads values for it (`valuesEngine`). */
  readEngine: EngineCatalog;
  /** Whether it takes values out of the tables it reads (ADR 0129). */
  out: boolean;
  /** The row it is about, as it is now: none for a deleted one. */
  row: RowRecord | null;
  values: Record<string, string>;
  people: ReadonlyMap<string, string>;
  resolveUser: (text: string) => string | undefined;
  /** What its writes say: the automation, its name, one level deeper. */
  origin: { source: string; fixedReason: string; depth: number };
  rowDeps: RowServiceDeps;
  /** The process its scripts share: started by the first of them. */
  scripts: ScriptRunner;
  steps: Step[];
};

/** What a step runs in: the table it writes, its row, its values. */
type Frame = {
  scope: RowScope;
  row: RowRecord | null;
  values: Record<string, string>;
};

/**
 * Runs the actions of one automation in order, as its creator, and logs
 * the run. The first failing action stops the run. Writes it makes are
 * audited with source `automation:<id>` and may trigger other automations,
 * one level deeper each time, up to the depth limit.
 */
export async function runAutomation(
  deps: AutomationDeps,
  automation: AutomationRow,
  request: RunRequest,
): Promise<{ status: RunStatus; error?: string }> {
  const opened = await openRun(deps, automation, request);
  const startedAt = opened.startedAt ?? request.startedAt;
  const log = (status: RunStatus, steps: Step[], error?: string) =>
    logRun(deps, automation, request, startedAt, status, steps, error);
  if ("refused" in opened) return log(opened.refused, [], opened.error);
  const { run } = opened;
  try {
    const failed = await runActions(run);
    return failed === null
      ? await log("success", run.steps)
      : await log("failed", run.steps, failed);
  } finally {
    // The scripts' process ends with the run.
    run.scripts.close();
  }
}

/** Writes the run in the automation's history, and when it last ran. */
async function logRun(
  deps: AutomationDeps,
  automation: AutomationRow,
  request: RunRequest,
  startedAt: Date | undefined,
  status: RunStatus,
  steps: Step[],
  error?: string,
): Promise<{ status: RunStatus; error?: string }> {
  await deps.db
    .insertInto("automationRuns")
    .values({
      automationId: automation.id,
      rowId: request.rowId ?? null,
      trigger: request.trigger,
      status,
      steps,
      error: error ?? null,
      depth: request.depth,
      triggeredBy: request.triggeredBy ?? null,
      ...(startedAt ? { startedAt } : {}),
      finishedAt: new Date(),
    })
    .execute();
  await deps.db
    .updateTable("automations")
    .set({ lastRunAt: new Date() })
    .where("id", "=", automation.id)
    .execute();
  return { status, error };
}

/**
 * Whether the run may start, and what with: actions that still parse, a
 * depth under the limit, a place in the automation's pace, an author who
 * may still write its table and export what it takes out, and its row.
 * Otherwise why it does nothing. `startedAt` is its place, once it has one.
 */
async function openRun(
  deps: AutomationDeps,
  automation: AutomationRow,
  request: RunRequest,
): Promise<
  { startedAt?: Date } & (
    { refused: "failed" | "skipped"; error: string } | { run: Run }
  )
> {
  const parsed = parseStored(automation);
  if (!parsed) return { refused: "failed", error: "Invalid automation" };
  // A field it names went: read as anything else, it would act on what its
  // author never named, or on a field made since under the same name.
  const gone = await fieldsGoneOf(deps.db, automation, parsed);
  if (held(gone)) {
    heldBack(deps, automation);
    return { refused: "failed", error: heldError(gone) };
  }
  if (request.depth >= MAX_EVENT_DEPTH) {
    return { refused: "skipped", error: "Loop limit" };
  }
  if (request.dropped) return { refused: "skipped", error: "Delayed too long" };
  // A press of a button is answered now: it does not wait for a place.
  const startedAt =
    request.startedAt ??
    (await startRun(
      deps.db,
      automation.id,
      paceIn((await readGateSettings(deps.db)).limits),
      deps.clock?.(),
    )) ??
    undefined;
  if (!startedAt) return { refused: "skipped", error: "Rate limit" };
  const denied = {
    startedAt,
    refused: "failed",
    error: "Access denied",
  } as const;
  // Started now by someone, it acts as them: nobody reaches through
  // another's automation a row, a field or a right their own role and
  // rules keep from them.
  const creatorId = request.as ?? automation.createdBy;
  if (!creatorId) return denied;
  const own = await creatorEngine(deps.db, creatorId, automation.tableId);
  if (!own) return denied;
  const takenOut = tablesTakenOut(parsed.actions, automation.tableId);
  if (!(await authorExports(deps.db, creatorId, takenOut))) return denied;
  const out = takenOut.length > 0;
  const readEngine = await valuesEngine(deps.db, creatorId, own, out);
  const noRow = { startedAt, refused: "skipped", error: "No row" } as const;
  let row: RowRecord | null = null;
  if (request.rowId && !request.deleted) {
    const page = await readPage(
      deps.db,
      readEngine,
      { rowIds: [request.rowId], limit: 1, timeZone: "UTC", me: creatorId },
      { total: false },
    );
    row = page.rows[0] ?? null;
    if (!row) return noRow;
  }
  // A row rule is held to the table's rows, and this one has left it:
  // nothing says whether its author could read it.
  if (request.deleted && readEngine.access?.rowFilter(own.table.id)) {
    return noRow;
  }
  const collaborators = await listCollaborators(deps.db, own.table.baseId);
  const people = new Map(
    collaborators.map((person) => [person.id, person.displayName]),
  );
  const values = {
    ...templateValues(readEngine, row, people, {
      table: own.table.name,
      recordUrl: `${deps.webOrigin}/b/${own.table.baseId}/t/${own.table.id}?row=${request.rowId ?? ""}`,
    }),
    ...(request.deleted
      ? {
          record_id: request.rowId ?? "",
          ...(await deletedValues(
            deps.db,
            readEngine,
            request.deleted.auditId,
          )),
        }
      : {}),
    ...(request.extra ?? {}),
  };
  // No one asked in a language: the instance's default names it.
  const reason = (await madeNamesFor(deps.db))
    .automation(automation.name)
    .slice(0, 500);
  return {
    startedAt,
    run: {
      deps,
      automation,
      request,
      actions: parsed.actions,
      creatorId,
      own,
      readEngine,
      out,
      row,
      values,
      people,
      resolveUser: (text) => {
        const folded = text.trim().toLowerCase();
        return collaborators.find(
          (person) => person.displayName.toLowerCase() === folded,
        )?.id;
      },
      origin: {
        source: `automation:${automation.id}`,
        fixedReason: reason,
        depth: request.depth + 1,
      },
      rowDeps: { db: deps.db, bus: deps.bus, log: deps.log },
      scripts: new ScriptRunner(),
      steps: [],
    },
  };
}

/** The run's actions in order: the first that fails stops it, and says why. */
async function runActions(run: Run): Promise<string | null> {
  const top: Frame = { scope: run.own, row: run.row, values: run.values };
  for (const [index, action] of run.actions.entries()) {
    const path = String(index + 1);
    const failed =
      action.type === "branch"
        ? await runBranch(run, action, top, path)
        : action.type === "for_each"
          ? await runForEach(run, action, path)
          : await runSteps(run, [action], top, "", index);
    if (failed !== null) return failed;
  }
  return null;
}

/** The steps a branch takes, the condition read where the row lives. */
async function runBranch(
  run: Run,
  action: Extract<AutomationAction, { type: "branch" }>,
  top: Frame,
  path: string,
): Promise<string | null> {
  let taken: readonly AutomationStep[];
  try {
    if (!run.row) throw new AppError("no_row");
    // The condition reads the row where it lives, as a filter does.
    const page = await readPage(
      run.deps.db,
      run.readEngine,
      {
        rowIds: [run.row.id],
        filter: action.when,
        filterCheck: "rule",
        limit: 1,
        timeZone: "UTC",
        me: run.creatorId,
      },
      { total: false },
    );
    const matches = page.rows.length > 0;
    taken = matches ? action.then : (action.otherwise ?? []);
    run.steps.push({
      type: `${path}.branch:${matches ? "then" : "otherwise"}`,
      ok: true,
    });
  } catch (error) {
    const message = stepError(error);
    run.steps.push({ type: `${path}.branch`, ok: false, error: message });
    return message;
  }
  return runSteps(run, taken, top, `${path}.`);
}

/** A loop's steps, for each row of a table of the base its filter keeps. */
async function runForEach(
  run: Run,
  action: Extract<AutomationAction, { type: "for_each" }>,
  path: string,
): Promise<string | null> {
  const { deps, creatorId } = run;
  let scope: RowScope;
  let reading: EngineCatalog;
  let rows: RowRecord[];
  try {
    const target = await creatorEngine(deps.db, creatorId, action.tableId);
    if (!target || target.table.baseId !== run.own.table.baseId) {
      throw new AppError("access_denied");
    }
    scope = target;
    reading = await valuesEngine(deps.db, creatorId, target, run.out);
    const page = await readPage(
      deps.db,
      reading,
      {
        ...(action.filter
          ? { filter: action.filter, filterCheck: "rule" as const }
          : {}),
        limit: Math.min(action.limit, MAX_LOOP_ROWS),
        timeZone: "UTC",
        me: creatorId,
      },
      { total: false },
    );
    rows = page.rows;
    run.steps.push({
      type: `${path}.for_each:${String(rows.length)}`,
      ok: true,
    });
  } catch (error) {
    const message = stepError(error);
    run.steps.push({ type: `${path}.for_each`, ok: false, error: message });
    return message;
  }
  for (const [place, item] of rows.entries()) {
    // Each action is about the loop's row; the trigger's own keys stay.
    const frame: Frame = {
      scope,
      row: item,
      values: {
        ...run.values,
        ...templateValues(reading, item, run.people, {
          table: scope.table.name,
          recordUrl: `${deps.webOrigin}/b/${scope.table.baseId}/t/${scope.table.id}?row=${encodeURIComponent(item.id)}`,
        }),
      },
    };
    const failed = await runSteps(
      run,
      action.actions,
      frame,
      `${path}[${String(place + 1)}].`,
    );
    if (failed !== null) return failed;
  }
  return null;
}

/** A list of steps, each logged; the first that fails stops it, and says why. */
async function runSteps(
  run: Run,
  list: readonly AutomationStep[],
  frame: Frame,
  path: string,
  /** Where the list starts among its siblings: a top action's own place. */
  first = 0,
): Promise<string | null> {
  for (const [index, action] of list.entries()) {
    const type = `${path}${String(first + index + 1)}.${action.type}`;
    try {
      const lines = await runStep(run, action, frame);
      run.steps.push({
        type,
        ok: true,
        ...(lines?.length ? { log: lines } : {}),
      });
    } catch (error) {
      const message = stepError(error);
      run.steps.push({
        type,
        ok: false,
        error: message,
        ...(error instanceof ScriptFailure && error.logs.length > 0
          ? { log: [...error.logs] }
          : {}),
      });
      return message;
    }
  }
  return null;
}

/**
 * One action that holds no other; throws what fails. A script answers
 * what it logged.
 */
async function runStep(
  run: Run,
  action: AutomationStep,
  frame: Frame,
): Promise<string[] | undefined> {
  switch (action.type) {
    case "run_script":
      return runScriptStep(run, action, frame);
    case "update_record":
      await updateRecordStep(run, action, frame);
      return undefined;
    case "create_record":
      await createRecordStep(run, action, frame);
      return undefined;
    case "send_email":
      await sendEmailStep(run, action, frame);
      return undefined;
    case "call_webhook":
      await callWebhookStep(run, action, frame);
      return undefined;
    case "send_slack":
    case "send_teams":
      await sendChatStep(run, action, frame);
      return undefined;
    case "notify":
      await notifyStep(run, action, frame);
      return undefined;
    case "delete_record":
      await deleteRecordStep(run, frame);
      return undefined;
  }
}

type StepOf<Type extends AutomationStep["type"]> = Extract<
  AutomationStep,
  { type: Type }
>;

/** Its author's JavaScript, apart from the instance (ADR 0099). */
async function runScriptStep(
  run: Run,
  action: StepOf<"run_script">,
  frame: Frame,
): Promise<string[]> {
  const { deps, automation } = run;
  // An administrator may have turned scripts off since it was saved.
  if (!(await readGateSettings(deps.db)).automationScripts) {
    throw new AppError("scripts_disabled");
  }
  const result = await countedScript(
    run,
    action.code,
    {
      trigger: run.request.trigger,
      table: { id: frame.scope.table.id, name: frame.scope.table.name },
      record: frame.row
        ? presentRecord(frame.row, frame.scope.engine, "name")
        : null,
      values: frame.values,
    },
    scriptHost(
      { db: deps.db, bus: deps.bus, publicUrl: deps.webOrigin, log: deps.log },
      {
        author: await authorActor(deps.db, run.creatorId),
        baseId: run.own.table.baseId,
        // On the trail as the automation's other writes are.
        origin: run.origin,
        // Opened for this run, for the calls its scripts make.
        ...(deps.key ? { secrets: openSecrets(automation, deps.key) } : {}),
        ...(deps.request ? { request: deps.request } : {}),
      },
    ),
    (error) => scriptRefusal(deps, error),
  );
  // What it returned is there for the actions after it.
  Object.assign(frame.values, scriptTemplateValues(result.output));
  return result.logs;
}

/** A script, counted by how it ended; one that was cut short is logged. */
async function countedScript(
  run: Run,
  ...call: Parameters<ScriptRunner["run"]>
): ReturnType<ScriptRunner["run"]> {
  try {
    const result = await run.scripts.run(...call);
    automationScriptCounted("success");
    return result;
  } catch (error) {
    const kind = error instanceof ScriptFailure ? error.kind : "stopped";
    automationScriptCounted(kind);
    // Its own error is its author's to read; a process that ended
    // without answering is the operator's.
    if (kind === "stopped") run.deps.log(error, "automation script stopped");
    throw error;
  }
}

/** What a script is refused, in words it may show; the rest is logged. */
function scriptRefusal(deps: AutomationDeps, error: unknown): string {
  if (error instanceof AppError && error.code !== "internal_error") {
    return stepError(error);
  }
  deps.log(error, "automation script call failed");
  return "Internal error";
}

/** The row's new values, written as the author, within their rules. */
async function updateRecordStep(
  run: Run,
  action: StepOf<"update_record">,
  frame: Frame,
): Promise<void> {
  if (!frame.row) throw new AppError("no_row");
  const cells = coerceAll(
    frame.scope.engine,
    action.values,
    frame.values,
    run.resolveUser,
  );
  // Every automation write is audited with the automation's name.
  await updateRows(
    run.rowDeps,
    frame.scope,
    [{ rowId: frame.row.id, values: cells }],
    run.origin,
  );
}

/** A row in a table of the same base the author may write. */
async function createRecordStep(
  run: Run,
  action: StepOf<"create_record">,
  frame: Frame,
): Promise<void> {
  const target = await creatorEngine(
    run.deps.db,
    run.creatorId,
    action.tableId,
  );
  if (!target || target.table.baseId !== run.own.table.baseId) {
    throw new AppError("access_denied");
  }
  const cells = coerceAll(
    target.engine,
    action.values,
    frame.values,
    run.resolveUser,
  );
  await createRows(run.rowDeps, target, [{ values: cells }], run.origin);
}

/** The author's own text, sent under the instance's name, unsigned. */
async function sendEmailStep(
  run: Run,
  action: StepOf<"send_email">,
  frame: Frame,
): Promise<void> {
  const recipients = renderTemplate(action.to, frame.values)
    .split(/[,;\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (
    recipients.length === 0 ||
    recipients.length > MAX_EMAIL_RECIPIENTS ||
    recipients.some((item) => !isEmail(item))
  ) {
    throw new AppError("invalid_value", "to");
  }
  const { sender } = await readMailVoice(run.deps.db);
  await sendMail(
    run.deps.smtp,
    { sender, signature: null },
    {
      to: recipients.join(", "),
      subject: renderTemplate(action.subject, frame.values)
        .replace(/[\r\n]+/g, " ")
        .slice(0, 200),
      text: renderTemplate(action.body, frame.values),
    },
  );
}

/** Its body as written, or a summary of the row as JSON. */
async function callWebhookStep(
  run: Run,
  action: StepOf<"call_webhook">,
  frame: Frame,
): Promise<void> {
  const { automation } = run;
  const body =
    action.body === undefined
      ? JSON.stringify({
          automation: { id: automation.id, name: automation.name },
          table: { id: frame.scope.table.id, name: frame.scope.table.name },
          row: frame.row ? { id: frame.row.id, fields: frame.values } : null,
        })
      : renderTemplate(action.body, frame.values);
  await postFromAutomation(automation.id, action.url, body, isJson(body));
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** A message to a channel of Slack or Teams. */
async function sendChatStep(
  run: Run,
  action: StepOf<"send_slack" | "send_teams">,
  frame: Frame,
): Promise<void> {
  const message = renderTemplate(action.message, frame.values);
  const body =
    action.type === "send_slack"
      ? writeSlackMessage(message)
      : writeTeamsMessage(
          message,
          action.title ? renderTemplate(action.title, frame.values) : undefined,
        );
  await postFromAutomation(run.automation.id, action.url, body, true);
}

/** A notification to each person the action names. */
async function notifyStep(
  run: Run,
  action: StepOf<"notify">,
  frame: Frame,
): Promise<void> {
  const { deps, automation } = run;
  const notifyDeps: NotifyDeps = {
    db: deps.db,
    bus: deps.bus,
    smtp: deps.smtp,
    webOrigin: deps.webOrigin,
    log: deps.log,
    keys: deps.key,
  };
  await notify(
    notifyDeps,
    action.users.map((userId) => ({
      userId,
      kind: "automation" as const,
      actorId: null,
      tableId: frame.scope.table.id,
      rowId: frame.row?.id ?? null,
      data: {
        automationId: automation.id,
        name: automation.name,
        message: renderTemplate(action.message, frame.values).slice(0, 300),
      },
    })),
  );
}

/** The row the step is about: the triggering one, or a loop's. */
async function deleteRecordStep(run: Run, frame: Frame): Promise<void> {
  if (!frame.row) throw new AppError("no_row");
  await deleteRows(run.rowDeps, frame.scope, [frame.row.id], run.origin);
}

/**
 * A deleted row's values as the trail kept them (`old_value`), by field,
 * as text: a row of AnyGridDB's own tables. A client's row gives none. The
 * trail holds every field: one hidden from the engine's reader, or shown
 * to them on some rows only (ADR 0144), gives nothing.
 */
async function deletedValues(
  db: Database,
  engine: EngineCatalog,
  auditId: string | undefined,
): Promise<Record<string, string>> {
  if (!auditId || engine.table.external) return {};
  const entry = await db
    .selectFrom("auditEvents")
    .select("oldValue")
    .where("id", "=", auditId)
    .executeTakeFirst();
  const old = entry?.oldValue;
  if (!old || typeof old !== "object") return {};
  const before = old as Record<string, unknown>;
  const values: Record<string, string> = {};
  const { access } = engine;
  for (const column of engine.table.columns) {
    if (!(column.name in before)) continue;
    if (
      access?.hidden(engine.table.id, column.name) ||
      access?.shownOn?.(engine.table.id, column.name)
    ) {
      continue;
    }
    const value = before[column.name];
    // The trail holds a document as the object or the list it is.
    values[column.name] =
      column.fieldType === "json" ? jsonCellText(value) : cellText(value);
  }
  return values;
}

/**
 * Whether a row is inside the automation's filter, read with the creator's
 * rights. A filter kept before its conditions were held to their values,
 * or whose field has since changed type, holds no row: left out, its
 * condition would let every row in.
 */
async function rowMatches(
  deps: AutomationDeps,
  automation: AutomationRow,
  trigger: Extract<AutomationTrigger, { type: "enters_filter" }>,
  actions: readonly AutomationAction[],
  rowId: string,
): Promise<boolean> {
  if (!automation.createdBy) return false;
  const own = await creatorEngine(
    deps.db,
    automation.createdBy,
    automation.tableId,
  );
  if (!own) return false;
  // Whether a run starts says what the filter read. One whose author no
  // longer exports is still started: it is refused, and says so.
  const takenOut = tablesTakenOut(actions, automation.tableId);
  const out =
    takenOut.length > 0 &&
    (await authorExports(deps.db, automation.createdBy, takenOut));
  const engine = await valuesEngine(deps.db, automation.createdBy, own, out);
  try {
    const page = await readPage(
      deps.db,
      engine,
      {
        rowIds: [rowId],
        filter: trigger.filter,
        filterCheck: "rule",
        limit: 1,
        timeZone: "UTC",
        me: automation.createdBy,
      },
      { total: false },
    );
    return page.rows.length > 0;
  } catch (error) {
    if (!(error instanceof AppError && error.code === "invalid_filter")) {
      throw error;
    }
    deps.log(
      error,
      "an automation's filter holds a condition without its value",
    );
    return false;
  }
}

/**
 * Decides which automations a row event triggers, and queues one run for
 * each. The filter state and the queued runs commit together, so an event
 * handled twice never runs an automation twice.
 */
export async function handleAutomationEvent(
  deps: AutomationDeps,
  event: RowEvent,
): Promise<void> {
  const rowId = event.rowId;
  if (!rowId) return;
  const depth = event.depth ?? 0;
  await deps.db.transaction().execute(async (tx) => {
    const fired = await matchAutomations(deps, tx, { ...event, rowId });
    for (const automationId of fired) {
      await addJob(
        tx,
        TASKS.automationRun,
        { automationId, event: { ...event, depth } },
        // Actions send mail and call URLs: a run is never repeated.
        { maxAttempts: 1 },
      );
    }
  });
}

/**
 * One queued run of one automation: for one row event, or for a call to
 * its webhook (`values`, its body's fields).
 */
export async function runQueuedAutomation(
  deps: AutomationDeps,
  input: QueuedRun,
): Promise<void> {
  const automation = await deps.db
    .selectFrom("automations")
    .selectAll()
    .where("id", "=", input.automationId)
    .where("enabled", "=", true)
    .executeTakeFirst();
  if (!automation) return;
  const parsed = parseStored(automation);
  const event = input.event;
  const context = {
    ...(event?.rowId ? { rowId: event.rowId } : {}),
    depth: event?.depth ?? 0,
    trigger: parsed?.trigger.type ?? "row",
    ...(event?.actorId ? { triggeredBy: event.actorId } : {}),
    ...(parsed?.trigger.type === "row_deleted"
      ? { deleted: event?.auditId ? { auditId: event.auditId } : {} }
      : {}),
    ...(input.values ? { extra: input.values } : {}),
  };
  // A run that will only log why it stops takes no place.
  let startedAt: Date | undefined;
  if (parsed && context.depth < MAX_EVENT_DEPTH) {
    const place = await takePlace(deps, automation, input, context);
    if (!place) return;
    startedAt = place;
  }
  const watched =
    parsed?.trigger.type === "schedule" ? `automation:${automation.id}` : null;
  if (watched && deps.key) {
    const { pulse } = await import("./notify/pulse.js");
    await pulse(
      { db: deps.db, key: deps.key, log: deps.log },
      watched,
      "start",
    );
  }
  try {
    await runAutomation(deps, automation, {
      ...context,
      ...(startedAt ? { startedAt } : {}),
    });
    if (watched && deps.key) {
      const { pulse } = await import("./notify/pulse.js");
      await pulse(
        { db: deps.db, key: deps.key, log: deps.log },
        watched,
        "success",
      );
    }
  } catch (error) {
    if (watched && deps.key) {
      const { pulse } = await import("./notify/pulse.js");
      await pulse(
        { db: deps.db, key: deps.key, log: deps.log },
        watched,
        "fail",
      );
    }
    throw error;
  }
}

type QueuedRun = {
  automationId: string;
  event?: RowEvent;
  values?: Record<string, string>;
  /** When the run was first asked for: set once it has had to wait. */
  queuedAt?: string;
};

/**
 * A run's place in its automation's limit (ADR 0115), taken before any of
 * its actions: to wait is never to do anything twice. Answers when it
 * started, or null when it now waits in the queue or was dropped.
 */
async function takePlace(
  deps: AutomationDeps,
  automation: AutomationRow,
  input: QueuedRun,
  context: Parameters<typeof runAutomation>[2],
): Promise<Date | null> {
  const at = deps.clock?.();
  const now = at ?? new Date();
  const pace = paceIn((await readGateSettings(deps.db)).limits);
  const queuedAt = input.queuedAt ?? now.toISOString();
  const again = { ...input, queuedAt };
  if (input.queuedAt === undefined) {
    const given = await deps.db.transaction().execute(async (tx) => {
      const minute = await reserveMinute(tx, automation.id, pace, at);
      if (minute && !minute.due) {
        await addJob(tx, TASKS.automationRun, again, {
          runAt: minute.runAt,
          // Actions send mail and call URLs: a run is never repeated.
          maxAttempts: 1,
        });
      }
      return minute;
    });
    if (!given) {
      await dropRun(deps, automation, context, at);
      return null;
    }
    if (!given.due) {
      automationRunPaced("delayed");
      return null;
    }
  } else if (
    now.getTime() - new Date(input.queuedAt).getTime() >=
    pace.maxDelayMinutes * 60_000
  ) {
    await dropRun(deps, automation, context, at);
    return null;
  }
  const started = await startRun(deps.db, automation.id, pace, at);
  if (started) return started;
  // This minute went to runs that came late to theirs: the next one.
  await addJob(deps.db, TASKS.automationRun, again, {
    runAt: await nextMinute(deps.db, at),
    maxAttempts: 1,
  });
  automationRunPaced("delayed");
  return null;
}

/** Logs a run that waited too long, and tells its author, once a day at most. */
async function dropRun(
  deps: AutomationDeps,
  automation: AutomationRow,
  context: Parameters<typeof runAutomation>[2],
  at: Date | undefined,
): Promise<void> {
  automationRunPaced("dropped");
  await runAutomation(deps, automation, { ...context, dropped: true });
  if (!(await firstDropToTell(deps.db, automation.id, at))) return;
  deps.log(null, "automation runs dropped after waiting a day");
  if (!automation.createdBy) return;
  try {
    await notify(
      {
        db: deps.db,
        bus: deps.bus,
        smtp: deps.smtp,
        webOrigin: deps.webOrigin,
        log: deps.log,
        keys: deps.key,
      },
      [
        {
          userId: automation.createdBy,
          kind: "automation",
          actorId: null,
          tableId: automation.tableId,
          data: {
            automationId: automation.id,
            name: automation.name,
            code: "runs_dropped",
          },
        },
      ],
    );
  } catch (error) {
    deps.log(error, "dropped automation runs notice failed");
  }
}

/** The enabled automations of the event's table that it triggers. */
async function matchAutomations(
  deps: AutomationDeps,
  tx: AuditTx,
  event: RowEvent & { rowId: string },
): Promise<string[]> {
  const fired: string[] = [];
  const list = await deps.db
    .selectFrom("automations")
    .selectAll()
    .where("tableId", "=", event.tableId)
    .where("enabled", "=", true)
    .execute();
  const parsedList = list.map((automation) => parseStored(automation));
  const fields = await tableFields(
    deps.db,
    list.flatMap((automation, index) => {
      const parts = parsedList[index];
      return parts
        ? automationTables({ tableId: automation.tableId, ...parts })
        : [];
    }),
  );
  for (const [index, automation] of list.entries()) {
    // An automation never reacts to its own writes.
    if (event.source === `automation:${automation.id}`) continue;
    const parsed = parsedList[index];
    if (!parsed) continue;
    // Held by a field it names that went: nothing it reads now says what
    // it would have read, so its rows inside a filter stay as they were,
    // and the read that would refuse the field never stops the others.
    if (
      held(
        automationFieldsGone(
          { tableId: automation.tableId, ...parsed },
          fields,
        ),
      )
    ) {
      heldBack(deps, automation);
      continue;
    }
    const trigger = parsed.trigger;
    let fire = false;
    switch (trigger.type) {
      case "row_created":
        fire = event.event === "insert";
        break;
      case "row_updated":
        fire =
          event.event === "update" &&
          touchesWatched(trigger.columns, event.columns);
        break;
      case "form_submitted": {
        if (event.event !== "insert" || !event.source?.startsWith("form:"))
          break;
        if (!trigger.viewId) {
          fire = true;
          break;
        }
        const share = await deps.db
          .selectFrom("delegatedAccesses")
          .select("viewId")
          .where("kind", "=", "link")
          .where("id", "=", event.source.slice("form:".length))
          .executeTakeFirst();
        fire = share?.viewId === trigger.viewId;
        break;
      }
      case "enters_filter": {
        if (event.event === "delete") {
          await tx
            .deleteFrom("automationMatches")
            .where("automationId", "=", automation.id)
            .where("rowId", "=", event.rowId)
            .execute();
          break;
        }
        if (!["insert", "update", "status"].includes(event.event)) break;
        const inside = await rowMatches(
          deps,
          automation,
          trigger,
          parsed.actions,
          event.rowId,
        );
        if (!inside) {
          await tx
            .deleteFrom("automationMatches")
            .where("automationId", "=", automation.id)
            .where("rowId", "=", event.rowId)
            .execute();
          break;
        }
        const added = await tx
          .insertInto("automationMatches")
          .values({ automationId: automation.id, rowId: event.rowId })
          .onConflict((conflict) => conflict.doNothing())
          .returning("rowId")
          .execute();
        fire = added.length > 0;
        break;
      }
      case "row_deleted":
        fire = event.event === "delete";
        break;
      case "step_taken": {
        if (event.event !== "status" || !event.status) break;
        if (!trigger.transition) {
          fire = true;
          break;
        }
        const { from, to } = event.status;
        const circuit = await loadTableCircuit(deps.db, event.tableId);
        fire = circuit.transitions.some(
          (step) =>
            step.key === trigger.transition &&
            step.fromStateKey === from &&
            step.toStateKey === to,
        );
        break;
      }
      case "schedule":
      case "button":
      case "webhook":
        break;
    }
    if (fire) fired.push(automation.id);
  }
  return fired;
}

/**
 * Queues the runs of scheduled automations that are due. Each is claimed
 * by moving its next run, and its run is queued in the same transaction:
 * a process that stops after the claim leaves the run in the queue, which
 * runs it or says it stopped (ADR 0170), and the run beats as every
 * queued run does.
 */
export async function runDueSchedules(deps: AutomationDeps): Promise<number> {
  const due = await deps.db.transaction().execute(async (tx) => {
    const rows = await tx
      .selectFrom("automations")
      .selectAll()
      .where("enabled", "=", true)
      .where("nextRunAt", "is not", null)
      .where("nextRunAt", "<=", new Date())
      // Schedules of a table in the trash wait for it to come back.
      .where("tableId", "in", (eb) =>
        eb
          .selectFrom("dataTables as t")
          .innerJoin("bases as b", "b.id", "t.baseId")
          .select("t.id")
          .where(liveTable("t"))
          .where(liveBase("b")),
      )
      .limit(20)
      .forUpdate()
      .skipLocked()
      .execute();
    for (const row of rows) {
      const parsed = parseStored(row);
      await tx
        .updateTable("automations")
        .set({
          nextRunAt:
            parsed?.trigger.type === "schedule"
              ? nextScheduleRun(parsed.trigger, new Date())
              : null,
        })
        .where("id", "=", row.id)
        .execute();
      await addJob(
        tx,
        TASKS.automationRun,
        { automationId: row.id },
        // Actions send mail and call URLs: a run is never repeated.
        { maxAttempts: 1 },
      );
    }
    return rows;
  });
  return due.length;
}

/**
 * Runs the automations behind a button cell. The clicking user must be
 * able to write the table; each automation still acts as its creator.
 */
export async function pressButton(
  deps: AutomationDeps,
  input: { userId: string; table: TableRow; rowId: string; column: string },
): Promise<
  Array<{ status: "success" | "failed" | "skipped"; error?: string }>
> {
  const list = await deps.db
    .selectFrom("automations")
    .selectAll()
    .where("tableId", "=", input.table.id)
    .where("enabled", "=", true)
    .execute();
  const linked = list.filter((automation) => {
    const parsed = parseStored(automation);
    return (
      parsed?.trigger.type === "button" &&
      parsed.trigger.column === input.column
    );
  });
  if (linked.length === 0) {
    throw new AppError("invalid_automation");
  }
  const results = [];
  for (const automation of linked) {
    // One press per row every two seconds, so a double click runs once.
    const lock = await acquireLock(deps.db, {
      key: `button:${automation.id}:${input.rowId}`,
      owner: randomUUID(),
      ttlSeconds: 2,
    });
    if (!lock) {
      results.push({ status: "skipped" as const, error: "Rate limit" });
      continue;
    }
    results.push(
      await runAutomation(deps, automation, {
        rowId: input.rowId,
        depth: 0,
        trigger: "button",
        triggeredBy: input.userId,
      }),
    );
  }
  return results;
}

export async function purgeRuns(db: Database): Promise<void> {
  await db
    .deleteFrom("automationRuns")
    .where(
      "startedAt",
      "<",
      new Date(Date.now() - RUN_RETENTION_DAYS * 24 * 60 * 60 * 1000),
    )
    .execute();
}
