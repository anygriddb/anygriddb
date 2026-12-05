#!/usr/bin/env node
/**
 * What the verification scripts write into a new instance, and read back.
 *
 *   node scripts/verify/fixture.mjs bootstrap > accounts.env
 *     The first administrator (VERIFY_INSTALL_TOKEN, the token
 *     `anygriddb install-token` gave), a base whose tables hold fields of
 *     most types with rows, a link between two of them, a view, a link
 *     that shares it and a file, then a public API token for that base, an
 *     administration API token, and a table for load. Prints its
 *     VERIFY_* lines, as scripts/verify/stack.sh keeps them.
 *
 *   node scripts/verify/fixture.mjs snapshot > file.json
 *     Everything the base holds, read back as an operator's clients read
 *     it: every record through the public API, the views, the shared
 *     link's rows, each file's bytes (their SHA-256). Prints it, and what
 *     it counted on the standard error.
 *
 *   node scripts/verify/fixture.mjs limits rate.api=6000 …
 *     Sets limits of Administration › Limits and usage, as its
 *     administrator does, with the proof.
 *
 *   node scripts/verify/fixture.mjs compare <before.json> <after.json>
 *     Fails, naming each place, where what was read before is not read
 *     the same after: a key a later version adds is not a difference.
 *
 * VERIFY_URL names the instance; its TLS is verified (NODE_EXTRA_CA_CERTS).
 * The data is made up.
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { apiOk, Session, signIn, signUpFirst } from "./client.mjs";

export const STAGES = ["Draft", "Review", "Final"];
export const TAGS = ["red", "green", "blue"];

/** The fields of the table that holds every type a client writes. */
export const ITEM_FIELDS = [
  { name: "title", label: "Title", fieldType: "text" },
  { name: "details", label: "Details", fieldType: "long_text" },
  { name: "amount", label: "Amount", fieldType: "number" },
  { name: "done", label: "Done", fieldType: "boolean" },
  { name: "due", label: "Due", fieldType: "date" },
  { name: "starts", label: "Starts", fieldType: "datetime" },
  {
    name: "stage",
    label: "Stage",
    fieldType: "single_select",
    options: STAGES,
  },
  { name: "tags", label: "Tags", fieldType: "multi_select", options: TAGS },
  { name: "contact", label: "Contact", fieldType: "email" },
  { name: "site", label: "Site", fieldType: "url" },
  { name: "phone", label: "Phone", fieldType: "phone" },
  { name: "shade", label: "Shade", fieldType: "color" },
  { name: "spot", label: "Spot", fieldType: "place" },
  { name: "data", label: "Data", fieldType: "json" },
  { name: "score", label: "Score", fieldType: "rating" },
  { name: "spent", label: "Spent", fieldType: "duration" },
  { name: "files", label: "Files", fieldType: "attachment" },
];

/** The fields of row `n`, the same on every run. */
export function itemFields(n, { projectIds = [], fileKeys = [] } = {}) {
  const day = String((n % 28) + 1).padStart(2, "0");
  return {
    title: `Item ${String(n)}`,
    details: `Line one of item ${String(n)}\nLine two, with « quotes » and é`,
    amount: `${String(n * 17)}.${String(n % 100).padStart(2, "0")}`,
    done: n % 2 === 0,
    due: `2026-11-${day}`,
    starts: `2026-11-${day}T09:${String(n % 60).padStart(2, "0")}:00Z`,
    stage: STAGES[n % STAGES.length],
    tags: TAGS.slice(0, (n % TAGS.length) + 1),
    contact: `person${String(n)}@example.org`,
    site: `https://example.org/items/${String(n)}`,
    phone: `+33 1 23 45 67 ${String(n % 100).padStart(2, "0")}`,
    shade: "#1f3fae",
    spot: "48.8566,2.3522",
    data: JSON.stringify({ n, nested: { list: [1, 2, 3] } }),
    score: (n % 5) + 1,
    spent: n * 60,
    ...(fileKeys.length > 0 ? { files: fileKeys } : {}),
    ...(projectIds.length > 0 ? { projects: projectIds } : {}),
  };
}

