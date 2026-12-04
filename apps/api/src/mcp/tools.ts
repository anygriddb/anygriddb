import { AppError, publicError, rowIdSchema } from "@anygriddb/core";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { runDeclared } from "../access/declaration.js";
import { databaseFailure } from "../data/pg-error.js";
import {
  type Actor,
  createRecords,
  deleteRecords,
  getRecord,
  listBases,
  listRecords,
  listTables,
  openApiDocument,
  OPERATION_ASKS,
  type Operation,
  type PublicApiDeps,
  transitionBodySchema,
  transitionRecord,
  updateRecords,
  createBodySchema,
  updateBodySchema,
} from "../public-api/index.js";

function toolError(error: unknown): {
  content: Array<{ type: "text"; text: string }>;
  isError: true;
} {
  const body = publicError(
    error instanceof AppError
      ? error
      : (databaseFailure(error) ?? new AppError("internal_error")),
  );
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({
          error: body.message,
          code: body.code,
          ...(body.detail === undefined ? {} : { detail: body.detail }),
        }),
      },
    ],
  };
}

/**
 * Arguments a tool's schema does not take are refused by the library
 * before the tool runs, as a line of text. A tool's own refusal is a
 * short JSON with a code: the library's is given that shape, so that a
 * client reads one as it reads the other. The library keeps the method
 * to itself, and the test of a refused argument holds this in place.
 */
function refuseArgumentsAsTools(server: McpServer): void {
  const refused = /^Input validation error: Invalid arguments for tool [^:]+: /;
  Object.defineProperty(server, "createToolError", {
    value: (message: string) =>
      toolError(
        refused.test(message)
          ? new AppError("invalid_input", message.replace(refused, ""))
          : new AppError("internal_error"),
      ),
  });
}

function ok(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data as Record<string, unknown>,
  };
}

/** A write's body as REST takes it, with the table and a reason beside it. */
function writeRecordsSchema<Body extends z.ZodRawShape>(body: Body) {
  return z
    .object({
      tableId: z.uuid(),
      ...body,
      reason: z.string().max(500).optional(),
    })
    .strict();
}

/**
 * Registers the record tools on an MCP server, each run as `actor`: the
 * lower of its token's scope and its owner's roles, as on the REST API.
 * A read-only token is not offered the tools that write.
 */
export function registerPublicApiTools(
  server: McpServer,
  deps: PublicApiDeps,
  actor: Actor,
): void {
  refuseArgumentsAsTools(server);
  const run = async <T>(
    operation: Operation,
    body: (actor: Actor) => Promise<T>,
  ) => {
    try {
      return ok(
        await runDeclared(
          `mcp.${operation}`,
          OPERATION_ASKS[operation],
          () => body(actor),
          (message) => deps.log(new Error(message), "undeclared permission"),
        ),
      );
    } catch (error) {
      if (!(error instanceof AppError)) {
        deps.log(error, "mcp tool failed");
      }
      return toolError(error);
    }
  };
  const reads = { readOnlyHint: true, openWorldHint: false } as const;

  server.registerTool(
    "list_bases",
    {
      title: "List bases",
      description:
        "List bases the API token reaches (id, name, and the role it holds on the base itself with the permissions it gives; none when it holds roles on some of its tables only).",
      inputSchema: z.object({}),
      annotations: reads,
    },
    async () => run("listBases", (actor) => listBases(deps, actor)),
  );

  server.registerTool(
    "list_tables",
    {
      title: "List tables",
      description: "List tables and field metadata for a base.",
      inputSchema: z.object({ baseId: z.uuid() }),
      annotations: reads,
    },
    async ({ baseId }) =>
      run("listTables", (actor) => listTables(deps, actor, baseId)),
  );

  server.registerTool(
    "get_openapi",
    {
      title: "OpenAPI document",
      description: "OpenAPI 3.1 document for a base (same as /openapi.json).",
      inputSchema: z.object({ baseId: z.uuid() }),
      annotations: reads,
    },
    async ({ baseId }) =>
      run("openApiDocument", (actor) => openApiDocument(deps, actor, baseId)),
  );

  server.registerTool(
    "list_records",
    {
      title: "List records",
      description:
        "Page records of a table. limit 1..1000 (default 100). Optional view, sort, filter JSON, search, fields, fieldKey.",
      inputSchema: z.object({
        tableId: z.uuid(),
        limit: z.number().int().min(1).max(1000).optional(),
        offset: z.number().int().min(0).optional(),
        view: z.uuid().optional(),
        sort: z.string().max(500).optional(),
        filter: z.string().max(20_000).optional(),
        search: z.string().trim().min(1).max(200).optional(),
        fields: z.string().max(5_000).optional(),
        fieldKey: z.enum(["name", "label"]).optional(),
        timeZone: z.string().max(64).optional(),
      }),
      annotations: reads,
    },
    async ({ tableId, ...query }) =>
      run("listRecords", (actor) => listRecords(deps, actor, tableId, query)),
  );

  server.registerTool(
    "get_record",
    {
      title: "Get one record",
      description: "Fetch a single record by id.",
      inputSchema: z.object({
        tableId: z.uuid(),
        recordId: rowIdSchema,
        fieldKey: z.enum(["name", "label"]).optional(),
      }),
      annotations: reads,
    },
    async ({ tableId, recordId, fieldKey }) =>
      run("getRecord", (actor) =>
        getRecord(deps, actor, tableId, recordId, fieldKey ?? "name"),
      ),
  );

  if (actor.scope?.readOnly) return;

  server.registerTool(
    "create_records",
    {
      title: "Create records",
      description: "Create up to 100 records. Honours token write rights.",
      inputSchema: writeRecordsSchema(createBodySchema.shape),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ tableId, reason, ...body }) =>
      run("createRecords", (actor) =>
        createRecords(deps, actor, tableId, body, reason),
      ),
  );

  server.registerTool(
    "update_records",
    {
      title: "Update records",
      description:
        "Update up to 100 records (each needs id). Honours token write rights.",
      inputSchema: writeRecordsSchema(updateBodySchema.shape),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ tableId, reason, ...body }) =>
      run("updateRecords", (actor) =>
        updateRecords(deps, actor, tableId, body, reason),
      ),
  );

  server.registerTool(
    "transition_record",
    {
      title: "Take a step of a record's circuit",
      description:
        "Move one record along its table's status circuit by a step's key (for example submit). A step that asks a signature is taken in the application.",
      inputSchema: z.object({
        tableId: z.uuid(),
        recordId: rowIdSchema,
        transition: transitionBodySchema.shape.transition,
        reason: transitionBodySchema.shape.reason,
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ tableId, recordId, transition, reason }) =>
      run("transitionRecord", (actor) =>
        transitionRecord(deps, actor, tableId, recordId, {
          transition,
          reason,
        }),
      ),
  );

  // A write token may still refuse deletes (ADR 0079): do not offer the tool.
  if (actor.scope && !actor.scope.allowDelete) return;

  server.registerTool(
    "delete_records",
    {
      title: "Delete records",
      description:
        "Delete up to 100 records by id. Honours token write rights.",
      inputSchema: z.object({
        tableId: z.uuid(),
        recordIds: z.array(rowIdSchema).min(1).max(100),
        reason: z.string().max(500).optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ tableId, recordIds, reason }) =>
      run("deleteRecords", (actor) =>
        deleteRecords(deps, actor, tableId, recordIds, reason),
      ),
  );
}
