import { readFile } from "node:fs/promises";
import {
  expect,
  test,
  type Locator,
  type Page,
  type Request,
  type Route,
  type WebSocketRoute,
} from "./journey";
import {
  accessibilityViolations,
  pickFieldType,
  savedHere,
  signUpWithTable,
  watchPolicy,
} from "./setup.ts";

const nameCell = (page: Page) =>
  page.locator('[role="gridcell"][data-column="name"]').first();

/** Types `text` into the first name cell and waits for the save. */
async function typeName(page: Page, text: string) {
  await nameCell(page).click();
  const saved = page.waitForResponse(
    (response) => response.url().includes("rows.updateMany") && response.ok(),
  );
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  await saved;
}

/**
 * A dashboard of the open table's base, with one figure: its rows,
 * counted. Made through the server, as the page's session.
 */
async function countingDashboard(page: Page, name: string): Promise<void> {
  const ask = async (path: string, data: unknown) => {
    const response = await page.request.post(`/trpc/${path}`, { data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { result: { data: { id: string } } };
  };
  const made = await ask("dashboards.create", {
    baseId: /\/b\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "",
    name,
  });
  await ask("dashboards.upsertWidget", {
    dashboardId: made.result.data.id,
    title: "Rows",
    kind: "metric",
    x: 0,
    y: 0,
    w: 4,
    h: 3,
    config: {
      tableId: /\/t\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "",
      column: "name",
      fn: "count_all",
    },
  });
}

/** Opens a dashboard of the base whose page is open, and reads its figure. */
async function expectDashboardCounts(
  page: Page,
  name: string,
  rows: string,
): Promise<void> {
  await page
    .getByRole("navigation", { name: "Base", exact: true })
    .getByRole("link", { name: "Dashboards" })
    .click();
  await page.getByRole("main").getByRole("link", { name }).click();
  await expect(
    page
      .getByRole("article")
      .filter({ has: page.getByRole("heading", { name: "Rows", exact: true }) })
      .getByText(rows, { exact: true }),
  ).toBeVisible();
}

/**
 * Turns the wheel over the heading `target` and waits for a box around
 * it to move. The shell clips overflow, so a page taller than the window
 * moves only when a box of its own scrolls; a script's scrollIntoView
 * would move a clipped box too, so this turns the wheel as a person does.
 */
async function expectWheelScrolls(page: Page, target: string) {
  const heading = page.getByRole("heading", { name: target, exact: true });
  await heading.hover();
  await page.mouse.wheel(0, 2000);
  await expect
    .poll(() =>
      heading.evaluate((element) => {
        let distance = 0;
        for (let box = element.parentElement; box; box = box.parentElement) {
          distance = Math.max(distance, box.scrollTop);
        }
        return distance;
      }),
    )
    .toBeGreaterThan(0);
}

test("signup, second factor, base, table, then a typed cell survives a reload", async ({
  page,
}) => {
  const blocked = watchPolicy(page);
  await signUpWithTable(page, "E2E User", { gridTips: true });

  // A first visit: once the table holds a row, tips over the grid say its
  // gestures, the keys named in the reader's language, until hidden.
  const tips = page.getByRole("region", { name: "Getting around the grid" });
  await expect(tips).toHaveCount(0);
  await page.getByRole("button", { name: "Add a row", exact: true }).click();
  await expect(tips.getByRole("listitem")).toHaveCount(5);
  await expect(tips).toContainText("Undo a change.");
  expect(await accessibilityViolations(page)).toEqual([]);
  await tips.getByRole("button", { name: "All shortcuts" }).click();
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help).toContainText("Esc");
  await expect(help).not.toContainText("Entrée");
  await page.keyboard.press("Escape");
  await expect(help).toHaveCount(0);

  // What the license asks an interface to show: no warranty, the license,
  // the source, and the licenses of the libraries the app is built with.
  await page.getByRole("button", { name: "E2E User" }).click();
  await page.getByRole("menuitem", { name: "About AnyGridDB" }).click();
  const about = page.getByRole("dialog", { name: "About AnyGridDB" });
  await expect(about).toContainText("no warranty");
  await expect(
    about.getByRole("link", { name: "Source code" }),
  ).toHaveAttribute("href", /^https:\/\//);
  expect(await accessibilityViolations(page)).toEqual([]);
  const license = await page.request.get("/license.txt");
  expect(await license.text()).toContain("GNU AFFERO GENERAL PUBLIC LICENSE");
  const libraries = await page.request.get("/third-party-licenses.txt");
  expect(await libraries.text()).toMatch(/^\d+ packages\.$/m);
  await page.keyboard.press("Escape");
  await expect(about).toHaveCount(0);

  await tips.getByRole("button", { name: "Hide the tips" }).click();
  await expect(tips).toHaveCount(0);

  const cell = page.locator('[role="gridcell"][data-column="name"]').first();
  await cell.click();

  // ARIA grid: focus stays on the grid, which names its active cell; the
  // arrows move that cell, and the selection follows.
  const grid = page.getByRole("grid");
  await expect(grid).toBeFocused();
  const first = await grid.getAttribute("aria-activedescendant");
  expect(first).toBeTruthy();
  await expect(page.locator(`[id="${first ?? ""}"]`)).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("ArrowRight");
  await expect(grid).not.toHaveAttribute("aria-activedescendant", first ?? "");
  await page.keyboard.press("ArrowLeft");
  await expect(grid).toHaveAttribute("aria-activedescendant", first ?? "");
  const saved = page.waitForResponse(
    (response) => response.url().includes("rows.updateMany") && response.ok(),
  );
  await page.keyboard.type("alpha");
  await page.keyboard.press("Enter");
  await saved;

  await page.reload();
  await expect(nameCell(page)).toContainText("alpha");
  await expect(tips).toHaveCount(0);

  // Realtime (ADR 0049). A second tab on the table: its link to the
  // server goes through this route, which the journey can cut.
  const other = await page.context().newPage();
  const blockedOther = watchPolicy(other);
  let cutOff = false;
  const links: Array<{ page: WebSocketRoute; server: WebSocketRoute }> = [];
  await other.routeWebSocket(/\/ws$/, (route) => {
    if (cutOff) {
      void route.close({ code: 1000 });
      return;
    }
    links.push({ page: route, server: route.connectToServer() });
  });
  await other.goto(page.url());
  await expect(nameCell(other)).toContainText("alpha");

  // A change in one tab shows in the other, without a reload.
  await typeName(page, "beta");
  await expect(nameCell(other)).toContainText("beta");

  // Cut off, the other tab misses the next change, and says so after 10 s.
  cutOff = true;
  for (const link of links.splice(0)) {
    await link.server.close();
    await link.page.close({ code: 1000 });
  }
  await typeName(page, "gamma");
  const banner = other.getByRole("status").filter({
    hasText: "Connection lost",
  });
  await expect(banner).toBeVisible({ timeout: 20_000 });
  await expect(nameCell(other)).toContainText("beta");
  expect(await accessibilityViolations(other)).toEqual([]);

  // Back: it re-reads what it shows, still without a reload.
  cutOff = false;
  await banner.getByRole("button", { name: "Reconnect now" }).click();
  await expect(banner).toBeHidden();
  await expect(nameCell(other)).toContainText("gamma");
  await other.close();

  // Rows keep the order people give them (ADR 0060): a row inserted above
  // another, a row moved up from its menu, the move undone.
  const names = page.locator('[role="gridcell"][data-column="name"]');
  await names.first().click({ button: "right" });
  expect(await accessibilityViolations(page)).toEqual([]);
  await page.getByRole("menuitem", { name: "Insert a row above" }).click();
  await expect(names).toHaveCount(2);
  await expect(names.nth(1)).toContainText("gamma");
  await names.nth(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move the row up" }).click();
  await expect(names.first()).toContainText("gamma");
  await names.first().click();
  await page.keyboard.press("Control+z");
  await expect(names.nth(1)).toContainText("gamma");
  // The empty row goes, so the grouping below counts what it did before.
  await names.first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete rows" }).click();
  await expect(names).toHaveCount(1);
  await expect(page.getByText("1 row deleted", { exact: true })).toBeVisible();
  await expect(nameCell(page)).toContainText("gamma");

  // Grouped, the grid shows every row of its view, past the first 1,000:
  // each header where the database says its group starts, the rows under
  // it read as they scroll. 600 rows to do, then 500 done, then "gamma",
  // which has no status.
  const tableId = /\/t\/([^/]+)/.exec(new URL(page.url()).pathname)?.[1] ?? "";
  const added = Array.from({ length: 1100 }, (_, index) => ({
    name: `n${String(index + 1).padStart(4, "0")}`,
    status: index < 600 ? "To do" : "Done",
  }));
  for (let start = 0; start < added.length; start += 500) {
    const status = await page.evaluate(
      async ([tableId, rows]) =>
        (
          await fetch("/trpc/rows.insertMany", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ tableId, rows }),
          })
        ).status,
      [tableId, added.slice(start, start + 500)] as const,
    );
    expect(status).toBe(200);
  }
  await page.getByRole("button", { name: "Group", exact: true }).click();
  await page.getByRole("button", { name: "Add a level" }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Field", { exact: true })
    .selectOption({ label: "Status" });
  await page.keyboard.press("Escape");
  const header = (label: string) =>
    grid
      .locator('[role="row"]')
      .filter({ has: page.locator("button[aria-expanded]") })
      .filter({ hasText: label });
  await expect(header("To do")).toContainText("600");
  const named = (text: string) =>
    page.locator('[role="gridcell"][data-column="name"]').filter({
      hasText: text,
    });
  // The grid measures its rows as they are drawn: scroll again until the
  // end stays in view.
  await expect(async () => {
    await grid.evaluate((element) => {
      element.scrollTo(0, element.scrollHeight);
    });
    await expect(named("n1100")).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await expect(named("gamma")).toBeVisible();
  // Folded, a group keeps its header and skips its rows: the next group
  // comes right under it.
  await grid.evaluate((element) => {
    element.scrollTo(0, 0);
  });
  const fold = header("To do").locator("button[aria-expanded]");
  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(header("Done")).toContainText("500");
  await expect(named("n0601")).toBeVisible();
  await expect(named("n0001")).toHaveCount(0);
  expect(await accessibilityViolations(page)).toEqual([]);

  // The home page picks up where the person left off: the table, how many
  // rows it holds, and who changed it last.
  await page.goto("/");
  const pickUp = page.getByRole("region", {
    name: "Pick up where you left off",
  });
  const samples = pickUp.getByRole("link", { name: /Samples/ });
  await expect(samples).toContainText(/rows/);
  await expect(samples).toContainText(/Changed .* by you/);
  await expect(page.getByRole("region", { name: "For you" })).toBeVisible();
  expect(await accessibilityViolations(page)).toEqual([]);

  // A base made from a template: its tables, their rows and links, a
  // calendar and a form; the tips, hidden once, stay hidden on its grids.
  const dialog = page.getByRole("dialog");
  const main = page.getByRole("main");
  await page.getByRole("button", { name: "New base" }).first().click();
  await main.getByRole("radio", { name: /^Events/ }).click();
  expect(await accessibilityViolations(page)).toEqual([]);
  await main.getByRole("button", { name: "Next", exact: true }).click();
  await expect(main.getByLabel("Base name")).toHaveValue("Events");
  expect(await accessibilityViolations(page)).toEqual([]);
  await main.getByRole("button", { name: "Create", exact: true }).click();
  const tables = page.getByRole("region", { name: "Tables" });
  await expect(tables.getByRole("link")).toHaveText([
    /Sessions/,
    /Venues/,
    /Attendees/,
  ]);
  await tables.getByRole("link", { name: /Sessions/ }).click();
  const titles = page.locator('[role="gridcell"][data-column="titre"]');
  await expect(titles).toHaveText([
    "Opening keynote",
    "Hands-on lab",
    "Closing panel",
  ]);
  await expect(
    page.locator('[role="gridcell"][data-column="lieu"]').first(),
  ).toContainText("Main hall");
  await expect(tips).toHaveCount(0);
  await expect(
    page.getByRole("navigation", { name: "Views" }).getByRole("link"),
  ).toHaveText(["Grid", "Calendar"]);
  // Its sample dates are counted from the day the base is made: the
  // calendar, which opens on this month, shows its sessions. Written as
  // dates, they were months away, and the page was empty.
  await page
    .getByRole("navigation", { name: "Views" })
    .getByRole("link", { name: "Calendar" })
    .click();
  for (const session of ["Opening keynote", "Hands-on lab", "Closing panel"]) {
    await expect(
      page.getByRole("button", { name: session, exact: true }),
    ).toBeVisible();
  }
  expect(await accessibilityViolations(page)).toEqual([]);

  expect(blocked).toEqual([]);
  expect(blockedOther).toEqual([]);
});

// A number field can refuse values under zero: the grid's editor marks
// such a value and does not send it, and the write itself refuses it
// whatever sends it (`assertCellValue`). Made required, it is filled
// before a row is added and never emptied. It makes an
// account, so it takes a client address of its own: sign-ups are counted
// per address, and the other journeys share theirs.
test.describe("a number field that refuses negatives, then empties", () => {
  test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.80" } });

  test("keeps them out of the grid", async ({ page }) => {
    const blocked = watchPolicy(page);
    await signUpWithTable(page, "Stock Keeper");

    await page.getByRole("button", { name: "Add a field" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Field name").fill("Stock");
    // A list with no option is not sent: the dialog says what it needs,
    // where it is given, and nothing is sent to be written. The page's
    // own timers may read meanwhile: a write is what counts.
    await pickFieldType(page, dialog, "Single select");
    let asked = 0;
    const count = (request: Request) => {
      if (request.method() !== "GET") asked += 1;
    };
    page.on("request", count);
    await dialog.getByRole("button", { name: "Create field" }).click();
    await expect(dialog.getByText("Add at least one option.")).toBeVisible();
    await expect(dialog.getByLabel("New option")).toBeFocused();
    await expect(dialog.getByLabel("New option")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(await accessibilityViolations(page)).toEqual([]);
    page.off("request", count);
    expect(asked).toBe(0);
    await pickFieldType(page, dialog, "Number");
    await dialog.getByLabel("Smallest value").fill("0");
    await dialog.getByRole("button", { name: "Create field" }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole("button", { name: "Add a row", exact: true }).click();
    const stock = page
      .locator('[role="gridcell"][data-column="stock"]')
      .first();
    await stock.click();
    await page.keyboard.type("-5");
    await page.keyboard.press("Enter");
    // The editor marks the value and keeps it out: nothing is written.
    const editor = page.getByRole("textbox", { name: "Stock" });
    await expect(editor).toHaveAttribute("aria-invalid", "true");
    await page.keyboard.press("Escape");
    await expect(editor).toBeHidden();
    await expect(stock).not.toContainText("5");

    await stock.click();
    const saved = page.waitForResponse(
      (response) => response.url().includes("rows.updateMany") && response.ok(),
    );
    await page.keyboard.type("5");
    await page.keyboard.press("Enter");
    await saved;
    await page.reload();
    await expect(
      page.locator('[role="gridcell"][data-column="stock"]').first(),
    ).toContainText("5");
    await expect(
      page.locator('[role="gridcell"][data-column="stock"]').first(),
    ).not.toContainText("-");

    // Required: a new row is filled before it is added, and no write
    // empties the field, the row from before included.
    await page.getByRole("button", { name: "Stock field menu" }).click();
    await page.getByRole("menuitem", { name: "Edit field" }).click();
    await dialog.getByLabel("Require a value in every row").check();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("columnheader", { name: /Stock ?, Value required/ }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Add a row", exact: true }).click();
    const newRow = page.getByRole("dialog", { name: "New row" });
    await newRow.getByRole("button", { name: "Add the row" }).click();
    // Said under the field it is about, which takes the keyboard.
    await expect(newRow.getByText("“Stock” is required")).toBeVisible();
    await expect(newRow.getByLabel("Stock")).toBeFocused();
    await expect(newRow.getByLabel("Stock")).toHaveAttribute(
      "aria-required",
      "true",
    );
    await expect(newRow.getByLabel("Stock")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(newRow.getByRole("alert")).toHaveText(
      "One field needs correcting, marked above.",
    );
    expect(await accessibilityViolations(page)).toEqual([]);
    await newRow.getByLabel("Stock").fill("3");
    await newRow.getByRole("button", { name: "Add the row" }).click();
    await expect(newRow).toBeHidden();
    const cells = page.locator('[role="gridcell"][data-column="stock"]');
    await expect(cells).toHaveCount(2);
    await expect(cells.nth(1)).toContainText("3");
    await cells.first().click();
    await page.keyboard.press("Delete");
    await expect(page.getByText("A value is required: Stock")).toBeVisible();
    await page.reload();
    await expect(cells.first()).toContainText("5");

    // A short text's pattern (ADR 0141): the dialog says a pattern it
    // cannot read, where it is typed; the grid marks a value that does not
    // fit, and the new row's dialog says the form the field takes.
    await page.getByRole("button", { name: "Add a field" }).click();
    await dialog.getByLabel("Field name").fill("Code");
    await dialog.getByLabel("Pattern").fill("AA-####\\");
    await dialog.getByRole("button", { name: "Create field" }).click();
    await expect(
      dialog.getByText("End the pattern on something other than a lone \\."),
    ).toBeVisible();
    await expect(dialog.getByLabel("Pattern")).toBeFocused();
    expect(await accessibilityViolations(page)).toEqual([]);
    await dialog.getByLabel("Pattern").fill("AA-####");
    await dialog.getByRole("button", { name: "Create field" }).click();
    await expect(dialog).toBeHidden();
    const code = page.locator('[role="gridcell"][data-column="code"]').first();
    await code.click();
    await page.keyboard.type("fr 12");
    await expect(page.getByRole("textbox", { name: "Code" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await page.keyboard.press("Escape");
    await code.click();
    const coded = page.waitForResponse(
      (response) => response.url().includes("rows.updateMany") && response.ok(),
    );
    await page.keyboard.type("fr-0012");
    await page.keyboard.press("Enter");
    await coded;
    await expect(code).toContainText("fr-0012");
    await page.getByRole("button", { name: "Add a row", exact: true }).click();
    await newRow.getByLabel("Stock").fill("1");
    await newRow.getByLabel("Code").fill("FR-12");
    await newRow.getByRole("button", { name: "Add the row" }).click();
    await expect(
      newRow.getByText("“Code” takes the form AA-####"),
    ).toBeVisible();
    await expect(newRow.getByLabel("Code")).toBeFocused();
    expect(await accessibilityViolations(page)).toEqual([]);
    await newRow.getByLabel("Code").fill("FR-0013");
    await newRow.getByRole("button", { name: "Add the row" }).click();
    await expect(newRow).toBeHidden();

    // The row's id as a field (ADR 0063): each row shows the id the API
    // takes, and no editor opens on it.
    await page.getByRole("button", { name: "Add a field" }).click();
    await dialog.getByLabel("Field name").fill("Ref");
    await pickFieldType(page, dialog, "Row id");
    await dialog.getByRole("button", { name: "Create field" }).click();
    await expect(dialog).toBeHidden();
    const refs = page.locator('[role="gridcell"][data-column="ref"]');
    await expect(refs).toHaveCount(3);
    await expect(refs.first()).toContainText(
      /[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/,
    );
    await refs.first().dblclick();
    await expect(page.getByRole("textbox", { name: "Ref" })).toHaveCount(0);
    expect(await accessibilityViolations(page)).toEqual([]);

    // A reason asked for every change is said in the header's name, as a
    // value required is, and not by its sign alone.
    await page.getByRole("button", { name: "Code field menu" }).click();
    await page.getByRole("menuitem", { name: "Edit field" }).click();
    await dialog.getByLabel("Require a reason for every change").check();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("columnheader", { name: /Code ?, Reason required/ }),
    ).toBeVisible();
    expect(blocked).toEqual([]);
  });
});

// A file of more rows than one batch of the import (ADR 0064): read from
// disk as its rows are written, every line arrives, and a key that comes
// back in a later batch updates the row an earlier one added. It makes an
// account, so it takes a client address of its own.
test.describe("a file of more rows than one batch", () => {
  test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.81" } });

  test("is imported line for line", async ({ page }) => {
    const blocked = watchPolicy(page);
    await signUpWithTable(page, "Ida Importer");
    await page.getByRole("button", { name: "Data", exact: true }).click();
    await page.getByRole("menuitem", { name: "Import a file" }).click();
    // The import is a page of steps: the file, its fields, a preview, the
    // result.
    const dialog = page.getByRole("main");
    const lines = Array.from(
      { length: 1_200 },
      (_, index) => `Item ${index + 1},first`,
    );
    lines.push("Item 3,again");
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "items.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(`Name,Notes\n${lines.join("\n")}\n`),
    });
    await expect(
      dialog.getByText(/items\.csv: 1,?201 rows found\./),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "See the preview" }).click();
    await dialog
      .getByLabel("Existing rows")
      .selectOption({ label: "Update when “Name” matches" });
    expect(await accessibilityViolations(page)).toEqual([]);
    await dialog.getByRole("button", { name: /Import 1,?201 rows/ }).click();
    await expect(
      dialog.getByText(/1,?200 rows added, 1 updated, 0 rejected\./),
    ).toBeVisible({ timeout: 60_000 });
    await expect(
      dialog.getByText(
        "1 line was replaced by a later line with the same key.",
      ),
    ).toBeVisible();
    expect(await accessibilityViolations(page)).toEqual([]);
    await dialog.getByRole("button", { name: "Open the table" }).click();
    await page.getByLabel("Search this view").fill("Item 3");
    const notes = page.locator('[role="gridcell"][data-column="notes"]');
    await expect(notes.first()).toContainText("again");
    expect(blocked).toEqual([]);
  });

  test("says how it read a file, and keeps what it holds", async ({ page }) => {
    await signUpWithTable(page, "Elsa Encodings");
    const openImport = async () => {
      await page.getByRole("button", { name: "Data", exact: true }).click();
      await page.getByRole("menuitem", { name: "Import a file" }).click();
      return page.getByRole("main");
    };
    const preview = (dialog: Locator) =>
      dialog.getByRole("button", { name: "See the preview" }).click();
    const finish = async (dialog: Locator) => {
      await dialog.getByRole("button", { name: /^Import 1 row/ }).click();
      await expect(
        dialog.getByText("1 row added, 0 updated, 0 rejected."),
      ).toBeVisible({ timeout: 30_000 });
      await dialog.getByRole("button", { name: "Open the table" }).click();
      await expect(page.getByRole("grid")).toBeVisible();
    };
    const names = page.locator('[role="gridcell"][data-column="name"]');

    // A link to this machine is refused before anything is asked of it.
    let dialog = await openImport();
    await dialog
      .getByLabel("Or import from a link")
      .fill("https://127.0.0.1/clients.csv");
    await dialog.getByRole("button", { name: "Read the link" }).click();
    await expect(
      dialog.getByText("Only a public HTTPS address can be read."),
    ).toBeVisible();

    // One column pasted, a comma in its value: one cell.
    await dialog
      .getByLabel("Or paste rows copied from a spreadsheet")
      .fill("Name\nDupont, Jean");
    await dialog.getByRole("button", { name: "Use the pasted data" }).click();
    await expect(dialog.getByText(/1 row found\./)).toBeVisible();
    await preview(dialog);
    await finish(dialog);
    await expect(names.filter({ hasText: "Dupont, Jean" })).toHaveCount(1);

    // A spreadsheet's file in Windows-1252 is read and said to be.
    dialog = await openImport();
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "latin.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Name\nH\xe9l\xe8ne\n", "latin1"),
    });
    await preview(dialog);
    await expect(dialog.getByText(/read as Windows-1252/)).toBeVisible();
    expect(await accessibilityViolations(page)).toEqual([]);
    await finish(dialog);
    await expect(names.filter({ hasText: "Hélène" })).toHaveCount(1);

    // An export's apostrophe leaves a text only when asked.
    dialog = await openImport();
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "guarded.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Name\n'-reste\n"),
    });
    await preview(dialog);
    const strip = dialog.getByRole("checkbox", {
      name: /Remove the apostrophe before/,
    });
    await expect(strip).not.toBeChecked();
    await strip.check();
    await finish(dialog);
    await expect(names.filter({ hasText: /^-reste$/ })).toHaveCount(1);
  });

  test("asks what a comma is and what comes first in a date, or refuses", async ({
    page,
  }) => {
    await signUpWithTable(page, "Dora Decimals");
    const tableId = tableOf(page);
    for (const [name, label, fieldType] of [
      ["qty", "Qty", "number"],
      ["due", "Due", "date"],
    ] as const) {
      await call(page, "catalog.addColumn", {
        tableId,
        name,
        label,
        fieldType,
        config: {},
      });
    }
    await page.reload();
    const closeReport = (dialog: Locator) =>
      dialog.getByRole("button", { name: "Open the table" }).click();
    const open = async (lines: string) => {
      await page.getByRole("button", { name: "Data", exact: true }).click();
      await page.getByRole("menuitem", { name: "Import a file" }).click();
      const dialog = page.getByRole("main");
      await dialog.locator('input[type="file"]').setInputFiles({
        name: "figures.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(`Name,Qty,Due\n${lines}`),
      });
      await dialog.getByRole("button", { name: "See the preview" }).click();
      const decimals = dialog.getByLabel(
        "What separates the decimals in this file?",
      );
      await expect(decimals).toBeVisible();
      return { dialog, decimals };
    };
    const lines = (name: string) =>
      `${name},"1,234",03/04/2026\n${name} 2,"12,5",13/04/2026\n`;

    // Nothing said: the line that reads two ways is refused, on its number.
    const unsaid = await open(lines("unsaid"));
    await expect(
      unsaid.dialog.getByText(
        "1 value can be read in two ways, such as 1,234.",
      ),
    ).toBeVisible();
    await expect(
      unsaid.dialog.getByLabel("What comes first in this file's dates?"),
    ).toHaveValue("");
    expect(await accessibilityViolations(page)).toEqual([]);
    await unsaid.dialog.getByRole("button", { name: "Import 2 rows" }).click();
    await expect(
      unsaid.dialog.getByText("1 row added, 0 updated, 1 rejected."),
    ).toBeVisible({ timeout: 60_000 });
    await expect(
      unsaid.dialog.getByText(/number reads two ways/),
    ).toBeVisible();
    await expect(unsaid.dialog.getByText(/date reads two ways/)).toBeVisible();
    await closeReport(unsaid.dialog);

    // Told both, the file reads as it was said.
    const told = await open(lines("told"));
    await told.decimals.selectOption({
      label: "A point: 1,234 is one thousand two hundred and thirty-four",
    });
    await told.dialog
      .getByLabel("What comes first in this file's dates?")
      .selectOption({ label: "The day: 03/04/2026 is 3 April" });
    await told.dialog.getByRole("button", { name: "Import 2 rows" }).click();
    await expect(
      told.dialog.getByText("2 rows added, 0 updated, 0 rejected."),
    ).toBeVisible({ timeout: 60_000 });
    await closeReport(told.dialog);
    const kept = (await readRows(page, tableId)).find(
      (row) => row.name === "told",
    );
    expect(kept).toMatchObject({ qty: "1234", due: "2026-04-03" });

    // Told a comma, a point before three digits is refused, and said first.
    const comma = await open(`comma,"1,234",\npoint,5.678,\n`);
    await comma.decimals.selectOption({
      label: "A comma: 1,234 is one point two three four",
    });
    await expect(
      comma.dialog.getByText(/1 value such as 1\.234 reads two ways/),
    ).toBeVisible();
    await comma.dialog.getByRole("button", { name: "Import 2 rows" }).click();
    await expect(
      comma.dialog.getByText("1 row added, 0 updated, 1 rejected."),
    ).toBeVisible({ timeout: 60_000 });
    await expect(
      comma.dialog.getByText(/write it 1234 or 1,234/),
    ).toBeVisible();
    await closeReport(comma.dialog);
    const rows = await readRows(page, tableId);
    expect(rows.find((row) => row.name === "comma")?.qty).toBe("1.234");
    expect(rows.some((row) => row.name === "point")).toBe(false);
  });
});

// A base kept for later, two ways. A restore point keeps it on the
// instance as it was (ADR 0077): restored, it comes back as a new base
// beside the first, which keeps what was written since. Its backup file
// is kept elsewhere, and makes the base again wherever it is imported.
// Both make an account, so they take a client address of their own.
test.describe("a base kept for later", () => {
  test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.82" } });

  test("a restore point brings the base back as it was, beside it", async ({
    page,
  }) => {
    const blocked = watchPolicy(page);
    await signUpWithTable(page, "Rhea Restorer");
    const table = page.url();
    const base = /\/b\/[^/]+/.exec(table)?.[0] ?? "";
    await page.getByRole("button", { name: "Add a row", exact: true }).click();
    await typeName(page, "Before");
    // A comment on the row, which the point keeps with it.
    const panel = page.getByRole("complementary", { name: "Row details" });
    const expandRow = async () => {
      await nameCell(page).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Expand row" }).click();
    };
    await expandRow();
    await panel
      .getByLabel("Comment", { exact: true })
      .fill("Kept with the row");
    await panel.getByRole("button", { name: "Comment", exact: true }).click();
    await expect(panel.getByText("Kept with the row")).toBeVisible();
    await panel.getByRole("button", { name: "Close" }).click();
    // The table goes into a folder, which the point keeps too.
    await page.getByRole("button", { name: "Add a folder" }).click();
    await page.getByLabel("Folder name").fill("Field work");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: "Table actions" }).click();
    await page.getByRole("menuitem", { name: "Move to Field work" }).click();
    const folders = page.getByRole("button", { name: "Collapse Field work" });
    await expect(folders).toHaveCount(1);
    // Every base folds at once, and stays folded after a reload; opened
    // again, its folder is as it was left.
    await page.getByRole("button", { name: "Collapse all bases" }).click();
    await expect(folders).toHaveCount(0);
    await page.reload();
    const expand = page.getByRole("button", { name: "Expand all bases" });
    await expect(expand).toBeVisible();
    await expand.click();
    await expect(folders).toHaveCount(1);
    // And a dashboard, which the point keeps as well.
    await countingDashboard(page, "Follow-up");

    await page.goto(`${base}/settings`);
    await page.getByLabel("Note (optional)").fill("Before the change");
    await page.getByRole("button", { name: "Make a restore point" }).click();
    await expect(
      page.getByText("Restore point made", { exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    const point = page
      .getByRole("listitem")
      .filter({ hasText: "Before the change" });
    await expect(point).toContainText("1 row");
    // Its size, in the binary units of the reader's language.
    await expect(point).toContainText(/ \d+(\.\d)? (B|KiB) · kept until /);
    expect(await accessibilityViolations(page)).toEqual([]);

    // Written after the point: the restore does not take it away.
    await page.goto(table);
    await typeName(page, "After");

    await page.goto(`${base}/settings`);
    await point.getByRole("button", { name: "Restore as a new base" }).click();
    await expect(page.getByText("Base restored, beside this one")).toBeVisible({
      timeout: 60_000,
    });
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Lab (restored)" }),
    ).toBeVisible();
    // Each base has the folder now: the first, and the one restored.
    await expect(folders).toHaveCount(2);
    const restored = page.url();
    await page
      .getByRole("region", { name: "Tables" })
      .getByRole("link", { name: /Samples/ })
      .click();
    await expect(nameCell(page)).toContainText("Before");
    // The row's comment came back on it.
    await expandRow();
    await expect(panel.getByText("Kept with the row")).toBeVisible();
    await panel.getByRole("button", { name: "Close" }).click();
    // Its dashboard came back too, and counts the restored base's row.
    await page.goto(restored);
    await expectDashboardCounts(page, "Follow-up", "1");
    expect(await accessibilityViolations(page)).toEqual([]);

    await page.goto(table);
    await expect(nameCell(page)).toContainText("After");

    // The first base's activity says who changed the cell, not to what.
    await page.goto(base);
    await page
      .getByRole("navigation", { name: "Base" })
      .getByRole("link", { name: "Activity" })
      .click();
    // Typed twice: both edits name the row as it reads now.
    await expect(
      page
        .getByText("Rhea Restorer changed Name of “After” in Samples")
        .first(),
    ).toBeVisible();
    await expect(
      page.getByText("Rhea Restorer created the table Samples"),
    ).toBeVisible();
    expect(await accessibilityViolations(page)).toEqual([]);
    expect(blocked).toEqual([]);
  });

  // Exported with its data from the base's settings, the file makes the
  // base again from "New base", its dashboard with it.
  test("a backup file makes the base again, with its rows and its dashboard", async ({
    page,
  }, testInfo) => {
    const blocked = watchPolicy(page);
    await signUpWithTable(page, "Fiona Filer");
    const base = /\/b\/[^/]+/.exec(page.url())?.[0] ?? "";
    await page.getByRole("button", { name: "Add a row", exact: true }).click();
    await typeName(page, "Kept");
    await countingDashboard(page, "Follow-up");

    await page.goto(`${base}/settings`);
    await page.getByRole("button", { name: "Export with data" }).click();
    await expect(page.getByText("Export ready")).toBeVisible({
      timeout: 60_000,
    });
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download", exact: true }).click();
    const file = testInfo.outputPath("lab.anygriddb.zip");
    await (await download).saveAs(file);

    await page.goto("/");
    await page.getByRole("button", { name: "New base" }).first().click();
    const main = page.getByRole("main");
    await main.getByRole("button", { name: "from a backup file" }).click();
    const chooser = page.waitForEvent("filechooser");
    await main.getByRole("button", { name: "Choose a file" }).click();
    await (await chooser).setFiles(file);
    // What the file holds is said before anything is made of it.
    await expect(main).toContainText(
      "File ready: 1 table, 1 dashboard, 1 row, 0 files.",
    );
    // The file names one member, the person importing it, who owns the
    // base they make: no role to give back, so nothing is asked.
    await expect(main.getByRole("checkbox")).toHaveCount(0);
    expect(await accessibilityViolations(page)).toEqual([]);
    await main.getByLabel("Base name").fill("Lab from its file");
    await main.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.getByText("Base created")).toBeVisible({
      timeout: 60_000,
    });
    // The page opens the base once it is in.
    await expect(
      page.getByRole("heading", { name: "Lab from its file" }),
    ).toBeVisible();
    await expectDashboardCounts(page, "Follow-up", "1");
    await page.goto(base);
    await page
      .getByRole("region", { name: "Tables" })
      .getByRole("link", { name: /Samples/ })
      .click();
    await expect(nameCell(page)).toContainText("Kept");
    expect(blocked).toEqual([]);
  });
});

// A workbook made a base (ADR 0078): a table exported as .xlsx comes back
// as a new base, its sheet a table with the same rows. It makes an
// account, so it takes a client address of its own.
test.describe("a workbook", () => {
  test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.83" } });

  test("becomes a base, each sheet kept a table", async ({ page }) => {
    const blocked = watchPolicy(page);
    await signUpWithTable(page, "Wendy Workbook");
    await page.getByRole("button", { name: "Add a row", exact: true }).click();
    await typeName(page, "Alpha");
    const tableId = /\/t\/([^/]+)/.exec(page.url())?.[1] ?? "";
    const bytes = await page.evaluate(async (id) => {
      const response = await fetch(
        `/api/export/${id}?format=xlsx&timeZone=UTC`,
      );
      return [...new Uint8Array(await response.arrayBuffer())];
    }, tableId);

    // The first page offers a spreadsheet: the new base's page opens on
    // a workbook.
    await page.goto("/welcome");
    const dialog = page.getByRole("main");
    await dialog.getByRole("button", { name: /^Import a spreadsheet/ }).click();
    await expect(page).toHaveURL(/from=spreadsheet/);
    // A link read with Enter, the page being one form: refused here,
    // before anything is asked of it, and the page stays on its step.
    await dialog
      .getByLabel("Or read it from a link")
      .fill("https://127.0.0.1/Samples.xlsx");
    await dialog.getByLabel("Or read it from a link").press("Enter");
    await expect(
      dialog.getByText("Only a public HTTPS address can be read."),
    ).toBeVisible();
    await expect(dialog.getByLabel("Base name")).toHaveCount(0);
    expect(await accessibilityViolations(page)).toEqual([]);
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "Samples.xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(bytes),
    });
    await expect(
      dialog.getByRole("checkbox", { name: /Samples/ }),
    ).toBeChecked();
    await expect(dialog.getByLabel("Base name")).toHaveValue("Samples");
    expect(await accessibilityViolations(page)).toEqual([]);
    await dialog.getByRole("button", { name: "Import" }).click();

    await expect(
      page.getByRole("heading", { level: 1, name: "Samples", exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await page
      .getByRole("region", { name: "Tables" })
      .getByRole("link", { name: /Samples/ })
      .click();
    await expect(nameCell(page)).toContainText("Alpha");
    expect(blocked).toEqual([]);
  });
});

// A gallery, a timeline, and a kanban's stacks read their rows as they
// scroll, and a map only the rows that have a place: none stops at a first
// page. A setting saved does not read the rows again. It makes an account,
// so it takes a client address of its own.
test.describe("a gallery, a timeline, a kanban, and a map past their first page", () => {
  test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.81" } });

  test("show every card, and every row that has a place", async ({ page }) => {
    const blocked = watchPolicy(page);
    await signUpWithTable(page, "Gallery Keeper");
    const tableId =
      /\/t\/([^/]+)/.exec(new URL(page.url()).pathname)?.[1] ?? "";
    for (const [name, fieldType] of [
      ["lat", "number"],
      ["lon", "number"],
      ["due", "date"],
    ] as const) {
      const status = await page.evaluate(
        async ([tableId, name, fieldType]) =>
          (
            await fetch("/trpc/catalog.addColumn", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ tableId, name, fieldType }),
            })
          ).status,
        [tableId, name, fieldType] as const,
      );
      expect(status).toBe(200);
    }
    // 1,100 cards, all due this month; the first 1,050 to do, and only the
    // last 100 have a place.
    const now = new Date();
    const due = `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, "0")}-15`;
    const added = Array.from({ length: 1100 }, (_, index) => ({
      name: `c${String(index + 1).padStart(4, "0")}`,
      due,
      ...(index < 1050 ? { status: "To do" } : {}),
      ...(index >= 1000
        ? { lat: String(40 + (index - 1000) / 10), lon: "2.35" }
        : {}),
    }));
    for (let start = 0; start < added.length; start += 500) {
      const status = await page.evaluate(
        async ([tableId, rows]) =>
          (
            await fetch("/trpc/rows.insertMany", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ tableId, rows }),
            })
          ).status,
        [tableId, added.slice(start, start + 500)] as const,
      );
      expect(status).toBe(200);
    }

    // An export job writes every row to its file as it reads them, then
    // the file downloads.
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Data", exact: true }).click();
    await page.getByRole("menuitem", { name: "Export view as CSV" }).click();
    const exported = await readFile(
      (await (await download).path()) ?? "",
      "utf8",
    );
    const lines = exported.split("\n");
    expect(lines).toHaveLength(1_101);
    expect(lines.at(-1)).toContain("c1100");

    // Printed whole, its 1,100 rows read at once, and drawn alone on the
    // sheets (ADR 0153). The print dialog is the browser's: it stands in.
    await page.evaluate(() => {
      window.print = () => {
        document.body.dataset.printed = "yes";
      };
    });
    await page.getByRole("button", { name: "Data", exact: true }).click();
    await page.getByRole("menuitem", { name: "Print the view" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
    const sheet = page.locator("[data-print-root]");
    await expect(sheet.locator("tbody tr")).toHaveCount(1_100);
    await expect(sheet.locator("header")).toContainText("1,100 rows");
    await expect(sheet.locator("header")).toContainText(
      "Printed by Gallery Keeper",
    );
    await expect(sheet.locator("tbody tr").last()).toContainText("c1100");
    await page.emulateMedia({ media: "print" });
    await expect(sheet).toBeVisible();
    await expect(page.locator("#root")).toBeHidden();
    await page.emulateMedia({ media: "screen" });
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await expect(sheet).toHaveCount(0);
    await expect(page.locator("#root")).toBeVisible();

    const newView = async (type: string) => {
      await page.getByRole("button", { name: "New view" }).click();
      await page.getByRole("menuitem", { name: type }).first().click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Create", exact: true })
        .click();
    };
    const card = (name: string) =>
      page.getByRole("button", { name: new RegExp(`^${name}`) });

    await newView("Gallery");
    await expect(card("c0001")).toBeVisible();
    const gallery = card("c0001").locator(
      "xpath=ancestor::div[contains(@class, 'overflow-y-auto')]",
    );
    await expect(async () => {
      await gallery.evaluate((element) => {
        element.scrollTo(0, element.scrollHeight);
      });
      await expect(card("c1100")).toBeVisible({ timeout: 2_000 });
    }).toPass();
    expect(await accessibilityViolations(page)).toEqual([]);

    // Sorted, the cards are read once, with the setting kept locally: its
    // save reads nothing more.
    let viewsAfterSave = false;
    let readsAfterSave = 0;
    let saving = false;
    page.on("response", (response) => {
      if (response.url().includes("catalog.updateView")) saving = true;
      else if (saving && response.url().includes("catalog.views")) {
        viewsAfterSave = true;
      }
    });
    page.on("request", (request) => {
      if (viewsAfterSave && request.url().includes("rows.read")) {
        readsAfterSave += 1;
      }
    });
    await page.getByRole("button", { name: "Sort", exact: true }).click();
    const sorted = page.waitForResponse(
      (response) =>
        response.url().includes("catalog.updateView") && response.ok(),
    );
    await page.getByRole("button", { name: "Add a sort" }).click();
    await sorted;
    saving = false;
    viewsAfterSave = false;
    const reversed = page.waitForResponse(
      (response) =>
        response.url().includes("catalog.updateView") && response.ok(),
    );
    await page.getByLabel("Order").selectOption("desc");
    await reversed;
    await page.keyboard.press("Escape");
    await expect(card("c1100")).toBeVisible();
    await expect.poll(() => viewsAfterSave).toBe(true);
    await page.waitForTimeout(1_000);
    expect(readsAfterSave).toBe(0);

    // The map reads the rows that have a place, past the first 1,000.
    await newView("Map");
    await expect(page.getByText("100 points")).toBeVisible();
    await expect(page.getByRole("button", { name: "c1001" })).toBeVisible();
    await expect(page.getByRole("button", { name: "c1100" })).toBeVisible();
    await expect(page.getByRole("button", { name: "c0001" })).toHaveCount(0);
    await expect(page.locator('span[title="c1100"]')).toBeVisible();
    expect(await accessibilityViolations(page)).toEqual([]);

    // The timeline reads every row of the period it shows, as it scrolls,
    // and none of the period before.
    await newView("Timeline");
    await expect(card("c0001").first()).toBeVisible();
    const timeline = card("c0001")
      .last()
      .locator("xpath=ancestor::div[contains(@class, 'overflow-auto')]");
    await expect(async () => {
      await timeline.evaluate((element) => {
        element.scrollTo(0, element.scrollHeight);
      });
      await expect(card("c1100").first()).toBeVisible({ timeout: 2_000 });
    }).toPass();
    expect(await accessibilityViolations(page)).toEqual([]);
    await page.getByRole("button", { name: "Previous period" }).click();
    await expect(page.getByText("No rows in this period.")).toBeVisible();
    await page.getByRole("button", { name: "Today" }).click();
    await expect(card("c0001").first()).toBeVisible();

    // A kanban's stack reads every card it counts, as it scrolls; a card
    // changed elsewhere moves to its new stack.
    await newView("Kanban");
    const todo = page.getByRole("region", { name: "To do" });
    await expect(todo.getByText("1,050", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("region", { name: "No value" }).getByText("50", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(todo.getByRole("button", { name: /^c0001/ })).toBeVisible();
    const stack = todo.locator("div.overflow-y-auto");
    await expect(async () => {
      await stack.evaluate((element) => {
        element.scrollTo(0, element.scrollHeight);
      });
      await expect(todo.getByRole("button", { name: /^c1050/ })).toBeVisible({
        timeout: 2_000,
      });
    }).toPass();
    expect(await accessibilityViolations(page)).toEqual([]);
    const first = await page.evaluate(
      async ([tableId]) => {
        const response = await fetch(
          `/trpc/rows.read?input=${encodeURIComponent(
            JSON.stringify({ tableId, limit: 1, search: "c0001" }),
          )}`,
        );
        const body = (await response.json()) as {
          result: { data: { rows: Array<{ id: string }> } };
        };
        return body.result.data.rows[0]?.id ?? "";
      },
      [tableId] as const,
    );
    const moved = await page.evaluate(
      async ([tableId, rowId]) =>
        (
          await fetch("/trpc/rows.updateMany", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              tableId,
              updates: [{ rowId, values: { status: "Done" } }],
            }),
          })
        ).status,
      [tableId, first] as const,
    );
    expect(moved).toBe(200);
    const done = page.getByRole("region", { name: "Done" });
    await expect(done.getByRole("button", { name: /^c0001/ })).toBeVisible();
    await expect(todo.getByText("1,049", { exact: true })).toBeVisible();

    // Every stack folded at once keeps its name and its count and shows
    // no card; opened again, the cards are back.
    await page
      .getByRole("button", { name: "Collapse all", exact: true })
      .click();
    await expect(done.getByRole("button", { name: /^c0001/ })).toHaveCount(0);
    await expect(todo.getByRole("button", { name: /^c\d{4}/ })).toHaveCount(0);
    await expect(page.getByText("1,049", { exact: true })).toBeVisible();
    expect(await accessibilityViolations(page)).toEqual([]);
    await page.getByRole("button", { name: "Expand all", exact: true }).click();
    await expect(done.getByRole("button", { name: /^c0001/ })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Collapse all", exact: true }),
    ).toBeVisible();

    // The kanban, made last, moved a place left from its menu.
    const tabs = page
      .getByRole("navigation", { name: "Views" })
      .getByRole("link");
    const before = await tabs.allTextContents();
    await page.getByRole("button", { name: "View actions" }).click();
    await page.getByRole("menuitem", { name: "Move left" }).click();
    await expect(tabs).toHaveText([
      ...before.slice(0, -2),
      before.at(-1) ?? "",
      before.at(-2) ?? "",
    ]);

    // What the view is for: on its name, not in a band over its rows.
    await page.getByRole("button", { name: "View actions" }).click();
    await page.getByRole("menuitem", { name: "Describe the view" }).click();
    const describing = page.getByRole("dialog", { name: "Describe the view" });
    await describing
      .getByLabel("What this view is for (empty: no description)")
      .fill("Cards by status, for the weekly review.");
    await describing.getByRole("button", { name: "Save", exact: true }).click();
    await expect(describing).toBeHidden();
    await expect(
      page.getByText("Cards by status, for the weekly review."),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "What this view is for" }).click();
    await expect(
      page
        .getByRole("dialog", { name: "What this view is for" })
        .getByText("Cards by status, for the weekly review."),
    ).toBeVisible();
    expect(await accessibilityViolations(page)).toEqual([]);
    await page.keyboard.press("Escape");

    expect(blocked).toEqual([]);
  });
});