async function upload(session, tableId, name, bytes, type) {
  const form = new FormData();
  form.append("file", new Blob([bytes], { type }), name);
  const response = await fetch(
    new URL(`/api/attachments?tableId=${tableId}`, session.base),
    { method: "POST", headers: session.headers(), body: form },
  );
  if (!response.ok) {
    throw new Error(`upload of ${name} failed (${String(response.status)})`);
  }
  return (await response.json()).key;
}

async function createRecords(base, token, tableId, records) {
  const ids = [];
  for (let start = 0; start < records.length; start += 100) {
    const made = await apiOk(base, token, `/api/v1/tables/${tableId}/records`, {
      method: "POST",
      body: { records: records.slice(start, start + 100) },
    });
    ids.push(...made.records.map((record) => record.id));
  }
  return ids;
}

/** A PNG of one blue pixel, and a text file: what people attach. */
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

export async function bootstrap(base, installToken) {
  const email = `admin-${randomBytes(4).toString("hex")}@verify.test`;
  const password = randomBytes(24).toString("hex");
  const { session, totpSecret } = await signUpFirst(base, {
    email,
    password,
    installToken,
  });

  const made = await session.call("catalog.createBase", {
    name: "Verification",
  });
  const projects = await session.call("catalog.createTable", {
    baseId: made.id,
    name: "Projects",
    columns: [{ name: "title", label: "Title", fieldType: "text" }],
  });
  const items = await session.call("catalog.createTable", {
    baseId: made.id,
    name: "Items",
    columns: ITEM_FIELDS,
  });
  await session.call("catalog.addRelation", {
    tableId: items.id,
    name: "projects",
    label: "Projects",
    kind: "many_to_many",
    targetTableId: projects.id,
    twoWay: true,
  });
  const load = await session.call("catalog.createTable", {
    baseId: made.id,
    name: "Load",
    columns: [{ name: "title", label: "Title", fieldType: "text" }],
  });
  const token = (
    await session.call("auth.createToken", {
      name: "verification",
      baseIds: [made.id],
    })
  ).token;

  const projectIds = await createRecords(base, token, projects.id, [
    { fields: { title: "Riverside" } },
    { fields: { title: "Hilltop" } },
  ]);
  const fileKeys = [
    await upload(session, items.id, "pixel.png", PIXEL, "image/png"),
    await upload(
      session,
      items.id,
      "notes.txt",
      Buffer.from("Made-up notes for a verification run.\n"),
      "text/plain",
    ),
  ];
  await createRecords(
    base,
    token,
    items.id,
    Array.from({ length: 40 }, (_, n) => ({
      fields: itemFields(n, {
        projectIds:
          n % 3 === 0 ? projectIds : projectIds.slice(n % 2, 1 + (n % 2)),
        fileKeys: n === 0 ? fileKeys : [],
      }),
    })),
  );

  const view = await session.call("catalog.createView", {
    tableId: items.id,
    name: "By amount",
    viewType: "grid",
    config: {
      sort: [{ column: "amount", direction: "desc" }],
      hiddenFields: ["details"],
    },
  });
  const share = await session.call("catalog.createShare", { viewId: view.id });

  await session.call("admin.stepUp", { password });
  const admin = await session.call("admin.apiTokens.create", {
    name: "verification",
    scopes: ["accounts", "invitations", "settings"],
  });

  return {
    VERIFY_EMAIL: email,
    VERIFY_PASSWORD: password,
    VERIFY_TOTP_SECRET: totpSecret,
    VERIFY_BASE_ID: made.id,
    VERIFY_TABLE_ID: items.id,
    VERIFY_LOAD_TABLE_ID: load.id,
    VERIFY_SHARE_TOKEN: share.token,
    VERIFY_API_TOKEN: token,
    VERIFY_ADMIN_TOKEN: admin.token,
  };
}

async function allRecords(base, token, tableId) {
  const records = [];
  for (let offset = 0; ; offset += 100) {
    const page = await apiOk(
      base,
      token,
      `/api/v1/tables/${tableId}/records?limit=100&offset=${String(offset)}`,
    );
    records.push(...page.records);
    if (page.records.length < 100) return records;
  }
}

