import { createHash, randomBytes } from "node:crypto";
import {
  restoreAdministratorContextSnapshot,
  matchesFreshAdministratorContext,
} from "./administrator-context-binding";

import {
  evaluateAdministratorChallengeLifetime,
  deriveAdministratorChallengeLifetime,
} from "./administrator-challenge-lifetime";

import { isDeepStrictEqual } from "node:util";

import {
  founderAuthenticationOptions,
  verifyFounderAuthentication,
} from "./founder-webauthn";

import {
  deriveAdministratorOperationChallenge,
  type AdministratorOperationChallengeBinding,
} from "./administrator-operation-challenge";

import type {
  AdministratorCredentialAnchor,
  AdministratorCredentialObservation,
} from "./administrator-credential-integrity";

import type {
  ExecutionEvidenceCandidate,
} from "./execution-identity-membership";

export type AdministratorWebAuthnContext = Readonly<{
  operation: unknown;
  administrator: ExecutionEvidenceCandidate;
  anchor: AdministratorCredentialAnchor;
  credential: AdministratorCredentialObservation;
  binding: AdministratorOperationChallengeBinding;

  // Must originate from independent, protected counter state.
  // Never take this value from the client or founder runtime.
  trustedCounter: number;
}>;

function validCounter(value: unknown): value is number {
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && value >= 0
    && value <= 4294967295
    && !Object.is(value, -0);
}

function verifiedSnapshot(
  supplied: AdministratorWebAuthnContext,
) {
  const snapshot = structuredClone(supplied);

  if (!validCounter(snapshot.trustedCounter)) {
    throw new Error("INVALID_AUTHENTICATOR_COUNTER");
  }

  const recomputed = deriveAdministratorOperationChallenge(
    snapshot.operation,
    snapshot.administrator,
    snapshot.anchor,
    snapshot.credential,
    snapshot.binding.nonce,
  );

  if (!isDeepStrictEqual(recomputed, snapshot.binding)) {
    throw new Error("OPERATION_CHALLENGE_MISMATCH");
  }

  return snapshot;
}

/**
 * Internal options adapter.
 *
 * Reuses the established relying-party and user-verification
 * configuration. Replaces the generic challenge with the exact
 * operation challenge retained by the independent challenge owner.
 *
 * Does not establish challenge ownership, expiry or replay protection.
 */
export async function createAdministratorWebAuthnOptions(
  supplied: AdministratorWebAuthnContext,
) {
  const snapshot = verifiedSnapshot(supplied);

  const options = await founderAuthenticationOptions([
    snapshot.anchor.credentialId,
  ]);

  return {
    ...options,
    challenge: snapshot.binding.challenge,
  };
}

/**
 * Cryptographic verification adapter only.
 *
 * The caller must independently establish live session authority,
 * protected challenge ownership, current anchor and counter state,
 * explicit operation confirmation and expiry.
 *
 * The returned counter is uncommitted verification evidence.
 * It must be persisted through an atomic compare-and-update.
 * No proof issuance or executable authority is established here.
 */
export async function verifyAdministratorOperationAssertion(
  supplied: AdministratorWebAuthnContext,
  suppliedResponse: unknown,
): Promise<Readonly<{
  status: "ASSERTION_VERIFIED";
  challenge: string;
  operationFingerprint: string;
  contextFingerprint: string;
  credentialId: string;
  credentialAnchorVersion: number;
  previousCounter: number;
  newCounter: number;
}>> {
  const snapshot = verifiedSnapshot(supplied);
  const response = structuredClone(suppliedResponse);

  if (
    !response
    || typeof response !== "object"
    || !("id" in response)
    || response.id !== snapshot.anchor.credentialId
  ) {
    throw new Error("CREDENTIAL_MISMATCH");
  }

  const newCounter = await verifyFounderAuthentication(
    response as Parameters<typeof verifyFounderAuthentication>[0],
    snapshot.binding.challenge,
    {
      id: snapshot.anchor.credentialId,
      publicKey: new Uint8Array(snapshot.credential.publicKey),
      counter: snapshot.trustedCounter,
    },
  );

  if (
    !validCounter(newCounter)
    || (
      (snapshot.trustedCounter !== 0 || newCounter !== 0)
      && newCounter <= snapshot.trustedCounter
    )
  ) {
    throw new Error("AUTHENTICATOR_COUNTER_REJECTED");
  }

  return Object.freeze({
    status: "ASSERTION_VERIFIED",
    challenge: snapshot.binding.challenge,
    operationFingerprint: snapshot.binding.operationFingerprint,
    contextFingerprint: snapshot.binding.contextFingerprint,
    credentialId: snapshot.anchor.credentialId,
    credentialAnchorVersion: snapshot.anchor.version,
    previousCounter: snapshot.trustedCounter,
    newCounter,
  });
}