// Puts earlier values back (ADR 0089). Its own address so parallel journeys
// do not share the auth rate-limit bucket.
test.describe("putting a value back", () => {
  test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.84" } });
  test("an earlier cell, base name, and widget title go back", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const blocked = watchPolicy(page);
    await signUpWithTable(page, "Earlier User");
    await page.getByRole("button", { name: "Add a row", exact: true }).click();
    await typeName(page, "alpha");
    await typeName(page, "beta");
    await expect(nameCell(page)).toContainText("beta");
    await page.keyboard.press(" ");
    await page.getByRole("tab", { name: "History" }).click();
    await page
      .getByRole("button", { name: "Put this value back" })
      .first()
      .click();
    await page.getByRole("button", { name: "Close" }).click();
    await expect(nameCell(page)).toContainText("alpha");

    await page.getByRole("button", { name: "Base actions" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const rename = page.getByRole("dialog", { name: "Rename base" });
    await rename.getByLabel("Base name").fill("Lab 2");
    await rename.getByRole("button", { name: "Save" }).click();
    await expect(rename).toHaveCount(0);
    await page.getByRole("button", { name: "Base actions" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const again = page.getByRole("dialog", { name: "Rename base" });
    await again
      .getByRole("button", { name: "Put this value back" })
      .first()
      .click();
    // The field, then what it was and what it became, written as English
    // writes them.
    await expect(again.getByText("Name: Lab 2 → Lab")).toBeVisible();
    await again.getByRole("button", { name: "Close" }).click();
    await expect(
      page
        .getByRole("navigation", { name: "Bases" })
        .getByRole("link", { name: "Lab", exact: true }),
    ).toBeVisible();

    await page.getByRole("link", { name: "Dashboards" }).click();
    await page.getByLabel("New dashboard").fill("Board");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    // A widget is changed while the dashboard is being edited.
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("button", { name: "Add a widget" }).click();
    const added = page.getByRole("dialog", { name: "Add a widget" });
    await added.getByLabel("Title", { exact: true }).fill("Orders");
    await added.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Orders" })).toBeVisible();
    await page.getByRole("button", { name: "Actions for Orders" }).click();
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
    const widget = page.getByRole("dialog", { name: "Edit the widget" });
    await widget.getByLabel("Title", { exact: true }).fill("Orders 2");
    await widget.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Orders 2" })).toBeVisible();
    await page.getByRole("button", { name: "Actions for Orders 2" }).click();
    await page.getByRole("menuitem", { name: "Earlier", exact: true }).click();
    const earlier = page.getByRole("dialog", { name: "Earlier" });
    // What was done and when are two words, to a screen reader too.
    await expect(
      earlier.getByText(/ edited \d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}/).first(),
    ).toBeVisible();
    await earlier.getByRole("button", { name: "Put this value back" }).click();
    await expect(earlier.getByText("Orders 2 → Orders")).toBeVisible();
    await earlier.getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("heading", { name: "Orders" })).toBeVisible();

    // A window shorter than the page: the board, the list of dashboards,
    // and the base's home each scroll with the wheel.
    await page.getByRole("button", { name: "Done editing" }).click();
    await page.setViewportSize({ width: 1280, height: 240 });
    await expectWheelScrolls(page, "Orders");
    await page.getByRole("link", { name: "Back" }).click();
    await expectWheelScrolls(page, "Dashboards of Lab");
    await page
      .getByRole("navigation", { name: "Bases" })
      .getByRole("link", { name: "Lab", exact: true })
      .click();
    await expectWheelScrolls(page, "Lab");
    expect(blocked).toEqual([]);
  });
});

// What is being typed, and what is copied, stays what it is while the
// rows move. Each journey makes an account: an address of its own.
test.describe("a cell being edited, as another person changes the rows", () => {
  test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.98" } });

  test("keeps its row, and gives the text back when the row is gone", async ({
    page,
    browser,
    baseURL,
  }) => {
    await signUpWithTable(page, "Row Keeper");
    const tableId = tableOf(page);
    const ids: string[] = [];
    for (const name of ["first", "second", "third", "fourth"]) {
      ids.push(await addRow(page, tableId, { name }));
    }
    await page.reload();
    await expect(nameCells(page)).toHaveCount(4);

    // The same account, in a browser of its own.
    const other = await browser.newContext({
      baseURL: baseURL ?? "",
      ignoreHTTPSErrors: true,
      extraHTTPHeaders: { "x-forwarded-for": "198.51.100.98" },
      storageState: await page.context().storageState(),
    });

    // A row above goes away: the open editor stays on its own row.
    await page.locator('[role="gridcell"][data-column="notes"]').nth(2).click();
    await page.keyboard.press("Enter");
    await page.keyboard.type("for the third");
    await other.request.post("/trpc/rows.deleteMany", {
      data: { tableId, rowIds: [ids[0]] },
    });
    await expect(nameCells(page)).toHaveCount(3);
    const editor = page.getByRole("textbox", { name: "Notes" });
    await expect(editor).toHaveValue("for the third");
    await expect(editor).toBeFocused();
    await page.keyboard.type(", still");
    const saved = page.waitForResponse(
      (response) => response.url().includes("rows.updateMany") && response.ok(),
    );
    // Notes is a long text: Enter is a new line there.
    await page.keyboard.press("ControlOrMeta+Enter");
    await saved;
    expect(await notesById(page, tableId)).toEqual({
      [ids[1] ?? ""]: null,
      [ids[2] ?? ""]: "for the third, still",
      [ids[3] ?? ""]: null,
    });

    // The edited row itself goes away: nothing lands anywhere else, and
    // what was typed is given back.
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("rows.updateMany")) writes.push(request.url());
    });
    await page.locator('[role="gridcell"][data-column="notes"]').nth(2).click();
    await page.keyboard.press("Enter");
    await page.keyboard.type("never saved");
    await other.request.post("/trpc/rows.deleteMany", {
      data: { tableId, rowIds: [ids[3]] },
    });
    await expect(
      page.getByText(
        "The row you were editing was deleted. Nothing was saved.",
      ),
    ).toBeVisible();
    await expect(page.getByText("What you typed: never saved")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Notes" })).toHaveCount(0);
    // The keys that follow start no edit of the row now in its place.
    await page.keyboard.type("more");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Notes" })).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(await notesById(page, tableId)).toEqual({
      [ids[1] ?? ""]: null,
      [ids[2] ?? ""]: "for the third, still",
    });
    expect(await accessibilityViolations(page)).toEqual([]);
    await other.close();

    // Scrolled far from its cell, down or across, an editor stays open.
    for (let index = 0; index < 12; index += 1) {
      await call(page, "catalog.addColumn", {
        tableId,
        name: `wide_${String(index)}`,
        label: `Wide ${String(index)}`,
        fieldType: "text",
      });
    }
    for (let index = 0; index < 60; index += 1) {
      await addRow(page, tableId, { name: `more ${String(index)}` });
    }
    await page.setViewportSize({ width: 800, height: 500 });
    await page.reload();
    await expect(nameCells(page).first()).toBeVisible();
    await page
      .locator('[role="gridcell"][data-column="notes"]')
      .first()
      .click();
    await page.keyboard.press("Enter");
    await page.keyboard.type("far away");
    const sheet = page.getByRole("grid");
    for (const [left, top] of [
      [0, 100_000],
      [100_000, 0],
    ] as const) {
      await sheet.evaluate((element, to) => element.scrollTo(to.left, to.top), {
        left,
        top,
      });
      await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue(
        "far away",
      );
    }
  });
});

