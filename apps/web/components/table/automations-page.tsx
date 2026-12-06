import {
  MAX_AUTOMATION_ACTIONS,
  MAX_AUTOMATION_SECRETS,
  MAX_LOOP_ROWS,
  MAX_NESTED_ACTIONS,
  MAX_SCRIPT_LENGTH,
  REMOVED_FIELD,
  TEMPLATE_KEYS,
  WRITABLE_TYPES,
  filterGap,
  hasScript,
  type AutomationAction,
  type AutomationStep,
  type AutomationTrigger,
  type FilterGroup,
} from "@anygriddb/core";
import { sortRows } from "../../lib/sort-rows";
import { useColumnSort } from "../sort-header";
import {
  Button,
  Checkbox,
  cn,
  Input,
  Label,
  Loading,
  Select,
  SkeletonRows,
  Spinner,
  Textarea,
  Tooltip,
} from "@anygriddb/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Copy, Play, Plus, Trash2, X } from "lucide-react";
import {
  createContext,
  lazy,
  Suspense,
  use,
  useId,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { trpc, useTRPC, type RouterOutputs } from "../../lib/trpc";
import type { CatalogColumn } from "../../lib/types";
import { FilterBuilder } from "./filter-builder";
import { useTableFrame } from "./table-page";
import { useLingui } from "@lingui/react/macro";
import { Earlier } from "../history/earlier";
import { ConfirmDialog, Refusal, useRefusal } from "../shell/dialogs";
import { useLeaveGuard } from "../shell/leave-guard";
import { EmptyState } from "../shell/notebook-page";
import { SaveState } from "../shell/save-state";
import { useErrorText } from "../../lib/errors";
import { useWhen } from "../../lib/i18n";
import {
  automationProblems,
  partControl,
  problemKey,
  type AutomationPart,
  type SecretDraft,
} from "./automation-problems";
import { circuitWord } from "../record/circuit-labels";

// CodeMirror and the JavaScript grammar load with the first script.
const ScriptCodeEditor = lazy(() => import("./script-code-editor"));

type Automation = RouterOutputs["automations"]["list"]["automations"][number];
type TriggerType = AutomationTrigger["type"];
type ActionType = AutomationAction["type"];
type StepType = AutomationStep["type"];

const TRIGGERS: TriggerType[] = [
  "row_created",
  "row_updated",
  "row_deleted",
  "enters_filter",
  "step_taken",
  "form_submitted",
  "schedule",
  "button",
  "webhook",
];
/** What a branch or a loop holds: actions that hold no other. */
const STEPS: StepType[] = [
  "update_record",
  "delete_record",
  "create_record",
  "send_email",
  "call_webhook",
  "send_slack",
  "send_teams",
  "notify",
  "run_script",
];
const ACTIONS: ActionType[] = [...STEPS, "branch", "for_each"];
/** Actions about the trigger's row, which some triggers have not. */
const ROW_ACTIONS = new Set<ActionType>([
  "update_record",
  "delete_record",
  "branch",
]);
const ROWLESS = new Set<TriggerType>(["schedule", "webhook", "row_deleted"]);
/** Triggers a manager may run by hand: those that wait for no row. */
const RUN_BY_HAND = new Set<TriggerType>(["schedule", "webhook"]);
/** What a new script starts as: its row's id, handed to the actions after it. */
const FIRST_SCRIPT = `const row = input.record;
console.log("Run for", row ? row.id : "no row");
return { id: row ? row.id : "" };
`;
const EMPTY_FILTER: FilterGroup = { conjunction: "and", conditions: [] };

/** The parts still missing, by `problemKey`, once a save was refused here. */
const Problems = createContext<ReadonlySet<string>>(new Set());

/**
 * What a control of part `part` at `at` carries: its id, and, while the
 * part is missing, that it is invalid and why.
 */
function usePart(at: string, part: AutomationPart) {
  const missing = use(Problems).has(problemKey(at, part));
  const id = partControl(at, part);
  return {
    id,
    missing,
    props: missing
      ? {
          id,
          "aria-invalid": true as const,
          "aria-describedby": `${id}-problem`,
        }
      : { id },
  };
}

/** What a part still needs, under its control. */
function PartMissing(props: {
  at: string;
  part: Exclude<AutomationPart, "condition">;
}) {
  const { t } = useLingui();
  const { id, missing } = usePart(props.at, props.part);
  if (!missing) return null;
  const text: Record<Exclude<AutomationPart, "condition">, string> = {
    name: t`Give the automation a name.`,
    values: t`Choose a field to fill.`,
    to: t`Give at least one recipient.`,
    subject: t`Give a subject.`,
    url: t`Give an address that starts with https://.`,
    message: t`Write the message.`,
    users: t`Choose at least one person to notify.`,
    code: t`Scripts are turned off on this instance: choose another action.`,
    secretName: t`A secret's name starts with a letter, holds only letters, digits and _, and is given once.`,
    secretHost: t`Give the host alone, such as api.example.com.`,
    secretValue: t`Give the secret's value.`,
  };
  return (
    <p id={`${id}-problem`} className="text-xs text-danger">
      {text[props.part]}
    </p>
  );
}

/**
 * A filter of the automation, which takes the keyboard and says what it
 * misses once a save was refused: a group without a condition (`empty`
 * says what to do instead), or the first condition without its value.
 */
function FilterPart(props: {
  at: string;
  label: string;
  group: FilterGroup | undefined;
  columns: readonly CatalogColumn[];
  empty: string;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const { id, missing } = usePart(props.at, "condition");
  const gap = missing && props.group ? filterGap(props.group) : null;
  const field =
    gap?.kind === "blank"
      ? (props.columns.find((column) => column.name === gap.column)?.label ??
        gap.column)
      : "";
  return (
    <div
      id={id}
      role="group"
      aria-label={props.label}
      tabIndex={-1}
      className="flex flex-col gap-1 rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
      {...(gap ? { "aria-describedby": `${id}-problem` } : {})}
    >
      {props.children}
      {gap ? (
        <p id={`${id}-problem`} className="text-xs text-danger">
          {gap.kind === "empty"
            ? props.empty
            : t`The condition on ${{ field }} has no value yet: give it one, or remove it.`}
        </p>
      ) : null}
    </div>
  );
}

/** Whether this instance runs scripts (ADR 0099); unknown is taken as yes. */
function useScriptsOn(): boolean {
  const api = useTRPC();
  const instance = useQuery(api.auth.instance.queryOptions());
  return instance.data ? instance.data.automationScripts : true;
}

function useLabels() {
  const { t } = useLingui();
  const trigger = (type: TriggerType) =>
    ({
      row_created: t`A row is created`,
      row_updated: t`A row is updated`,
      enters_filter: t`A row meets a condition`,
      step_taken: t`A row takes a step of its circuit`,
      form_submitted: t`A form is submitted`,
      schedule: t`On a schedule`,
      button: t`A button is clicked`,
      row_deleted: t`A row is deleted`,
      webhook: t`A call to its address (incoming webhook)`,
    })[type];
  const action = (type: ActionType) =>
    ({
      update_record: t`Update the row`,
      delete_record: t`Delete row`,
      create_record: t`Create a row`,
      send_email: t`Send an email`,
      call_webhook: t`Call a URL`,
      send_slack: t`Send to Slack`,
      send_teams: t`Send to Teams`,
      notify: t`Notify collaborators`,
      run_script: t`Run a script`,
      branch: t`If… then… otherwise…`,
      for_each: t`For each row of…`,
    })[type];
  /** What started a run: its trigger, or the person who ran it by hand. */
  const started = (by: string) => {
    if (by === "manual") return t`Run by hand`;
    const known = TRIGGERS.find((type) => type === by);
    return known ? trigger(known) : by;
  };
  return { trigger, action, started };
}

function writable(columns: readonly CatalogColumn[]) {
  return columns.filter((column) =>
    (WRITABLE_TYPES as readonly string[]).includes(column.fieldType),
  );
}

function defaultTrigger(
  type: TriggerType,
  columns: readonly CatalogColumn[],
): AutomationTrigger {
  switch (type) {
    case "row_created":
      return { type };
    case "row_updated":
      return { type, columns: [] };
    case "enters_filter":
      return { type, filter: { conjunction: "and", conditions: [] } };
    case "form_submitted":
      return { type };
    case "schedule":
      return {
        type,
        every: "day",
        at: "09:00",
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      };
    case "button":
      return {
        type,
        column:
          columns.find((column) => column.fieldType === "button")?.name ?? "",
      };
    case "row_deleted":
    case "webhook":
    case "step_taken":
      return { type };
  }
}

function defaultAction(type: ActionType, tableId: string): AutomationAction {
  switch (type) {
    case "branch":
      return {
        type,
        when: EMPTY_FILTER,
        then: [defaultStep("update_record", tableId)], // NOSONAR: a stored JSON key holding steps, never a function
        otherwise: [],
      };
    case "for_each":
      return {
        type,
        tableId,
        limit: MAX_LOOP_ROWS,
        actions: [defaultStep("update_record", tableId)],
      };
    default:
      return defaultStep(type, tableId);
  }
}

function defaultStep(type: StepType, tableId: string): AutomationStep {
  switch (type) {
    case "delete_record":
      return { type };
    case "update_record":
      return { type, values: {} };
    case "create_record":
      return { type, tableId, values: {} };
    case "send_email":
      return { type, to: "", subject: "", body: "" };
    case "call_webhook":
      return { type, url: "https://" };
    case "send_slack":
    case "send_teams":
      return { type, url: "https://", message: "" };
    case "notify":
      return { type, users: [], message: "" };
    case "run_script":
      return { type, code: FIRST_SCRIPT };
  }
}

/** Column → template rows, used by the update and create actions. */
function ValuesEditor(props: {
  /** The action's place, when it must fill a field (an update). */
  at?: string;
  columns: readonly CatalogColumn[];
  values: Record<string, string>;
  onChange: (values: Record<string, string>) => void;
}) {
  const { t } = useLingui();
  const field = usePart(props.at ?? "", "values");
  const unused = props.columns.filter(
    (column) => !(column.name in props.values),
  );
  return (
    <div className="flex flex-col gap-1">
      {Object.entries(props.values).map(([name, template]) => (
        <div key={name} className="flex items-center gap-1">
          <span className="w-36 shrink-0 truncate text-xs">
            {props.columns.find((column) => column.name === name)?.label ??
              (name === REMOVED_FIELD ? t`Deleted field` : name)}
          </span>
          <Input
            aria-label={t`Value`}
            className="h-8 text-xs"
            value={template}
            onChange={(event) =>
              props.onChange({ ...props.values, [name]: event.target.value })
            }
          />
          <Button
            size="icon"
            variant="ghost"
            aria-label={t`Remove`}
            onClick={() => {
              const next = { ...props.values };
              Reflect.deleteProperty(next, name);
              props.onChange(next);
            }}
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </Button>
        </div>
      ))}
      {unused.length > 0 ? (
        <Select
          aria-label={t`Field to fill`}
          {...(props.at ? field.props : {})}
          className="h-8 w-56 text-xs"
          value=""
          onChange={(event) => {
            if (event.target.value)
              props.onChange({ ...props.values, [event.target.value]: "" });
          }}
        >
          <option value="">{t`+ Field to fill`}</option>
          {unused.map((column) => (
            <option key={column.name} value={column.name}>
              {column.label}
            </option>
          ))}
        </Select>
      ) : null}
      {props.at ? <PartMissing at={props.at} part="values" /> : null}
    </div>
  );
}

/**
 * The picker of one action: while it holds a script the instance will not
 * run, it is what must change, and takes the keyboard for it.
 */
function ActionPicker<Type extends ActionType>(props: {
  at: string;
  types: readonly Type[];
  value: ActionType;
  className: string;
  onChange: (type: Type) => void;
}) {
  const { t } = useLingui();
  const labels = useLabels();
  const script = usePart(props.at, "code");
  return (
    <Select
      aria-label={t`Action`}
      {...script.props}
      className={props.className}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value as Type)}
    >
      {props.types.map((type) => (
        <option key={type} value={type}>
          {labels.action(type)}
        </option>
      ))}
    </Select>
  );
}

