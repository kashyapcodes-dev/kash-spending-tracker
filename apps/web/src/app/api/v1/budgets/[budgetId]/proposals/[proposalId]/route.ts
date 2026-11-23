import { handle } from "@/server/handler";

export const GET = handle("getProposal", ({ actor, services, params }) =>
  services.proposals.get(actor, params.budgetId, params.proposalId),
);
