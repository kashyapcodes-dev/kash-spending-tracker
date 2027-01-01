import { handle } from "@/server/handler";

export const POST = handle(
  "approveProposal",
  ({ actor, services, params, body }) =>
    services.proposals.approve(actor, params.budgetId, params.proposalId, {
      operationIndexes: body.operationIndexes,
    }),
);
