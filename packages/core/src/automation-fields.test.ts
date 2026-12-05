import { describe, expect, it } from "vitest";
import type { AutomationAction, AutomationTrigger } from "./automation";
import {
  automationFieldsGone,
  automationTables,
  forgetFieldInAutomation,
  type TableFields,
  withoutScriptMarks,
} from "./automation-fields";

const OWN = "00000000-0000-4000-8000-000000000001";
const LOG = "00000000-0000-4000-8000-000000000002";

const is = (column: string, value: string | boolean) => ({
  conjunction: "and" as const,
  conditions: [{ column, op: "is" as const, value }],
});

const parts = (
  trigger: AutomationTrigger,
  actions: AutomationAction[],
  tableId = OWN,
) => ({ tableId, trigger, actions });

const tables = (
  own: { live: string[]; trashed?: string[] },
  log?: { live: string[]; trashed?: string[] },
) => {
  const make = (fields: { live: string[]; trashed?: string[] }) => ({
    live: new Set(fields.live),
    trashed: new Set(fields.trashed ?? []),
  });
  const known = new Map<string, TableFields>([[OWN, make(own)]]);
  if (log) known.set(LOG, make(log));
  return (tableId: string) => known.get(tableId);
};

describe("forgetFieldInAutomation", () => {
  it("marks every place an automation names a field of its table", () => {
    const next = forgetFieldInAutomation(
      parts({ type: "row_updated", columns: ["owner", "title"] }, [
        {
          type: "branch",
          when: is("owner", "Ada"),
          then: [{ type: "update_record", values: { owner: "{{owner}}!" } }],
          otherwise: [
            {
              type: "send_email",
              to: "{{ owner }}",
              subject: "{{title}}",
              body: "Hi {{owner}}",
            },
          ],
        },
        { type: "notify", users: [OWN], message: "{{owner}}" },
      ]),
      OWN,
      "owner",
    );
    expect(next?.trigger).toEqual({
      type: "row_updated",
      columns: ["ag_removed", "title"],
    });
    expect(next?.actions).toEqual([
      {
        type: "branch",
        when: is("ag_removed", "Ada"),
        then: [
          {
            type: "update_record",
            values: { ag_removed: "{{ag_removed}}!" },
          },
        ],
        otherwise: [
          {
            type: "send_email",
            to: "{{ag_removed}}",
            subject: "{{title}}",
            body: "Hi {{ag_removed}}",
          },
        ],
      },
      { type: "notify", users: [OWN], message: "{{ag_removed}}" },
    ]);
  });

  it("marks a filter, a button and a loop's fields, each on its own table", () => {
    const loop: AutomationAction = {
      type: "for_each",
      tableId: LOG,
      filter: is("state", "open"),
      limit: 10,
      actions: [
        { type: "update_record", values: { state: "{{state}}" } },
        { type: "create_record", tableId: LOG, values: { state: "x" } },
      ],
    };
    expect(
      forgetFieldInAutomation(
        parts({ type: "enters_filter", filter: is("state", "a") }, [loop]),
        LOG,
        "state",
      ),
    ).toEqual({
      // The trigger reads its own table's `state`, not the loop's.
      trigger: { type: "enters_filter", filter: is("state", "a") },
      actions: [
        {
          ...loop,
          filter: is("ag_removed", "open"),
          actions: [
            {
              type: "update_record",
              values: { ag_removed: "{{ag_removed}}" },
            },
            {
              type: "create_record",
              tableId: LOG,
              values: { ag_removed: "x" },
            },
          ],
        },
      ],
    });
    expect(
      forgetFieldInAutomation(
        parts({ type: "button", column: "go" }, [{ type: "delete_record" }]),
        OWN,
        "go",
      )?.trigger,
    ).toEqual({ type: "button", column: "ag_removed" });
  });

  it("keeps a script's code and names the field it may read beside it", () => {
    const next = forgetFieldInAutomation(
      parts({ type: "row_created" }, [
        { type: "run_script", code: "return input.values.score + 1;" },
        { type: "run_script", code: "return input.values.scores;" },
      ]),
      LOG,
      "score",
    );
    expect(next?.actions).toEqual([
      {
        type: "run_script",
        code: "return input.values.score + 1;",
        removed: ["score"],
      },
      { type: "run_script", code: "return input.values.scores;" },
    ]);
  });

  it("answers null for an automation that names the field nowhere", () => {
    expect(
      forgetFieldInAutomation(
        parts({ type: "enters_filter", filter: is("title", "x") }, [
          { type: "send_email", to: "a@example.org", subject: "s", body: "b" },
        ]),
        OWN,
        "owner",
      ),
    ).toBeNull();
    // Another table's field of the same name is not this one.
    expect(
      forgetFieldInAutomation(
        parts({ type: "enters_filter", filter: is("owner", "x") }, [
          { type: "update_record", values: { owner: "{{owner}}" } },
        ]),
        LOG,
        "owner",
      ),
    ).toBeNull();
  });
});

