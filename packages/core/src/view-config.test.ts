import { describe, expect, it } from "vitest";
import type { FilterGroup } from "./filter";
import {
  applyViewConfigPatch,
  filterNamesGone,
  forgetColumnInConfig,
  keepUnreadable,
  REMOVED_FIELD,
  storedFilter,
  unreadableKeys,
  viewConfigShown,
  viewConfigToRead,
  viewFilter,
  formWindow,
  formWindowNeverOpens,
  keepUnseenParts,
  normalizeViewConfig,
  pageSettingsSchema,
  type ViewConfig,
  viewConfigForReader,
  withRequiredFormFields,
  pruneViewConfig,
  viewConfigColumns,
  withPageSettings,
} from "./view-config";

describe("normalizeViewConfig", () => {
  it("maps pre-v2 keys and drops invalid values", () => {
    const config = normalizeViewConfig(
      {
        filters: [{ column: "status", op: "eq", value: "Open" }],
        hiddenColumns: ["notes"],
        groupColumn: "status",
        dateColumn: "due",
        rowHeight: "giant",
        frozenColumns: 2,
      },
      "grid",
    );
    expect(config).toEqual({
      filter: {
        conjunction: "and",
        conditions: [{ column: "status", op: "is", value: "Open" }],
      },
      hiddenFields: ["notes"],
      stackColumn: "status",
      groupBy: [{ column: "status", direction: "asc" }],
      startColumn: "due",
      frozenColumns: 2,
    });
    expect(normalizeViewConfig(null)).toEqual({});
  });

  it("keeps folded kanban stacks and a description, and drops bad ones", () => {
    expect(
      normalizeViewConfig({
        collapsedStacks: ["Done", ""],
        description: "  Tickets ouverts cette semaine  ",
      }),
    ).toEqual({
      collapsedStacks: ["Done", ""],
      description: "Tickets ouverts cette semaine",
    });
    expect(
      normalizeViewConfig({
        collapsedStacks: "Done",
        description: "x".repeat(1_001),
      }),
    ).toEqual({});
  });

  it("patches with null removal and lists referenced columns", () => {
    const next = applyViewConfigPatch(
      { rowHeight: "tall", frozenColumns: 1 },
      { rowHeight: null, frozenColumns: 2 },
    );
    expect(next).toEqual({ frozenColumns: 2 });
    expect(
      viewConfigColumns({
        sort: [{ column: "a", direction: "asc" }],
        filter: {
          conjunction: "and",
          conditions: [
            {
              conjunction: "or",
              conditions: [{ column: "b", op: "is_empty" }],
            },
          ],
        },
        stackColumn: "c",
      }).sort(),
    ).toEqual(["a", "b", "c"]);
  });
});

describe("forgetColumnInConfig", () => {
  it("drops every reference to a deleted field, but marks its conditions", () => {
    const next = forgetColumnInConfig(
      {
        filter: {
          conjunction: "and",
          conditions: [
            { column: "gone", op: "is_empty" },
            {
              conjunction: "or",
              conditions: [{ column: "gone", op: "is_not_empty" }],
            },
            { column: "kept", op: "is_empty" },
          ],
        },
        sort: [{ column: "gone", direction: "asc" }],
        hiddenFields: ["gone", "kept"],
        stackColumn: "gone",
      },
      "gone",
    );
    expect(next).toEqual({
      // Dropped from an "and", a condition would let through what it held
      // back: the view shows no row until its filter is saved without it.
      filter: {
        conjunction: "and",
        conditions: [
          { column: REMOVED_FIELD, op: "is_empty" },
          {
            conjunction: "or",
            conditions: [{ column: REMOVED_FIELD, op: "is_not_empty" }],
          },
          { column: "kept", op: "is_empty" },
        ],
      },
      sort: [],
      hiddenFields: ["kept"],
    });
    expect(filterNamesGone(next.filter, new Set(["kept"]))).toBe(true);
  });

  it("marks a form field's condition on a deleted field, and keeps the mark as a read prunes", () => {
    const onKind = (column: string) => ({
      conjunction: "and" as const,
      conditions: [{ column, op: "is" as const, value: "other" }],
    });
    const next = forgetColumnInConfig(
      {
        form: {
          fields: [
            { column: "kind" },
            { column: "detail", showIf: onKind("kind") },
            { column: "note", showIf: onKind("title") },
          ],
        },
      },
      "kind",
    );
    // Dropped, the condition would show the field to every answer.
    expect(next.form?.fields).toEqual([
      { column: "detail", showIf: onKind(REMOVED_FIELD) },
      { column: "note", showIf: onKind("title") },
    ]);
    expect(
      pruneViewConfig(next, new Set(["detail", "note", "title"])).form?.fields,
    ).toEqual(next.form?.fields);
  });
});