/**
 * Internal retained challenge projection.
 *
 * Must originate from independently protected persistence,
 * never from an HTTP request or client-provided context.
 */
export type ProtectedAdministratorAssertionContext = Readonly<{
  retained: Parameters<
    typeof restoreAdministratorContextSnapshot
  >[0];
  binding: AdministratorOperationChallengeBinding;
  lifetime: Readonly<{
    issuedAt: string;
    expiresAt: string;
  }>;
  consumedAt: string | null;
  trustedCounter: number;
}>;

export type CurrentAdministratorCredential = Readonly<{
  anchor: AdministratorCredentialAnchor;
  credential: AdministratorCredentialObservation;
  trustedCounter: number;
}>;

/**
 * Internal, non-executable verification composition.
 *
 * Both protected context and current credential state must
 * originate from independently trusted server composition.
 *
 * The fresh evidence resolver must perform a genuine live
 * first-factor and permission verification after the assertion.
 * It must never return client-supplied evidence.
 *
 * No challenge consumption, counter mutation, proof issuance,
 * permission transition or executable authority occurs here.
 */
export async function verifyProtectedAdministratorAssertion(
  supplied: ProtectedAdministratorAssertionContext,
  currentCredential: CurrentAdministratorCredential,
  suppliedResponse: unknown,
  resolveFreshEvidence: () => Promise<
    ExecutionEvidenceCandidate | null
  >,
) {
  const context = structuredClone(supplied);
  const current = structuredClone(currentCredential);
  const response = structuredClone(suppliedResponse);

  if (context.consumedAt !== null) {
    throw new Error("PROTECTED_CHALLENGE_ALREADY_CONSUMED");
  }

  if (
    !validCounter(context.trustedCounter)
    || !validCounter(current.trustedCounter)
    || context.trustedCounter !== current.trustedCounter
  ) {
    throw new Error("PROTECTED_COUNTER_MISMATCH");
  }

  const original = restoreAdministratorContextSnapshot(
    context.retained,
  );

  function requireCurrentLifetime(observedAt: string): void {
    if (
      evaluateAdministratorChallengeLifetime(
        original.administrator,
        context.lifetime,
        observedAt,
      ) !== "FRESH"
    ) {
      throw new Error("PROTECTED_CHALLENGE_NOT_FRESH");
    }
  }

  const startedAt = Date.now();

  requireCurrentLifetime(
    new Date(startedAt).toISOString(),
  );

  const assertion = await verifyAdministratorOperationAssertion(
    {
      operation: original.operation,
      administrator: original.administrator,
      anchor: current.anchor,
      credential: current.credential,
      binding: context.binding,
      trustedCounter: current.trustedCounter,
    },
    response,
  );

  const assertionCompletedAt = Date.now();

  if (assertionCompletedAt < startedAt) {
    throw new Error("VERIFICATION_CLOCK_REGRESSION");
  }

  requireCurrentLifetime(
    new Date(assertionCompletedAt).toISOString(),
  );

  // A successful assertion is insufficient by itself.
  // Obtain new authority evidence only after verification.
  const fresh = structuredClone(
    await resolveFreshEvidence(),
  );

  const completedAt = Date.now();
  const completed = new Date(completedAt).toISOString();

  if (completedAt < assertionCompletedAt) {
    throw new Error("VERIFICATION_CLOCK_REGRESSION");
  }

  requireCurrentLifetime(completed);

  if (
    !fresh
    || !matchesFreshAdministratorContext(
      context.retained,
      fresh,
      completed,
    )
  ) {
    throw new Error("FRESH_ADMINISTRATOR_AUTHORITY_REJECTED");
  }

  // The resolver must have initiated new evidence evaluation
  // after the operation-bound assertion was verified.
  const evaluated = [
    fresh.evaluatedAt,
    fresh.session.verifiedAt,
    fresh.session.binding.evaluatedAt,
    fresh.grant.binding.evaluatedAt,
  ];

  if (
    evaluated.some((value) => {
      const instant = Date.parse(value);

      return !Number.isFinite(instant)
        || instant < assertionCompletedAt
        || instant > completedAt;
    })
  ) {
    throw new Error("POST_ASSERTION_REVALIDATION_REQUIRED");
  }

  // Preserve the strictest original and newly verified authority
  // deadline using the established lifetime policy.
  const freshLifetime = deriveAdministratorChallengeLifetime(
    fresh,
    completed,
  );

  const freshAuthorityExpiresAt = new Date(Math.min(
    Date.parse(context.lifetime.expiresAt),
    Date.parse(freshLifetime.expiresAt),
  )).toISOString();

  if (Date.parse(freshAuthorityExpiresAt) <= completedAt) {
    throw new Error("FRESH_AUTHORITY_DEADLINE_EXHAUSTED");
  }

  return Object.freeze({
    status: "PROTECTED_ASSERTION_VERIFIED" as const,
    assertion,
    operation: original.operation,
    operationCanonical: context.retained.operationCanonical,
    contextFingerprint: context.retained.contextFingerprint,
    verifiedAt: completed,
    challengeExpiresAt: context.lifetime.expiresAt,
    freshAuthorityExpiresAt,
  });
}



