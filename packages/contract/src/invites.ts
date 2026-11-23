import { z } from "zod";
import { budgetIdParams, uuidSchema } from "./common";

/** Ownership is transferred, never invited. */
export const inviteRoleSchema = z.enum(["editor", "viewer"]);
export type InviteRole = z.infer<typeof inviteRoleSchema>;

export const inviteSchema = z.object({
  id: uuidSchema,
  email: z.string(),
  role: inviteRoleSchema,
  invitedByName: z.string(),
  expiresAt: z.string(),
  createdAt: z.string(),
});
export type Invite = z.infer<typeof inviteSchema>;
export const inviteListSchema = z.object({ items: z.array(inviteSchema) });

export const createInviteBody = z.object({
  email: z.string().trim().toLowerCase().max(320).pipe(z.email()),
  role: inviteRoleSchema,
});
export type CreateInviteBody = z.infer<typeof createInviteBody>;

/** The link is returned once, at creation or resend; it is never stored or listed. */
export const inviteCreatedSchema = z.object({
  invite: inviteSchema,
  inviteUrl: z.string(),
  emailSent: z.boolean(),
});
export type InviteCreated = z.infer<typeof inviteCreatedSchema>;

export const inviteParams = budgetIdParams.extend({ inviteId: uuidSchema });
export const inviteTokenParams = z.object({
  token: z.string().min(16).max(200),
});

export const invitePreviewSchema = z.object({
  budgetName: z.string(),
  inviterName: z.string(),
  role: inviteRoleSchema,
  emailMasked: z.string(),
  usable: z.literal(true),
});
export type InvitePreview = z.infer<typeof invitePreviewSchema>;

export const acceptInviteResponse = z.object({ budgetId: uuidSchema });
export type AcceptInviteResponse = z.infer<typeof acceptInviteResponse>;