describe("a narrowing setting that no longer reads", () => {
  const broken = {
    conjunction: "and",
    conditions: [{ column: "region", op: "is_like", value: "north" }],
  };

  it("is kept apart, never dropped, and an arranging one is dropped", () => {
    const config = normalizeViewConfig({
      filter: broken,
      hiddenFields: "salary",
      form: { fields: "all" },
      rowHeight: "giant",
      search: 42,
    });
    expect(config).toEqual({
      unreadable: {
        filter: broken,
        hiddenFields: "salary",
        form: { fields: "all" },
      },
    });
    expect(unreadableKeys(config)).toEqual(["filter", "hiddenFields", "form"]);
    // Stored so, it reads the same again.
    expect(normalizeViewConfig(JSON.parse(JSON.stringify(config)))).toEqual(
      config,
    );
    // An older filter that no longer reads is kept apart as well.
    expect(
      normalizeViewConfig({ filters: [{ column: "a", op: "near" }] })
        .unreadable,
    ).toEqual({ filter: [{ column: "a", op: "near" }] });
  });

  it("is a filter refused, never no filter, unless the view sets its filters aside", () => {
    const config = normalizeViewConfig({ filter: broken });
    expect(() => storedFilter(config)).toThrow(
      expect.objectContaining({ code: "invalid_filter" }),
    );
    expect(() => viewFilter(config)).toThrow(
      expect.objectContaining({ code: "invalid_filter" }),
    );
    expect(viewFilter({ ...config, filtersDisabled: true })).toBeUndefined();
    expect(() => storedFilter({ ...config, filtersDisabled: true })).toThrow(
      expect.objectContaining({ code: "invalid_filter" }),
    );
  });

  it("goes once the setting is saved again, and stays through other saves", () => {
    const stored = normalizeViewConfig({ filter: broken, hiddenFields: 3 });
    const filter: FilterGroup = {
      conjunction: "and",
      conditions: [{ column: "region", op: "is", value: "north" }],
    };
    expect(applyViewConfigPatch(stored, { filter }).unreadable).toEqual({
      hiddenFields: 3,
    });
    expect(
      applyViewConfigPatch(stored, { filter: null, hiddenFields: null })
        .unreadable,
    ).toBeUndefined();
    expect(
      applyViewConfigPatch(stored, { rowHeight: "tall" }).unreadable,
    ).toEqual(stored.unreadable);
    // A whole configuration saved without the setting keeps it apart: the
    // person saving could not see it. Named, it replaces it.
    expect(
      keepUnreadable(stored, { rowHeight: "tall" }, ["rowHeight"]).unreadable,
    ).toEqual(stored.unreadable);
    expect(keepUnreadable(stored, { filter }, ["filter", "rowHeight"])).toEqual(
      { filter, unreadable: { hiddenFields: 3 } },
    );
  });

  it("is applied whole by a read, even naming a field in the trash", () => {
    const filter: FilterGroup = {
      conjunction: "and",
      conditions: [
        { column: "notes", op: "is_empty" },
        { column: "status", op: "is", value: "Open" },
      ],
    };
    const read = viewConfigToRead(
      { filter, sort: [{ column: "notes", direction: "asc" }] },
      new Set(["status"]),
    );
    expect(read).toEqual({ filter, sort: [] });
  });

  it("is named to whoever reads the view, its value told to no one", () => {
    const filter: FilterGroup = {
      conjunction: "and",
      conditions: [
        { column: "notes", op: "is_empty" },
        { column: "status", op: "is", value: "Open" },
      ],
    };
    const known = new Set(["status"]);
    expect(viewConfigShown({ filter }, known, new Set())).toEqual({
      filter: {
        conjunction: "and",
        conditions: [{ column: "status", op: "is", value: "Open" }],
      },
      unreadable: ["filter"],
    });
    const shown = viewConfigShown(
      normalizeViewConfig({ filter: broken, hiddenFields: ["status"] }),
      known,
      new Set(),
    );
    expect(shown).toEqual({ hiddenFields: ["status"], unreadable: ["filter"] });
    expect(viewConfigShown({ filter }, undefined, new Set())).toEqual({
      filter,
    });
  });

  it("is set aside by a page that holds its own choice of rows", () => {
    const stored = normalizeViewConfig({ filter: broken, hiddenFields: 3 });
    const filter: FilterGroup = {
      conjunction: "and",
      conditions: [{ column: "region", op: "is", value: "north" }],
    };
    expect(withPageSettings(stored, { rows: { filter } })).toEqual({
      filter,
      unreadable: { hiddenFields: 3 },
    });
  });
});

