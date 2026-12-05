/**
 * The fields an automation names, by the table each belongs to: those its
 * trigger watches or filters on, those its conditions and loops read, those
 * its updates and new rows write, and those its texts put in (`{{name}}`).
 * Once one is deleted for good, every such place names `REMOVED_FIELD`, so
 * that a field made later under the old name never takes it up; a script,
 * whose code cannot be rewritten, keeps the name in `removed`. While a
 * place names a field its table no longer has (in the trash, deleted), the
 * automation does not run.
 */
import type {
  AutomationAction,
  AutomationStep,
  AutomationTrigger,
} from "./automation";
import { filterColumnNames, filterRenaming, type FilterGroup } from "./filter";
import { REMOVED_FIELD } from "./view-config";

/** What a purge rewrites and a run reads. */
export type AutomationParts = {
  tableId: string;
  trigger: AutomationTrigger;
  actions: readonly AutomationAction[];
};

/** A table's fields by name: those outside the trash, and those in it. */
export type TableFields = {
  live: ReadonlySet<string>;
  trashed: ReadonlySet<string>;
};

/** Where a key of a text is written: `{{name}}`, as `renderTemplate` reads it. */
const TEMPLATE_KEY = /\{\{\s*([A-Za-z0-9_]{1,63})\s*\}\}/g;

/** The tables whose fields an automation names: its own first. */
export function automationTables(parts: AutomationParts): string[] {
  const tables = new Set([parts.tableId]);
  const steps = (list: readonly AutomationStep[]) => {
    for (const step of list) {
      if (step.type === "create_record") tables.add(step.tableId);
    }
  };
  for (const action of parts.actions) {
    if (action.type === "branch") {
      steps([...action.then, ...(action.otherwise ?? [])]);
    } else if (action.type === "for_each") {
      tables.add(action.tableId);
      steps(action.actions);
    } else steps([action]);
  }
  return [...tables];
}

/** The texts a step fills with a row's values. */
function stepTexts(step: AutomationStep): string[] {
  switch (step.type) {
    case "update_record":
    case "create_record":
      return Object.values(step.values);
    case "send_email":
      return [step.to, step.subject, step.body];
    case "call_webhook":
      return step.body === undefined ? [] : [step.body];
    case "send_slack":
      return [step.message];
    case "send_teams":
      return [step.message, ...(step.title === undefined ? [] : [step.title])];
    case "notify":
      return [step.message];
    case "delete_record":
    case "run_script":
      return [];
  }
}

/** The keys a text puts in. */
function textKeys(text: string): string[] {
  return [...text.matchAll(TEMPLATE_KEY)].map((match) => match[1] ?? "");
}

/** Whether a script's code names `name` as a word of its own. */
function codeNames(code: string, name: string): boolean {
  // A field's name is letters, digits and underscores (`COLUMN_NAME`).
  return new RegExp(`(?<![A-Za-z0-9_$])${name}(?![A-Za-z0-9_$])`).test(code);
}

/** A text whose keys `name` name `REMOVED_FIELD` instead. */
function forgetInText(text: string, name: string): string {
  return text.replace(TEMPLATE_KEY, (match, key: string) =>
    key === name ? `{{${REMOVED_FIELD}}}` : match,
  );
}

/** Values to write whose field `name` is `REMOVED_FIELD`, and whose texts too. */
function forgetInValues(
  values: Readonly<Record<string, string>>,
  name: string | null,
  inTexts: string | null,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [field, text] of Object.entries(values)) {
    const key = field === name ? REMOVED_FIELD : field;
    const kept = inTexts === null ? text : forgetInText(text, inTexts);
    // Two fields deleted under one mark: the first keeps its place.
    if (!Object.hasOwn(next, key)) next[key] = kept;
  }
  return next;
}

/**
 * An automation once `name`, a field of `tableId`, is deleted for good,
 * or null when it names it nowhere. `tableId` may be the automation's own
 * table, one its loops go through, or one it makes rows in; a script names
 * the field when its code holds the name as a word, whichever table.
 */
