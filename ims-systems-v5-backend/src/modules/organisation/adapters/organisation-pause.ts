/**
 * Paused organisations: no access and no email.
 *
 * Set `organisations.status` to "Paused" in the database to switch an
 * organisation off, "Running" to switch it back on. Read on every check, so
 * it applies immediately. Any value other than "Running" counts as paused.
 */

import type { RequestHandler, RequestParamHandler } from "express";
import mongoose from "mongoose";
import { AccountBlockedError } from "../../../shared";
import { createUserRepository } from "../../users/repositories/user.repository";
import { createOrganisationMembershipRepository } from "../repositories/organisation-membership.repository";
import { getOrganisationModel } from "../repositories/organisation.model";

export const ORGANISATION_PAUSED_MESSAGE =
  "Access to this organisation has been blocked. Contact iMS OS for help.";

const OBJECT_ID_RE = /^[a-f\d]{24}$/i;

/** Of these organisation ids, the ones that are switched off. */
async function findPaused(organizationIds: string[]): Promise<Set<string>> {
  const ids = organizationIds.filter((id) => OBJECT_ID_RE.test(id));
  if (!ids.length) return new Set();
  const docs = await getOrganisationModel()
    .find({
      _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) },
      status: { $exists: true, $nin: ["Running", null] as never[] },
    })
    .select({ _id: 1 })
    .lean();
  return new Set(docs.map((doc) => String(doc._id)));
}

export async function isOrganisationPaused(
  organizationId: string | null | undefined
): Promise<boolean> {
  const id = organizationId?.trim().toLowerCase();
  return id ? (await findPaused([id])).size > 0 : false;
}

export async function withoutPausedOrganisations(
  organizationIds: string[]
): Promise<string[]> {
  const paused = await findPaused(organizationIds);
  return organizationIds.filter((id) => !paused.has(id));
}

/**
 * True when the user belongs to a paused organisation and has no usable
 * membership anywhere else. Users with no organisation yet are not paused.
 */
export async function isUserPaused(userId: string): Promise<boolean> {
  const rows =
    await createOrganisationMembershipRepository().listAllForUser(userId);
  if (!rows.length) return false;
  const paused = await findPaused(rows.map((row) => row.organizationId));
  return (
    rows.some((row) => paused.has(row.organizationId)) &&
    !rows.some((row) => !row.blocked && !paused.has(row.organizationId))
  );
}

export async function isEmailPaused(email: string): Promise<boolean> {
  const user = await createUserRepository().findByEmail(email.trim());
  return user ? isUserPaused(user.id) : false;
}

/** Recipients that may still receive mail sent for this organisation. */
export async function filterEmailRecipients(input: {
  organizationId?: string;
  to: string[];
}): Promise<string[]> {
  if (await isOrganisationPaused(input.organizationId)) return [];
  const allowed: string[] = [];
  for (const email of input.to) {
    if (!(await isEmailPaused(email))) allowed.push(email);
  }
  return allowed;
}

async function assertNotPaused(organizationId: unknown): Promise<void> {
  if (
    typeof organizationId === "string" &&
    (await isOrganisationPaused(organizationId))
  ) {
    throw new AccountBlockedError(ORGANISATION_PAUSED_MESSAGE);
  }
}

/** `router.param` guard for routes that name an organisation in the path. */
export const organisationParamGuard: RequestParamHandler = (
  _req,
  _res,
  next,
  value: string
) => {
  assertNotPaused(value).then(() => next(), next);
};

/**
 * `router.param` guard for public signed links. Only reads the claim; the
 * handler still verifies the signature.
 */
export const publicTokenGuard: RequestParamHandler = (
  _req,
  _res,
  next,
  value: string
) => {
  let organizationId: unknown;
  try {
    const payload = JSON.parse(
      Buffer.from(value.split(".")[1] ?? "", "base64url").toString("utf8")
    ) as { organizationId?: unknown };
    organizationId = payload.organizationId;
  } catch {
    next(); // Not a signed link: the handler rejects it.
    return;
  }
  assertNotPaused(organizationId).then(() => next(), next);
};

/** Rejects any request bound to a paused organisation, whatever the provider. */
export const organisationAccessGuard: RequestHandler = (req, _res, next) => {
  assertNotPaused(req.identity?.organizationId).then(() => next(), next);
};
