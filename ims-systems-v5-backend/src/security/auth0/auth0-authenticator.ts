/**
 * Auth0 Bearer authenticator (org-user) — auth rollout M3+.
 *
 * Supports:
 * - Org-bound tokens (`org_id`) → IMS user + organisation + membership (strict).
 * - User-only tokens (no `org_id`) → JIT IMS user; optional `x-org-id` when member
 *   (self-signup → create organisation onboard).
 *
 * AuthZ remains separate (OpenFGA).
 */

import { AccountBlockedError } from "../../shared";
import type {
  Authenticator,
  AuthRequestView,
  SecurityIdentity,
} from "../authenticator";
import type { AccessTokenVerifier } from "./jwt-verifier";
import { fetchAuth0UserInfo } from "./auth0-userinfo";

export type Auth0LinkedUser = {
  id: string;
  email: string;
  systemAccessStatus: string;
  lockedUntil: Date | null;
};

export type Auth0LinkedOrganisation = {
  id: string;
  status: string;
};

export type Auth0EnsureUserInput = {
  auth0SubjectId: string;
  email?: string;
  name?: string;
};

export type Auth0EnsureUserResult = {
  user: Auth0LinkedUser;
  /** True only when a new IMS user document was inserted. */
  created: boolean;
};

export type Auth0AuthenticatorLookups = {
  findUserByAuth0SubjectId(
    auth0SubjectId: string
  ): Promise<Auth0LinkedUser | null>;
  /**
   * Resolve or create an IMS user for a verified Auth0 subject (self-signup).
   */
  ensureUserFromAuth0(
    input: Auth0EnsureUserInput
  ): Promise<Auth0EnsureUserResult | null>;
  findOrganisationByAuth0OrganizationId(
    auth0OrganizationId: string
  ): Promise<Auth0LinkedOrganisation | null>;
  /** False for members of a paused organisation. */
  hasMembership(userId: string, organizationId: string): Promise<boolean>;
  /** Every organisation this user could use is paused. */
  isUserPaused?(userId: string): Promise<boolean>;
};

export type Auth0AuthenticatorDeps = {
  verifier: AccessTokenVerifier;
  lookups: Auth0AuthenticatorLookups;
  /**
   * Auth0 tenant domain for /userinfo when access tokens omit email.
   * Example: `devmehrab.uk.auth0.com`
   */
  domain?: string;
  fetchFn?: typeof fetch;
};

function headerValue(
  headers: AuthRequestView["headers"],
  name: string
): string | undefined {
  const raw = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0];
  return typeof raw === "string" ? raw : undefined;
}

function extractBearerToken(headers: AuthRequestView["headers"]): string | null {
  const authorization = headerValue(headers, "authorization");
  if (!authorization) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  return match?.[1]?.trim() || null;
}

function extractClientOrgHint(headers: AuthRequestView["headers"]): string | null {
  const raw = headerValue(headers, "x-org-id");
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed || null;
}

/**
 * Platform-level gates only (lock / deactivated).
 * Org-scoped Block lives on membership and must not ban login or other orgs.
 */
function assertUserAllowed(user: Auth0LinkedUser, now: Date): void {
  if (user.lockedUntil && user.lockedUntil.getTime() > now.getTime()) {
    throw new AccountBlockedError(
      "Your account is temporarily locked. Try again later or contact a Super Admin."
    );
  }
  if (user.systemAccessStatus === "Deactivated") {
    throw new AccountBlockedError(
      "Your account is no longer active. Contact a Super Admin for help."
    );
  }
}

/**
 * Validates Auth0 access tokens and binds them to IMS user (+ organisation when present).
 * Returns null for any AuthN failure (fail closed → 401 upstream).
 */
export class Auth0Authenticator implements Authenticator {
  private readonly verifier: AccessTokenVerifier;
  private readonly lookups: Auth0AuthenticatorLookups;
  private readonly domain?: string;
  private readonly fetchFn?: typeof fetch;

