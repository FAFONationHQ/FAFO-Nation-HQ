import {
  canonicalAuthenticationProvider,
  exactProviderSubject,
} from "./authentication-identity";

import { canonicalTenantId } from "./tenant";

export type RegistrationPhase =
  | "CLOSED"
  | "FOUNDER_ONLY"
  | "PUBLIC_OPEN";

export type RegistrationIdentity = Readonly<{
  provider: string;
  providerSubject: string;
  verifiedEmail: boolean;
}>;

export type RegistrationPolicy = Readonly<{
  tenantId: string;
  phase: RegistrationPhase;
  founderProvider: string;
  founderProviderSubject: string;
}>;

export type EstablishedFounder = Readonly<{
  tenantId: string;
  provider: string;
  providerSubject: string;
  memberNumber: bigint;
  memberStatus: "ACTIVE" | "SUSPENDED";
  membershipStatus: "ACTIVE" | "SUSPENDED";
  identityStatus: "ACTIVE" | "REVOKED";
}>;

export type RegistrationDecision =
  | Readonly<{
      allowed: true;
      mode: "FOUNDER" | "PUBLIC";
    }>
  | Readonly<{
      allowed: false;
      reason:
        | "CLOSED"
        | "UNAVAILABLE"
        | "UNVERIFIED_IDENTITY"
        | "FOUNDER_ONLY"
        | "FOUNDER_NOT_ESTABLISHED"
        | "FOUNDER_ALREADY_ESTABLISHED"
        | "FOUNDER_STATE_INVALID";
    }>;

/**
 * Internal registration policy only.
 *
 * Identity must come from trusted server-side provider
 * verification. Policy must come from trusted configuration.
 * Founder state must come from authoritative persistence.
 *
 * None of these inputs may be accepted from a registration
 * request body. Evaluation must be integrated with serialized
 * registration persistence before registration is activated.
 *
 * This decision never confers administrative authority.
 */
export function evaluateCommunityRegistration(
  identity?: RegistrationIdentity,
  policy?: RegistrationPolicy,
  founder?: EstablishedFounder | null,
): RegistrationDecision {
  try {
    if (!policy) {
      return { allowed: false, reason: "UNAVAILABLE" };
    }

    if (policy.phase === "CLOSED") {
      return { allowed: false, reason: "CLOSED" };
    }

    if (
      policy.phase !== "FOUNDER_ONLY" &&
      policy.phase !== "PUBLIC_OPEN"
    ) {
      return { allowed: false, reason: "UNAVAILABLE" };
    }

    const tenantId = canonicalTenantId(policy.tenantId);
    const founderProvider = canonicalAuthenticationProvider(
      policy.founderProvider,
    );
    const founderSubject = exactProviderSubject(
      policy.founderProviderSubject,
    );

    if (!identity || identity.verifiedEmail !== true) {
      return { allowed: false, reason: "UNVERIFIED_IDENTITY" };
    }

    const provider = canonicalAuthenticationProvider(
      identity.provider,
    );
    const subject = exactProviderSubject(
      identity.providerSubject,
    );

    const isFounder =
      provider === founderProvider &&
      subject === founderSubject;

    // Undefined means persistence could not establish state.
    // Null means authoritative confirmation of absence.
    if (founder === undefined) {
      return { allowed: false, reason: "UNAVAILABLE" };
    }

    if (founder !== null) {
      if (
        founder.tenantId !== tenantId ||
        founder.provider !== founderProvider ||
        founder.providerSubject !== founderSubject ||
        founder.memberNumber !== BigInt(1) ||
        founder.memberStatus !== "ACTIVE" ||
        founder.membershipStatus !== "ACTIVE" ||
        founder.identityStatus !== "ACTIVE"
      ) {
        return { allowed: false, reason: "FOUNDER_STATE_INVALID" };
      }

      if (isFounder) {
        return {
          allowed: false,
          reason: "FOUNDER_ALREADY_ESTABLISHED",
        };
      }
    }

    if (policy.phase === "FOUNDER_ONLY") {
      if (!isFounder) {
        return { allowed: false, reason: "FOUNDER_ONLY" };
      }

      return { allowed: true, mode: "FOUNDER" };
    }

    if (founder === null) {
      return {
        allowed: false,
        reason: "FOUNDER_NOT_ESTABLISHED",
      };
    }

    return { allowed: true, mode: "PUBLIC" };
  } catch {
    return { allowed: false, reason: "UNAVAILABLE" };
  }
}