describe("a timeline's link to draw dependencies by (ROADMAP 10)", () => {
  it("is kept by a timeline, named among its fields, and dropped with its field", async () => {
    const { stripColumnFromConfig } = await import("./view-config");
    const config = normalizeViewConfig(
      { startColumn: "starts", dependencyColumn: "after" },
      "timeline",
    );
    expect(config).toEqual({
      startColumn: "starts",
      dependencyColumn: "after",
    });
    expect(viewConfigColumns(config).sort()).toEqual(["after", "starts"]);
    expect(stripColumnFromConfig(config, "after")).toEqual({
      startColumn: "starts",
    });
    expect(applyViewConfigPatch(config, { dependencyColumn: null })).toEqual({
      startColumn: "starts",
    });
  });

  it("is no field's name unless it is one", () => {
    expect(
      normalizeViewConfig({ dependencyColumn: "not a name" }, "timeline"),
    ).toEqual({});
  });
});

describe("a list's link to nest by", () => {
  it("is kept by a list view, named among its fields, and dropped with its field", async () => {
    const { stripColumnFromConfig, viewTypeSchema } =
      await import("./view-config");
    expect(viewTypeSchema.parse("list")).toBe("list");
    const config = normalizeViewConfig(
      { parentColumn: "parent", titleColumn: "name" },
      "list",
    );
    expect(config).toEqual({ parentColumn: "parent", titleColumn: "name" });
    expect(viewConfigColumns(config).sort()).toEqual(["name", "parent"]);
    expect(stripColumnFromConfig(config, "parent")).toEqual({
      titleColumn: "name",
    });
    // Chosen again, or left to the table's first such link.
    expect(applyViewConfigPatch(config, { parentColumn: "manager" })).toEqual({
      parentColumn: "manager",
      titleColumn: "name",
    });
    expect(applyViewConfigPatch(config, { parentColumn: null })).toEqual({
      titleColumn: "name",
    });
  });

  it("is no field's name unless it is one", () => {
    expect(normalizeViewConfig({ parentColumn: "not a name" }, "list")).toEqual(
      {},
    );
  });
});

describe("pruneViewConfig", () => {
  const config = normalizeViewConfig({
    filter: {
      conjunction: "and",
      conditions: [
        { column: "statut", op: "is", value: "Ouvert" },
        { column: "gone", op: "is_empty" },
      ],
    },
    sort: [{ column: "gone", direction: "asc" }],
    fieldOrder: ["nom", "gone", "statut"],
    hiddenFields: ["gone"],
    columnWidths: { gone: 200, nom: 120 },
    stackColumn: "gone",
  });

  it("drops every reference to a column the view cannot see", () => {
    const pruned = pruneViewConfig(config, new Set(["nom", "statut"]));
    expect(viewConfigColumns(pruned)).not.toContain("gone");
    expect(pruned.fieldOrder).toEqual(["nom", "statut"]);
    expect(pruned.hiddenFields).toEqual([]);
    expect(pruned.columnWidths).toEqual({ nom: 120 });
    expect(pruned.stackColumn).toBeUndefined();
    expect(pruned.filter?.conditions).toHaveLength(1);
  });

  it("leaves a config that only names known columns as it was", () => {
    const pruned = pruneViewConfig(config, new Set(["nom", "statut", "gone"]));
    expect(pruned).toEqual(config);
  });
});

