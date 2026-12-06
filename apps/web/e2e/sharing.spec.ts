import { expect, test, type Page } from "./journey";
import pg from "pg";
import {
  accessibilityViolations,
  clusterUrl,
  enableTotp,
  mailedMessage,
  savedHere,
  signUp,
  signUpWithTable,
  uniqueStamp,
  watchPolicy,
} from "./setup";

/**
 * Addresses of their own: this journey makes two accounts, and sign-ups
 * are counted per client address, which the other journeys share.
 */
const from = (address: string) => ({
  ignoreHTTPSErrors: true,
  extraHTTPHeaders: { "x-forwarded-for": address },
});
/**
 * What a site's page says of a frame it was refused, and what its frames
 * ask the server from now on. A shared form is drawn from what it asks
 * (share.open): a frame that asks nothing runs no form. Read so in every
 * browser: Firefox puts a page of its own in a refused frame, which
 * nothing can look into.
 */
function frameTraffic(site: Page): { refused: string[]; asked: string[] } {
  const refused: string[] = [];
  const asked: string[] = [];
  site.on("console", (message) => {
    if (message.text().includes("frame-ancestors")) {
      refused.push(message.text());
    }
  });
  site.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/trpc/")) {
      asked.push(request.url());
    }
  });
  return { refused, asked };
}

test.use({
  extraHTTPHeaders: { "x-forwarded-for": "198.51.100.60" },
  // The last journey answers for two sites that frame a link. Chromium
  // takes them for public sites asking for a page of this machine, and
  // refuses that before any policy is read: a real site and its instance
  // are on the same side of that line, so the check is left out here.
  // Chromium's own switches: another browser refuses to start with them.
  launchOptions: [
    async ({ browserName }, use) => {
      await use(
        browserName === "chromium"
          ? {
              args: [
                "--ignore-certificate-errors",
                "--disable-features=LocalNetworkAccessChecks",
              ],
            }
          : {},
      );
    },
    { scope: "worker" },
  ],
});