/** A list of actions inside a branch or a loop, about `columns`' rows. */
function StepsEditor(props: {
  /** Where the list is: its action's place and its name (`then`, `each`…). */
  at: string;
  steps: AutomationStep[];
  columns: readonly CatalogColumn[];
  tableId: string;
  onChange: (steps: AutomationStep[]) => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-2 border-l-2 border-border pl-3">
      {props.steps.map((step, index) => {
        const at = `${props.at}${String(index)}`;
        return (
          <div key={index} className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <ActionPicker
                at={at}
                types={STEPS}
                value={step.type}
                className="h-8 w-56 text-xs"
                onChange={(type) =>
                  props.onChange(
                    props.steps.map((item, place) =>
                      place === index ? defaultStep(type, props.tableId) : item,
                    ),
                  )
                }
              />
              <Button
                size="icon"
                variant="ghost"
                aria-label={t`Remove action`}
                onClick={() =>
                  props.onChange(
                    props.steps.filter((_, place) => place !== index),
                  )
                }
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </Button>
            </div>
            <PartMissing at={at} part="code" />
            <ActionEditor
              at={at}
              action={step}
              columns={props.columns}
              onChange={(next) =>
                props.onChange(
                  props.steps.map((item, place) =>
                    place === index ? (next as AutomationStep) : item,
                  ),
                )
              }
            />
          </div>
        );
      })}
      {props.steps.length < MAX_NESTED_ACTIONS ? (
        <Button
          size="xs"
          variant="ghost"
          className="self-start"
          onClick={() =>
            props.onChange([
              ...props.steps,
              defaultStep("update_record", props.tableId),
            ])
          }
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          {t`Add an action`}
        </Button>
      ) : null}
    </div>
  );
}

