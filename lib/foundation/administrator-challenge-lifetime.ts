import {
  parseAuthorityEvidenceTimestamp,
} from "../domain/authority-evidence";

import type {
  ExecutionEvidenceCandidate,
} from "./execution-identity-membership";

import {
  evaluateExecutionEvidenceFreshness,
} from "./execution-evidence-freshness";

import {
  restrictedAdministratorExecutionPolicy,
  restrictedAdministratorOperationProofPolicy,
} from "./restricted-administrator-policy";

type TemporalEvidence = Pick<
  ExecutionEvidenceCandidate,
  "session" | "grant" | "evaluatedAt"
>;

function epoch(value: unknown): number {
  const parsed = parseAuthorityEvidenceTimestamp(value);

  if (!parsed) {
    throw new Error("INVALID_CHALLENGE_TIMESTAMP");
  }

  return parsed.epochMilliseconds;
}

/**
 * Internal temporal ceiling calculation only.
 *
 * Issuance time must originate from the protected challenge
 * owner, never an external request.
 *
 * This function does not authenticate evidence, establish
 * challenge ownership or issue an authorization proof.
 */
export function deriveAdministratorChallengeLifetime(
  supplied: TemporalEvidence,
  issuedAt: string,
): Readonly<{
  issuedAt: string;
  expiresAt: string;
}> {
  const evidence = structuredClone(supplied);
  const { session, grant } = evidence;
  const policy = restrictedAdministratorExecutionPolicy;

  const issued = epoch(issuedAt);
  const evaluated = epoch(evidence.evaluatedAt);

  if (
    evaluated > issued
    || evaluateExecutionEvidenceFreshness(
      session,
      grant,
      evidence.evaluatedAt,
      policy,
    ).status !== "FRESH"
    || evaluateExecutionEvidenceFreshness(
      session,
      grant,
      issuedAt,
      policy,
    ).status !== "FRESH"
  ) {
    throw new Error("INVALID_CHALLENGE_ISSUANCE_TIME");
  }

  const expires = Math.min(
    issued + restrictedAdministratorOperationProofPolicy.maximumAgeMs,
    epoch(session.freshUntil),
    epoch(grant.freshUntil),
    epoch(session.authenticatedAt)
      + policy.maximumAuthenticationAgeMs,
    epoch(session.verifiedAt)
      + policy.maximumSessionVerificationAgeMs,
    epoch(grant.binding.evaluatedAt)
      + policy.maximumPermissionEvaluationAgeMs,
  );

  if (!Number.isSafeInteger(expires) || expires <= issued) {
    throw new Error("CHALLENGE_LIFETIME_EXHAUSTED");
  }

  return Object.freeze({
    issuedAt: new Date(issued).toISOString(),
    expiresAt: new Date(expires).toISOString(),
  });
}

/**
 * Validates the retained challenge lifetime against the
 * original evidence snapshot and trusted evaluation time.
 *
 * Stored expiry cannot extend the original ceiling.
 * Expiration is exclusive: equality is already expired.
 *
 * This is temporal validation, not replay protection.
 * Protected storage and atomic consumption remain mandatory.
 */
export function evaluateAdministratorChallengeLifetime(
  evidence: TemporalEvidence,
  retained: Readonly<{
    issuedAt: string;
    expiresAt: string;
  }>,
  evaluatedAt: string,
): "FRESH" | "STALE" | "INVALID" {
  try {
    const snapshot = structuredClone(evidence);
    const lifetime = structuredClone(retained);

    const expected = deriveAdministratorChallengeLifetime(
      snapshot,
      lifetime.issuedAt,
    );

    if (
      expected.issuedAt !== lifetime.issuedAt
      || expected.expiresAt !== lifetime.expiresAt
    ) return "INVALID";

    const now = epoch(evaluatedAt);

    if (now < epoch(expected.issuedAt)) return "INVALID";
    if (now >= epoch(expected.expiresAt)) return "STALE";

    const freshness = evaluateExecutionEvidenceFreshness(
      snapshot.session,
      snapshot.grant,
      evaluatedAt,
      restrictedAdministratorExecutionPolicy,
    );

    if (freshness.status === "STALE") return "STALE";
    if (freshness.status !== "FRESH") return "INVALID";

    return "FRESH";
  } catch {
    return "INVALID";
  }
}