/**
 * Exact application-to-persistence contract for the independent
 * proof issuer. No raw bearer credential or proof secret is
 * transmitted to persistence.
 */
export type AdministratorProofPersistenceRequest = Readonly<{
  challenge: string;
  operationFingerprint: string;
  contextFingerprint: string;
  previousCounter: number;
  newCounter: number;
  proofId: string;
  secretDigest: string;
  verifiedAt: string;
  freshUntil: string;
}>;

export type AdministratorProofPersistenceReceipt = Readonly<{
  proofId: string;
  issuedAt: string;
  expiresAt: string;
}>;

/**
 * The persistence adapter must resolve only after a confirmed
 * durable transaction commit. An uncommitted SQL result is
 * not a receipt.
 *
 * This callback is an internal dependency belonging to the
 * independent issuer. It must not be exposed to client input.
 */
export type AdministratorProofPersistence = (
  request: AdministratorProofPersistenceRequest,
) => Promise<AdministratorProofPersistenceReceipt>;

export async function awaitReceiptClock(
  issuedAt: number,
  beforePersistence: number,
  expiresAt: number,
): Promise<number> {
  const reject = () =>
    new Error("INVALID_OR_EXPIRED_PROOF_RECEIPT");

  const started = performance.now();
  let wall = Date.now();
  let monotonic = started;

  if (wall < beforePersistence) throw reject();

  // Bounded clock convergence only. Never extend authority.
  const maximumWaitMs = 25;

  if (issuedAt - wall > maximumWaitMs) throw reject();

  while (wall < issuedAt) {
    if (
      wall >= expiresAt ||
      monotonic - started >= maximumWaitMs
    ) throw reject();

    await new Promise<void>(resolve => setTimeout(resolve, 1));

    const nextWall = Date.now();
    const nextMonotonic = performance.now();

    if (
      nextWall < wall ||
      nextMonotonic < monotonic ||
      nextMonotonic - started > maximumWaitMs ||
      nextWall >= expiresAt
    ) throw reject();

    wall = nextWall;
    monotonic = nextMonotonic;
  }

  return wall;
}

