import { handle } from "@/server/handler";

export const GET = handle(
  "listProposals",
  ({ actor, services, params, query }) =>
    services.proposals.list(actor, params.budgetId, query),
);
export const POST = handle(
  "createProposal",
  ({ actor, services, params, body, token }) =>
    services.proposals.create(actor, params.budgetId, {
      ...body,
      origin: token ? "mcp" : "chat",
    }),
);