// A role given to an address: the owner is told the same thing whether or
// not the address has an account, and the person who has one finds the
// invitation on their home page and accepts it there, without a link.
// The owner then keeps them to some rows and hides a field from them: the
// settings show the table as they read it, and their own grid agrees.
test("an owner invites an address, its account accepts, and reads what its permissions leave", async ({
  page,
  browser,
}) => {
  const blocked = watchPolicy(page);

  await signUpWithTable(page, "Olive Owner");
  const tableId = /\/t\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  const tablePath = new URL(page.url()).pathname;
  for (const column of [
    { name: "unit_price", label: "Unit price", fieldType: "number" },
    { name: "seller", label: "Seller", fieldType: "text" },
  ]) {
    const added = await page.request.post("/trpc/catalog.addColumn", {
      data: { tableId, ...column },
    });
    expect(added.ok(), await added.text()).toBe(true);
  }
  const filled = await page.request.post("/trpc/rows.insertMany", {
    data: {
      tableId,
      rows: [
        { name: "Chair", seller: "ada", unit_price: "120" },
        { name: "Desk", seller: "bob", unit_price: "480" },
        { name: "Lamp", seller: "ada", unit_price: "35" },
      ],
    },
  });
  expect(filled.ok(), await filled.text()).toBe(true);
  // The person invited already has an account, made in their own browser.
  // The owner comes first: an instance's first account administers it, and
  // an administrator is asked for a second factor before anything else.
  const own = await browser.newContext(from("198.51.100.61"));
  const guest = await own.newPage();
  const stamp = uniqueStamp();
  const guestEmail = `e2e-guest-${stamp}@example.com`;
  await signUp(guest, {
    email: guestEmail,
    name: `Guest ${stamp}`,
    password: "correct-horse-battery",
  });

  const base = /\/b\/[^/]+/.exec(page.url())?.[0] ?? "";

  // Not invited yet, the guest follows a link to each page of the base:
  // every one says the base is not shared with them, and asks nothing
  // about it. Only the base's own page did: the others stayed blank, or
  // offered to try again what the server had refused.
  const refused: string[] = [];
  const note = (response: { status(): number; url(): string }) => {
    if (response.status() >= 400) {
      refused.push(
        `${String(response.status())} ${new URL(response.url()).pathname}`,
      );
    }
  };
  guest.on("response", note);
  const nobody = "11111111-1111-4111-8111-111111111111";
  for (const path of [
    tablePath,
    `${base}/settings`,
    `${base}/activity`,
    `${base}/api`,
    `${base}/dashboards`,
    `${base}/dashboards/${nobody}`,
    base,
  ]) {
    await guest.goto(path);
    await expect(
      guest.getByText("This base does not exist or is not shared with you."),
    ).toBeVisible();
  }
  expect(refused).toEqual([]);
  guest.off("response", note);
  // In a base of one's own, a table or a dashboard that is not there is
  // said so too, the table without a word to the server.
  page.on("response", note);
  await page.goto(`${base}/t/${nobody}`);
  await expect(
    page.getByText("This table does not exist or is not shared with you."),
  ).toBeVisible();
  expect(refused).toEqual([]);
  page.off("response", note);
  await page.goto(`${base}/dashboards/${nobody}`);
  await expect(page.getByText("This dashboard does not exist.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);

  await page.goto(`${base}/settings`);
  await page.getByLabel("Invite by email").fill(guestEmail);
  // The role is named as the person will read it in the invitation.
  await page
    .locator("form", { has: page.getByLabel("Invite by email") })
    .getByRole("combobox", { name: "Role" })
    .selectOption({ label: "Commenter" });
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  // Not "Access granted": nothing says the address has an account.
  await expect(page.getByText(/^Invitation (emailed|created)$/)).toBeVisible();
  await expect(page.getByText(guestEmail)).toBeVisible();

  await guest.goto("/");
  const invitations = guest.getByRole("region", { name: "Invitations" });
  await expect(
    invitations.getByText("Olive Owner invites you to Lab as Commenter"),
  ).toBeVisible();
  expect(await accessibilityViolations(guest)).toEqual([]);
  await invitations.getByRole("button", { name: "Accept" }).click();
  await expect(guest.getByText("You joined Lab")).toBeVisible();
  await expect(invitations).toBeHidden();
  await expect(
    guest
      .getByRole("navigation", { name: "Bases" })
      .getByRole("link", { name: "Lab" }),
  ).toBeVisible();

  // A role given until a day (ADR 0146): asked the day, it says it misses
  // one, then lists it; "No end" takes it away.
  await page.goto(`${base}/settings`);
  await page
    .getByRole("button", { name: `No end for the role of Guest ${stamp}` })
    .click();
  const ending = page.getByRole("dialog", {
    name: `When does the role of Guest ${stamp} end?`,
  });
  await ending.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    ending.getByText("Choose the last day the role gives."),
  ).toBeVisible();
  await ending.getByRole("spinbutton").first().focus();
  await page.keyboard.type("31122030");
  expect(await accessibilityViolations(page)).toEqual([]);
  const saved = page.waitForResponse((response) =>
    response.url().includes("catalog.setRoleEnd"),
  );
  await ending.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await page
    .getByRole("button", {
      name: `Until 31/12/2030 for the role of Guest ${stamp}`,
    })
    .click();
  await page
    .getByRole("dialog", { name: `When does the role of Guest ${stamp} end?` })
    .getByRole("button", { name: "No end", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: `No end for the role of Guest ${stamp}` }),
  ).toBeVisible();

  // Their permissions on the table. The settings are opened anew: the
  // list of members arrives after the panel, and "View as" answers at
  // once for the member it shows, who is the guest, not the owner, whom
  // no permission restricts.
  await page.goto(`${base}/settings`);
  const rules = page.getByRole("region", { name: "Permissions on Samples" });
  await expect(
    rules.getByLabel("Whose permissions are set").getByRole("option"),
  ).toHaveText([`Guest ${stamp}`]);
  // Their role on the base gives the table whole: given table by table, a
  // rule may then narrow this one alone.
  await expect(
    rules.getByText(
      `Guest ${stamp} reaches this table through their role on the base`,
    ),
  ).toBeVisible();
  expect(await accessibilityViolations(page)).toEqual([]);
  await rules
    .getByRole("button", { name: "Give the role table by table" })
    .click();
  // Asked first, with what changes for the tables made later.
  const asked = page.getByRole("dialog", {
    name: `Give Guest ${stamp} their role table by table?`,
  });
  await expect(
    asked.getByText("a table made later is not theirs", { exact: false }),
  ).toBeVisible();
  expect(await accessibilityViolations(page)).toEqual([]);
  await asked.getByRole("button", { name: "Give it table by table" }).click();
  await expect(asked).toBeHidden();
  await rules.getByRole("button", { name: "View as" }).click();
  const preview = rules.getByRole("region", {
    name: `Preview: Guest ${stamp}`,
  });
  // Their role in words, and every row.
  await expect(preview.getByText("Commenter · 3 visible rows")).toBeVisible();
  expect(await accessibilityViolations(page)).toEqual([]);
  // Only the rows of one seller, and no price.
  await rules
    .getByLabel("Rows this member sees")
    .selectOption({ label: "Only the rows that match" });
  await rules.getByRole("button", { name: "Add a condition" }).click();
  await rules
    .getByLabel("Field", { exact: true })
    .selectOption({ label: "Seller" });
  // A condition without its value is not saved: left out, it would hide nothing.
  await rules.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText(
      "The condition on Seller has no value yet: give it one, or remove it.",
    ),
  ).toBeVisible();
  await rules.getByLabel("Value").fill("ada");
  await rules
    .getByLabel("What this member may do with Unit price")
    .selectOption({ label: "Hidden" });
  await expect(
    preview.getByText("Changes not saved yet are not in this preview."),
  ).toBeVisible();
  expect(await accessibilityViolations(page)).toEqual([]);
  await rules.getByRole("button", { name: "Save", exact: true }).click();
  await expect(savedHere(rules)).toBeVisible();
  // The table as they read it: two rows, the fields by their labels, none
  // to write, since a commenter writes no row.
  await expect(preview.getByText("Commenter · 2 visible rows")).toBeVisible();
  await expect(preview.getByRole("columnheader")).toHaveText([
    "Name (read only)",
    "Notes (read only)",
    "Status (read only)",
    "Seller (read only)",
  ]);
  await expect(preview.getByRole("cell", { name: "Chair" })).toBeVisible();
  await expect(preview.getByRole("cell", { name: "Lamp" })).toBeVisible();
  await expect(preview.getByRole("cell", { name: "Desk" })).toHaveCount(0);
  expect(await accessibilityViolations(page)).toEqual([]);

  // Their own grid agrees.
  await guest.goto(tablePath);
  await expect(guest.getByRole("gridcell", { name: "Chair" })).toBeVisible();
  await expect(guest.getByRole("gridcell", { name: "Lamp" })).toBeVisible();
  await expect(guest.getByRole("gridcell", { name: "Desk" })).toHaveCount(0);
  await expect(
    guest.getByRole("columnheader", { name: /Unit price/ }),
  ).toHaveCount(0);

  // A field on some of the rule's rows only: the seller on the chair's.
  await rules
    .getByLabel("Rows on which Seller is given")
    .selectOption({ label: "On the rows that match" });
  const seller = rules
    .getByRole("listitem")
    .filter({ has: page.getByLabel("Rows on which Seller is given") });
  await seller.getByRole("button", { name: "Add a condition" }).click();
  await seller.getByLabel("Field", { exact: true }).selectOption({
    label: "Name",
  });
  await seller.getByLabel("Value").fill("Chair");
  await expect(
    seller.getByText("On another row, Seller is hidden from them"),
  ).toBeVisible();
  expect(await accessibilityViolations(page)).toEqual([]);
  await rules.getByRole("button", { name: "Save", exact: true }).click();
  await expect(savedHere(rules)).toBeVisible();
  await guest.reload();
  await expect(guest.getByRole("gridcell", { name: "Lamp" })).toBeVisible();
  await expect(guest.getByRole("gridcell", { name: "ada" })).toHaveCount(1);
  // Hidden on the lamp's row, and said so: not an empty seller.
  await expect(
    guest.getByRole("gridcell", { name: "Seller: hidden on this row" }),
  ).toHaveCount(1);

  // Kept: opened again, the settings show the rule and the hidden field.
  await page.reload();
  await expect(rules.getByLabel("Rows this member sees")).toHaveValue("some");
  await expect(
    rules.getByLabel("What this member may do with Unit price"),
  ).toHaveValue("hide");
  await expect(rules.getByLabel("Rows on which Seller is given")).toHaveValue(
    "some",
  );
  // Cleared, they read every row and field again.
  await rules.getByRole("button", { name: "Clear restrictions" }).click();
  await expect(savedHere(rules)).toBeVisible();
  await guest.reload();
  await expect(guest.getByRole("gridcell", { name: "Desk" })).toBeVisible();
  await expect(
    guest.getByRole("columnheader", { name: /Unit price/ }),
  ).toBeVisible();

  // An owner who lowers their own role is asked first: nobody gives it
  // back to themselves. The guest, made an owner, gives it up. An owner
  // is asked for a second factor, so they set one up first.
  const roleOf = (who: typeof page) =>
    who
      .getByRole("listitem")
      .filter({ hasText: guestEmail })
      .getByRole("combobox", { name: "Role" });
  await guest.goto("/settings");
  await enableTotp(guest);
  await roleOf(page).selectOption({ label: "Owner" });
  await expect(roleOf(page)).toHaveValue("owner");
  await guest.goto(`${base}/settings`);
  await expect(roleOf(guest)).toHaveValue("owner");
  const refusedThem: string[] = [];
  guest.on("response", (response) => {
    if (response.status() >= 400) {
      refusedThem.push(
        `${String(response.status())} ${new URL(response.url()).pathname}`,
      );
    }
  });
  await roleOf(guest).selectOption({ label: "Editor" });
  const lowering = guest.getByRole("dialog", {
    name: "Stop being an owner of Lab?",
  });
  await expect(lowering).toContainText(
    "Only another owner can make you an owner again",
  );
  expect(await accessibilityViolations(guest)).toEqual([]);
  // Given up, the role stays as it was: one slip of the list did it.
  await lowering.getByRole("button", { name: "Cancel" }).click();
  await expect(roleOf(guest)).toHaveValue("owner");
  await roleOf(guest).selectOption({ label: "Editor" });
  await lowering.getByRole("button", { name: "Lower my role" }).click();
  // The base is no longer theirs to manage: its members are not listed
  // to them, and the page asked nothing the server refuses on the way.
  await expect(guest.getByLabel("Invite by email")).toHaveCount(0);
  await expect(roleOf(guest)).toHaveCount(0);
  expect(refusedThem).toEqual([]);
  await guest.goto(tablePath);
  await expect(guest.getByRole("gridcell", { name: "Desk" })).toBeVisible();
  await page.reload();

  // A view the owner makes is on the member's screen at once: nobody
  // reloads to see the tab of a view someone else just made.
  const made = await page.request.post("/trpc/catalog.createView", {
    data: {
      tableId: /\/t\/([0-9a-f-]{36})/.exec(tablePath)?.[1] ?? "",
      name: "Seen live",
      viewType: "grid",
    },
  });
  expect(made.ok(), await made.text()).toBe(true);
  await expect(
    guest.getByRole("link", { name: "Seen live", exact: true }),
  ).toBeVisible();

  // The owner takes the member out of the base, once that is confirmed:
  // their role goes at once, with what was set for them on its tables.
  const out = page.getByRole("button", { name: `Remove Guest ${stamp}` });
  await out.click();
  const asking = page.getByRole("dialog", {
    name: `Remove Guest ${stamp} from Lab?`,
  });
  await expect(asking).toContainText(
    "the permissions set for them on each table",
  );
  expect(await accessibilityViolations(page)).toEqual([]);
  await asking.getByRole("button", { name: "Cancel" }).click();
  await expect(out).toBeVisible();
  await out.click();
  await asking.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(out).toHaveCount(0);
  // Their screen says so at once: the rows they had read do not stay
  // there, as if the base were still theirs to read.
  await expect(
    guest.getByText("This base does not exist or is not shared with you."),
  ).toBeVisible();
  await expect(guest.getByRole("gridcell", { name: "Desk" })).toHaveCount(0);

  await own.close();
  expect(blocked).toEqual([]);
});

