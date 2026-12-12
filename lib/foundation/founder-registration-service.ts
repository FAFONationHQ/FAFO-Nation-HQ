import type { PrismaClient } from "@prisma/client";
import { productionClerkProvider } from "./community-clerk-namespace";

import type {
  CommunityAuthenticationAuthority,
} from "./clerk-community-authentication";

import type {
  RegistrationPolicy,
} from "./community-registration-policy";

import {
  registerCommunityMember,
  type CommunityRegistrationInput,
  type CommunityRegistrationResult,
} from "./community-registration-transaction";

import { canonicalTenantId } from "./tenant";

import {
  exactProviderSubject,
} from "./authentication-identity";

type FounderRegistrationService = Readonly<{
  register(
    credential: unknown,
    request: unknown,
  ): Promise<CommunityRegistrationResult>;
}>;

const denied = (reason: string): CommunityRegistrationResult => ({
  status: "DENIED",
  reason,
});

const unavailable = (): CommunityRegistrationResult => ({
  status: "UNAVAILABLE",
  reason: "REGISTRATION_AUTHORITY_UNAVAILABLE",
});

function readInput(value: unknown): CommunityRegistrationInput | null {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) return null;

  const prototype = Object.getPrototypeOf(value);

  if (
    prototype !== Object.prototype &&
    prototype !== null
  ) return null;

  const keys = Reflect.ownKeys(value);

  if (
    keys.length !== 2 ||
    !keys.includes("callsign") ||
    !keys.includes("birthDate")
  ) return null;

  const callsign = Object.getOwnPropertyDescriptor(value, "callsign");
  const birthDate = Object.getOwnPropertyDescriptor(value, "birthDate");

  if (
    !callsign ||
    !birthDate ||
    !("value" in callsign) ||
    !("value" in birthDate) ||
    typeof callsign.value !== "string" ||
    typeof birthDate.value !== "string" ||
    callsign.value.length > 128 ||
    birthDate.value.length !== 10
  ) return null;

  return Object.freeze({
    callsign: callsign.value,
    birthDate: birthDate.value,
  });
}

/**
 * Internal founder-only registration composition.
 *
 * Authority, persistence and policy must be provided by
 * trusted server-side configuration.
 *
 * A request cannot supply identity evidence, tenant,
 * provider, registration phase, number or permissions.
 *
 * Production issuer binding, request-origin protection,
 * rate limiting and live certification remain external
 * prerequisites. No HTTP route is established here.
 */
export function createFounderRegistrationService(
  prisma?: PrismaClient,
  authority?: CommunityAuthenticationAuthority,
  suppliedPolicy?: RegistrationPolicy,
  configuredIssuer?: string,
): FounderRegistrationService {
  const disabled: FounderRegistrationService = Object.freeze({
    async register() {
      return unavailable();
    },
  });

  try {
    const provider = configuredIssuer === undefined ? "clerk" : productionClerkProvider(configuredIssuer);
    if (
      !prisma ||
      !authority ||
      typeof authority.verify !== "function" ||
      !suppliedPolicy ||
      suppliedPolicy.phase !== "FOUNDER_ONLY" ||
      suppliedPolicy.founderProvider !== provider
    ) return disabled;

    const policy: RegistrationPolicy = Object.freeze({
      tenantId: canonicalTenantId(suppliedPolicy.tenantId),
      phase: "FOUNDER_ONLY",
      founderProvider: provider,
      founderProviderSubject: exactProviderSubject(
        suppliedPolicy.founderProviderSubject,
      ),
    });

    return Object.freeze({
      async register(
        credential: unknown,
        request: unknown,
      ): Promise<CommunityRegistrationResult> {
        try {
          if (
            typeof credential !== "string" ||
            !credential.length ||
            credential.length > 16384 ||
            credential.trim() !== credential ||
            /[\u0000-\u001f\u007f]/.test(credential)
          ) return denied("INVALID_CREDENTIAL");

          const input = readInput(request);

          if (!input) {
            return denied("INVALID_REGISTRATION_INPUT");
          }

          const decision = await authority.verify(credential);

          if (decision.status === "UNAVAILABLE") {
            return unavailable();
          }

          if (decision.status !== "VERIFIED") {
            return denied("IDENTITY_NOT_VERIFIED");
          }

          const evidence = decision.evidence;
          const assertion = evidence.assertion;

          if (
            assertion.actorKind !== "HUMAN" ||
            assertion.purpose !== "CUSTOMER_AUTHENTICATION" ||
            assertion.provider !== policy.founderProvider ||
            assertion.providerSubject !== policy.founderProviderSubject ||
            assertion.verifiedEmail !== true
          ) return denied("FOUNDER_IDENTITY_NOT_VERIFIED");

          const now = Date.now();
          const verifiedAt = Date.parse(assertion.verifiedAt);
          const freshUntil = Date.parse(evidence.freshUntil);

          if (
            !Number.isFinite(verifiedAt) ||
            !Number.isFinite(freshUntil) ||
            verifiedAt > now ||
            freshUntil <= now ||
            freshUntil <= verifiedAt
          ) return denied("STALE_IDENTITY_EVIDENCE");

          return await registerCommunityMember(
            prisma,
            evidence,
            policy,
            input,
          );
        } catch {
          return unavailable();
        }
      },
    });
  } catch {
    return disabled;
  }
}