describe("a view saved while a field is in the trash", () => {
  const trashed = new Set(["notes"]);
  const unseen = { hidden: new Set<string>(), trashed };
  const stored = normalizeViewConfig({
    fieldOrder: ["name", "notes", "status", "due"],
    hiddenFields: ["notes"],
    columnWidths: { name: 200, notes: 320 },
    aggregations: { notes: "count_filled" },
    sort: [
      { column: "notes", direction: "desc" },
      { column: "name", direction: "asc" },
    ],
    filter: {
      conjunction: "and",
      conditions: [
        { column: "status", op: "is", value: "Done" },
        { column: "notes", op: "is_not_empty" },
      ],
    },
    form: {
      title: "Ask",
      fields: [{ column: "name" }, { column: "notes", required: true }],
    },
  });

  it("keeps a trashed field's place and settings in what a person saved", () => {
    // What a person saved, having seen the view without "notes".
    const saved = applyViewConfigPatch(stored, {
      fieldOrder: ["due", "name", "status"],
      hiddenFields: null,
      columnWidths: { name: 240 },
      aggregations: null,
      sort: [{ column: "status", direction: "asc" }],
      filter: {
        conjunction: "or",
        conditions: [{ column: "status", op: "is", value: "To do" }],
      },
      form: { title: "Ask again", fields: [{ column: "status" }] },
    });
    const kept = keepUnseenParts(stored, saved, unseen, [
      "fieldOrder",
      "hiddenFields",
      "columnWidths",
      "aggregations",
      "sort",
      "filter",
      "form",
    ]);
    expect(kept.fieldOrder).toEqual(["due", "name", "notes", "status"]);
    expect(kept.hiddenFields).toEqual(["notes"]);
    expect(kept.columnWidths).toEqual({ name: 240, notes: 320 });
    expect(kept.aggregations).toEqual({ notes: "count_filled" });
    expect(kept.sort).toEqual([
      { column: "notes", direction: "desc" },
      { column: "status", direction: "asc" },
    ]);
    // A filter is saved as it was seen: a condition on a field in the
    // trash keeps the view from showing any row, and saving the filter
    // without it is how a person lets the view show rows again.
    expect(kept.filter).toEqual(saved.filter);
    expect(kept.form).toEqual({
      title: "Ask again",
      fields: [{ column: "notes", required: true }, { column: "status" }],
    });
    // Without the field in the trash, the person sees what they saved.
    const seen = pruneViewConfig(kept, new Set(["name", "status", "due"]));
    expect(seen.fieldOrder).toEqual(saved.fieldOrder);
    expect(seen.hiddenFields).toEqual([]);
    expect(seen.columnWidths).toEqual(saved.columnWidths);
    expect(seen.sort).toEqual(saved.sort);
    expect(seen.filter).toEqual(saved.filter);
    expect(seen.form?.fields?.map((field) => field.column)).toEqual(["status"]);
  });

  it("leaves what was not saved, and fields that are not in the trash", () => {
    const saved = applyViewConfigPatch(stored, {
      fieldOrder: ["status", "name", "due"],
    });
    const none = { hidden: new Set<string>(), trashed: new Set<string>() };
    expect(keepUnseenParts(stored, saved, none, ["fieldOrder"])).toBe(saved);
    const taller = applyViewConfigPatch(stored, { rowHeight: "tall" });
    expect(keepUnseenParts(stored, taller, unseen, ["rowHeight"])).toEqual({
      ...stored,
      rowHeight: "tall",
    });
    // A whole configuration saved keeps them in every setting.
    const whole = keepUnseenParts(stored, { rowHeight: "tall" }, unseen, "all");
    expect(whole.hiddenFields).toEqual(["notes"]);
    expect(whole.columnWidths).toEqual({ notes: 320 });
    // Saved twice, nothing is put back twice.
    const twice = keepUnseenParts(
      stored,
      keepUnseenParts(stored, saved, unseen, ["fieldOrder", "filter"]),
      unseen,
      ["fieldOrder", "filter"],
    );
    expect(twice.fieldOrder).toEqual(["status", "name", "notes", "due"]);
    expect(twice.filter?.conditions).toHaveLength(2);
  });

  it("drops what no longer fits a setting's limits", () => {
    const full = Array.from({ length: 10 }, (_, index) => ({
      column: `f${String(index)}`,
      direction: "asc" as const,
    }));
    const saved = applyViewConfigPatch(stored, { sort: full });
    expect(keepUnseenParts(stored, saved, unseen, ["sort"]).sort).toEqual(full);
  });
  const onNotes = { column: "notes", op: "is_not_empty" } as const;
  const onStatus = { column: "status", op: "is", value: "Done" } as const;
  const painted = normalizeViewConfig({
    color: {
      mode: "rules",
      rules: [
        { color: "red", filter: { conjunction: "and", conditions: [onNotes] } },
        {
          color: "blue",
          filter: { conjunction: "and", conditions: [onStatus, onNotes] },
        },
        {
          color: "green",
          filter: { conjunction: "and", conditions: [onStatus] },
        },
      ],
    },
    form: {
      fields: [
        { column: "name" },
        {
          column: "status",
          showIf: { conjunction: "and", conditions: [onNotes] },
        },
        {
          column: "due",
          showIf: { conjunction: "or", conditions: [onStatus, onNotes] },
        },
      ],
    },
  });

  it("keeps a field's colour rules and form conditions for its return", () => {
    const seen = pruneViewConfig(painted, new Set(["name", "status", "due"]));
    expect(JSON.stringify(seen)).not.toContain("notes");
    // A colour added, a label changed: saved as the person sees them.
    const sent = applyViewConfigPatch(seen, {
      color: {
        mode: "rules",
        rules: [
          ...(seen.color?.rules ?? []),
          {
            color: "gray",
            filter: { conjunction: "and", conditions: [onStatus] },
          },
        ],
      },
      form: {
        fields: (seen.form?.fields ?? []).map((field) =>
          field.column === "name" ? { ...field, label: "Who" } : field,
        ),
      },
    });
    const kept = keepUnseenParts(painted, sent, unseen, ["color", "form"]);
    expect(kept.color).toEqual({
      mode: "rules",
      rules: [...(painted.color?.rules ?? []), sent.color?.rules?.[2]],
    });
    expect(kept.form?.fields).toEqual([
      { column: "name", label: "Who" },
      ...(painted.form?.fields ?? []).slice(1),
    ]);
    // Without the field in the trash, the person sees what they saved.
    const again = pruneViewConfig(kept, new Set(["name", "status", "due"]));
    expect(again.color).toEqual(sent.color);
    expect(again.form).toEqual(sent.form);
  });

  it("lets go of a rule or a condition the person removed", () => {
    const seen = pruneViewConfig(painted, new Set(["name", "status", "due"]));
    // The rule that also read "notes" was removed, and so was what "due"
    // showed of its condition.
    const sent = applyViewConfigPatch(seen, {
      color: {
        mode: "rules",
        rules: (seen.color?.rules ?? []).filter(
          (rule) => rule.color !== "blue",
        ),
      },
      form: {
        fields: (seen.form?.fields ?? []).map((field) =>
          field.column === "due" ? { column: "due" } : field,
        ),
      },
    });
    const kept = keepUnseenParts(painted, sent, unseen, ["color", "form"]);
    expect(kept.color?.rules?.map((rule) => rule.color)).toEqual([
      "red",
      "green",
    ]);
    // What the person could not see of the condition stays with its field.
    expect(kept.form?.fields?.find((f) => f.column === "due")?.showIf).toEqual({
      conjunction: "or",
      conditions: [onNotes],
    });
    // Colours removed altogether, with nothing in the trash left to keep.
    const plain = normalizeViewConfig({
      color: { mode: "rules", rules: [painted.color?.rules?.[2]] },
    });
    expect(
      keepUnseenParts(plain, { color: undefined }, unseen, ["color"]).color,
    ).toBeUndefined();
  });

  it("keeps a colour by a field in the trash until another is chosen", () => {
    const bySelect = normalizeViewConfig({
      color: { mode: "select", column: "notes" },
    });
    const seen = pruneViewConfig(bySelect, new Set(["name", "status"]));
    expect(seen.color).toEqual({ mode: "none" });
    expect(keepUnseenParts(bySelect, seen, unseen, ["color"]).color).toEqual({
      mode: "select",
      column: "notes",
    });
    expect(
      keepUnseenParts(
        bySelect,
        { color: { mode: "select", column: "status" } },
        unseen,
        ["color"],
      ).color,
    ).toEqual({ mode: "select", column: "status" });
  });

  it("keeps what a field hidden from the saver and one in the trash share", () => {
    const both = normalizeViewConfig({
      color: {
        mode: "rules",
        rules: [
          {
            color: "red",
            filter: {
              conjunction: "and",
              conditions: [
                onStatus,
                onNotes,
                { column: "pay", op: "gt", value: 9 },
              ],
            },
          },
        ],
      },
    });
    const hidden = new Set(["pay"]);
    const seen = viewConfigForReader(
      pruneViewConfig(both, new Set(["status", "pay"])),
      hidden,
    );
    expect(seen.color?.rules?.[0]?.filter.conditions).toEqual([onStatus]);
    const sent = applyViewConfigPatch(seen, { rowHeight: "tall" });
    const kept = keepUnseenParts(
      both,
      { ...sent, color: seen.color },
      { hidden, trashed },
      ["color", "rowHeight"],
    );
    expect(kept.color).toEqual(both.color);
  });

  it("keeps a hidden field's condition in its group, not the trashed one's", () => {
    const onPay = { column: "pay", op: "gt", value: 9 } as const;
    const onName = { column: "name", op: "is", value: "Ada" } as const;
    const either = normalizeViewConfig({
      filter: {
        conjunction: "or",
        conditions: [
          { conjunction: "and", conditions: [onStatus, onPay, onNotes] },
          onName,
        ],
      },
    });
    const hidden = new Set(["pay"]);
    const seen = viewConfigForReader(
      pruneViewConfig(either, new Set(["name", "status", "pay"])),
      hidden,
    );
    expect(seen.filter).toEqual({
      conjunction: "or",
      conditions: [{ conjunction: "and", conditions: [onStatus] }, onName],
    });
    // The person changes the other alternative, and leaves the group.
    const other = { column: "name", op: "is", value: "Grace" } as const;
    const kept = keepUnseenParts(
      either,
      {
        filter: {
          conjunction: "or",
          conditions: [seen.filter?.conditions[0] ?? onStatus, other],
        },
      },
      { hidden, trashed },
      ["filter"],
    );
    // The hidden condition stays where it narrowed; the trashed one goes,
    // as it does from every filter saved while its field is in the trash.
    expect(kept.filter).toEqual({
      conjunction: "or",
      conditions: [
        { conjunction: "and", conditions: [onStatus, onPay] },
        other,
      ],
    });
  });
});

