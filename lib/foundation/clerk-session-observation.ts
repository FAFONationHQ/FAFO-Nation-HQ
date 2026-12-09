import { createHash } from "node:crypto";

import {
  authorityEvidenceIdentifierIsValid,
  authorityEvidenceTimestampIsValid,
} from "../domain/authority-evidence";

import type {
  PrivilegedSessionObservation,
  PrivilegedSessionObservationAuthority,
} from "./privileged-session-verification";

import type {
  SessionVerificationQuery,
} from "./verified-session-evidence";

export type ClerkObservationConfiguration = Readonly<{
  issuer: string;
  authorizedParties: readonly string[];
  authorityId: string;
  authorityVersion: number;
  maximumTokenLifetimeSeconds: number;
}>;

export type ClerkTokenVerification =
  | Readonly<{ status: "VERIFIED"; claims: unknown }>
  | Readonly<{ status: "DENIED" | "UNAVAILABLE" }>;

/**
 * Trusted server-side SDK boundary.
 *
 * verifyToken must cryptographically verify the original
 * credential against the configured Clerk instance.
 * Decoded but unverified claims must never be supplied.
 *
 * readSession must retrieve current provider session state.
 * Neither operation may accept caller-supplied authority.
 */
export interface ClerkObservationTransport {
  verifyToken(
    credential: string,
  ): Promise<ClerkTokenVerification>;

  readSession(sessionId: string): Promise<unknown>;
}

const denied = Object.freeze({
  status: "DENIED" as const,
});

const unavailable = Object.freeze({
  status: "UNAVAILABLE" as const,
});

function record(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object"
    && value !== null
    && !Array.isArray(value);
}

function integer(
  value: unknown,
): value is number {
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && value >= 0;
}

function identifier(value: unknown): value is string {
  return typeof value === "string"
    && authorityEvidenceIdentifierIsValid(value);
}

/**
 * Clerk-specific normalization into NRDC-owned evidence.
 *
 * Factor ages are minute-granularity observations, not
 * exact authentication timestamps. Use the conservative
 * older bound, anchored to original token issuance.
 *
 * Provider state and signature checks are both mandatory.
 * Configuration must be isolated to one Clerk issuer per
 * application identity environment.
 *
 * No permissions, automatic provisioning or activation.
 */
export function createClerkSessionObservationAuthority(
  transport?: ClerkObservationTransport,
  configuration?: ClerkObservationConfiguration,
): PrivilegedSessionObservationAuthority {
  const config = configuration
    ? Object.freeze({
        ...configuration,
        authorizedParties: Object.freeze([
          ...configuration.authorizedParties,
        ]),
      })
    : undefined;

  return Object.freeze({
    async observe(
      query: SessionVerificationQuery,
    ): Promise<PrivilegedSessionObservation> {
      try {
        if (
          !transport
          || !config
          || typeof config.issuer !== "string"
          || !config.issuer.startsWith("https://")
          || config.authorizedParties.length === 0
          || !config.authorizedParties.every(
            party => typeof party === "string"
              && party.length > 0,
          )
          || !identifier(config.authorityId)
          || !integer(config.authorityVersion)
          || !integer(config.maximumTokenLifetimeSeconds)
          || config.maximumTokenLifetimeSeconds === 0
        ) return unavailable;

        if (
          !authorityEvidenceTimestampIsValid(
            query.binding.evaluatedAt,
          )
        ) return denied;

        const evaluated = Date.parse(
          query.binding.evaluatedAt,
        );

        if (
          !Number.isFinite(evaluated)
          || evaluated > Date.now()
        ) return denied;

        const verified = structuredClone(
          await transport.verifyToken(query.credential),
        );

        if (!verified || typeof verified !== "object") {
          return unavailable;
        }

        if (verified.status === "UNAVAILABLE") {
          return unavailable;
        }

        if (
          verified.status !== "VERIFIED"
          || !record(verified.claims)
        ) return denied;

        const claims = verified.claims;

        if (
          claims.iss !== config.issuer
          || typeof claims.azp !== "string"
          || !config.authorizedParties.includes(claims.azp)
          || claims.v !== 2
          || claims.act !== undefined
          || (
            claims.sts !== undefined
            && claims.sts !== "active"
          )
          || !identifier(claims.sub)
          || !claims.sub.startsWith("user_")
          || !identifier(claims.sid)
          || !claims.sid.startsWith("sess_")
          || (claims.jti !== undefined && !identifier(claims.jti))
          || !integer(claims.iat)
          || !integer(claims.exp)
          || !integer(claims.nbf)
          || !Array.isArray(claims.fva)
          || claims.fva.length !== 2
          || !claims.fva.every(integer)
        ) return denied;

        const issuedAt = claims.iat * 1000;
        const expiresAt = claims.exp * 1000;
        const notBefore = claims.nbf * 1000;

        if (
          ![issuedAt, expiresAt, notBefore]
            .every(Number.isSafeInteger)
          || issuedAt > evaluated
          || notBefore > evaluated
          || expiresAt <= evaluated
          || expiresAt <= issuedAt
          || claims.exp - claims.iat
            > config.maximumTokenLifetimeSeconds
        ) return denied;

        const firstFactor =
          issuedAt - (claims.fva[0] + 1) * 60000;

        const secondFactor =
          issuedAt - (claims.fva[1] + 1) * 60000;

        if (
          ![firstFactor, secondFactor]
            .every(Number.isSafeInteger)
          || firstFactor < 0
          || secondFactor < 0
        ) return denied;

        const session = structuredClone(
          await transport.readSession(claims.sid),
        );

        if (
          !record(session)
          || session.status !== "active"
          || session.id !== claims.sid
          || session.userId !== claims.sub
          || session.actor !== null
          || Date.now() >= expiresAt
        ) return denied;

        const firstFactorVerifiedAt =
          new Date(firstFactor).toISOString();

        const secondFactorVerifiedAt =
          new Date(secondFactor).toISOString();

        const freshUntil =
          new Date(expiresAt).toISOString();

        const verificationReference = createHash("sha256")
          .update("nrdc-clerk-verification-v2\0")
          .update(config.issuer)
          .update("\0")
          .update(query.credential)
          .digest("hex");

        const shared = Object.freeze({
          provider: "clerk",
          providerSubject: claims.sub,
          sessionId: claims.sid,
          authorityId: config.authorityId,
          authorityVersion: config.authorityVersion,
          binding: Object.freeze({ ...query.binding }),
        });

        return Object.freeze({
          status: "VERIFIED",
          session: Object.freeze({
            ...shared,
            status: "VERIFIED",
            actorKind: "HUMAN",
            verificationReference,
            authenticatedAt: firstFactorVerifiedAt,
            verifiedAt: query.binding.evaluatedAt,
            freshUntil,
          }),
          factors: Object.freeze({
            ...shared,
            firstFactorVerifiedAt,
            secondFactorVerifiedAt,
          }),
        });
      } catch {
        return unavailable;
      }
    },
  });
}