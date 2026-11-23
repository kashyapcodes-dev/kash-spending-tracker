import { buildOpenApiDocument } from "@kash/contract";

// Public: describes the API surface only; contains no user data.
export function GET() {
  return Response.json(buildOpenApiDocument());
}