describe("the time a form takes answers", () => {
  const noon = new Date("2026-11-15T12:00:00Z");

  it("is always, without a first or a last instant", () => {
    expect(formWindow(undefined, noon)).toBe("open");
    expect(formWindow({}, noon)).toBe("open");
  });

  it("starts at its first instant, and ends just before its last", () => {
    const form = {
      openFrom: "2026-11-15T09:00:00Z",
      openUntil: "2026-11-15T18:00:00+02:00",
    };
    expect(formWindow(form, new Date("2026-11-15T08:59:59Z"))).toBe("not_yet");
    expect(formWindow(form, new Date("2026-11-15T09:00:00Z"))).toBe("open");
    expect(formWindow(form, new Date("2026-11-15T15:59:59Z"))).toBe("open");
    // 18:00 at +02:00 is 16:00 UTC: the last instant is no longer open.
    expect(formWindow(form, new Date("2026-11-15T16:00:00Z"))).toBe("ended");
    expect(formWindow({ openFrom: form.openFrom }, noon)).toBe("open");
    expect(formWindow({ openUntil: form.openFrom }, noon)).toBe("ended");
  });

  it("is never, for a window that ends before it starts", () => {
    const form = {
      openFrom: "2026-11-16T09:00:00Z",
      openUntil: "2026-11-14T09:00:00Z",
    };
    // Ended at any time: its link never names a day the form would open.
    expect(formWindow(form, new Date("2026-11-13T00:00:00Z"))).toBe("ended");
    expect(formWindow(form, noon)).toBe("ended");
    expect(formWindow(form, new Date("2026-11-17T00:00:00Z"))).toBe("ended");
    expect(formWindowNeverOpens(form)).toBe(true);
    // The same instant on both sides opens nothing either.
    const instant = { openFrom: form.openFrom, openUntil: form.openFrom };
    expect(formWindowNeverOpens(instant)).toBe(true);
    expect(formWindow(instant, new Date(form.openFrom))).toBe("ended");
    expect(
      formWindowNeverOpens({
        openFrom: form.openUntil,
        openUntil: form.openFrom,
      }),
    ).toBe(false);
    expect(formWindowNeverOpens({ openFrom: form.openFrom })).toBe(false);
    expect(formWindowNeverOpens(undefined)).toBe(false);
  });

  it("is kept with the form, and a save that names no instant is refused", async () => {
    const { viewConfigPatchSchema } = await import("./view-config");
    const kept = normalizeViewConfig(
      {
        form: {
          title: "Survey",
          openFrom: "2026-11-15T09:00:00Z",
          openUntil: "2026-11-14T09:00:00Z",
        },
      },
      "form",
    );
    // An inverted window costs the form nothing of its settings.
    expect(kept.form).toEqual({
      title: "Survey",
      openFrom: "2026-11-15T09:00:00Z",
      openUntil: "2026-11-14T09:00:00Z",
    });
    expect(
      viewConfigPatchSchema.safeParse({
        form: { openFrom: "2026-11-15T09:00:00Z" },
      }).success,
    ).toBe(true);
    for (const openFrom of ["tomorrow", "2026-11-15", "2026-13-40T00:00:00Z"]) {
      expect(
        viewConfigPatchSchema.safeParse({ form: { openFrom } }).success,
      ).toBe(false);
    }
  });
});

