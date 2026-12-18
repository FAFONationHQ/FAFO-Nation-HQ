import { createHash, randomBytes } from "node:crypto";
import {
  canonicalOwnerRecoveryAuthorization,
  verifyOwnerRecoverySignature,
} from "./owner-recovery-authorization";
import {
  verifyReplacementCredentialEvidence,
} from "./owner-recovery-credential-evidence";

type SignatureInput = Parameters<typeof verifyOwnerRecoverySignature>[0];

type EnrollmentResponse =
  Parameters<typeof verifyReplacementCredentialEvidence>[0];

const digest = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");

/**
 * Private, process-local replacement enrollment ceremony.
 *
 * This does not confer recovery authority, persist a credential,
 * establish durable replay protection or authorize a transaction.
 *
 * The private host must independently resolve the expected plan,
 * registered recovery trust and historical credential evidence.
 */
export function beginReplacementCredentialChallenge(
  supplied: SignatureInput,
  historicalPublicKeySha256: string,
) {
  const input = structuredClone(supplied);
  const expected = input.expected;
  const issuedAt = Date.now();
  const monotonicStart = performance.now();

  if (
    expected.operation !== "REPLACE_CREDENTIAL" ||
    typeof expected.replacementFingerprint !== "string" ||
    !/^[a-f0-9]{64}$/.test(expected.replacementFingerprint) ||
    !/^[a-f0-9]{64}$/.test(historicalPublicKeySha256) ||
    !verifyOwnerRecoverySignature({
      ...input,
      observedAt: issuedAt,
    })
  ) {
    throw new Error("REPLACEMENT_AUTHORIZATION_DENIED");
  }

  const expiresAt = Math.min(
    expected.expiresAt,
    issuedAt + 120000,
  );

  if (expiresAt - issuedAt <= 1000) {
    throw new Error("REPLACEMENT_CHALLENGE_EXPIRED");
  }

  const authorizationDigest = digest(
    canonicalOwnerRecoveryAuthorization(expected),
  );

  const nonce = randomBytes(32).toString("base64url");

  const challenge = createHash("sha256")
    .update(JSON.stringify([
      "nrdc-owner-replacement-enrollment-v1",
      authorizationDigest,
      historicalPublicKeySha256,
      nonce,
      issuedAt,
      expiresAt,
    ]), "utf8")
    .digest("base64url");

  let consumed = false;
  let previousWall = issuedAt;
  let previousMonotonic = monotonicStart;

  function assertFresh() {
    const wall = Date.now();
    const monotonic = performance.now();

    if (
      !Number.isFinite(wall) ||
      !Number.isFinite(monotonic) ||
      wall < previousWall ||
      monotonic < previousMonotonic ||
      wall >= expiresAt ||
      monotonic - monotonicStart >= expiresAt - issuedAt
    ) {
      throw new Error("REPLACEMENT_CHALLENGE_EXPIRED");
    }

    previousWall = wall;
    previousMonotonic = monotonic;
  }

  async function confirm(
    response: EnrollmentResponse,
    independentPlan: SignatureInput["expected"],
  ) {
    if (consumed) {
      throw new Error("REPLACEMENT_CHALLENGE_CONSUMED");
    }

    // Consume before asynchronous work, including failed attempts.
    consumed = true;

    assertFresh();

    if (
      canonicalOwnerRecoveryAuthorization(
        structuredClone(independentPlan),
      ) !== canonicalOwnerRecoveryAuthorization(expected)
    ) {
      throw new Error("REPLACEMENT_PLAN_MISMATCH");
    }

    const evidence = await verifyReplacementCredentialEvidence(
      structuredClone(response),
      challenge,
      expected.targetId,
      historicalPublicKeySha256,
      expected.replacementFingerprint!,
    );

    assertFresh();

    if (
      !verifyOwnerRecoverySignature({
        ...input,
        observedAt: Date.now(),
      })
    ) {
      throw new Error("REPLACEMENT_AUTHORIZATION_DENIED");
    }

    return Object.freeze({
      status: "ENROLLMENT_EVIDENCE_NOT_AUTHORIZED" as const,
      authorizationDigest,
      authorizationId: expected.authorizationId,
      incidentId: expected.incidentId,
      tenantId: expected.tenantId,
      identityId: expected.identityId,
      memberId: expected.memberId,
      membershipId: expected.membershipId,
      historicalCredentialId: expected.targetId,
      challengeDigest: digest(challenge),
      expiresAt,
      evidence,
    });
  }

  return Object.freeze({
    challenge,
    expiresAt,
    authorizationDigest,
    confirm,
  });
}
