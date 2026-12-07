import type {
  SessionVerificationAuthority,
  SessionVerificationBinding,
  SessionVerificationDecision,
  SessionVerificationQuery,
  VerifiedSessionEvidence,
} from "./verified-session-evidence";

import {
  authorityEvidenceTimestampIsValid,
} from "../domain/authority-evidence";

import { isDeepStrictEqual } from "node:util";

export type PrivilegedAuthenticationPolicy = Readonly<{
  maximumFirstFactorAgeMs: number;
  maximumSecondFactorAgeMs: number;
}>;

export type VerifiedAuthenticationFactors = Readonly<{
  provider: string;
  providerSubject: string;
  sessionId: string;
  authorityId: string;
  authorityVersion: number;
  binding: SessionVerificationBinding;
  firstFactorVerifiedAt: string;
  secondFactorVerifiedAt: string;
}>;

export type PrivilegedSessionObservation =
  | Readonly<{
      status: "VERIFIED";
      session: VerifiedSessionEvidence;
      factors: VerifiedAuthenticationFactors;
    }>
  | Readonly<{
      status: "DENIED" | "UNAVAILABLE";
    }>;

export interface PrivilegedSessionObservationAuthority {
  observe(
    query: SessionVerificationQuery,
  ): Promise<PrivilegedSessionObservation>;
}

const denied = Object.freeze({
  status: "DENIED" as const,
});

const unavailable = Object.freeze({
  status: "UNAVAILABLE" as const,
});

function validLimit(value: unknown): value is number {
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && value > 0;
}

function timestamp(value: unknown): number {
  return typeof value === "string"
    && authorityEvidenceTimestampIsValid(value)
    ? Date.parse(value)
    : Number.NaN;
}

/**
 * Privileged session evidence restriction.
 *
 * The observation authority must be independently trusted server
 * composition. It must establish credential authenticity, active
 * session state and genuine factor verification from the same
 * bound observation.
 *
 * Caller-provided claims, enrollment status and token renewal
 * alone cannot establish factor verification.
 *
 * No default freshness limits, provider selection, membership,
 * permission authority or executable authorization.
 */
export function createPrivilegedSessionVerificationAuthority(
  upstream?: PrivilegedSessionObservationAuthority,
  policy?: PrivilegedAuthenticationPolicy,
): SessionVerificationAuthority {
  const limits = policy
    ? Object.freeze({ ...policy })
    : undefined;

  return Object.freeze({
    async verify(
      query: SessionVerificationQuery,
    ): Promise<SessionVerificationDecision> {
      try {
        if (!upstream || !limits) return unavailable;

        if (
          !validLimit(limits.maximumFirstFactorAgeMs)
          || !validLimit(limits.maximumSecondFactorAgeMs)
        ) return unavailable;

        const observed = structuredClone(
          await upstream.observe(query),
        );

        if (!observed || typeof observed !== "object") {
          return denied;
        }

        if (observed.status === "UNAVAILABLE") {
          return unavailable;
        }

        if (observed.status !== "VERIFIED") {
          return denied;
        }

        const { session, factors } = observed;

        if (
          !session
          || !factors
          || session.status !== "VERIFIED"
          || session.actorKind !== "HUMAN"
          || !isDeepStrictEqual(session.binding, query.binding)
          || !isDeepStrictEqual(factors.binding, query.binding)
          || factors.provider !== session.provider
          || factors.providerSubject !== session.providerSubject
          || factors.sessionId !== session.sessionId
          || factors.authorityId !== session.authorityId
          || factors.authorityVersion !== session.authorityVersion
        ) return denied;

        const evaluated = timestamp(query.binding.evaluatedAt);
        const authenticated = timestamp(session.authenticatedAt);
        const verified = timestamp(session.verifiedAt);
        const expires = timestamp(session.freshUntil);
        const first = timestamp(factors.firstFactorVerifiedAt);
        const second = timestamp(factors.secondFactorVerifiedAt);

        if (![
          evaluated,
          authenticated,
          verified,
          expires,
          first,
          second,
        ].every(Number.isFinite)) {
          return denied;
        }

        if (
          authenticated > verified
          || verified > evaluated
          || expires <= evaluated
          || first > verified
          || second > verified
          || evaluated - first >= limits.maximumFirstFactorAgeMs
          || evaluated - second >= limits.maximumSecondFactorAgeMs
        ) return denied;

        const firstDeadline =
          first + limits.maximumFirstFactorAgeMs;

        const secondDeadline =
          second + limits.maximumSecondFactorAgeMs;

        const restrictedExpiry = Math.min(
          expires,
          firstDeadline,
          secondDeadline,
        );

        if (
          !Number.isFinite(restrictedExpiry)
          || restrictedExpiry <= evaluated
        ) return denied;

        const freshUntil =
          new Date(restrictedExpiry).toISOString();

        if (!authorityEvidenceTimestampIsValid(freshUntil)) {
          return denied;
        }

        return Object.freeze({
          status: "VERIFIED",
          actorKind: "HUMAN",
          provider: session.provider,
          providerSubject: session.providerSubject,
          sessionId: session.sessionId,
          verificationReference: session.verificationReference,
          authorityId: session.authorityId,
          authorityVersion: session.authorityVersion,
          authenticatedAt: session.authenticatedAt,
          verifiedAt: session.verifiedAt,
          freshUntil,
          binding: Object.freeze({ ...query.binding }),
        });
      } catch {
        return unavailable;
      }
    },
  });
}