function ActionEditor(props: {
  /** The action's place, as its problems name it (`a0`, `a1.then0`…). */
  at: string;
  action: AutomationAction;
  /** The fields of the rows the action is about: a loop's, or the table's. */
  columns?: readonly CatalogColumn[];
  onChange: (action: AutomationAction) => void;
}) {
  const { t } = useLingui();
  const table = useTableFrame();
  const { action, at } = props;
  const columns = props.columns ?? table.columns;
  const to = usePart(at, "to");
  const subject = usePart(at, "subject");
  const url = usePart(at, "url");
  const message = usePart(at, "message");
  const users = usePart(at, "users");
  switch (action.type) {
    case "update_record":
      return (
        <ValuesEditor
          at={at}
          columns={writable(columns)}
          values={action.values}
          onChange={(values) => props.onChange({ ...action, values })}
        />
      );
    case "delete_record":
      return (
        <p className="text-xs text-muted-foreground">
          {t`The row can still be restored from the deleted rows; the history keeps the automation's name.`}
        </p>
      );
    case "branch":
      return (
        <div className="flex flex-col gap-2">
          <span className="text-xs text-muted-foreground">{t`If the row matches:`}</span>
          <FilterPart
            at={at}
            label={t`If the row matches`}
            group={action.when}
            columns={table.columns}
            empty={t`Add a condition, or remove this action.`}
          >
            <FilterBuilder
              group={action.when}
              columns={table.columns}
              people={table.people}
              onChange={(when: FilterGroup) =>
                props.onChange({ ...action, when })
              }
            />
          </FilterPart>
          <span className="text-xs text-muted-foreground">{t`Then:`}</span>
          <StepsEditor
            at={`${at}.then`}
            steps={action.then}
            columns={table.columns}
            tableId={table.table.id}
            onChange={(then) => props.onChange({ ...action, then })} // NOSONAR: a stored JSON key holding steps, never a function
          />
          <span className="text-xs text-muted-foreground">{t`Otherwise:`}</span>
          <StepsEditor
            at={`${at}.otherwise`}
            steps={action.otherwise ?? []}
            columns={table.columns}
            tableId={table.table.id}
            onChange={(otherwise) => props.onChange({ ...action, otherwise })}
          />
        </div>
      );
    case "for_each": {
      const target = table.tables.find((item) => item.id === action.tableId);
      return (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Select
              aria-label={t`Table to go through`}
              className="h-8 w-56 text-xs"
              value={action.tableId}
              onChange={(event) =>
                props.onChange({
                  type: "for_each",
                  tableId: event.target.value,
                  limit: action.limit,
                  actions: [defaultStep("update_record", event.target.value)],
                })
              }
            >
              {table.tables.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
            <label className="flex items-center gap-1">
              {t`at most`}
              <Input
                type="number"
                aria-label={t`Number of rows at most`}
                className="h-8 w-20 text-xs"
                min={1}
                max={MAX_LOOP_ROWS}
                value={action.limit}
                onChange={(event) =>
                  props.onChange({
                    ...action,
                    limit: Math.min(
                      MAX_LOOP_ROWS,
                      Math.max(1, Number(event.target.value) || 1),
                    ),
                  })
                }
              />
              {t`rows`}
            </label>
          </div>
          <span className="text-xs text-muted-foreground">{t`That match (optional):`}</span>
          <FilterPart
            at={at}
            label={t`That match`}
            group={action.filter}
            columns={target?.columns ?? []}
            empty={t`Add a condition.`}
          >
            <FilterBuilder
              group={action.filter ?? EMPTY_FILTER}
              columns={target?.columns ?? []}
              people={table.people}
              onChange={(filter: FilterGroup) =>
                props.onChange({
                  ...action,
                  filter: filter.conditions.length > 0 ? filter : undefined,
                })
              }
            />
          </FilterPart>
          <span className="text-xs text-muted-foreground">{t`For each one:`}</span>
          <StepsEditor
            at={`${at}.each`}
            steps={action.actions}
            columns={target?.columns ?? []}
            tableId={action.tableId}
            onChange={(actions) => props.onChange({ ...action, actions })}
          />
        </div>
      );
    }
    case "create_record": {
      const target = table.tables.find((item) => item.id === action.tableId);
      return (
        <div className="flex flex-col gap-2">
          <Select
            aria-label={t`Table`}
            className="h-8 w-56 text-xs"
            value={action.tableId}
            onChange={(event) =>
              props.onChange({
                ...action,
                tableId: event.target.value,
                values: {},
              })
            }
          >
            {table.tables.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </Select>
          <ValuesEditor
            columns={writable(target?.columns ?? [])}
            values={action.values}
            onChange={(values) => props.onChange({ ...action, values })}
          />
        </div>
      );
    }
    case "send_email":
      return (
        <div className="flex flex-col gap-1">
          <Input
            aria-label={t`Recipients`}
            {...to.props}
            placeholder={t`Recipients, separated by commas`}
            className="h-8 text-xs"
            value={action.to}
            onChange={(event) =>
              props.onChange({ ...action, to: event.target.value })
            }
          />
          <PartMissing at={at} part="to" />
          <Input
            aria-label={t`Subject`}
            {...subject.props}
            placeholder={t`Subject`}
            className="h-8 text-xs"
            value={action.subject}
            onChange={(event) =>
              props.onChange({ ...action, subject: event.target.value })
            }
          />
          <PartMissing at={at} part="subject" />
          <Textarea
            aria-label={t`Message`}
            className="min-h-20 text-xs"
            value={action.body}
            onChange={(event) =>
              props.onChange({ ...action, body: event.target.value })
            }
          />
        </div>
      );
    case "call_webhook":
      return (
        <div className="flex flex-col gap-1">
          <Input
            aria-label={t`URL`}
            {...url.props}
            className="h-8 text-xs"
            value={action.url}
            onChange={(event) =>
              props.onChange({ ...action, url: event.target.value })
            }
          />
          <PartMissing at={at} part="url" />
          <Textarea
            aria-label={t`Request body`}
            placeholder={t`Empty: the row as JSON`}
            className="min-h-16 font-mono text-xs"
            value={action.body ?? ""}
            onChange={(event) =>
              props.onChange({
                ...action,
                body: event.target.value || undefined,
              })
            }
          />
        </div>
      );
    case "send_slack":
    case "send_teams":
      return (
        <div className="flex flex-col gap-1">
          <Input
            aria-label={t`Webhook address`}
            {...url.props}
            className="h-8 text-xs"
            placeholder={
              action.type === "send_slack"
                ? "https://hooks.slack.com/services/…"
                : "https://…"
            }
            value={action.url}
            onChange={(event) =>
              props.onChange({ ...action, url: event.target.value })
            }
          />
          <PartMissing at={at} part="url" />
          {action.type === "send_teams" ? (
            <Input
              aria-label={t`Title`}
              className="h-8 text-xs"
              placeholder={t`Title (optional)`}
              value={action.title ?? ""}
              onChange={(event) =>
                props.onChange({
                  ...action,
                  title: event.target.value || undefined,
                })
              }
            />
          ) : null}
          <Textarea
            aria-label={t`Message`}
            {...message.props}
            className="min-h-16 text-xs"
            value={action.message}
            onChange={(event) =>
              props.onChange({ ...action, message: event.target.value })
            }
          />
          <PartMissing at={at} part="message" />
          <p className="text-xs text-muted-foreground">
            {action.type === "send_slack"
              ? t`The address of an incoming webhook made in your Slack workspace.`
              : t`The address of a Teams workflow that posts to a channel when it receives a webhook request.`}
          </p>
        </div>
      );
    case "notify":
      return (
        <div className="flex flex-col gap-1">
          <fieldset
            className="flex flex-wrap gap-3 text-xs"
            {...(users.missing
              ? { "aria-describedby": `${users.id}-problem` }
              : {})}
          >
            <legend className="mb-1 text-xs text-muted-foreground">
              {t`People to notify`}
            </legend>
            {[...table.people.values()].map((person, index) => (
              <label key={person.id} className="flex items-center gap-1">
                <Checkbox
                  {...(index === 0 ? { id: users.id } : {})}
                  checked={action.users.includes(person.id)}
                  onChange={(event) =>
                    props.onChange({
                      ...action,
                      users: event.target.checked
                        ? [...action.users, person.id]
                        : action.users.filter((id) => id !== person.id),
                    })
                  }
                />
                {person.displayName}
              </label>
            ))}
          </fieldset>
          <PartMissing at={at} part="users" />
          <Input
            aria-label={t`Message`}
            {...message.props}
            placeholder={t`Message`}
            className="h-8 text-xs"
            maxLength={300}
            value={action.message}
            onChange={(event) =>
              props.onChange({ ...action, message: event.target.value })
            }
          />
          <PartMissing at={at} part="message" />
        </div>
      );
    case "run_script":
      return (
        <ScriptEditor
          code={action.code}
          onChange={(code) => props.onChange({ ...action, code })}
        />
      );
  }
}

/** A script's source, and what it may use: said once, under the text. */
function ScriptEditor(props: {
  code: string;
  onChange: (code: string) => void;
}) {
  const { t } = useLingui();
  const helpId = useId();
  const off = !useScriptsOn();
  return (
    <div className="flex flex-col gap-1">
      {off ? (
        <p role="note" className="text-xs text-warning">
          {t`Scripts are turned off on this instance: an administrator turns them on in Administration, under Security.`}
        </p>
      ) : null}
      {/* The editor comes with the first script opened; until then the
          text is there to read. */}
      <Suspense
        fallback={
          <pre className="min-h-48 overflow-auto rounded-md border border-border p-2 font-mono text-xs">
            {props.code}
          </pre>
        }
      >
        <ScriptCodeEditor
          label={t`Script`}
          describedBy={helpId}
          maxLength={MAX_SCRIPT_LENGTH}
          value={props.code}
          onChange={props.onChange}
        />
      </Suspense>
      <div
        id={helpId}
        className="flex flex-col gap-1 text-xs text-muted-foreground"
      >
        <p>
          {t`JavaScript, run apart from the instance, with your access to this base and nothing else: it opens no file and no connection of its own.`}
        </p>
        <ul className="list-disc pl-4">
          {(
            [
              [
                "input.record",
                t`The row the run is about, with its id and its fields; none when the trigger has no row.`,
              ],
              ["input.values", t`The values texts can use, by key.`],
              [
                "await records.list(table, { filter, sort, limit })",
                t`The rows of a table of this base, named as it is here: 100 at a time, 1,000 at most.`,
              ],
              [
                "records.get(table, id) · records.create(table, fields) · records.update(table, id, fields) · records.delete(table, id)",
                t`One row read, created, changed, or deleted.`,
              ],
              [
                "await fetch(url, { method, headers, body })",
                t`A call to a public HTTPS address, made by the instance: 10 calls a script, 1 MiB an answer. It answers status, ok, headers.get(name), text(), and json().`,
              ],
              ["console.log(…)", t`Writes a line to the run's log.`],
              [
                "return { total: 3 }",
                t`Gives ${"{{script_total}}"} to the actions after this one.`,
              ],
            ] as const
          ).map(([code, says]) => (
            <li key={code}>
              <code>{code}</code>: {says}
            </li>
          ))}
        </ul>
        <p>
          {t`A script is stopped after 10 seconds, at 64 MiB of memory, or after 100 reads and writes; the scripts of one run share a minute.`}
        </p>
      </div>
    </div>
  );
}

/** One secret: its name, the host it goes to, its value. */
function SecretRow(props: {
  at: string;
  secret: SecretDraft;
  onChange: (patch: Partial<SecretDraft>) => void;
  onRemove: () => void;
}) {
  const { t } = useLingui();
  const { at, secret } = props;
  const name = usePart(at, "secretName");
  const host = usePart(at, "secretHost");
  const value = usePart(at, "secretValue");
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1">
        <Input
          aria-label={t`Secret name`}
          {...name.props}
          placeholder="API_TOKEN"
          className="h-8 w-40 font-mono text-xs"
          maxLength={40}
          value={secret.name}
          onChange={(event) => props.onChange({ name: event.target.value })}
        />
        <Input
          aria-label={t`Host the secret is sent to`}
          {...host.props}
          placeholder="api.example.com"
          className="h-8 w-56 text-xs"
          maxLength={253}
          value={secret.host}
          onChange={(event) => props.onChange({ host: event.target.value })}
        />
        <Input
          type="password"
          autoComplete="new-password"
          aria-label={t`Secret value`}
          {...value.props}
          placeholder={secret.kept ? t`Kept: type to replace it` : t`Value`}
          className="h-8 w-56 text-xs"
          maxLength={4000}
          value={secret.value}
          onChange={(event) => props.onChange({ value: event.target.value })}
        />
        <Button
          size="icon"
          variant="ghost"
          aria-label={t`Remove secret`}
          onClick={props.onRemove}
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </Button>
      </div>
      <PartMissing at={at} part="secretName" />
      <PartMissing at={at} part="secretHost" />
      <PartMissing at={at} part="secretValue" />
    </div>
  );
}

/** The secrets an automation keeps for its scripts' calls. */
function SecretsEditor(props: {
  secrets: SecretDraft[];
  onChange: (secrets: SecretDraft[]) => void;
}) {
  const { t } = useLingui();
  const helpId = useId();
  const set = (index: number, patch: Partial<SecretDraft>) =>
    props.onChange(
      props.secrets.map((secret, at) =>
        at === index ? { ...secret, ...patch } : secret,
      ),
    );
  return (
    <section
      aria-describedby={helpId}
      className="flex flex-col gap-2 rounded-sm border border-border p-3"
    >
      <span className="text-xs font-medium text-muted-foreground">
        {t`Secrets for scripts`}
      </span>
      <p id={helpId} className="text-xs text-muted-foreground">
        {t`A secret is kept sealed and never shown again. A script writes ${"{{secret.NAME}}"} in a call's address, headers, or body: the instance puts the secret there, and only in a call to its own host.`}
      </p>
      {props.secrets.map((secret, index) => (
        <SecretRow
          key={index}
          at={`s${String(index)}`}
          secret={secret}
          onChange={(patch) => set(index, patch)}
          onRemove={() =>
            props.onChange(props.secrets.filter((_, at) => at !== index))
          }
        />
      ))}
      {props.secrets.length < MAX_AUTOMATION_SECRETS ? (
        <Button
          size="xs"
          variant="ghost"
          className="self-start"
          onClick={() =>
            props.onChange([
              ...props.secrets,
              { name: "", host: "", value: "", kept: false },
            ])
          }
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          {t`Add a secret`}
        </Button>
      ) : null}
    </section>
  );
}

function TriggerEditor(props: {
  trigger: AutomationTrigger;
  onChange: (trigger: AutomationTrigger) => void;
}) {
  const { t, i18n } = useLingui();
  const api = useTRPC();
  const table = useTableFrame();
  const views = useQuery(
    api.catalog.views.queryOptions({ tableId: table.table.id }),
  );
  const circuit = useQuery({
    ...api.catalog.getCircuit.queryOptions({ tableId: table.table.id }),
    enabled: props.trigger.type === "step_taken",
  });
  const { trigger } = props;
  const days = [
    t`Sunday`,
    t`Monday`,
    t`Tuesday`,
    t`Wednesday`,
    t`Thursday`,
    t`Friday`,
    t`Saturday`,
  ];
  switch (trigger.type) {
    case "row_created":
      return null;
    case "row_deleted":
      return (
        <p className="text-xs text-muted-foreground">
          {t`Texts read the row's id and, for an AnyGridDB table, its values from before the deletion.`}
        </p>
      );
    case "webhook":
      return (
        <p className="text-xs text-muted-foreground">
          {t`A secret address is created when you save. A JSON POST (64 KiB at most) triggers it; each field of the body becomes a variable, listed below.`}
        </p>
      );
    case "row_updated":
      return (
        <fieldset className="flex flex-wrap gap-3 text-xs">
          <legend className="mb-1 text-xs text-muted-foreground">
            {t`Watched fields (none: all)`}
          </legend>
          {table.columns.map((column) => (
            <label key={column.name} className="flex items-center gap-1">
              <Checkbox
                checked={trigger.columns?.includes(column.name) ?? false}
                onChange={(event) =>
                  props.onChange({
                    ...trigger,
                    columns: event.target.checked
                      ? [...(trigger.columns ?? []), column.name]
                      : (trigger.columns ?? []).filter(
                          (name) => name !== column.name,
                        ),
                  })
                }
              />
              {column.label}
            </label>
          ))}
          {(trigger.columns ?? [])
            .filter((name) => !table.columns.some((c) => c.name === name))
            .map((name) => (
              <label key={name} className="flex items-center gap-1 text-danger">
                <Checkbox
                  checked
                  onChange={() =>
                    props.onChange({
                      ...trigger,
                      columns: (trigger.columns ?? []).filter(
                        (kept) => kept !== name,
                      ),
                    })
                  }
                />
                {name === REMOVED_FIELD ? t`Deleted field` : name}
              </label>
            ))}
        </fieldset>
      );
    case "enters_filter":
      return (
        <FilterPart
          at="t"
          label={t`The condition a row meets`}
          group={trigger.filter}
          columns={table.columns}
          empty={t`Add a condition, or choose another trigger.`}
        >
          <FilterBuilder
            group={trigger.filter}
            columns={table.columns}
            people={table.people}
            onChange={(filter: FilterGroup) =>
              props.onChange({ ...trigger, filter })
            }
          />
        </FilterPart>
      );
    case "step_taken":
      return (
        <Select
          aria-label={t`Step`}
          className="h-8 w-64 text-xs"
          value={trigger.transition ?? ""}
          onChange={(event) =>
            props.onChange({
              ...trigger,
              transition: event.target.value || undefined,
            })
          }
        >
          <option value="">{t`Any step`}</option>
          {[
            ...new Map(
              (circuit.data?.transitions ?? []).map((step) => [step.key, step]),
            ).values(),
          ].map((step) => (
            <option key={step.key} value={step.key}>
              {circuitWord(i18n, "transition", step)}
            </option>
          ))}
        </Select>
      );
    case "form_submitted":
      return (
        <Select
          aria-label={t`Form`}
          className="h-8 w-64 text-xs"
          value={trigger.viewId ?? ""}
          onChange={(event) =>
            props.onChange({
              ...trigger,
              viewId: event.target.value || undefined,
            })
          }
        >
          <option value="">{t`Any form of the table`}</option>
          {(views.data?.views ?? [])
            .filter((view) => view.viewType === "form")
            .map((view) => (
              <option key={view.id} value={view.id}>
                {view.name}
              </option>
            ))}
        </Select>
      );
    case "schedule":
      return (
        <div className="flex flex-wrap items-end gap-2 text-xs">
          <Select
            aria-label={t`Frequency`}
            className="h-8 w-36 text-xs"
            value={trigger.every}
            onChange={(event) => {
              const every = event.target.value as "hour" | "day" | "week";
              props.onChange({
                ...trigger,
                every,
                weekday: every === "week" ? (trigger.weekday ?? 1) : undefined,
              });
            }}
          >
            <option value="hour">{t`Every hour`}</option>
            <option value="day">{t`Every day`}</option>
            <option value="week">{t`Every week`}</option>
          </Select>
          {trigger.every === "week" ? (
            <Select
              aria-label={t`Day`}
              className="h-8 w-32 text-xs"
              value={String(trigger.weekday ?? 1)}
              onChange={(event) =>
                props.onChange({
                  ...trigger,
                  weekday: Number(event.target.value),
                })
              }
            >
              {days.map((day, index) => (
                <option key={day} value={index}>
                  {day}
                </option>
              ))}
            </Select>
          ) : null}
          <Input
            aria-label={t`Time`}
            type="time"
            className="h-8 w-28 text-xs"
            value={trigger.at}
            onChange={(event) =>
              props.onChange({ ...trigger, at: event.target.value })
            }
          />
          <span className="text-muted-foreground">{trigger.timeZone}</span>
        </div>
      );
    case "button":
      return (
        <Select
          aria-label={t`Button`}
          className="h-8 w-56 text-xs"
          value={trigger.column}
          onChange={(event) =>
            props.onChange({ ...trigger, column: event.target.value })
          }
        >
          {table.columns.some(
            (column) => column.name === trigger.column,
          ) ? null : (
            <option value={trigger.column}>
              {trigger.column === REMOVED_FIELD
                ? t`Deleted field`
                : trigger.column}
            </option>
          )}
          {table.columns
            .filter((column) => column.fieldType === "button")
            .map((column) => (
              <option key={column.name} value={column.name}>
                {column.label}
              </option>
            ))}
        </Select>
      );
  }
}

/** Why an automation does not run while a field it names is gone. */
function FieldsGoneNotice(props: { automation: Automation }) {
  const { t } = useLingui();
  const { fieldsGone, scriptFields } = props.automation;
  if (fieldsGone) {
    return (
      <p className="text-xs text-danger">
        {t`A field it names was deleted or is in the trash: it does not run until it is set again.`}
      </p>
    );
  }
  if (scriptFields.length === 0) return null;
  return (
    <p className="text-xs text-danger">
      {t`Its script may read a field that was deleted (${{ fields: scriptFields.join(", ") }}): it does not run until it is read and saved again.`}
    </p>
  );
}

function AutomationEditor(props: {
  initial: Automation | null;
  /** Once it is saved: what it is now called by. */
  onSaved: (automationId: string) => Promise<void>;
  /** Once an earlier version of it was put back. */
  onReverted: () => void;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const refusal = useRefusal();
  const table = useTableFrame();
  const labels = useLabels();
  const [name, setName] = useState(props.initial?.name ?? "");
  const [trigger, setTrigger] = useState<AutomationTrigger>(
    props.initial?.trigger ?? { type: "row_created" },
  );
  const [actions, setActions] = useState<AutomationAction[]>(
    props.initial?.actions ?? [defaultAction("update_record", table.table.id)],
  );
  // The secrets it keeps for its scripts: their values are never read
  // back, so a kept one shows empty and stays unless it is typed again.
  const [secrets, setSecrets] = useState<SecretDraft[]>(() =>
    (props.initial?.secrets ?? []).map((secret) => ({
      name: secret.name,
      host: secret.host,
      value: "",
      kept: true,
    })),
  );
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  /** A webhook's new address: shown once, here, with what it was saved as. */
  const [address, setAddress] = useState<{
    url: string;
    automationId: string;
  } | null>(null);
  // What the page holds that was not saved: leaving it asks first.
  const draft = JSON.stringify({ name, trigger, actions, secrets });
  const [kept, setKept] = useState(draft);
  const leave = useLeaveGuard(draft !== kept);
  const hasButton = table.columns.some(
    (column) => column.fieldType === "button",
  );
  const rowless = ROWLESS.has(trigger.type);
  const scripts = useScriptsOn();
  // Once a save was refused here, each part still missing says so.
  const [tried, setTried] = useState(false);
  const found = automationProblems(
    { name, trigger, actions, secrets },
    scripts,
  );
  const problems = new Set(
    tried ? found.map((problem) => problemKey(problem.at, problem.part)) : [],
  );

  function trySave() {
    // What the server would refuse without saying which part: said here,
    // under that part, which takes the keyboard.
    const first = found[0];
    if (first) {
      setTried(true);
      document.getElementById(partControl(first.at, first.part))?.focus();
      return;
    }
    void save();
  }

  async function save() {
    refusal.clear();
    setBusy(true);
    try {
      const body = {
        name: name.trim(),
        enabled: props.initial?.enabled ?? true,
        trigger,
        actions,
        secrets: secrets.map((secret) => ({
          name: secret.name.trim(),
          host: secret.host.trim(),
          ...(secret.value ? { value: secret.value } : {}),
        })),
      };
      const saved = props.initial
        ? await trpc.automations.update.mutate({
            automationId: props.initial.id,
            ...body,
          })
        : await trpc.automations.create.mutate({
            tableId: table.table.id,
            ...body,
          });
      setKept(draft);
      setSavedAt(new Date());
      if (saved.webhookUrl) {
        setAddress({ url: saved.webhookUrl, automationId: saved.id });
        return;
      }
      if (!props.initial) leave.release();
      await props.onSaved(saved.id);
    } catch (cause) {
      refusal.say(cause);
    } finally {
      setBusy(false);
    }
  }

  async function renew() {
    if (!props.initial) return;
    try {
      const renewed = await trpc.automations.renewWebhook.mutate({
        automationId: props.initial.id,
      });
      setAddress({ url: renewed.webhookUrl, automationId: props.initial.id });
    } catch (cause) {
      refusal.say(cause);
    }
  }

  if (address) {
    return (
      <div className="flex flex-col gap-3 text-sm">
        <p>{t`Here is this webhook's address. Copy it now: it will not be shown again.`}</p>
        <div className="flex gap-2">
          <Input
            readOnly
            aria-label={t`Webhook address`}
            value={address.url}
            onFocus={(event) => event.target.select()}
          />
          <Button
            size="icon"
            variant="outline"
            aria-label={t`Copy the address`}
            onClick={() => {
              void navigator.clipboard
                .writeText(address.url)
                .then(() => toast.success(t`Address copied`));
            }}
          >
            <Copy className="h-4 w-4" aria-hidden />
          </Button>
        </div>
        <div className="flex justify-end">
          <Button
            onClick={() => {
              if (!props.initial) leave.release();
              void props.onSaved(address.automationId);
              setAddress(null);
            }}
          >
            {t`Done`}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Problems value={problems}>
      {leave.guard}
      <div className="flex flex-col gap-3 text-sm">
        <NameField name={name} onChange={setName} />
        {props.initial ? <FieldsGoneNotice automation={props.initial} /> : null}
        {props.initial ? (
          <Earlier
            kind="automation"
            id={props.initial.id}
            seen={() => ({
              name: props.initial?.name,
              enabled: props.initial?.enabled,
              trigger: props.initial?.trigger,
              actions: props.initial?.actions,
            })}
            onReverted={props.onReverted}
          />
        ) : null}
        <section className="flex flex-col gap-2 rounded-sm border border-border p-3">
          <Label htmlFor="automation-trigger">{t`When`}</Label>
          <Select
            id="automation-trigger"
            className="w-full max-w-sm"
            value={trigger.type}
            onChange={(event) => {
              const next = defaultTrigger(
                event.target.value as TriggerType,
                table.columns,
              );
              setTrigger(next);
              // A trigger without a row cannot keep actions about one.
              if (ROWLESS.has(next.type)) {
                setActions((current) =>
                  current.map((action) =>
                    ROW_ACTIONS.has(action.type)
                      ? defaultAction("send_email", table.table.id)
                      : action,
                  ),
                );
              }
            }}
          >
            {TRIGGERS.filter((type) => type !== "button" || hasButton).map(
              (type) => (
                <option key={type} value={type}>
                  {labels.trigger(type)}
                </option>
              ),
            )}
          </Select>
          <TriggerEditor trigger={trigger} onChange={setTrigger} />
          {trigger.type === "webhook" &&
          props.initial?.trigger.type === "webhook" ? (
            <Button
              size="xs"
              variant="outline"
              className="self-start"
              onClick={() => void renew()}
            >
              {t`New address (the old one stops working)`}
            </Button>
          ) : null}
        </section>
        {actions.map((action, index) => (
          <section
            key={index}
            className="flex flex-col gap-2 rounded-sm border border-border p-3"
          >
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {t`Then (${{ index: index + 1 }})`}
              </span>
              <ActionPicker
                at={`a${String(index)}`}
                types={ACTIONS.filter(
                  (type) => !rowless || !ROW_ACTIONS.has(type),
                )}
                value={action.type}
                className="h-8 w-60 text-xs"
                onChange={(type) =>
                  setActions((current) =>
                    current.map((item, at) =>
                      at === index ? defaultAction(type, table.table.id) : item,
                    ),
                  )
                }
              />
              <Button
                size="icon"
                variant="ghost"
                className="ml-auto"
                aria-label={t`Remove action`}
                disabled={actions.length === 1}
                onClick={() =>
                  setActions((current) =>
                    current.filter((_, at) => at !== index),
                  )
                }
              >
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            </div>
            <PartMissing at={`a${String(index)}`} part="code" />
            <ActionEditor
              at={`a${String(index)}`}
              action={action}
              onChange={(next) =>
                setActions((current) =>
                  current.map((item, at) => (at === index ? next : item)),
                )
              }
            />
          </section>
        ))}
        {hasScript(actions) || secrets.length > 0 ? (
          <SecretsEditor secrets={secrets} onChange={setSecrets} />
        ) : null}
        {actions.length < MAX_AUTOMATION_ACTIONS ? (
          <div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                setActions((current) => [
                  ...current,
                  defaultAction(
                    rowless ? "send_email" : "update_record",
                    table.table.id,
                  ),
                ])
              }
            >
              <Plus className="h-4 w-4" aria-hidden />
              {t`Add an action`}
            </Button>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {t`Values you can use in texts:`}{" "}
          <code>
            {[
              ...TEMPLATE_KEYS,
              ...table.columns.map((column) => column.name),
              ...(trigger.type === "webhook"
                ? ["body", `body_<${t`field`}>`]
                : []),
              ...(hasScript(actions) ? [`script_<${t`key`}>`] : []),
            ]
              .map((key) => `{{${key}}}`)
              .join(" ")}
          </code>
          .{" "}
          {t`The automation acts with your access; every write is recorded in the audit trail.`}
        </p>
        <Refusal text={refusal.text} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <SaveState
            status={busy ? "saving" : savedAt ? "saved" : "idle"}
            savedAt={savedAt}
          />
          <Button
            variant="ghost"
            onClick={() => {
              // Cancel leaves what was changed on purpose: nothing to ask.
              leave.release();
              props.onCancel();
            }}
          >
            {t`Cancel`}
          </Button>
          <Button onClick={trySave} disabled={busy}>
            {busy ? <Spinner /> : null}
            {t`Save`}
          </Button>
        </div>
      </div>
    </Problems>
  );
}

/** The automation's name, and what it says while it has none. */
function NameField(props: { name: string; onChange: (name: string) => void }) {
  const { t } = useLingui();
  const part = usePart("", "name");
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={part.id}>{t`Name`}</Label>
      <Input
        {...part.props}
        maxLength={100}
        value={props.name}
        onChange={(event) => props.onChange(event.target.value)}
      />
      <PartMissing at="" part="name" />
    </div>
  );
}

function RunsList({ automationId }: { automationId: string }) {
  const { t } = useLingui();
  const when = useWhen();
  const labels = useLabels();
  const errorText = useErrorText();
  const api = useTRPC();
  const runs = useQuery(
    api.automations.runs.queryOptions({ automationId, limit: 50 }),
  );
  const columns = useColumnSort<"date" | "trigger" | "result" | "by">();
  const rows = sortRows(
    runs.data?.runs ?? [],
    columns.sort,
    (run, key) => {
      if (key === "date") return run.startedAt;
      if (key === "trigger") return labels.started(run.trigger);
      if (key === "result") return run.status;
      return run.triggeredBy;
    },
    (run) => run.id,
  );
  const status = (value: string) =>
    value === "success"
      ? t`Succeeded`
      : value === "failed"
        ? t`Failed`
        : t`Skipped`;
  return (
    <div className="overflow-x-auto">
      {runs.isLoading ? (
        <Loading>
          <SkeletonRows />
        </Loading>
      ) : null}
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-muted text-left">
          <tr>
            {columns.header("date", t`Date`, "px-2 py-1")}
            {columns.header("trigger", t`Trigger`, "px-2 py-1")}
            {columns.header("result", t`Result`, "px-2 py-1")}
            {columns.header("by", t`By`, "px-2 py-1")}
          </tr>
        </thead>
        <tbody>
          {rows.map((run) => (
            <tr key={run.id} className="border-t border-border">
              <td className="px-2 py-1 whitespace-nowrap">
                {when.instant(run.startedAt)}
              </td>
              <td className="px-2 py-1">{labels.started(run.trigger)}</td>
              <td className="px-2 py-1">
                {status(run.status)}
                {run.error ? ` · ${errorText(run.error)}` : ""}
                <ScriptLog steps={run.steps} />
              </td>
              <td className="px-2 py-1">{run.triggeredBy ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {runs.data?.runs.length === 0 ? (
        <p className="p-3 text-sm text-muted-foreground">{t`No runs yet.`}</p>
      ) : null}
    </div>
  );
}

/** What a run's scripts wrote with `console.log`, folded under its result. */
function ScriptLog({ steps }: { steps: unknown }) {
  const { t } = useLingui();
  const lines = (Array.isArray(steps) ? steps : []).flatMap((step: unknown) => {
    const log =
      step && typeof step === "object" && "log" in step ? step.log : undefined;
    return Array.isArray(log)
      ? log.filter((line): line is string => typeof line === "string")
      : [];
  });
  if (lines.length === 0) return null;
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-muted-foreground">
        {t`What its scripts logged`}
      </summary>
      <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-xs">
        {lines.join("\n")}
      </pre>
    </details>
  );
}

/**
 * A table's automations, as a page under the table's address: the list on
 * the left, the automation open on the right with its own address (its
 * settings, or its runs), so that a link to one can be shared and the
 * browser's back goes back.
 */
export function AutomationsPage(props: {
  /** The automation open: its id, `new` for one being made, or none. */
  automationId?: string;
  /** Its runs rather than its settings. */
  runs: boolean;
}) {
  const { t } = useLingui();
  const when = useWhen();
  const errorText = useErrorText();
  const refusal = useRefusal();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const table = useTableFrame();
  const labels = useLabels();
  const options = api.automations.list.queryOptions({
    tableId: table.table.id,
  });
  const list = useQuery(options);
  // The automation about to be deleted, once that is confirmed.
  const [removing, setRemoving] = useState<Automation | null>(null);
  // Bumped when an earlier version is put back: the editor reads it anew.
  const [version, setVersion] = useState(0);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: options.queryKey });
  const at = (automationId?: string, runs = false) =>
    navigate({
      to: "/b/$baseId/t/$tableId/automations/{-$automationId}",
      params: { baseId: table.baseId, tableId: table.table.id, automationId },
      search: runs ? { runs: true } : {},
    });
  async function act(action: () => Promise<unknown>) {
    refusal.clear();
    try {
      await action();
      await refresh();
    } catch (cause) {
      refusal.say(cause);
    }
  }
  const automations = list.data?.automations ?? [];
  const opened =
    props.automationId && props.automationId !== "new"
      ? automations.find((automation) => automation.id === props.automationId)
      : undefined;
  const linkTo = (automationId: string, runs: boolean) => ({
    to: "/b/$baseId/t/$tableId/automations/{-$automationId}" as const,
    params: { baseId: table.baseId, tableId: table.table.id, automationId },
    search: runs ? { runs: true } : {},
  });
  const pane =
    props.automationId === "new" ? (
      <>
        <h2 className="text-base font-semibold">{t`New automation`}</h2>
        <AutomationEditor
          key="new"
          initial={null}
          onSaved={async (automationId) => {
            await refresh();
            await at(automationId);
          }}
          onReverted={() => undefined}
          onCancel={() => void at()}
        />
      </>
    ) : opened ? (
      <>
        <h2 className="truncate text-base font-semibold">{opened.name}</h2>
        <nav
          aria-label={t`What to show of the automation`}
          className="flex gap-1 border-b border-rule"
        >
          {[
            { runs: false, label: t`Settings` },
            { runs: true, label: t`Runs` },
          ].map((tab) => (
            <Link
              key={tab.label}
              {...linkTo(opened.id, tab.runs)}
              aria-current={props.runs === tab.runs ? "page" : undefined}
              className={cn(
                "-mb-px border-b-2 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring",
                props.runs === tab.runs
                  ? "border-primary font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
            </Link>
          ))}
        </nav>
        {props.runs ? (
          <RunsList automationId={opened.id} />
        ) : (
          <AutomationEditor
            key={`${opened.id}:${version}`}
            initial={opened}
            onSaved={() => refresh()}
            onReverted={() =>
              void refresh().then(() => setVersion((count) => count + 1))
            }
            onCancel={() => void at()}
          />
        )}
      </>
    ) : props.automationId && list.isSuccess ? (
      <EmptyState
        title={t`This automation is not there any more.`}
        description={t`It was deleted, or it belongs to another table.`}
      />
    ) : list.isSuccess ? (
      <EmptyState
        title={
          automations.length > 0
            ? t`Choose an automation to read or change it.`
            : t`No automations on this table.`
        }
        description={t`An automation does something when a row is added, changed or deleted, on a schedule, or when a webhook calls it.`}
      />
    ) : null;
  return (
    <div className="grid gap-6 md:grid-cols-[18rem_minmax(0,1fr)] md:items-start">
      <section
        aria-label={t`Automations of ${{ table: table.table.name }}`}
        className={cn(
          "flex flex-col gap-2",
          props.automationId !== undefined && "max-md:hidden",
        )}
      >
        <Button
          className="self-start"
          onClick={() => void at("new")}
          disabled={props.automationId === "new"}
        >
          <Plus className="h-4 w-4" aria-hidden />
          {t`New automation`}
        </Button>
        {list.isLoading ? (
          <Loading>
            <SkeletonRows rows={3} columns={1} />
          </Loading>
        ) : null}
        {automations.length > 0 ? (
          <ul className="divide-y divide-border rounded-md border border-border text-sm">
            {automations.map((automation) => (
              <li
                key={automation.id}
                className={cn(
                  "flex items-start gap-2 px-2 py-2",
                  automation.id === props.automationId && "bg-accent",
                )}
              >
                <Checkbox
                  className="mt-0.5"
                  aria-label={t`Active: ${{ name: automation.name }}`}
                  checked={automation.enabled}
                  onChange={(event) =>
                    void act(() =>
                      trpc.automations.setEnabled.mutate({
                        automationId: automation.id,
                        enabled: event.target.checked,
                      }),
                    )
                  }
                />
                <div className="min-w-0 flex-1">
                  <Link
                    {...linkTo(automation.id, false)}
                    aria-current={
                      automation.id === props.automationId ? "page" : undefined
                    }
                    className="block truncate rounded-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {automation.name}
                  </Link>
                  <p className="truncate text-xs text-muted-foreground">
                    {labels.trigger(automation.trigger.type)} →{" "}
                    {automation.actions
                      .map((action) => labels.action(action.type))
                      .join(", ")}
                    {automation.lastRunAt
                      ? ` · ${t`last run ${{ date: when.instant(automation.lastRunAt) }}`}`
                      : ""}
                  </p>
                  <FieldsGoneNotice automation={automation} />
                </div>
                {RUN_BY_HAND.has(automation.trigger.type) ? (
                  <Tooltip content={t`Run now`}>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7"
                      aria-label={t`Run now: ${{ name: automation.name }}`}
                      onClick={() =>
                        void act(async () => {
                          const result = await trpc.automations.runNow.mutate({
                            automationId: automation.id,
                          });
                          if (result.status === "success")
                            toast.success(t`The automation ran`);
                          else
                            refusal.show(
                              t`Failed: ${{ error: result.error ? errorText(result.error) : "—" }}`,
                            );
                        })
                      }
                    >
                      <Play className="h-4 w-4" aria-hidden />
                    </Button>
                  </Tooltip>
                ) : null}
                <Tooltip content={t`Delete`}>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    aria-label={t`Delete: ${{ name: automation.name }}`}
                    onClick={() => setRemoving(automation)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                </Tooltip>
              </li>
            ))}
          </ul>
        ) : null}
        <Refusal text={refusal.text} />
      </section>
      <section
        aria-label={t`The automation open`}
        className={cn(
          "flex min-w-0 flex-col gap-3",
          props.automationId === undefined && "max-md:hidden",
        )}
      >
        {props.automationId !== undefined ? (
          <Link
            to="/b/$baseId/t/$tableId/automations/{-$automationId}"
            params={{ baseId: table.baseId, tableId: table.table.id }}
            className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground md:hidden"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            {t`Every automation`}
          </Link>
        ) : null}
        {pane}
      </section>
      {removing ? (
        <ConfirmDialog
          open
          danger
          onOpenChange={(open) => !open && setRemoving(null)}
          title={t`Delete the automation “${{ name: removing.name }}”?`}
          description={t`It stops at once. Its steps, the secrets it keeps, and the record of its runs go with it: a deleted automation cannot be brought back.`}
          confirmLabel={t`Delete`}
          onConfirm={() =>
            act(async () => {
              await trpc.automations.delete.mutate({
                automationId: removing.id,
              });
              if (removing.id === props.automationId) await at();
            })
          }
        />
      ) : null}
    </div>
  );
}
