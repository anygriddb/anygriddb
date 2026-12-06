import { Plus } from "lucide-react";
import { describe, expect, it } from "vitest";
import { screenActions, type ScreenAction } from "./screen-actions";

const action = (id: string): ScreenAction => ({
  id,
  label: id,
  icon: Plus,
  run: () => undefined,
});

describe("screenActions", () => {
  it("offers what each drawn screen gives, read when asked", () => {
    const actions = screenActions();
    let table = [action("table.sort")];
    actions.add(() => table);
    actions.add(() => [action("view.share")]);
    table = [action("table.sort"), action("table.group")];
    expect(actions.read().map((item) => item.id)).toEqual([
      "table.sort",
      "table.group",
      "view.share",
    ]);
  });

  it("forgets a screen once it is gone", () => {
    const actions = screenActions();
    const remove = actions.add(() => [action("table.import")]);
    remove();
    expect(actions.read()).toEqual([]);
  });
});