describe("automationFieldsGone", () => {
  const flow = parts({ type: "enters_filter", filter: is("state", "a") }, [
    {
      type: "send_email",
      to: "{{owner}}",
      subject: "{{record_id}} {{body_x}}",
      body: "b",
    },
  ]);

  it("holds an automation that names a field in the trash or deleted", () => {
    expect(
      automationFieldsGone(
        flow,
        tables({ live: ["owner"], trashed: ["state"] }),
      ),
    ).toEqual({ fields: true, script: [] });
    expect(
      automationFieldsGone(
        flow,
        tables({ live: ["state"], trashed: ["owner"] }),
      ),
    ).toEqual({ fields: true, script: [] });
    expect(
      automationFieldsGone(
        parts({ type: "row_created" }, [
          { type: "notify", users: [OWN], message: "{{ag_removed}}" },
        ]),
        tables({ live: [] }),
      ).fields,
    ).toBe(true);
    expect(
      automationFieldsGone(
        parts({ type: "row_created" }, [
          { type: "run_script", code: "return 1;", removed: ["score"] },
        ]),
        tables({ live: [] }),
      ),
    ).toEqual({ fields: false, script: ["score"] });
  });

  it("runs an automation whose fields are all there, and keys that are no field", () => {
    expect(
      automationFieldsGone(flow, tables({ live: ["state", "owner"] })),
    ).toEqual({ fields: false, script: [] });
    // In a loop, a key the loop's table still has is that field.
    expect(
      automationFieldsGone(
        parts(
          { type: "schedule", every: "day", at: "09:00", timeZone: "UTC" },
          [
            {
              type: "for_each",
              tableId: LOG,
              limit: 5,
              actions: [{ type: "notify", users: [OWN], message: "{{owner}}" }],
            },
          ],
        ),
        tables({ live: [], trashed: ["owner"] }, { live: ["owner"] }),
      ).fields,
    ).toBe(false);
  });

  it("holds an update or a new row that writes a field no longer there", () => {
    expect(
      automationFieldsGone(
        parts({ type: "row_created" }, [
          { type: "create_record", tableId: LOG, values: { entry: "x" } },
        ]),
        tables({ live: ["entry"] }, { live: [], trashed: ["entry"] }),
      ).fields,
    ).toBe(true);
  });
});

describe("automationTables and withoutScriptMarks", () => {
  it("names the tables whose fields it names, and saves a script unmarked", () => {
    const actions: AutomationAction[] = [
      {
        type: "branch",
        when: is("a", "b"),
        then: [{ type: "run_script", code: "x", removed: ["a"] }],
      },
      {
        type: "for_each",
        tableId: LOG,
        limit: 1,
        actions: [{ type: "create_record", tableId: LOG, values: {} }],
      },
    ];
    expect(automationTables(parts({ type: "row_created" }, actions))).toEqual([
      OWN,
      LOG,
    ]);
    expect(withoutScriptMarks(actions)[0]).toEqual({
      type: "branch",
      when: is("a", "b"),
      then: [{ type: "run_script", code: "x" }],
    });
  });
});
