import { z } from "zod";
import { HOW } from "../engine/contracts";
import { TYPE } from "../engine/trust-documents";
import { AUDIENCES, type Audience } from "../engine/passport";

const day = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}/, "Use a date like 2027-03-31")
  .transform((s) => s.slice(0, 10));
const optDay = day.nullable().optional();
const text = (max: number) => z.string().trim().max(max);

export const docIdSchema = z.object({ id: z.string().trim().min(1).max(80) });

export const uploadUrlSchema = z.object({
  fileName: text(200).min(1),
  contentType: text(120).optional(),
  fileSize: z.number().int().min(0).max(25 * 1024 * 1024).optional(),
});

const fileMeta = z
  .object({ Name: text(200), Key: text(300).min(1), Bucket: text(200).min(1), Size: z.number().optional() })
  .nullable()
  .optional();

export const trustDocumentSchema = z.object({
  type: z.string().refine((t) => !!TYPE[t], "Choose what this document is"),
  fileName: text(200).nullable().optional(),
  fileMeta,
  issuer: text(160).nullable().optional(),
  amount: z.number().min(0).max(1e11).nullable().optional(),
  scope: text(300).nullable().optional(),
  validFrom: optDay,
  validTo: optDay,
  reviewedAt: optDay,
  share: z.boolean().optional(),
});

export const trustDocumentPatchSchema = trustDocumentSchema.omit({ type: true, fileMeta: true, fileName: true }).partial();

const flags = z.record(z.string().max(40), z.boolean()).refine((o) => Object.keys(o).length <= 60, "Too many entries");

export const trustSettingsSchema = z
  .object({
    slug: text(60).regex(/^[a-z0-9-]*$/i, "Use letters, numbers and dashes").nullable(),
    enabled: z.boolean(),
    share: flags,
    downloads: flags,
    requestAccess: z.boolean(),
    showRating: z.boolean(),
  })
  .partial();

export const decisionSchema = z.object({ decision: z.enum(["sent", "declined"]) });

export const contractSchema = z.object({
  buyer: text(160),
  title: text(200),
  how: z.enum(Object.keys(HOW) as [keyof typeof HOW, ...Array<keyof typeof HOW>]).optional(),
  start: z.string().max(20),
  end: z.string().max(20),
  wonOn: z.string().max(20).optional(),
  totalValue: z.union([z.number(), z.string().max(20)]).nullable().optional(),
  annualValue: z.union([z.number(), z.string().max(20)]).nullable().optional(),
  requires: z.array(z.string().max(40)).max(30).optional(),
  otherRequirements: z.array(text(120)).max(20).optional(),
  sector: text(80).nullable().optional(),
  reference: text(80).nullable().optional(),
});
export const contractPatchSchema = contractSchema.partial();
export const fromTenderSchema = z.object({
  start: z.string().max(20).optional(),
  end: z.string().max(20).optional(),
  totalValue: z.number().min(0).max(1e11).optional(),
});
export const suggestSchema = z.object({ text: z.string().max(20000) });

const money = z.number().min(-1e11).max(1e11);
export const financialsSchema = z
  .object({
    years: z
      .array(z.object({ year: text(20).min(1), revenue: z.number().min(0).max(1e11), ebitda: money.nullable() }))
      .max(10),
    customers: z
      .array(
        z.object({
          name: text(120).min(1),
          revenue: z.number().min(0).max(1e11),
          recurring: z.boolean().optional(),
          aggregate: z.boolean().optional(),
          count: z.number().int().min(0).max(100000).optional(),
        })
      )
      .max(100),
    multiple: z
      .object({ low: z.number().positive().max(100), high: z.number().positive().max(100), source: text(160).default("Set by your adviser") })
      .refine((m) => m.high >= m.low, "Enter a low and a high multiple, low first")
      .nullable(),
    applies: z.array(z.string().max(40)).max(30),
    yearEndMonth: z.number().int().min(1).max(12).optional(),
  })
  .refine((f) => new Set(f.years.map((y) => y.year)).size === f.years.length, "Each year can appear once");

export const shareSchema = z.object({
  recipient: text(120).min(1, "Name the investor, buyer or adviser"),
  financials: z.boolean(),
  range: z.boolean(),
  days: z.union([z.literal(14), z.literal(30), z.literal(90)]),
});

export const reviewActionSchema = z.object({
  action: z.enum(["approve", "approveAll", "unapprove", "edit", "signoff", "reopen"]),
  ref: z.string().max(40).optional(),
  text: z.string().max(60000).optional(),
});

export const tenderIdSchema = z.object({ tenderId: z.string().trim().min(1).max(80) });
export const sourceQuerySchema = z.object({ record: z.string().trim().min(1).max(200) });

export const requestCopiesSchema = z.object({
  name: text(120).min(1, "Your name"),
  email: z.string().trim().email("A work email address").max(200),
  company: text(160).default(""),
  types: z.array(z.string().max(40)).max(40).default([]),
  message: text(1000).default(""),
});

export const accountingProviderSchema = z.object({ provider: z.enum(["xero", "quickbooks"]) });
export const accountingCallbackSchema = z.object({
  code: z.string().trim().min(1).max(2000),
  state: z.string().trim().min(1).max(500),
  realmId: z.string().trim().max(100).optional(),
});
export const accountingImportSchema = z.object({ yearEndMonth: z.number().int().min(1).max(12), years: z.number().int().min(1).max(5).default(3) });
export const exportFormatSchema = z.object({ tenderId: z.string().trim().min(1).max(80), format: z.enum(["docx", "pdf"]) });

/* ------------------------------------------------------- Compliance Passport */

const audience = z.enum(Object.keys(AUDIENCES) as [Audience, ...Audience[]]);

export const passportSettingsSchema = z
  .object({
    enabled: z.boolean(),
    slug: z.string().trim().max(60).nullable(),
    sections: z.record(z.string().max(30), z.enum(["public", "shared", "off"])),
    entryTypes: z.record(z.string().max(30), z.boolean()),
    showCompanyNumber: z.boolean(),
    maxEntries: z.number().int().min(0).max(50),
  })
  .partial();

export const passportShareSchema = z.object({
  audience,
  name: text(80).min(1, "Who is this link for?"),
  days: z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]),
});

export const passportReportSchema = z.object({ level: z.enum(["public", "shared"]).default("public") });

export const passportDecisionSchema = z.object({
  decision: z.enum(["sent", "declined"]),
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30),
});

export const passportRequestSchema = z.object({
  name: text(120).min(1, "Your name"),
  email: z.string().trim().email("A work email address").max(200),
  company: text(160).min(1, "Your organisation"),
  audience: audience.default("buyer"),
  message: text(1000).default(""),
});

export const passportSlugSchema = z.object({ slug: z.string().trim().toLowerCase().max(60) });