  constructor(deps: Auth0AuthenticatorDeps) {
    this.verifier = deps.verifier;
    this.lookups = deps.lookups;
    this.domain = deps.domain?.trim() || undefined;
    this.fetchFn = deps.fetchFn;
  }

  async authenticate(input: AuthRequestView): Promise<SecurityIdentity | null> {
    const token = extractBearerToken(input.headers);
    if (!token) return null;

    const verified = await this.verifier.verify(token);
    if (!verified) return null;

    // ── Org-bound token (existing tenant members) ──────────────────────────
    // If Auth0 org_id is present but not linked in IMS yet (or membership is
    // missing), fall through to user-only auth so list-mine / onboard still
    // work. Hard-failing here locks users out after a failed org link.
    if (verified.orgId) {
      const [boundUser, organisation] = await Promise.all([
        this.lookups.findUserByAuth0SubjectId(verified.sub),
        this.lookups.findOrganisationByAuth0OrganizationId(verified.orgId),
      ]);

      // Known IMS user who is blocked/locked must not fall through as 401.
      if (boundUser) {
        assertUserAllowed(boundUser, new Date());
      }

      if (
        boundUser &&
        organisation &&
        organisation.status === "Running"
      ) {
        const member = await this.lookups.hasMembership(
          boundUser.id,
          organisation.id
        );
        if (member) {
          const clientOrgHint = extractClientOrgHint(input.headers);
          if (clientOrgHint && clientOrgHint !== organisation.id) {
            return null;
          }

          return {
            subjectId: boundUser.id,
            email: verified.email ?? boundUser.email,
            organizationId: organisation.id,
          };
        }
      }
    }

    // ── User-only token (self-signup / pre-tenant / unlinked Auth0 org) ────
    let email = verified.email;
    let name = verified.name;

    // Password-grant access tokens often omit email; resolve via /userinfo.
    // Call the same host as the token `iss` (custom domain vs canonical tenant).
    if ((!email || !email.includes("@")) && this.domain) {
      const issHost =
        typeof verified.payload.iss === "string"
          ? verified.payload.iss.replace(/^https?:\/\//, "").replace(/\/$/, "")
          : "";
      const userInfoHosts = [...new Set([issHost, this.domain].filter(Boolean))];
      for (const host of userInfoHosts) {
        const profile = await fetchAuth0UserInfo({
          domain: host,
          accessToken: token,
          fetchFn: this.fetchFn,
        });
        if (profile?.email?.includes("@")) {
          email = profile.email;
        }
        if (!name && profile?.name) {
          name = profile.name;
        } else if (!name && profile?.nickname) {
          name = profile.nickname;
        }
        if (email?.includes("@")) break;
      }
    }

    const ensured = await this.lookups.ensureUserFromAuth0({
      auth0SubjectId: verified.sub,
      email,
      name,
    });
    const user = ensured?.user ?? null;
    if (!user) return null;
    assertUserAllowed(user, new Date());

    const clientOrgHint = extractClientOrgHint(input.headers);
    if (clientOrgHint) {
      const member = await this.lookups.hasMembership(user.id, clientOrgHint);
      if (member) {
        return {
          subjectId: user.id,
          email: email ?? user.email,
          organizationId: clientOrgHint,
        };
      }
      // Stale (or paused) x-org-id from a previous session — ignore and continue user-only
      // so self-signup / list-mine can proceed to onboard.
    }

    // No usable organisation: without this, users of a paused organisation
    // would fall through to the user-only flow and could onboard a new one.
    if (await this.lookups.isUserPaused?.(user.id)) {
      throw new AccountBlockedError(
        "Access to your organisation has been blocked. Contact iMS OS for help."
      );
    }

    return {
      subjectId: user.id,
      email: email ?? user.email,
      organizationId: undefined,
    };
  }
}