test.describe("what is copied, pasted, and typed in the grid", () => {
  test.use({
    extraHTTPHeaders: { "x-forwarded-for": "198.51.100.99" },
    // Playwright grants these in Chromium alone: another browser refuses
    // to open a page asked for them, and is asked for none. The journeys
    // that read or write the clipboard from the page run in Chromium.
    permissions: async ({ browserName }, use) => {
      await use(
        browserName === "chromium" ? ["clipboard-read", "clipboard-write"] : [],
      );
    },
  });

  test("comes back exact, or is refused and counted", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "the clipboard is Chromium's alone");
    await signUpWithTable(page, "Exact Copier");
    const tableId = tableOf(page);
    for (const [name, fieldType, config] of [
      ["price", "number", { number: { precision: 2 } }],
      ["copy", "number", { number: { precision: 2 } }],
      ["spent", "duration", {}],
      ["again", "duration", {}],
      ["day", "date", {}],
      ["done", "boolean", {}],
    ] as const) {
      await call(page, "catalog.addColumn", {
        tableId,
        name,
        label: name,
        fieldType,
        config,
      });
    }
    const rowId = await addRow(page, tableId, {
      name: 'a"b',
      price: "1.23456789012",
      spent: 3661,
      day: "2026-03-14",
    });
    await page.reload();
    const cellOf = (column: string) =>
      page.locator(`[role="gridcell"][data-column="${column}"]`).first();
    await expect(cellOf("price")).toContainText("1.23");

    // From the keyboard: the figure shown rounded is written whole.
    await cellOf("price").click();
    await page.keyboard.press("ControlOrMeta+c");
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe("1.23");
    await cellOf("copy").click();
    await pasteAndSettle(page);
    expect((await rowById(page, tableId, rowId)).copy).toBe("1.23456789012");

    // From the menu, the same.
    await cellOf("spent").click();
    await cellOf("spent").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Copy", exact: true }).click();
    await cellOf("again").click();
    await pasteAndSettle(page);
    expect((await rowById(page, tableId, rowId)).again).toBe(3661);

    // Opened to be edited, a duration shows its seconds, which its cell
    // leaves out: an edit starts from the whole value.
    await expect(cellOf("spent")).toHaveText("1:01");
    await cellOf("spent").click();
    await page.keyboard.press("Enter");
    const spent = page.getByRole("textbox", { name: "spent", exact: true });
    await expect(spent).toHaveValue("1:01:01");
    await page.keyboard.press("Escape");
    await expect(spent).toBeHidden();

    // A text changed elsewhere is read as what it says.
    await page.evaluate(() => navigator.clipboard.writeText("2.50"));
    await cellOf("copy").click();
    await pasteAndSettle(page);
    expect((await rowById(page, tableId, rowId)).copy).toBe("2.5");

    // A quote stays one quote.
    await cellOf("name").click();
    await page.keyboard.press("ControlOrMeta+c");
    await cellOf("notes").click();
    await pasteAndSettle(page);
    expect((await rowById(page, tableId, rowId)).notes).toBe('a"b');

    // More than the sheet holds is counted.
    await page.evaluate(() =>
      navigator.clipboard.writeText("false\ty\tz\tu\tv\tw\tp\tq\tr\ts"),
    );
    await cellOf("done").click();
    await page.keyboard.press("ControlOrMeta+v");
    await expect(page.getByText(/9 pasted values have no place/)).toBeVisible();

    // A letter typed on a checkbox changes nothing; Enter does.
    await cellOf("done").click();
    await page.keyboard.press("y");
    await page.keyboard.press("n");
    expect((await rowById(page, tableId, rowId)).done ?? false).toBe(false);
    const toggled = page.waitForResponse(
      (response) => response.url().includes("rows.updateMany") && response.ok(),
    );
    await page.keyboard.press("Enter");
    await toggled;
    expect((await rowById(page, tableId, rowId)).done).toBe(true);

    // A date that does not exist is refused, by each way out of the cell.
    const refused = page.getByText(/“31\/04\/2026” does not exist/).first();
    for (const leave of ["Enter", "Tab"]) {
      await cellOf("day").click();
      await page.keyboard.press("Enter");
      await page.keyboard.type("31042026");
      await page.keyboard.press(leave);
      await expect(refused).toBeVisible();
      await page.keyboard.press("Escape");
    }
    await cellOf("day").click();
    await page.keyboard.press("Enter");
    await page.keyboard.type("31042026");
    await cellOf("notes").click();
    await expect(page.getByRole("spinbutton")).toHaveCount(0);
    expect((await rowById(page, tableId, rowId)).day).toBe("2026-03-14");

    // A letter opens the cell and writes nothing: the date stays.
    await cellOf("day").click();
    await page.keyboard.press("a");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("spinbutton")).toHaveCount(0);
    expect((await rowById(page, tableId, rowId)).day).toBe("2026-03-14");

    // A date that does exist, its day typed before its month, is kept.
    await cellOf("day").click();
    await page.keyboard.press("Enter");
    await page.keyboard.type("31032026");
    const dated = page.waitForResponse(
      (response) => response.url().includes("rows.updateMany") && response.ok(),
    );
    await page.keyboard.press("Enter");
    await dated;
    expect((await rowById(page, tableId, rowId)).day).toBe("2026-03-31");
  });

  test("reads what is pasted in the reader's language, or refuses it", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "the clipboard is Chromium's alone");
    await signUpWithTable(page, "Lena Language");
    const tableId = tableOf(page);
    for (const [name, fieldType] of [
      ["qty", "number"],
      ["stars", "rating"],
      ["day", "date"],
    ] as const) {
      await call(page, "catalog.addColumn", {
        tableId,
        name,
        label: name,
        fieldType,
        config: {},
      });
    }
    const rowId = await addRow(page, tableId, { name: "kept", qty: "5" });
    await page.reload();
    const cellOf = (column: string) =>
      page.locator(`[role="gridcell"][data-column="${column}"]`).first();
    const clip = (text: string) =>
      page.evaluate((value) => navigator.clipboard.writeText(value), text);
    await expect(cellOf("qty")).toContainText("5");

    await clip("1,234");
    await cellOf("qty").click();
    await pasteAndSettle(page);
    expect((await rowById(page, tableId, rowId)).qty).toBe("1234");

    // What does not fit is counted, and the cell stays as it was.
    await clip("x".repeat(4_001));
    await cellOf("name").click();
    await page.keyboard.press("ControlOrMeta+v");
    await expect(page.getByText(/1 cell skipped/).first()).toBeVisible();
    expect((await rowById(page, tableId, rowId)).name).toBe("kept");
    await clip("x".repeat(4_000));
    await cellOf("name").click();
    await pasteAndSettle(page);
    expect(String((await rowById(page, tableId, rowId)).name)).toHaveLength(
      4_000,
    );
    await clip("2.5");
    await cellOf("stars").click();
    await page.keyboard.press("ControlOrMeta+v");
    await expect(page.getByText(/1 cell skipped/).first()).toBeVisible();
    expect((await rowById(page, tableId, rowId)).stars ?? null).toBeNull();

    // English is written both ways: a date with two readings is refused.
    await clip("03/04/2026");
    await cellOf("day").click();
    await page.keyboard.press("ControlOrMeta+v");
    await expect(page.getByText(/1 date reads two ways/).first()).toBeVisible();
    expect((await rowById(page, tableId, rowId)).day ?? null).toBeNull();
    await clip("13/04/2026");
    await cellOf("day").click();
    await pasteAndSettle(page);
    expect((await rowById(page, tableId, rowId)).day).toBe("2026-04-13");

    // The same characters, in French, are a decimal.
    await page.evaluate(() => window.localStorage.setItem("ag_locale", "fr"));
    await page.reload();
    await expect(cellOf("qty")).toContainText("1");
    await clip("1,234");
    await cellOf("qty").click();
    await pasteAndSettle(page);
    expect((await rowById(page, tableId, rowId)).qty).toBe("1.234");

    // French puts the day first.
    await clip("03/04/2026");
    await cellOf("day").click();
    await pasteAndSettle(page);
    expect((await rowById(page, tableId, rowId)).day).toBe("2026-04-03");

    // Where a comma is the decimal, a point before three digits is refused.
    await clip("5.678");
    await cellOf("qty").click();
    await page.keyboard.press("ControlOrMeta+v");
    await expect(page.getByText(/1 nombre se lit/).first()).toBeVisible();
    expect((await rowById(page, tableId, rowId)).qty).toBe("1.234");

    // Typed, it is refused and said; the stored value opens with its comma.
    await cellOf("qty").click();
    await page.keyboard.press("Enter");
    const editor = page.getByRole("textbox", { name: "qty", exact: true });
    await expect(editor).toHaveValue("1,234");
    await editor.fill("5.678");
    await page.keyboard.press("Enter");
    await expect(
      page.getByText(/Écrivez-le 1234 ou 1,234/).first(),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    expect((await rowById(page, tableId, rowId)).qty).toBe("1.234");
  });

  test("adds one row for a double click, and two for two clicks", async ({
    page,
  }) => {
    await page.setExtraHTTPHeaders({ "x-forwarded-for": "198.51.100.100" });
    await signUpWithTable(page, "Double Clicker");
    await page.route("**/trpc/rows.insert*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      await route.continue();
    });
    const add = page.getByRole("button", { name: "Add a row", exact: true });
    await add.dblclick();
    await expect(nameCells(page)).toHaveCount(1);
    await expect(add).not.toHaveAttribute("aria-disabled", "true");
    await expect(nameCells(page)).toHaveCount(1);
    await add.click();
    await expect(nameCells(page)).toHaveCount(2);
  });

  test("a paste of more rows than one request is one step, kept up to a refusal", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "the clipboard is Chromium's alone");
    await page.setExtraHTTPHeaders({ "x-forwarded-for": "198.51.100.111" });
    await signUpWithTable(page, "Long Paster");
    const tableId = tableOf(page);
    await call(page, "catalog.addColumn", {
      tableId,
      name: "code",
      label: "code",
      fieldType: "text",
      unique: true,
    });
    // 600 rows, then one whose code a paste may not take again.
    for (let part = 0; part < 2; part += 1)
      await call(page, "rows.insertMany", {
        tableId,
        rows: Array.from({ length: 300 }, (_, index) => ({
          name: `Row ${part * 300 + index + 1}`,
        })),
      });
    await addRow(page, tableId, { name: "Holder", code: "Taken" });
    const codes = async () => {
      const input = encodeURIComponent(
        JSON.stringify({ tableId, offset: 0, limit: 1000, timeZone: "UTC" }),
      );
      const response = await page.request.get(`/trpc/rows.read?input=${input}`);
      const body = (await response.json()) as {
        result: { data: { rows: Array<{ code?: string | null }> } };
      };
      return body.result.data.rows.filter((row) => row.code).length;
    };
    await page.reload();
    const firstCode = page
      .locator('[role="gridcell"][data-column="code"]')
      .first();
    const paste = async (lines: string[]) => {
      await page.evaluate(
        (text) => navigator.clipboard.writeText(text),
        lines.join("\n"),
      );
      await firstCode.click();
      await page.keyboard.press("ControlOrMeta+v");
    };
    const lines = Array.from({ length: 600 }, (_, index) => `C${index + 1}`);

    // Written in two requests, undone at once.
    await paste(lines);
    await expect.poll(codes, { timeout: 30_000 }).toBe(601);
    await expect(firstCode).toHaveText("C1");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(codes, { timeout: 30_000 }).toBe(1);
    await expect(firstCode).toHaveText("");

    // The second request refused: the first stays written and shown, the
    // page says so, and undo takes it back.
    const refused = page.waitForResponse(
      (response) =>
        response.url().includes("rows.updateMany") && !response.ok(),
    );
    await paste(lines.map((line, index) => (index === 549 ? "Taken" : line)));
    await refused;
    await expect(
      page.getByText("The first 500 rows were saved, the others were not."),
    ).toBeVisible();
    await expect.poll(codes).toBe(501);
    await expect(firstCode).toHaveText("C1");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(codes, { timeout: 30_000 }).toBe(1);
  });
});