export function forgetFieldInAutomation(
  parts: AutomationParts,
  tableId: string,
  name: string,
): { trigger: AutomationTrigger; actions: AutomationAction[] } | null {
  const own = parts.tableId === tableId;
  const filter = (group: FilterGroup, on: boolean) =>
    on ? filterRenaming(group, name, REMOVED_FIELD) : group;
  let trigger = parts.trigger;
  if (own && trigger.type === "row_updated" && trigger.columns) {
    trigger = {
      ...trigger,
      columns: [
        ...new Set(
          trigger.columns.map((field) =>
            field === name ? REMOVED_FIELD : field,
          ),
        ),
      ],
    };
  } else if (trigger.type === "enters_filter") {
    trigger = { ...trigger, filter: filter(trigger.filter, own) };
  } else if (own && trigger.type === "button" && trigger.column === name) {
    trigger = { ...trigger, column: REMOVED_FIELD };
  }
  /**
   * A step about the rows of `rowsOf`, its texts reading the values of
   * `reads` (a loop's step reads its row's and the trigger's).
   */
  const step = (
    item: AutomationStep,
    rowsOf: string,
    reads: boolean,
  ): AutomationStep => {
    const inTexts = reads ? name : null;
    const text = (value: string) =>
      inTexts === null ? value : forgetInText(value, inTexts);
    switch (item.type) {
      case "update_record":
        return {
          ...item,
          values: forgetInValues(
            item.values,
            rowsOf === tableId ? name : null,
            inTexts,
          ),
        };
      case "create_record":
        return {
          ...item,
          values: forgetInValues(
            item.values,
            item.tableId === tableId ? name : null,
            inTexts,
          ),
        };
      case "send_email":
        return {
          ...item,
          to: text(item.to),
          subject: text(item.subject),
          body: text(item.body),
        };
      case "call_webhook":
        return item.body === undefined
          ? item
          : { ...item, body: text(item.body) };
      case "send_slack":
        return { ...item, message: text(item.message) };
      case "send_teams":
        return {
          ...item,
          message: text(item.message),
          ...(item.title === undefined ? {} : { title: text(item.title) }),
        };
      case "notify":
        return { ...item, message: text(item.message) };
      case "run_script":
        return codeNames(item.code, name) && !item.removed?.includes(name)
          ? { ...item, removed: [...(item.removed ?? []), name] }
          : item;
      case "delete_record":
        return item;
    }
  };
  const steps = (
    list: readonly AutomationStep[],
    rowsOf: string,
    reads: boolean,
  ) => list.map((item) => step(item, rowsOf, reads));
  const actions = parts.actions.map((action): AutomationAction => {
    if (action.type === "branch") {
      return {
        ...branchSteps(action, (list) => steps(list, parts.tableId, own)),
        when: filter(action.when, own),
      };
    }
    if (action.type === "for_each") {
      const loops = action.tableId === tableId;
      return {
        ...action,
        ...(action.filter ? { filter: filter(action.filter, loops) } : {}),
        actions: steps(action.actions, action.tableId, own || loops),
      };
    }
    return step(action, parts.tableId, own);
  });
  const next = { trigger, actions };
  return JSON.stringify(next) ===
    JSON.stringify({ trigger: parts.trigger, actions: parts.actions })
    ? null
    : next;
}

/** Why an automation does not run, from the fields it names. */
export type FieldsGone = {
  /** A place names a field its table no longer has: in the trash, deleted. */
  fields: boolean;
  /** Fields deleted for good that a script may name, until it is saved. */
  script: string[];
};

/**
 * Whether an automation names a field its table no longer has, read
 * against `fields` (a table it does not know is left to the run, which
 * refuses it). A text's key is only a field when one of its tables has or
 * had it: `{{record_id}}` and a webhook's `{{body_…}}` are not.
 */
export function automationFieldsGone(
  parts: AutomationParts,
  fields: (tableId: string) => TableFields | undefined,
): FieldsGone {
  const script = new Set<string>();
  let gone = false;
  const lacks = (tableId: string, names: Iterable<string>) => {
    const table = fields(tableId);
    if (!table) return;
    for (const name of names) {
      if (!table.live.has(name)) gone = true;
    }
  };
  const filter = (tableId: string, group: FilterGroup | undefined) => {
    if (group) lacks(tableId, filterColumnNames(group));
  };
  /** A text's key that names a field its tables no longer have. */
  const keyGone = (key: string, tables: readonly string[]) => {
    if (key === REMOVED_FIELD) return true;
    const known = tables.flatMap((id) => fields(id) ?? []);
    return (
      known.some((table) => table.trashed.has(key)) &&
      !known.some((table) => table.live.has(key))
    );
  };
  const steps = (
    list: readonly AutomationStep[],
    rowsOf: string,
    tables: readonly string[],
  ) => {
    for (const step of list) {
      if (step.type === "update_record")
        lacks(rowsOf, Object.keys(step.values));
      if (step.type === "create_record") {
        lacks(step.tableId, Object.keys(step.values));
      }
      if (step.type === "run_script") {
        for (const name of step.removed ?? []) script.add(name);
      }
      if (
        stepTexts(step).some((text) =>
          textKeys(text).some((key) => keyGone(key, tables)),
        )
      ) {
        gone = true;
      }
    }
  };
  const own = parts.tableId;
  const { trigger } = parts;
  if (trigger.type === "row_updated") lacks(own, trigger.columns ?? []);
  if (trigger.type === "enters_filter") filter(own, trigger.filter);
  if (trigger.type === "button") lacks(own, [trigger.column]);
  for (const action of parts.actions) {
    if (action.type === "branch") {
      filter(own, action.when);
      steps([...action.then, ...(action.otherwise ?? [])], own, [own]);
    } else if (action.type === "for_each") {
      filter(action.tableId, action.filter);
      steps(action.actions, action.tableId, [action.tableId, own]);
    } else steps([action], own, [own]);
  }
  return { fields: gone, script: [...script] };
}

type Branch = Extract<AutomationAction, { type: "branch" }>;

/** A branch whose lists of steps, `then` and `otherwise`, are mapped. */
function branchSteps(
  action: Branch,
  map: (list: readonly AutomationStep[]) => AutomationStep[],
): Branch {
  return {
    ...action,
    then: map(action.then), // NOSONAR: a stored JSON key holding steps, never a function
    ...(action.otherwise ? { otherwise: map(action.otherwise) } : {}),
  };
}

/** An automation's actions as saved: whoever saves a script has read it. */
export function withoutScriptMarks(
  actions: readonly AutomationAction[],
): AutomationAction[] {
  const clean = (step: AutomationStep): AutomationStep => {
    if (step.type !== "run_script" || step.removed === undefined) return step;
    const { removed: _read, ...rest } = step;
    return rest;
  };
  return actions.map((action): AutomationAction => {
    if (action.type === "branch") {
      return branchSteps(action, (list) => list.map(clean));
    }
    if (action.type === "for_each") {
      return { ...action, actions: action.actions.map(clean) };
    }
    return clean(action);
  });
}
