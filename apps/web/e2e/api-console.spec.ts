import pg from "pg";
import { journeysDatabaseUrl } from "./database-url";
import { expect, test } from "./journey";
import {
  accessibilityViolations,
  signUpWithTable,
  uniqueStamp,
  watchPolicy,
} from "./setup.ts";

// The API page tries the REST API with the reader's session, with no
// third-party explorer: a row written there shows in the grid.
test("the API page lists and creates rows with the reader's session", async ({
  page,
}) => {
  const blocked = watchPolicy(page);
  await signUpWithTable(page, "Api User");
  const baseId = /\/b\/([^/]+)/.exec(page.url())?.[1] ?? "";
  await page.goto(`/b/${baseId}/api`);
  await page.getByRole("heading", { name: "Read rows" }).waitFor();
  // A text field's example is in the reader's language.
  await expect(
    page.getByRole("cell", { name: '"Some text"', exact: true }).first(),
  ).toBeVisible();
  // The examples wider than the page scroll by keyboard too.
  expect(await accessibilityViolations(page)).toEqual([]);

  await page.getByRole("tab", { name: "Try it" }).click();
  await page.getByLabel("Operation").selectOption("create");
  await page
    .getByLabel("Body")
    .fill(JSON.stringify({ records: [{ fields: { name: "Acme" } }] }));
  await page.getByRole("button", { name: "Submit" }).click();
  const answer = page.getByTestId("api-answer");
  await expect(answer).toContainText('"records"');
  await expect(page.getByText("200", { exact: true })).toBeVisible();

  await page.getByLabel("Operation").selectOption("list");
  await page.getByRole("button", { name: "Submit" }).click();
  await expect(answer).toContainText('"Acme"');

  await page.getByRole("tab", { name: "MCP (AI)" }).click();
  await expect(page.getByText(/\/mcp/).first()).toBeVisible();
  expect(blocked).toEqual([]);
});

// An application asks for bases: the page lists those its token would
// reach, each with what it reaches there, and a base reached through one
// of its tables alone can be given as well.
test("an application's consent says what its token reaches in each base", async ({
  page,
}) => {
  const blocked = watchPolicy(page);
  const control = new pg.Client({ connectionString: journeysDatabaseUrl() });
  await control.connect();
  try {
    const { email } = await signUpWithTable(page, "Consent User");
    const call = async (path: string, data: unknown) => {
      const answer = await page.request.post(`/trpc/${path}`, { data });
      expect(answer.ok(), await answer.text()).toBe(true);
      return ((await answer.json()) as { result: { data: { id: string } } })
        .result.data;
    };
    const desk = await call("catalog.createBase", { name: "Desk" });
    const open = await call("catalog.createTable", {
      baseId: desk.id,
      name: "Open",
      columns: [{ name: "title", label: "Title", fieldType: "text" }],
    });
    await call("catalog.createTable", {
      baseId: desk.id,
      name: "Closed",
      columns: [{ name: "title", label: "Title", fieldType: "text" }],
    });
    // Desk is run by someone else now; this account keeps one table of it.
    const stamp = uniqueStamp();
    const clientId = `agc_e2e_${stamp}`;
    // A port no browser refuses: WebKit cancels a navigation to one of
    // the ports browsers block (9 among them) before it can be routed.
    const callback = "http://127.0.0.1:65530/callback";
    await control.query("begin");
    const me = await control.query<{ id: string }>(
      "select id from users where email = $1",
      [email],
    );
    const userId = me.rows[0]?.id ?? "";
    await control.query("select set_config('anygrid.user_id', $1, true)", [
      userId,
    ]);
    const keeper = await control.query<{ id: string }>(
      "insert into users (email, display_name) values ($1, 'Desk keeper') returning id",
      [`e2e-keeper-${stamp}@example.com`],
    );
    await control.query(
      "update attributions set user_id = $1 where user_id = $2 and scope = 'base' and scope_id = $3",
      [keeper.rows[0]?.id, userId, desk.id],
    );
    await control.query(
      "insert into attributions (user_id, role, scope, scope_id) values ($1, 'viewer', 'table', $2)",
      [userId, open.id],
    );
    await control.query(
      "insert into oauth_clients (client_id, name, secret_hash, redirect_uris, created_by) values ($1, 'Notebook bridge', 'unused', array[$2], $3)",
      [clientId, callback, userId],
    );
    await control.query("commit");

    await page.route(`${callback}**`, (route) =>
      route.fulfill({ contentType: "text/plain", body: "back" }),
    );
    const search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callback,
      code_challenge: "c".repeat(43),
      state: stamp,
    });
    await page.goto(`/oauth/consent?${search.toString()}`);
    const lab = page.getByRole("checkbox", { name: "Lab" });
    await expect(lab).toHaveAccessibleDescription("The whole base");
    const shared = page.getByRole("checkbox", { name: "Desk" });
    await expect(shared).toHaveAccessibleDescription("Only these tables: Open");
    expect(await accessibilityViolations(page)).toEqual([]);
    await shared.check();
    await page.getByRole("button", { name: "Allow" }).click();
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:65530\/callback\?/);
    const back = new URL(page.url());
    expect(back.searchParams.get("code")).toMatch(/^ago_/);
    expect(back.searchParams.get("state")).toBe(stamp);
    expect(blocked).toEqual([]);
  } finally {
    await control.end();
  }
});