describe("withRequiredFormFields", () => {
  it("keeps a form as it is when the table requires nothing", () => {
    const fields = [{ column: "title", hidden: true }];
    expect(withRequiredFormFields(fields, ["title"], [])).toEqual(fields);
  });

  it("puts a field the table requires on the form, required, unconditioned", () => {
    expect(
      withRequiredFormFields(
        [
          { column: "notes", label: "Anything else?" },
          {
            column: "title",
            hidden: true,
            showIf: { conjunction: "and", conditions: [] },
            label: "What is it?",
          },
        ],
        ["title", "notes", "due"],
        ["title", "due"],
      ),
    ).toEqual([
      { column: "notes", label: "Anything else?" },
      { column: "title", label: "What is it?", required: true },
      { column: "due", required: true },
    ]);
  });

  it("keeps a field the table requires shown, its condition on a deleted field gone", () => {
    expect(
      withRequiredFormFields(
        [
          {
            column: "title",
            showIf: {
              conjunction: "and",
              conditions: [{ column: REMOVED_FIELD, op: "is_not_empty" }],
            },
          },
        ],
        ["title"],
        ["title"],
      ),
    ).toEqual([{ column: "title", required: true }]);
  });

  it("lists every field of a form that lists none", () => {
    expect(
      withRequiredFormFields(undefined, ["title", "due"], ["due"]),
    ).toEqual([{ column: "title" }, { column: "due", required: true }]);
  });
});