function canonicalReceiptInstant(value: unknown): number {
  if (typeof value !== "string") {
    throw new Error("INVALID_PROOF_PERSISTENCE_RECEIPT");
  }

  const instant = Date.parse(value);

  if (
    !Number.isFinite(instant)
    || new Date(instant).toISOString() !== value
  ) {
    throw new Error("INVALID_PROOF_PERSISTENCE_RECEIPT");
  }

  return instant;
}

/**
 * Internal issuance composition candidate.
 *
 * Verification always occurs inside this function. Callers
 * cannot supply a precomputed assertion-verification result.
 *
 * Protected persistence must independently enforce current
 * authority, one-use challenge consumption, exact counter
 * progression and atomic proof insertion.
 *
 * No permission transition occurs here.
 */
export async function issueProtectedAdministratorProof(
  supplied: ProtectedAdministratorAssertionContext,
  currentCredential: CurrentAdministratorCredential,
  suppliedResponse: unknown,
  resolveFreshEvidence: () => Promise<
    ExecutionEvidenceCandidate | null
  >,
  persistCommittedProof: AdministratorProofPersistence,
) {
  const verified = await verifyProtectedAdministratorAssertion(
    supplied,
    currentCredential,
    suppliedResponse,
    resolveFreshEvidence,
  );

  const verifiedAt = canonicalReceiptInstant(
    verified.verifiedAt,
  );

  const deadline = canonicalReceiptInstant(
    verified.freshAuthorityExpiresAt,
  );

  const beforePersistence = Date.now();

  if (
    beforePersistence < verifiedAt
    || beforePersistence >= deadline
  ) {
    throw new Error("PROOF_ISSUANCE_WINDOW_UNAVAILABLE");
  }

  const proofId = randomBytes(32).toString("hex");

  // The digest is SHA-256 of the exact UTF-8 base64url token.
  // Verification at consumption must use this same convention.
  const secret = randomBytes(32).toString("base64url");

  const secretDigest = createHash("sha256")
    .update(secret, "utf8")
    .digest("hex");

  const request: AdministratorProofPersistenceRequest =
    Object.freeze({
      challenge: verified.assertion.challenge,
      operationFingerprint:
        verified.assertion.operationFingerprint,
      contextFingerprint:
        verified.assertion.contextFingerprint,
      previousCounter: verified.assertion.previousCounter,
      newCounter: verified.assertion.newCounter,
      proofId,
      secretDigest,
      verifiedAt: verified.verifiedAt,
      freshUntil: verified.freshAuthorityExpiresAt,
    });

  // Exactly one persistence attempt.
  // Never retry an uncertain transaction outcome.
  let receipt: AdministratorProofPersistenceReceipt;

  try {
    receipt = structuredClone(
      await persistCommittedProof(request),
    );
  } catch {
    // Do not leak adapter errors or credential material.
    throw new Error("PROOF_PERSISTENCE_NOT_CONFIRMED");
  }

  if (!receipt || receipt.proofId !== proofId) {
    throw new Error("INVALID_PROOF_PERSISTENCE_RECEIPT");
  }

  const issuedAt = canonicalReceiptInstant(receipt.issuedAt);
  const expiresAt = canonicalReceiptInstant(receipt.expiresAt);
  const completedAt = await awaitReceiptClock(issuedAt, beforePersistence, Math.min(expiresAt, deadline));

  if (
    completedAt < beforePersistence
    || issuedAt < verifiedAt
    || issuedAt > completedAt
    || expiresAt <= issuedAt
    || expiresAt <= completedAt
    || expiresAt > deadline
    || expiresAt > issuedAt + 30000
  ) {
    throw new Error("INVALID_OR_EXPIRED_PROOF_RECEIPT");
  }

  // The secret is released only to the trusted internal caller
  // after receipt validation. It must never be logged.
  return Object.freeze({
    status: "PROOF_PERSISTED" as const,
    proofId,
    secret,
    issuedAt: receipt.issuedAt,
    expiresAt: receipt.expiresAt,
    operationFingerprint: request.operationFingerprint,
  });
}
