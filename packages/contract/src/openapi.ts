import { z } from "zod";
import { endpoints, errorResponseSchema, type EndpointDef } from "./endpoints";

type Json = Record<string, unknown>;

function toSchema(schema: z.ZodType, io: "input" | "output"): Json {
  const json = z.toJSONSchema(schema, {
    io,
    unrepresentable: "any",
    target: "draft-2020-12",
  }) as Json;
  delete json["$schema"];
  return json;
}

function parameters(def: EndpointDef): Json[] {
  const out: Json[] = [];
  const add = (shape: z.ZodObject, where: "path" | "query") => {
    const json = toSchema(shape, "input") as {
      properties?: Record<string, Json>;
      required?: string[];
    };
    for (const [name, schema] of Object.entries(json.properties ?? {})) {
      out.push({
        name,
        in: where,
        required: where === "path" || (json.required ?? []).includes(name),
        schema,
      });
    }
  };
  if (def.params) add(def.params, "path");
  if (def.query) add(def.query, "query");
  return out;
}

const ERROR_RESPONSES: Record<string, string> = {
  "401": "No session",
  "403": "Role too low",
  "404": "Not found, or not a member of the budget",
  "409": "Conflict",
  "413": "Payload too large",
  "422": "Validation failed",
  "429": "Rate limited",
};

function operation(def: EndpointDef): Json {
  const errorRef = {
    content: {
      "application/json": {
        schema: { $ref: "#/components/schemas/ErrorResponse" },
      },
    },
  };
  const responses: Record<string, Json> = {};
  const { status, schema } = def.success;
  responses[String(status)] =
    status === 204
      ? { description: "No content" }
      : {
          description: "OK",
          content: {
            "application/json": { schema: toSchema(schema, "output") },
          },
        };
  if (def.access !== "public")
    responses["401"] = { description: ERROR_RESPONSES["401"], ...errorRef };
  if (def.access === "editor" || def.access === "owner")
    responses["403"] = { description: ERROR_RESPONSES["403"], ...errorRef };
  if (def.path.includes("{budgetId}"))
    responses["404"] = { description: ERROR_RESPONSES["404"], ...errorRef };
  if (def.body || def.bodyKind || def.query)
    responses["422"] = { description: ERROR_RESPONSES["422"], ...errorRef };
  if (
    def.id === "createCategory" ||
    def.id === "createAccount" ||
    def.id === "updateAccount" ||
    def.id === "deleteAccount" ||
    def.id === "updateCategory" ||
    def.id === "deleteBudget" ||
    [
      "updateMember",
      "removeMember",
      "createInvite",
      "replaceDashboard",
      "createDashboard",
    ].includes(def.id)
  ) {
    responses["409"] = { description: ERROR_RESPONSES["409"], ...errorRef };
  }
  if (def.path.startsWith("/api/v1/invites/"))
    responses["404"] = { description: ERROR_RESPONSES["404"], ...errorRef };
  if (def.path.includes("/members") || def.path.includes("invites"))
    responses["429"] = { description: ERROR_RESPONSES["429"], ...errorRef };
  if (def.id === "removeMember" || def.id === "acceptInvite")
    responses["403"] = { description: ERROR_RESPONSES["403"], ...errorRef };
  if (def.bodyKind === "multipart")
    responses["413"] = { description: ERROR_RESPONSES["413"], ...errorRef };

  const op: Json = {
    operationId: def.id,
    summary: def.summary,
    description: `Authz: ${def.authzNote}`,
    "x-kash-access": def.access,
    parameters: parameters(def),
    responses,
  };
  if (def.bodyKind === "multipart") {
    op["requestBody"] = {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            required: ["file"],
            properties: { file: { type: "string", format: "binary" } },
          },
        },
      },
    };
  } else if (def.body) {
    op["requestBody"] = {
      required: true,
      content: { "application/json": { schema: toSchema(def.body, "input") } },
    };
  }
  if (def.access !== "public") op["security"] = [{ sessionCookie: [] }];
  return op;
}

/** Build the OpenAPI 3.1 document from the endpoint registry. */
export function buildOpenApiDocument(): Json {
  const paths: Record<string, Record<string, Json>> = {};
  for (const def of endpoints as readonly EndpointDef[]) {
    (paths[def.path] ??= {})[def.method] = operation(def);
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Kash API",
      version: "1.0.0",
      license: { name: "AGPL-3.0-only" },
    },
    servers: [{ url: "/" }],
    paths,
    components: {
      schemas: { ErrorResponse: toSchema(errorResponseSchema, "output") },
      securitySchemes: {
        sessionCookie: {
          type: "apiKey",
          in: "cookie",
          name: "better-auth.session_token",
        },
      },
    },
  };
}