// A whole base read-only by one link (ROADMAP row 93): made from the
// base's settings, opened with no account, each table read; revoked, it
// opens no more.
test("an owner shares a whole base read-only, and anyone with the link reads it", async ({
  page,
  browser,
}) => {
  const blocked = watchPolicy(page);
  await signUpWithTable(page, "Bea Baseshare");
  const tableId = /\/t\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  await page.getByRole("button", { name: "Add a row", exact: true }).click();
  await page.locator('[role="gridcell"][data-column="name"]').first().click();
  const saved = page.waitForResponse(
    (response) => response.url().includes("rows.updateMany") && response.ok(),
  );
  await page.keyboard.type("Beatrix");
  await page.keyboard.press("Enter");
  await saved;

  const base = /\/b\/[^/]+/.exec(page.url())?.[0] ?? "";
  await page.goto(`${base}/settings`);
  await page.getByRole("button", { name: "Make a read-only link" }).click();
  const shown = page.locator("code").filter({ hasText: "/s/b/" });
  await expect(shown).toBeVisible();
  const link = (await shown.textContent()) ?? "";
  expect(await accessibilityViolations(page)).toEqual([]);

  const someone = await browser.newContext(from("198.51.100.64"));
  const reader = await someone.newPage();
  await reader.goto(link);
  await expect(reader.getByRole("heading", { name: "Lab" })).toBeVisible();
  await expect(
    reader
      .getByRole("navigation", { name: "Tables" })
      .getByRole("button", { name: "Samples" }),
  ).toBeVisible();
  await expect(reader.getByRole("cell", { name: "Beatrix" })).toBeVisible();
  // One row is counted as one.
  await expect(reader.getByText("1 row", { exact: true })).toBeVisible();
  // Someone without an account uses the software too: the notice of its
  // license is on their page.
  await reader.getByRole("button", { name: "About AnyGridDB" }).click();
  const about = reader.getByRole("dialog", { name: "About AnyGridDB" });
  await expect(about).toContainText("no warranty");
  await reader.keyboard.press("Escape");
  await expect(about).toHaveCount(0);
  expect(await accessibilityViolations(reader)).toEqual([]);

  // A view drawn as cards, opened by its own link, scrolls from the
  // keyboard. Its cards hold nothing to focus, so the region that holds
  // them takes the keyboard: more rows than a window shows could only
  // be reached with a pointer. Sixty rows, where a window shows thirty.
  const filled = await page.request.post("/trpc/rows.insertMany", {
    data: {
      tableId,
      rows: Array.from({ length: 60 }, (_, index) => ({
        name: `Card ${String(index + 1)}`,
      })),
    },
  });
  expect(filled.ok(), await filled.text()).toBe(true);
  const board = await page.request.post("/trpc/catalog.createView", {
    data: { tableId, name: "Cards", viewType: "gallery" },
  });
  expect(board.ok(), await board.text()).toBe(true);
  const viewId = ((await board.json()) as { result: { data: { id: string } } })
    .result.data.id;
  const shared = await page.request.post("/trpc/catalog.createShare", {
    data: { viewId },
  });
  expect(shared.ok(), await shared.text()).toBe(true);
  const token = (
    (await shared.json()) as { result: { data: { token: string } } }
  ).result.data.token;
  await reader.goto(`/s/${token}`);
  const cards = reader.getByRole("region", { name: "Rows" });
  await expect(cards.getByText("Card 1", { exact: true })).toBeVisible();
  expect(await accessibilityViolations(reader)).toEqual([]);
  await expect(
    cards.getByText("Card 60", { exact: true }),
  ).not.toBeInViewport();
  await cards.focus();
  await reader.keyboard.press("End");
  await expect(cards.getByText("Card 60", { exact: true })).toBeInViewport();
  await reader.goto(link);

  // On a phone a link's grid has no room for its columns: its rows are
  // cards, as in the app. Cards have no heading to sort by, so the bar
  // sorts them. The link drew a table as wide as its first column.
  await reader.setViewportSize({ width: 390, height: 844 });
  const phoneRows = reader.getByRole("region", { name: "Rows" });
  const sortBy = reader.getByRole("combobox", { name: "Sort", exact: true });
  await expect(sortBy).toBeVisible();
  await expect(phoneRows.getByText("Beatrix", { exact: true })).toBeVisible();
  await expect(phoneRows.getByRole("table")).toHaveCount(0);
  await sortBy.selectOption({ label: "Name" });
  await reader
    .getByRole("combobox", { name: "Order", exact: true })
    .selectOption("desc");
  await expect(phoneRows.getByRole("listitem").first()).toHaveText(/^Card 9/);
  await expect(sortBy).toBeInViewport({ ratio: 1 });
  expect(await accessibilityViolations(reader)).toEqual([]);
  await reader.setViewportSize({ width: 1280, height: 720 });

  // The server failing is not the link being gone: the page says that it
  // could not be loaded, and reads again once asked.
  const isOpen = (url: URL) => url.pathname.includes("share.openBase");
  await reader.route(isOpen, (route) =>
    route.fulfill({ status: 500, body: "" }),
  );
  await reader.reload();
  await expect(reader.getByRole("alert")).toContainText("could not be loaded");
  await expect(
    reader.getByText("This link does not exist, has expired, or was revoked."),
  ).toHaveCount(0);
  await reader.unroute(isOpen);
  await reader.getByRole("button", { name: "Try again" }).click();
  await expect(reader.getByRole("heading", { name: "Lab" })).toBeVisible();

  // The link is listed with the moment it was made, written as every
  // screen writes one: two links of one day are told apart. Revoking it
  // asks first: everyone who has it loses it, and a link is not made again.
  const listed = page.getByRole("listitem").filter({ hasText: "Created by" });
  await expect(listed).toContainText(/ on \d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}/);
  await listed.getByRole("button", { name: "Revoke" }).click();
  const asking = page.getByRole("dialog", { name: "Revoke this link?" });
  await expect(asking).toContainText("for everyone who has it");
  expect(await accessibilityViolations(page)).toEqual([]);
  await asking.getByRole("button", { name: "Cancel" }).click();
  await expect(listed).toBeVisible();
  await reader.reload();
  await expect(reader.getByRole("heading", { name: "Lab" })).toBeVisible();
  await listed.getByRole("button", { name: "Revoke" }).click();
  await asking.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(listed).toHaveCount(0);
  await reader.reload();
  await expect(
    reader.getByText("This link does not exist, has expired, or was revoked."),
  ).toBeVisible();
  await someone.close();
  expect(blocked).toEqual([]);
});