const nameCells = (page: Page) =>
  page.locator('[role="gridcell"][data-column="name"]');

/** The id of the table whose page is open. */
const tableOf = (page: Page) =>
  /\/t\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";

/** Calls the server as the page's session. */
async function call(page: Page, path: string, data: unknown) {
  const response = await page.request.post(`/trpc/${path}`, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as { result: { data: { id: string } } };
}

async function addRow(
  page: Page,
  tableId: string,
  values: Record<string, unknown>,
): Promise<string> {
  const made = await call(page, "rows.insert", { tableId, values });
  return made.result.data.id;
}

/** The rows as the server holds them. */
async function readRows(page: Page, tableId: string) {
  const input = encodeURIComponent(
    JSON.stringify({ tableId, offset: 0, limit: 100, timeZone: "UTC" }),
  );
  const response = await page.request.get(`/trpc/rows.read?input=${input}`);
  expect(response.ok(), await response.text()).toBe(true);
  const body = (await response.json()) as {
    result: { data: { rows: Array<Record<string, unknown> & { id: string }> } };
  };
  return body.result.data.rows;
}

async function rowById(page: Page, tableId: string, rowId: string) {
  const row = (await readRows(page, tableId)).find((item) => item.id === rowId);
  if (!row) throw new Error("no such row");
  return row;
}

async function notesById(page: Page, tableId: string) {
  return Object.fromEntries(
    (await readRows(page, tableId)).map((row) => [row.id, row.notes ?? null]),
  );
}

/** Pastes on the active cell and waits for what it writes. */
async function pasteAndSettle(page: Page) {
  const saved = page.waitForResponse(
    (response) => response.url().includes("rows.updateMany") && response.ok(),
  );
  await page.keyboard.press("ControlOrMeta+v");
  await saved;
}

// A table's circuit is edited from its own menu (ADR 0124, 0130): it
// starts from a shipped one, is named, saved, and its row moves along it
// from the row's panel, in the words of the circuit.
test("a table takes another status circuit, and a row moves along it", async ({
  page,
}) => {
  const blocked = watchPolicy(page);
  await signUpWithTable(page, "Circuit Keeper");
  const [, base = "", tableId = ""] =
    /^(.*\/b\/[^/]+)\/t\/([^/?]+)/.exec(page.url()) ?? [];

  await page.getByRole("button", { name: "Rules", exact: true }).click();
  await page.getByRole("menuitem", { name: "Status circuit" }).click();
  // The circuit is a page under the table's address.
  const editor = page.getByRole("main");
  await expect(page).toHaveURL(/\/circuit$/);
  await editor.getByLabel("Start from").selectOption("simple_review");
  await expect(editor.getByLabel("Name of state 2")).toHaveValue("In review");
  await editor
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Reviews");
  expect(await accessibilityViolations(page)).toEqual([]);
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(savedHere(editor)).toBeVisible();

  await page.goto(`${base}/t/${tableId}`);
  await page.getByRole("button", { name: "Add a row and open it" }).click();
  const panel = page.getByRole("complementary", { name: "Row details" });
  await panel.getByRole("button", { name: "More actions" }).click();
  await page
    .getByRole("menuitem", { name: "Submit the row for review" })
    .click();
  const status = panel.getByRole("region", { name: "Row status" });
  await expect(status).toContainText("In review");
  await status.getByRole("button", { name: "Approve" }).click();
  await expect(status).toContainText("Approved");
  await expect(status.getByRole("button", { name: "Approve" })).toHaveCount(0);

  // The row's state as a field (ADR 0133): each row's in the circuit's
  // words, no editor on it, and a filter that chooses among its states.
  await page.goto(`${base}/t/${tableId}`);
  await page.getByRole("button", { name: "Add a row", exact: true }).click();
  await page.getByRole("button", { name: "Add a field" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Field name").fill("State");
  await pickFieldType(page, dialog, "Row state");
  await dialog.getByRole("button", { name: "Create field" }).click();
  await expect(dialog).toBeHidden();
  const states = page.locator('[role="gridcell"][data-column="state"]');
  await expect(states).toHaveCount(2);
  await expect(states.first()).toContainText("Approved");
  await expect(states.nth(1)).toContainText("Draft");
  await states.first().dblclick();
  await expect(page.getByRole("textbox", { name: "State" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: /Filter/ })
    .first()
    .click();
  const filters = page.getByRole("dialog");
  await filters.getByRole("button", { name: "Add a condition" }).click();
  await filters.getByLabel("Field", { exact: true }).selectOption("state");
  await expect(
    filters.getByLabel("Value", { exact: true }).locator("option"),
  ).toHaveText(["—", "Draft", "In review", "Approved"]);
  await filters.getByLabel("Value", { exact: true }).selectOption("approved");
  expect(await accessibilityViolations(page)).toEqual([]);
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(states).toHaveCount(1);
  await expect(states.first()).toContainText("Approved");
  expect(blocked).toEqual([]);
});

test("a value typed is kept when the page is left at once", async ({
  page,
}) => {
  await signUpWithTable(page, "Quick Leaver");
  const table = page.url();
  const names = page.locator('[role="gridcell"][data-column="name"]');
  // The save went out a task later, behind the drawing of the value: an
  // address typed at once never sent it, one time in a few. Three tries.
  for (const name of ["Alpha", "Bravo", "Charlie"]) {
    const before = await names.count();
    await page.getByRole("button", { name: "Add a row", exact: true }).click();
    await names.nth(before).click();
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
    await names.nth(before).getByText(name, { exact: true }).waitFor();
    await page.goto("/");
    await page.goto(table);
    await expect(names.nth(before)).toHaveText(name);
  }
  // A value still being typed has not gone: closing the tab asks first,
  // and the page stays to send it.
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void dialog.dismiss();
  });
  await names.nth(0).click();
  await page.keyboard.type("Delta");
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => asked).toEqual(["beforeunload"]);
  expect(page.isClosed()).toBe(false);
  await page.keyboard.press("Enter");
  await expect(names.nth(0)).toHaveText("Delta");
  await page.reload();
  await expect(names.nth(0)).toHaveText("Delta");
});

test("two edits of a cell lost on the way show what it held", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": "198.51.100.112" });
  await signUpWithTable(page, "Cut Off");
  await addRow(page, tableOf(page), { name: "Kept" });
  await page.reload();
  const name = page.locator('[role="gridcell"][data-column="name"]').first();
  await expect(name).toHaveText("Kept");
  // The server out of reach for rows: both edits are held on their way,
  // then lost, and no read can say what the row holds. Lost only once the
  // second shows: lost as it is sent, the cell could be back before the
  // test looks.
  const held: Route[] = [];
  await page.route("**/trpc/rows.updateMany*", (route) => {
    held.push(route);
  });
  await page.route("**/trpc/rows.get*", (route) =>
    route.abort("internetdisconnected"),
  );
  for (const value of ["One", "Two"]) {
    await name.click();
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
    await expect(name).toHaveText(value);
  }
  await expect.poll(() => held.length).toBe(2);
  for (const each of held) await each.abort("internetdisconnected");
  await expect(name).toHaveText("Kept");
});
