import { handle } from "@/server/handler";

export const POST = handle("rejectProposal", ({ actor, services, params }) =>
  services.proposals.reject(actor, params.budgetId, params.proposalId),
);