// A public form takes files: each is sent as it is chosen, by someone with
// no account, and the row the answer writes holds it.
test("a public form takes a file, and the row it writes holds it", async ({
  page,
  browser,
}) => {
  const blocked = watchPolicy(page);
  await signUpWithTable(page, "Fern Former");
  const tableId = /\/t\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  const added = await page.request.post("/trpc/catalog.addColumn", {
    data: { tableId, name: "files", label: "Pièces", fieldType: "attachment" },
  });
  expect(added.ok(), await added.text()).toBe(true);

  await page.getByRole("button", { name: "New view" }).click();
  await page.getByRole("menuitem", { name: "Form" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Create", exact: true })
    .click();
  // In the app's own form, the field is named by its label.
  await expect(page.getByRole("group", { name: "Pièces" })).toBeVisible();
  expect(await accessibilityViolations(page)).toEqual([]);
  // The form asks for a file.
  const formViewId =
    /\/t\/[0-9a-f-]{36}\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  const asked = await page.request.post("/trpc/catalog.updateView", {
    data: {
      viewId: formViewId,
      patch: { form: { fields: [{ column: "files", required: true }] } },
    },
  });
  expect(asked.ok(), await asked.text()).toBe(true);

  await page.getByRole("button", { name: "View actions" }).click();
  await page.getByRole("menuitem", { name: "Share view" }).click();
  const sharing = page.getByRole("dialog");
  await sharing.getByRole("button", { name: "Create a link" }).click();
  const link = (await sharing.locator("code").textContent()) ?? "";
  expect(link).toMatch(/\/s\/[A-Za-z0-9_-]{32,64}$/);
  await page.keyboard.press("Escape");

  const anonymous = await browser.newContext(from("198.51.100.62"));
  const visitor = await anonymous.newPage();
  await visitor.goto(link);
  const files = visitor.getByRole("group", { name: "Pièces" });
  await expect(files).toBeVisible();
  expect(await accessibilityViolations(visitor)).toEqual([]);
  // Sent without its file: the form says so under the field, and takes
  // the keyboard there; nothing is sent.
  await visitor.getByRole("button", { name: "Submit" }).click();
  await expect(files.getByRole("button", { name: "Add a file" })).toBeFocused();
  await expect(visitor.getByText("“Pièces” is required")).toBeVisible();
  await expect(visitor.getByRole("alert")).toHaveText(
    "One field needs correcting, marked above.",
  );
  expect(await accessibilityViolations(visitor)).toEqual([]);
  const chooser = visitor.waitForEvent("filechooser");
  await files.getByRole("button", { name: "Add a file" }).click();
  await (
    await chooser
  ).setFiles({
    name: "devis.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Bon pour accord"),
  });
  await expect(files.getByText("devis.txt")).toBeVisible();
  expect(await accessibilityViolations(visitor)).toEqual([]);
  await visitor.getByRole("button", { name: "Submit" }).click();
  await expect(
    visitor.getByText("Thank you, your response was saved."),
  ).toBeVisible();
  await anonymous.close();

  // The form's maker sets when its link takes answers. Once that time is
  // over, the link says so in place of the fields, and offers nothing to
  // send.
  await expect(page.getByText("Its link takes answers until")).toBeVisible();
  const viewId =
    /\/t\/[0-9a-f-]{36}\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  const closed = await page.request.post("/trpc/catalog.updateView", {
    data: {
      viewId,
      patch: {
        form: { openUntil: new Date(Date.now() - 60_000).toISOString() },
      },
    },
  });
  expect(closed.ok(), await closed.text()).toBe(true);
  const later = await browser.newContext(from("198.51.100.63"));
  const late = await later.newPage();
  await late.goto(link);
  await expect(late.getByRole("status")).toContainText(
    /This form took answers until .+\. It is closed\./,
  );
  await expect(late.getByRole("button", { name: "Submit" })).toHaveCount(0);
  await expect(late.getByRole("group", { name: "Pièces" })).toHaveCount(0);
  expect(await accessibilityViolations(late)).toEqual([]);
  await later.close();

  await page.getByRole("link", { name: "Grid", exact: true }).click();
  await expect(
    page.locator('[role="gridcell"][data-column="files"]').first(),
  ).toContainText("devis.txt");
  expect(blocked).toEqual([]);
});

// A link that names a site may be shown there in a frame (ADR 0067), and
// nowhere else: the browser itself refuses any other site.
test("a public form is embedded in the site its link names, and in no other", async ({
  page,
  browser,
}) => {
  await signUpWithTable(page, "Ines Embedder");
  await page.getByRole("button", { name: "New view" }).click();
  await page.getByRole("menuitem", { name: "Form" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Create", exact: true })
    .click();
  await page.getByRole("button", { name: "View actions" }).click();
  await page.getByRole("menuitem", { name: "Share view" }).click();
  const sharing = page.getByRole("dialog");
  // Not the address of a site: refused, and nothing is made.
  const sites = sharing.getByLabel("Sites that may embed it (optional)");
  await sites.fill("http://portal.example.org");
  await sharing.getByRole("button", { name: "Create a link" }).click();
  // Said in the dialog, above the button, not in a toast that covers it.
  await expect(sharing.getByRole("alert")).toContainText(
    "A site that embeds a link is an address starting with https://",
  );
  await sites.fill("https://portal.example.org");
  await sharing.getByRole("button", { name: "Create a link" }).click();
  await expect(
    sharing.getByRole("button", { name: "Copy the embed code" }),
  ).toBeVisible();
  await expect(sharing.getByRole("alert")).toHaveCount(0);
  const link = (await sharing.locator("code").first().textContent()) ?? "";
  expect(link).toMatch(/\/s\/[A-Za-z0-9_-]{32,64}$/);
  await expect(
    sharing.getByText("Embedded in https://portal.example.org"),
  ).toBeVisible();
  expect(await accessibilityViolations(page)).toEqual([]);
  await page.keyboard.press("Escape");

  // Two sites that frame the link: pages of their own, at their own
  // addresses, answered here in place of servers that do not exist.
  const anonymous = await browser.newContext(from("198.51.100.63"));
  const host = `<!doctype html><title>Site</title><iframe src="${link}" title="Form" style="width: 900px; height: 700px"></iframe>`;
  for (const site of ["portal.example.org", "elsewhere.example.org"]) {
    await anonymous.route(`https://${site}/`, (route) =>
      route.fulfill({ contentType: "text/html", body: host }),
    );
  }
  const named = await anonymous.newPage();
  await named.goto("https://portal.example.org/");
  const framed = named.frameLocator("iframe");
  await framed.getByLabel("Name").fill("Framed answer");
  await framed.getByRole("button", { name: "Submit" }).click();
  await expect(
    framed.getByText("Thank you, your response was saved."),
  ).toBeVisible();

  const other = await anonymous.newPage();
  const elsewhere = frameTraffic(other);
  await other.goto("https://elsewhere.example.org/");
  await expect.poll(() => elsewhere.refused.length).toBeGreaterThan(0);
  await other.waitForLoadState("networkidle");
  expect(elsewhere.asked).toEqual([]);

  // The link is revoked from the view's own dialog, once that is
  // confirmed: the site that framed it shows a form no longer.
  await page.getByRole("button", { name: "View actions" }).click();
  await page.getByRole("menuitem", { name: "Share view" }).click();
  await sharing.getByRole("button", { name: "Revoke" }).click();
  const asking = page.getByRole("dialog", { name: "Revoke this link?" });
  expect(await accessibilityViolations(page)).toEqual([]);
  await asking.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(sharing.getByText("revoked", { exact: true })).toBeVisible();
  const revoked = frameTraffic(named);
  await named.reload();
  await expect.poll(() => revoked.refused.length).toBeGreaterThan(0);
  await named.waitForLoadState("networkidle");
  expect(revoked.asked).toEqual([]);
  await anonymous.close();
});

// What a table sends out when its rows change: a webhook, here by email,
// which the journeys' mail catcher takes. Its test, a delivery, its log,
// and its deletion, which asks first: its log goes with it.
test("a table's webhook is tested, delivers a new row, and is deleted once confirmed", async ({
  page,
}) => {
  const blocked = watchPolicy(page);
  await signUpWithTable(page, "Hook Maker");
  const tableId = /\/t\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  const base = /\/b\/[^/]+/.exec(page.url())?.[0] ?? "";
  await page.goto(`${base}/settings`);
  await page.getByRole("button", { name: "New webhook" }).click();
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Orders to the desk");
  await page.getByLabel("Channel").selectOption({ label: "Email" });
  const address = `e2e-hook-${uniqueStamp()}@example.com`;
  await page.getByLabel("Target").fill(address);
  expect(await accessibilityViolations(page)).toEqual([]);
  await page.getByRole("button", { name: "Add webhook" }).click();
  // Listed under the name its form gave its channel; a mail is not
  // signed, so no signing secret is shown for it.
  const hook = page.getByRole("listitem").filter({
    hasText: "Orders to the desk",
  });
  await expect(hook.getByText("Email", { exact: true })).toBeVisible();
  await expect(page.getByText("Signing secret, shown once:")).toHaveCount(0);
  expect(await accessibilityViolations(page)).toEqual([]);

  // Its test arrives.
  await hook.getByRole("button", { name: "Send a test" }).click();
  await expect(page.getByText(/^Test sent/)).toBeVisible();
  const sent = await mailedMessage(address, "test");
  expect(sent.subject).toContain("Orders to the desk");
  // A row made in the table is delivered, and the log, left open, says
  // so by itself: a delivery is written a moment after its row, so a
  // log read once showed the test alone until it was opened again.
  await hook.getByRole("button", { name: "Delivery log" }).click();
  const log = page.getByRole("dialog", { name: "Delivery log" });
  await expect(log.getByRole("cell", { name: "Test" })).toBeVisible();
  const made = await page.request.post("/trpc/rows.insertMany", {
    data: { tableId, rows: [{ name: "An order" }] },
  });
  expect(made.ok(), await made.text()).toBe(true);
  await expect(log.getByRole("cell", { name: "Creation" })).toBeVisible();
  // A delivery is written before it is tried. One that waits for its
  // first attempt says so: it read "Retry scheduled (—)", as one that
  // failed and waits for the next does. Written here as the server
  // writes one, with no attempt queued, so that it stays.
  const control = new pg.Client({ connectionString: clusterUrl() });
  await control.connect();
  try {
    await control.query(
      `insert into deliveries (webhook_id, event, status, attempts, next_attempt_at)
       select id, 'insert', 'pending', 0, now() + interval '1 day'
         from webhooks where table_id = $1`,
      [tableId],
    );
  } finally {
    await control.end();
  }
  await expect(
    log.getByRole("cell", { name: "Waiting to be sent" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(log.getByText(/Retry scheduled/)).toHaveCount(0);
  expect(await accessibilityViolations(page)).toEqual([]);
  await log.getByRole("button", { name: "Close" }).first().click();

  // Deleting it asks first, and says what goes with it.
  await hook.getByRole("button", { name: "Delete", exact: true }).click();
  const asking = page.getByRole("dialog", {
    name: "Delete the webhook “Orders to the desk”?",
  });
  await expect(asking).toContainText("its delivery log goes with it");
  expect(await accessibilityViolations(page)).toEqual([]);
  await asking.getByRole("button", { name: "Cancel" }).click();
  await expect(hook).toBeVisible();
  await hook.getByRole("button", { name: "Delete", exact: true }).click();
  await asking.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(hook).toHaveCount(0);
  expect(blocked).toEqual([]);
});