describe("a view's settings under a reader's field rules", () => {
  const hidden = new Set(["salary"]);
  const unseen = { hidden, trashed: new Set<string>() };
  const nothing = { hidden: new Set<string>(), trashed: new Set<string>() };
  const onSalary = { column: "salary", op: "gt", value: 91234 } as const;
  const onName = { column: "name", op: "is", value: "Ada" } as const;
  const stored = normalizeViewConfig({
    filter: {
      conjunction: "and",
      conditions: [
        onName,
        onSalary,
        { conjunction: "or", conditions: [onSalary, onName] },
      ],
    },
    sort: [
      { column: "salary", direction: "desc" },
      { column: "name", direction: "asc" },
    ],
    groupBy: [{ column: "salary", direction: "asc" }],
    fieldOrder: ["name", "salary", "team"],
    hiddenFields: ["salary"],
    columnWidths: { name: 200, salary: 120 },
    aggregations: { salary: "sum" },
    color: {
      mode: "rules",
      rules: [
        {
          color: "red",
          filter: { conjunction: "and", conditions: [onSalary] },
        },
        {
          color: "blue",
          filter: { conjunction: "and", conditions: [onName, onSalary] },
        },
      ],
    },
    stackColumn: "salary",
    collapsedStacks: ["91234"],
    coverColumn: "salary",
    cardFields: ["name", "salary"],
    form: {
      title: "Ask",
      fields: [
        {
          column: "name",
          showIf: { conjunction: "and", conditions: [onSalary] },
        },
        { column: "salary", label: "Pay", required: true },
      ],
    },
  });

  it("says nothing of a hidden field to the reader", () => {
    const seen = viewConfigForReader(stored, hidden);
    const text = JSON.stringify(seen);
    expect(text).not.toContain("salary");
    expect(text).not.toContain("91234");
    expect(text).not.toContain("Pay");
    expect(seen.fieldOrder).toEqual(["name", "team"]);
    expect(seen.collapsedStacks).toBeUndefined();
  });

  it("gives everything back when nothing is hidden", () => {
    expect(viewConfigForReader(stored, new Set())).toEqual(stored);
    expect(keepUnseenParts(stored, { sort: [] }, nothing, ["sort"])).toEqual({
      sort: [],
    });
  });

  it("keeps a stack's folded values when the stack stays visible", () => {
    const config = normalizeViewConfig({
      stackColumn: "team",
      collapsedStacks: ["North"],
    });
    expect(viewConfigForReader(config, hidden).collapsedStacks).toEqual([
      "North",
    ]);
  });

  it("loses nothing when a reader saves back what they saw", () => {
    const seen = viewConfigForReader(stored, hidden);
    expect(keepUnseenParts(stored, seen, unseen, "all")).toEqual(stored);
  });

  it("keeps every other setting when one is patched", () => {
    const seen = viewConfigForReader(stored, hidden);
    const sent = applyViewConfigPatch(stored, { rowHeight: "tall" });
    const kept = keepUnseenParts(stored, sent, unseen, ["rowHeight"]);
    expect(kept).toEqual({ ...stored, rowHeight: "tall" });
    expect(seen.rowHeight).toBeUndefined();
  });

  it("puts what the reader cannot see back into what they changed", () => {
    const seen = viewConfigForReader(stored, hidden);
    const sent: ViewConfig = {
      ...seen,
      filter: {
        conjunction: "and",
        conditions: [{ column: "team", op: "is", value: "North" }],
      },
      sort: [{ column: "team", direction: "asc" }],
      fieldOrder: ["team", "name"],
      columnWidths: { name: 300 },
      form: {
        title: "Ask again",
        fields: [
          {
            column: "name",
            showIf: {
              conjunction: "and",
              conditions: [{ column: "team", op: "is", value: "North" }],
            },
          },
        ],
      },
    };
    const kept = keepUnseenParts(stored, sent, unseen, "all");
    const conditions = kept.filter?.conditions ?? [];
    expect(conditions).toContainEqual({
      column: "team",
      op: "is",
      value: "North",
    });
    expect(conditions).toContainEqual(onSalary);
    expect(conditions).toContainEqual({
      conjunction: "or",
      conditions: [onSalary],
    });
    expect(conditions).not.toContainEqual(onName);
    expect(kept.sort).toContainEqual({ column: "salary", direction: "desc" });
    expect(kept.fieldOrder).toContain("salary");
    expect(kept.columnWidths).toEqual({ name: 300, salary: 120 });
    expect(kept.aggregations).toEqual({ salary: "sum" });
    expect(kept.stackColumn).toBe("salary");
    expect(kept.coverColumn).toBe("salary");
    expect(kept.color).toEqual(stored.color);
    const salaryField = kept.form?.fields?.find((f) => f.column === "salary");
    expect(salaryField?.label).toBe("Pay");
    const nameField = kept.form?.fields?.find((f) => f.column === "name");
    expect(JSON.stringify(nameField?.showIf)).toContain("salary");
    expect(JSON.stringify(nameField?.showIf)).toContain("team");
  });

  it("keeps an alternative on a hidden field in an either-or filter", () => {
    const either = normalizeViewConfig({
      filter: { conjunction: "or", conditions: [onName, onSalary] },
    });
    const sent: ViewConfig = {
      filter: {
        conjunction: "or",
        conditions: [{ column: "team", op: "is", value: "North" }],
      },
    };
    const kept = keepUnseenParts(either, sent, unseen, ["filter"]);
    expect(kept.filter?.conjunction).toBe("or");
    expect(kept.filter?.conditions).toContainEqual(onSalary);
    expect(kept.filter?.conditions).toContainEqual({
      column: "team",
      op: "is",
      value: "North",
    });
  });

  it("takes a setting the reader chose on a field they see", () => {
    const seen = viewConfigForReader(stored, hidden);
    const kept = keepUnseenParts(
      stored,
      { ...seen, stackColumn: "team" },
      unseen,
      ["stackColumn"],
    );
    expect(kept.stackColumn).toBe("team");
  });

  it("drops what a reader names of a field hidden from them", () => {
    const plain = normalizeViewConfig({ sort: [] });
    const kept = keepUnseenParts(
      plain,
      {
        filter: { conjunction: "and", conditions: [onSalary] },
        sort: [{ column: "salary", direction: "asc" }],
        stackColumn: "salary",
        cardFields: ["salary", "name"],
      },
      unseen,
      "all",
    );
    expect(JSON.stringify(kept)).not.toContain("salary");
    expect(kept.cardFields).toEqual(["name"]);
  });
});

describe("withPageSettings (a view printed as it is shown)", () => {
  const stored: ViewConfig = {
    filter: {
      conjunction: "and",
      conditions: [{ column: "status", op: "is", value: "Open" }],
    },
    sort: [{ column: "due", direction: "asc" }],
    hiddenFields: ["notes"],
    rowHeight: "tall",
  };

  it("keeps what is stored when the page holds nothing of its own", () => {
    expect(withPageSettings(stored, undefined)).toEqual(stored);
    expect(withPageSettings(stored, {})).toEqual(stored);
  });

  it("puts each part the page holds in the place of the stored one, whole", () => {
    expect(
      withPageSettings(stored, {
        rows: { sort: [{ column: "due", direction: "desc" }] },
        layout: { fieldOrder: ["due"] },
      }),
    ).toEqual({
      sort: [{ column: "due", direction: "desc" }],
      fieldOrder: ["due"],
      rowHeight: "tall",
    });
  });

  it("refuses a setting that chooses nothing of the rows or the fields", () => {
    expect(
      pageSettingsSchema.safeParse({ layout: { rowHeight: "tall" } }).success,
    ).toBe(false);
    expect(pageSettingsSchema.safeParse({ search: "x" }).success).toBe(false);
  });
});