/**
 * Internal temporal budget only.
 *
 * Proof lifetime must come from an independently verified,
 * durable issuance receipt or protected database observation.
 * Fresh evidence must come from trusted server composition.
 *
 * This function establishes no identity, proof authenticity,
 * session continuity or permission execution authority.
 *
 * Its caller must recompute the budget after connection
 * acquisition and immediately before requesting commit.
 * Timeout configuration and a safety reserve reduce risk;
 * neither guarantees physical commit-time freshness.
 */
export type AdministratorExecutionBudget = Readonly<{
  authorityExpiresAt: string;
  mustFinishBy: string;
  transactionTimeoutMs: number;
}>;

export function deriveAdministratorExecutionBudget(
  suppliedEvidence: Parameters<
    typeof deriveAdministratorChallengeLifetime
  >[0],
  suppliedProof: Readonly<{
    issuedAt: string;
    expiresAt: string;
  }>,
  observedAt: string,
): AdministratorExecutionBudget {
  // Engineering safeguards, not extended authorization limits.
  const safetyReserveMs = 1_000;
  const maximumTransactionMs = 15_000;

  try {
    const evidence = structuredClone(suppliedEvidence);
    const proof = structuredClone(suppliedProof);

    const canonicalTime = (value: string): number => {
      if (
        typeof value !== "string"
        || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
          .test(value)
      ) {
        throw new Error("INVALID_EXECUTION_TIMESTAMP");
      }

      const parsed = Date.parse(value);

      if (
        !Number.isFinite(parsed)
        || new Date(parsed).toISOString() !== value
      ) {
        throw new Error("INVALID_EXECUTION_TIMESTAMP");
      }

      return parsed;
    };

    const now = canonicalTime(observedAt);
    const issued = canonicalTime(proof.issuedAt);
    const proofExpiry = canonicalTime(proof.expiresAt);

    if (
      issued > now
      || proofExpiry <= issued
      || proofExpiry <= now
      || proofExpiry - issued
        > restrictedAdministratorOperationProofPolicy.maximumAgeMs
    ) {
      throw new Error("INVALID_PROOF_LIFETIME");
    }

    // Reuse the existing approved freshness policy.
    // Fresh observation cannot extend the original proof.

    const freshLifetime = deriveAdministratorChallengeLifetime(
      evidence,
      observedAt,
    );

    if (!freshLifetime) {
      throw new Error("INVALID_FRESH_AUTHORITY");
    }

    // Execution requires a new authority observation after
    // proof issuance, rather than cached issuance evidence.

    if (
      Date.parse(evidence.evaluatedAt) < issued
      || Date.parse(evidence.session.verifiedAt) < issued
      || Date.parse(evidence.session.binding.evaluatedAt) < issued
      || Date.parse(evidence.grant.binding.evaluatedAt) < issued
    ) {
      throw new Error("POST_ISSUANCE_REVALIDATION_REQUIRED");
    }

    const authorityExpiry = Math.min(
      proofExpiry,
      canonicalTime(freshLifetime.expiresAt),
    );

    const mustFinishBy = authorityExpiry - safetyReserveMs;

    const transactionTimeoutMs = Math.min(
      maximumTransactionMs,
      mustFinishBy - now,
    );

    if (
      !Number.isSafeInteger(transactionTimeoutMs)
      || transactionTimeoutMs <= 0
    ) {
      throw new Error("EXECUTION_BUDGET_EXHAUSTED");
    }

    return Object.freeze({
      authorityExpiresAt: new Date(authorityExpiry).toISOString(),
      mustFinishBy: new Date(mustFinishBy).toISOString(),
      transactionTimeoutMs,
    });
  } catch {
    throw new Error("EXECUTION_DEADLINE_UNAVAILABLE");
  }
}
