import { expect, test } from "./journey";
import {
  accessibilityViolations,
  signUpWithTable,
  watchPolicy,
} from "./setup.ts";

// Menus, popovers, and dialogs by keyboard (ADR 0012): each opens with its
// role, moves focus into itself, and closes with Escape.
test("menus, submenus, a context menu, and a popover work from the keyboard", async ({
  page,
}) => {
  const blocked = watchPolicy(page);
  await signUpWithTable(page, "Menu User");

  // A page has one main part, and the keyboard's first stop leads to it,
  // past the navigation.
  await page.reload();
  await expect(page.getByRole("grid")).toBeVisible();
  const main = page.getByRole("main");
  await expect(main).toHaveCount(1);
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to the content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(main).toBeFocused();
  await page.keyboard.press("Tab");
  expect(
    await main.evaluate(
      (element) =>
        element !== document.activeElement &&
        element.contains(document.activeElement),
    ),
  ).toBe(true);

  // Under the pointer, a base's line shows its small buttons (pin it,
  // its menu): each is a target of 24 pixels.
  await page
    .getByRole("navigation", { name: "Bases" })
    .getByRole("link", { name: "Lab", exact: true })
    .hover();
  await expect(page.getByRole("button", { name: "Pin Lab" })).toBeVisible();
  expect(await accessibilityViolations(page)).toEqual([]);

  await page.getByRole("button", { name: "Menu User" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.getByRole("menuitem", { name: "Theme" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("menuitem", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("menu")).toBeHidden();

  await page.getByRole("button", { name: "New view" }).click();
  await expect(page.getByRole("menuitem", { name: "Kanban" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  // The keyboard is back on the button, which shows it: a ring is drawn.
  await expect(page.getByRole("button", { name: "New view" })).toBeFocused();
  await expect(page.getByRole("button", { name: "New view" })).toHaveCSS(
    "outline-style",
    "solid",
  );
  // So does the button that closes a dialog.
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Go to…" });
  await expect(palette.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(palette.getByRole("button", { name: "Close" })).toBeFocused();
  await expect(palette.getByRole("button", { name: "Close" })).toHaveCSS(
    "outline-style",
    "solid",
  );
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();

  await page.getByRole("button", { name: "Add a row", exact: true }).click();
  await page
    .locator('[role="gridcell"][data-column="name"]')
    .first()
    .click({ button: "right" });
  const actions = page.getByRole("menu", { name: "Actions" });
  await expect(actions).toBeVisible();
  await expect(actions.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(actions).toBeHidden();

  await page
    .getByRole("button", { name: /Filter/ })
    .first()
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();

  // French catalog loads; the chrome follows; the choice survives reload.
  await page.getByRole("button", { name: "Menu User" }).click();
  await page.getByRole("menuitem", { name: "Language" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("menuitem", { name: "Français" }).click();
  await expect(
    page.getByRole("button", { name: "Ajouter une ligne", exact: true }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Ajouter une ligne", exact: true }),
  ).toBeVisible();

  expect(blocked).toEqual([]);
});

// A phone, or a narrow window: the navigation folds away, opens over the
// page from its button, and closes with Escape, giving the page back. It
// makes an account, so it takes a client address of its own: sign-ups are
// counted per address, and the other journeys share theirs.
test.describe("a narrow screen", () => {
  test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.50" } });

  test("the navigation folds away on a narrow screen", async ({ page }) => {
    await signUpWithTable(page, "Narrow User", { gridTips: true });
    const navigation = page.locator("aside");
    await expect(navigation).toBeInViewport();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(navigation).not.toBeInViewport();
    // A phone has no room for a grid's columns: its rows are cards.
    const cards = page.getByRole("list", { name: "Rows" });
    await expect(cards).toBeVisible();
    await expect(page.getByRole("grid")).toHaveCount(0);

    // The grid's toolbar keeps one line, within the screen: the view's
    // settings fold behind one button, the filter and the search stay.
    const settings = page.getByRole("button", { name: "View settings" });
    await expect(settings).toHaveAttribute("aria-expanded", "false");
    const sort = page.getByRole("button", { name: "Sort", exact: true });
    await expect(sort).toHaveCount(0);
    const middle = async (name: string) => {
      const box = await page
        .getByRole("button", { name, exact: true })
        .boundingBox();
      return box
        ? { y: box.y + box.height / 2, right: box.x + box.width }
        : null;
    };
    const first = await middle("Add a row and open it");
    const last = await middle("Rules");
    expect(last?.y).toBeCloseTo(first?.y ?? 0, 0);
    expect(last?.right).toBeLessThanOrEqual(390);
    await settings.click();
    await expect(settings).toHaveAttribute("aria-expanded", "true");
    await sort.click();
    await expect(
      page.getByRole("button", { name: "Add a sort" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    expect(await accessibilityViolations(page)).toEqual([]);
    // Nor a header to its columns: a field's settings open from the list
    // of fields.
    await page.getByRole("button", { name: "Fields", exact: true }).click();
    await page
      .getByRole("button", { name: /^Edit the field / })
      .first()
      .click();
    const fieldSettings = page.getByRole("dialog", { name: "Edit field" });
    await expect(fieldSettings).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(fieldSettings).toBeHidden();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);

    // A row opens over the whole page, which waits under it until Escape.
    await page.getByRole("button", { name: "Add a row and open it" }).click();
    const row = page.getByRole("dialog", { name: "Row details" });
    await expect(row).toBeInViewport();
    expect(
      await cards.evaluate((list) => list.closest("[inert]") !== null),
    ).toBe(true);
    for (let step = 0; step < 3; step += 1) {
      await page.keyboard.press("Shift+Tab");
      expect(
        await row.evaluate((dialog) => dialog.contains(document.activeElement)),
      ).toBe(true);
    }
    expect(await accessibilityViolations(page)).toEqual([]);
    await row.getByRole("button", { name: "Close", exact: true }).click();
    await expect(row).toHaveCount(0);

    // A first visit's tip names the gesture a phone has: no keys there.
    const tip = page.getByRole("region", {
      name: "Tap a card to open the row.",
    });
    await expect(tip).toBeVisible();
    expect(await accessibilityViolations(page)).toEqual([]);
    await tip.getByRole("button", { name: "Hide the tips" }).click();
    await expect(tip).toHaveCount(0);

    // The row is a card, which opens it; the last card adds one.
    const items = cards.getByRole("listitem");
    await expect(items).toHaveCount(2);
    await items.first().getByRole("button").click();
    await expect(row).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(row).toHaveCount(0);
    await cards.getByRole("button", { name: "Add a row", exact: true }).click();
    await expect(row).toBeInViewport();
    await row.getByRole("button", { name: "Close", exact: true }).click();
    await expect(items).toHaveCount(3);
    expect(await accessibilityViolations(page)).toEqual([]);

    // A new row asked for first, and a form's fields, cover the screen.
    const baseId = /\/b\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
    const made = await page.request.post("/trpc/catalog.createTable", {
      data: {
        baseId,
        name: "Requests",
        columns: [
          { name: "title", label: "Title", fieldType: "text", required: true },
          { name: "detail", label: "Detail", fieldType: "text" },
        ],
      },
    });
    expect(made.ok(), await made.text()).toBe(true);
    const tableId = (
      (await made.json()) as { result: { data: { id: string } } }
    ).result.data.id;
    const formView = await page.request.post("/trpc/catalog.createView", {
      data: { tableId, name: "Request form", viewType: "form" },
    });
    expect(formView.ok(), await formView.text()).toBe(true);
    const viewId = (
      (await formView.json()) as { result: { data: { id: string } } }
    ).result.data.id;
    // A field shown on the answer to a field deleted for good since: its
    // condition can no longer be met, so it stays hidden and says why.
    const held = await page.request.post("/trpc/catalog.updateView", {
      data: {
        viewId,
        patch: {
          form: {
            fields: [
              { column: "title" },
              {
                column: "detail",
                showIf: {
                  conjunction: "and",
                  conditions: [
                    { column: "ag_removed", op: "is", value: "other" },
                  ],
                },
              },
            ],
          },
        },
      },
    });
    expect(held.ok(), await held.text()).toBe(true);
    const whole = { x: 0, y: 0, width: 390, height: 844 };
    await page.goto(`/b/${baseId}/t/${tableId}`);
    await cards.getByRole("button", { name: "Add a row", exact: true }).click();
    const newRow = page.getByRole("dialog", { name: "New row" });
    await expect(newRow.getByLabel("Title")).toBeVisible();
    expect(await newRow.boundingBox()).toEqual(whole);
    expect(await accessibilityViolations(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(newRow).toHaveCount(0);
    await page.goto(`/b/${baseId}/t/${tableId}/${viewId}`);
    await expect(
      page.getByRole("textbox", { name: "Title", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Detail", exact: true }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Form fields" }).click();
    const fields = page.getByRole("dialog", { name: "Form fields" });
    await expect(fields.getByLabel("Submit button label")).toBeVisible();
    await expect(
      fields.getByText(
        "Its condition reads a field that was deleted: it is hidden until its condition is set again.",
      ),
    ).toBeVisible();
    expect(await fields.boundingBox()).toEqual(whole);
    expect(await accessibilityViolations(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(fields).toHaveCount(0);

    const open = page.getByRole("button", { name: "Open the navigation" });
    await open.click();
    await expect(navigation).toBeInViewport();
    await expect(
      navigation.getByRole("link", { name: "AnyGridDB" }),
    ).toBeFocused();
    expect(await accessibilityViolations(page)).toEqual([]);

    await page.keyboard.press("Escape");
    await expect(navigation).not.toBeInViewport();
    await expect(open).toBeFocused();

    // Going to another page closes it too.
    await open.click();
    await navigation.getByRole("link", { name: "AnyGridDB" }).click();
    await expect(page.getByRole("heading", { name: /Hello/ })).toBeVisible();
    await expect(navigation).not.toBeInViewport();
  });
});

// A script refused for the number of requests, or lost on the way: the app
// never draws. The page itself then says so and offers to reload, with
// no script to run: it stayed blank.
test.describe("what the keyboard reaches in a dialog", () => {
  test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.77" } });

  test("a search that finds nothing, a help longer than the screen, and no eval asked", async ({
    page,
  }) => {
    // What the page's policy refuses, from its first script on.
    await page.addInitScript(() => {
      const seen: string[] = [];
      Object.assign(window, { policyFaults: seen });
      document.addEventListener("securitypolicyviolation", (event) => {
        seen.push(event.effectiveDirective);
      });
    });
    const policyFaults = () =>
      page.evaluate(
        () => (window as unknown as { policyFaults: string[] }).policyFaults,
      );
    await page.setViewportSize({ width: 1280, height: 1000 });
    await signUpWithTable(page, "Dialog User");
    await page.reload();
    await expect(page.getByRole("grid")).toBeVisible();
    expect(await policyFaults()).toEqual([]);
    // The policy itself still holds: a real eval is refused, and reported.
    // In a task of the page's own: what the test tool evaluates may eval.
    expect(
      await page.evaluate(
        () =>
          new Promise((done) => {
            setTimeout(() => {
              try {
                new Function("return 1")();
                done("ran");
              } catch {
                done("refused");
              }
            });
          }),
      ),
    ).toBe("refused");
    await expect.poll(policyFaults).toContain("script-src");

    // A search with no result says so, and leaves no listbox without options.
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Go to…" });
    const search = palette.getByRole("combobox");
    await expect(search).toBeFocused();
    await expect(palette.getByRole("option").first()).toBeVisible();
    await search.fill("nothing goes by this name");
    await expect(palette.getByRole("status")).toContainText("No results");
    await expect(palette.getByRole("listbox")).toHaveCount(0);
    expect(await accessibilityViolations(page)).toEqual([]);
    // With results again, the list has its options and its arrows.
    await search.fill("");
    await expect(palette.getByRole("status")).not.toContainText("No results");
    await expect(palette.getByRole("option").first()).toBeVisible();
    const chosen = palette.locator('[role="option"][aria-selected="true"]');
    const before = await chosen.textContent();
    await page.keyboard.press("ArrowDown");
    await expect(chosen).not.toHaveText(before ?? "");
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);

    // A help that fits adds no stop to the keyboard's way through it.
    await page.keyboard.press("?");
    const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await expect(help).toContainText("Fill down");
    await expect(help).toContainText("The field's menu");
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
    await expect(help.getByRole("group")).toHaveCount(0);

    // On a phone it overflows: Tab reaches it, and the keys read it to its end.
    await page.setViewportSize({ width: 390, height: 640 });
    const area = help.getByRole("group", { name: "Keyboard shortcuts" });
    await expect(area).toHaveAttribute("tabindex", "0");
    await expect(async () => {
      await page.keyboard.press("Tab");
      await expect(area).toBeFocused({ timeout: 200 });
    }).toPass();
    await page.keyboard.press("End");
    await expect
      .poll(() =>
        area.evaluate(
          (element) =>
            element.scrollTop + element.clientHeight >=
            element.scrollHeight - 1,
        ),
      )
      .toBe(true);
    expect(await accessibilityViolations(page)).toEqual([]);
  });
});

test.describe("a page whose scripts do not arrive", () => {
  test("says it is late and offers to reload, in the reader's language", async ({
    page,
    browser,
  }) => {
    const late = page.getByText("AnyGridDB is taking a while to load");
    await page.route("**/assets/*.js", (route) => route.abort());
    await page.goto("/login");
    // Nothing at first: an app that draws in time shows no such word.
    await expect(late).toBeHidden();
    await expect(late).toBeVisible({ timeout: 15_000 });
    await expect(page.getByLabel("Email")).toHaveCount(0);
    expect(await accessibilityViolations(page)).toEqual([]);

    // The link is the page's own address: it reloads with nothing to run.
    await page.unroute("**/assets/*.js");
    await page.getByRole("link", { name: "reload the page" }).click();
    await expect(page.getByLabel("Email")).toBeVisible();
    await expect(late).toHaveCount(0);

    // A browser that asks for French reads it in French.
    const french = await browser.newContext({
      ignoreHTTPSErrors: true,
      locale: "fr-FR",
    });
    const other = await french.newPage();
    await other.route("**/assets/*.js", (route) => route.abort());
    await other.goto("/login");
    await expect(
      other.getByText("AnyGridDB met du temps à se charger"),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      other.getByText("AnyGridDB is taking a while to load"),
    ).toBeHidden();
    await french.close();
  });
});