async function fileDigest(session, key) {
  const response = await fetch(
    new URL(`/api/attachments/${encodeURIComponent(key)}`, session.base),
    { headers: session.headers() },
  );
  if (!response.ok) {
    throw new Error(`file ${key} failed (${String(response.status)})`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  return {
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

export async function snapshot(base, env) {
  const session = await signIn(base, {
    email: env.VERIFY_EMAIL,
    password: env.VERIFY_PASSWORD,
    totpSecret: env.VERIFY_TOTP_SECRET,
  });
  const token = env.VERIFY_API_TOKEN;
  const listed = await apiOk(
    base,
    token,
    `/api/v1/bases/${env.VERIFY_BASE_ID}/tables`,
  );
  const tables = {};
  const views = {};
  const files = {};
  for (const table of listed.tables) {
    const records = await allRecords(base, token, table.id);
    records.sort((a, b) => a.id.localeCompare(b.id, "en"));
    tables[table.name] = { table, records };
    views[table.name] = (
      await session.query("catalog.views", { tableId: table.id })
    ).views;
    for (const record of records) {
      for (const value of Object.values(record.fields ?? {})) {
        if (!Array.isArray(value)) continue;
        for (const file of value) {
          if (file && typeof file === "object" && "key" in file) {
            files[file.key] = await fileDigest(session, file.key);
          }
        }
      }
    }
  }
  const shared = await session.query("share.rows", {
    token: env.VERIFY_SHARE_TOKEN,
    limit: 1000,
  });
  return { tables, views, files, shared };
}

/**
 * Where `after` does not hold what `before` held: a path per place. A key
 * only `after` has is no difference.
 */
export function differences(before, after, path = "$") {
  if (Array.isArray(before)) {
    if (!Array.isArray(after)) return [`${path}: no longer a list`];
    if (after.length !== before.length) {
      return [
        `${path}: ${String(before.length)} items before, ${String(after.length)} after`,
      ];
    }
    return before.flatMap((item, i) =>
      differences(item, after[i], `${path}[${String(i)}]`),
    );
  }
  if (before !== null && typeof before === "object") {
    if (after === null || typeof after !== "object" || Array.isArray(after)) {
      return [`${path}: no longer an object`];
    }
    return Object.keys(before).flatMap((key) =>
      key in after
        ? differences(before[key], after[key], `${path}.${key}`)
        : [`${path}.${key}: gone`],
    );
  }
  return Object.is(before, after)
    ? []
    : [
        `${path}: ${JSON.stringify(before)} before, ${JSON.stringify(after)} after`,
      ];
}

async function main(argv) {
  const base = process.env.VERIFY_URL;
  if (!base) throw new Error("VERIFY_URL is not set");
  const [command, ...rest] = argv;
  if (command === "bootstrap") {
    const made = await bootstrap(base, process.env.VERIFY_INSTALL_TOKEN);
    for (const [name, value] of Object.entries(made)) {
      process.stdout.write(`${name}=${value}\n`);
    }
  } else if (command === "snapshot") {
    const taken = await snapshot(base, process.env);
    process.stdout.write(`${JSON.stringify(taken, null, 2)}\n`);
    const records = Object.values(taken.tables).reduce(
      (sum, table) => sum + table.records.length,
      0,
    );
    console.error(
      `read ${String(Object.keys(taken.tables).length)} tables, ${String(records)} records, ${String(Object.keys(taken.files).length)} files, ${String(taken.shared.rows?.length ?? 0)} shared rows`,
    );
  } else if (command === "limits") {
    const limits = Object.fromEntries(
      rest.map((pair) => {
        const [id, value] = pair.split("=");
        if (!/^[a-z_.]+$/.test(id) || !/^\d+$/.test(value ?? "")) {
          throw new Error(`not a limit and its value: ${pair}`);
        }
        return [id, Number(value)];
      }),
    );
    const session = await signIn(base, {
      email: process.env.VERIFY_EMAIL,
      password: process.env.VERIFY_PASSWORD,
      totpSecret: process.env.VERIFY_TOTP_SECRET,
    });
    await session.call("admin.stepUp", {
      password: process.env.VERIFY_PASSWORD,
    });
    await session.call("admin.updateSettings", { limits });
    console.log(`limits set: ${rest.join(", ")}`);
  } else if (command === "compare") {
    const [before, after] = rest.map((file) =>
      JSON.parse(readFileSync(file, "utf8")),
    );
    const found = differences(before, after);
    for (const line of found) console.log(line);
    if (found.length > 0) process.exit(1);
    console.log("Everything read before reads back the same.");
  } else {
    throw new Error(
      "usage: fixture.mjs bootstrap | snapshot | compare <before> <after>",
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
