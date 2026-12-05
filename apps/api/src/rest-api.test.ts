import { describe, expect, it } from "vitest";
import { listQuerySchema } from "./public-api/types.js";
import { buildOpenApi } from "./rest-api.js";

const columns = [
  {
    name: "title",
    label: "Title",
    fieldType: "text",
    kind: "text",
    config: {},
    description: null,
  },
  {
    name: "status",
    label: "Status",
    fieldType: "single_select",
    kind: "text",
    config: { options: [{ name: "Open" }, { name: "Done" }] },
    description: null,
  },
  {
    name: "total",
    label: "Total",
    fieldType: "formula",
    kind: "number",
    config: {},
    description: "Price × qty",
  },
  {
    name: "client",
    label: "Client",
    fieldType: "relation_one_to_many",
    kind: "links",
    config: {},
    description: null,
  },
] as never;

describe("buildOpenApi", () => {
  it("says a field's own rules: a text's length and mask, a number's bounds", () => {
    const document = buildOpenApi(
      { id: "base-1", name: "Ward" },
      [
        {
          id: "11111111-2222-4333-8444-555555555555",
          name: "Patients",
          columns: [
            {
              name: "code",
              label: "Code",
              fieldType: "text",
              kind: "text",
              config: { mask: "AA-####", maxLength: 7 },
              description: null,
            },
            {
              name: "age",
              label: "Age",
              fieldType: "number",
              kind: "number",
              config: { min: "0", max: "130" },
              description: null,
            },
            {
              name: "note",
              label: "Note",
              fieldType: "text",
              kind: "text",
              config: {},
              description: null,
            },
          ] as never,
        },
      ],
      "https://grid.example.org",
    );
    const { properties } = document.components.schemas[
      "Table_11111111222243338444555555555555"
    ] as { properties: Record<string, Record<string, unknown>> };
    expect(properties.code).toMatchObject({
      maxLength: 7,
      pattern: "^[A-Za-z][A-Za-z]-[0-9][0-9][0-9][0-9]$",
    });
    expect(properties.age?.description).toMatch(/^Age\. .*Takes 0 – 130$/);
    expect(properties.note).not.toHaveProperty("pattern");
    expect(properties.note).not.toHaveProperty("maxLength");
  });

  it("describes each table's records with typed, read-only, and link fields", () => {
    const document = buildOpenApi(
      { id: "base-1", name: "CRM" },
      [{ id: "11111111-2222-4333-8444-555555555555", name: "Deals", columns }],
      "https://grid.example.org",
    );
    expect(document.openapi).toBe("3.1.0");
    expect(document.servers[0]?.url).toBe("https://grid.example.org/api/v1");
    const schema = document.components.schemas[
      "Table_11111111222243338444555555555555"
    ] as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(schema.properties.status).toMatchObject({
      type: "string",
      enum: ["Open", "Done"],
    });
    // A computed number is exact: decimal text, never a JSON float.
    expect(schema.properties.total).toMatchObject({
      type: "string",
      format: "decimal",
      readOnly: true,
      description: "Price × qty",
    });
    expect(schema.properties.client?.readOnly).toBeUndefined();
    expect(Object.keys(document.paths)).toEqual([
      "/bases",
      "/bases/base-1/tables",
      "/bases/base-1/openapi.json",
      "/tables/11111111-2222-4333-8444-555555555555/records",
      "/tables/11111111-2222-4333-8444-555555555555/records/{recordId}",
      "/tables/11111111-2222-4333-8444-555555555555/records/{recordId}/transition",
    ]);
  });

  it("says that any request may be too long for the server to read", () => {
    const document = buildOpenApi(
      { id: "base-1", name: "CRM" },
      [{ id: "11111111-2222-4333-8444-555555555555", name: "Deals", columns }],
      "https://grid.example.org",
    );
    const operations = Object.entries(document.paths).flatMap(
      ([path, methods]) =>
        Object.entries(methods as Record<string, { responses: object }>).map(
          ([method, operation]) => [`${method} ${path}`, operation] as const,
        ),
    );
    expect(operations).toHaveLength(9);
    // Node answers 431 before the route is read: every operation meets it.
    expect(
      operations
        .filter(([, operation]) => !("431" in operation.responses))
        .map(([name]) => name),
    ).toEqual([]);
  });

  it("names a table's states and steps, as its circuit holds them", () => {
    const id = "11111111-2222-4333-8444-555555555555";
    const document = buildOpenApi(
      { id: "base-1", name: "CRM" },
      [
        {
          id,
          name: "Deals",
          columns,
          circuit: {
            states: ["draft", "in_review", "approved"],
            steps: ["submit", "approve", "reject"],
          },
        },
      ],
      "https://grid.example.org",
    );
    const json = JSON.stringify(document);
    expect(json).toContain('"enum":["draft","in_review","approved"]');
    expect(json).toContain('"enum":["submit","approve","reject"]');
    // Without one, the compliance circuit's words, as the database's.
    const plain = JSON.stringify(
      buildOpenApi(
        { id: "base-1", name: "CRM" },
        [{ id, name: "Deals", columns }],
        "https://grid.example.org",
      ),
    );
    expect(plain).toContain('"enum":["draft","submitted","locked","signed"]');
  });

  it("describes the routes of the base alone when it has no readable table", () => {
    expect(
      Object.keys(
        buildOpenApi({ id: "b", name: "Empty" }, [], "http://localhost:4000")
          .paths,
      ),
    ).toEqual(["/bases", "/bases/b/tables", "/bases/b/openapi.json"]);
  });

  it("writes a list's parameters from the schema the list is read with", () => {
    type Parameter = {
      name: string;
      in: string;
      description?: string;
      schema: Record<string, unknown>;
    };
    const document = buildOpenApi(
      { id: "base-1", name: "CRM" },
      [{ id: "11111111-2222-4333-8444-555555555555", name: "Deals", columns }],
      "https://grid.example.org",
    );
    const records = document.paths[
      "/tables/11111111-2222-4333-8444-555555555555/records"
    ] as Record<string, { parameters: Parameter[]; requestBody?: unknown }>;
    const listed = records.get?.parameters ?? [];
    // Every name the server reads, and no other: `timeZone` was read
    // and not said.
    expect(listed.map((parameter) => parameter.name).sort()).toEqual(
      Object.keys(listQuerySchema.shape).sort(),
    );
    expect(listed.every((parameter) => parameter.in === "query")).toBe(true);
    const named = (name: string) =>
      listed.find((parameter) => parameter.name === name)?.schema;
    expect(named("limit")).toEqual({
      type: "integer",
      minimum: 1,
      maximum: 1000,
      default: 100,
    });
    expect(named("offset")).toMatchObject({ type: "integer", minimum: 0 });
    expect(named("search")).toMatchObject({ minLength: 1, maxLength: 200 });
    expect(named("sort")).toMatchObject({ minLength: 1 });
    expect(named("fieldKey")).toMatchObject({ enum: ["name", "label"] });
    // A write says the reason a field may ask for, and holds a record.
    for (const method of ["post", "patch", "delete"]) {
      expect(
        records[method]?.parameters.find(
          (parameter) => parameter.in === "header",
        )?.name,
      ).toBe("X-Reason");
    }
    expect(JSON.stringify(records.post?.requestBody)).toContain('"minItems":1');
    // The ids a deletion names are the table's own: UUIDs, 100 at most, or
    // a JSON array.
    const deletion = records.delete?.parameters.find(
      (parameter) => parameter.name === "records",
    )?.schema as { pattern?: string } | undefined;
    const ids = new RegExp(deletion?.pattern ?? "(?!)");
    const id = "11111111-2222-4333-8444-555555555555";
    const list = (count: number) =>
      Array.from({ length: count }, () => id).join(",");
    for (const value of [id, list(100), JSON.stringify([id])]) {
      expect(ids.test(value), value).toBe(true);
    }
    for (const value of ["", "0", "abc", `${id},`, `${id},0`, list(101)]) {
      expect(ids.test(value), value).toBe(false);
    }
    // One record takes the key its fields are named by, as the list does.
    const one = document.paths[
      "/tables/11111111-2222-4333-8444-555555555555/records/{recordId}"
    ] as Record<string, { parameters: Parameter[] }>;
    expect(one.get?.parameters.map((parameter) => parameter.name)).toEqual([
      "recordId",
      "fieldKey",
    ]);
  });
});
