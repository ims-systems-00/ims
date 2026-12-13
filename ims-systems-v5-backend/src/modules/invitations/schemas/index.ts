import { z } from "zod";
import {
  INVITABLE_ORGANISATION_ROLES,
  supportsTemporaryAccess,
} from "../../organisation/types";

export const invitationIdParamSchema = z.object({
  id: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid id format"),
});

export const invitationTokenParamSchema = z.object({
  token: z.string().trim().min(1, "Invitation token is required"),
});

export const createInvitationBodySchema = z
  .object({
    email: z
      .string()
      .trim()
      .email("Valid email is required")
      .transform((value) => value.toLowerCase()),
    role: z.enum(INVITABLE_ORGANISATION_ROLES),
    /** Temporary access end date; omit or null for permanent access. */
    accessExpiresAt: z.coerce.date().nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.accessExpiresAt) return;
    if (!supportsTemporaryAccess(value.role)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["accessExpiresAt"],
        message:
          "Temporary access applies only to External Users and External Auditors",
      });
    }
    if (value.accessExpiresAt.getTime() <= Date.now()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["accessExpiresAt"],
        message: "Access end date must be in the future",
      });
    }
  });

export const listInvitationsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
  search: z.string().trim().optional(),
});

export const acceptInvitationBodySchema = z.object({
  token: z.string().trim().min(1, "Invitation token is required"),
});
