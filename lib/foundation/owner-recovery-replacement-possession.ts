import { createHash, randomBytes } from "node:crypto";
import {
  canonicalOwnerRecoveryAuthorization,
  verifyOwnerRecoverySignature,
} from "./owner-recovery-authorization";
import {
  replacementCredentialFingerprint,
} from "./owner-recovery-credential-evidence";
import {
  beginReplacementCredentialChallenge,
} from "./owner-recovery-replacement-challenge";
import {
  founderAuthenticationOptions,
  verifyFounderAuthentication,
} from "./founder-webauthn";

type SignatureInput =
  Parameters<typeof verifyOwnerRecoverySignature>[0];

type EnrollmentResponse = Parameters<
  ReturnType<typeof beginReplacementCredentialChallenge>["confirm"]
>[0];

type AssertionResponse =
  Parameters<typeof verifyFounderAuthentication>[0];

const digest = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex");

const validCounter = (value: number) =>
  Number.isInteger(value) && value >= 0 && value <= 0xffffffff;

/**
 * Private enrollment and possession composition.
 *
 * No database mutation, durable consumption, public admission
 * or executable authority is provided by this ceremony.
 */
export function beginReplacementPossessionCeremony(
  supplied: SignatureInput,
  historicalPublicKeySha256: string,
) {
  const input = structuredClone(supplied);
  const expected = input.expected;
  const canonical = canonicalOwnerRecoveryAuthorization(expected);

  const enrollment = beginReplacementCredentialChallenge(
    input,
    historicalPublicKeySha256,
  );

  const wallStart = Date.now();
  const monoStart = performance.now();

  let previousWall = wallStart;
  let previousMono = monoStart;
  let enrollmentUsed = false;

  function assertFresh() {
    const wall = Date.now();
    const mono = performance.now();

    if (
      !Number.isFinite(wall) ||
      !Number.isFinite(mono) ||
      wall < previousWall ||
      mono < previousMono ||
      wall >= enrollment.expiresAt ||
      mono - monoStart >= enrollment.expiresAt - wallStart ||
      !verifyOwnerRecoverySignature({
        ...input,
        observedAt: wall,
      })
    ) {
      throw new Error("REPLACEMENT_POSSESSION_EXPIRED");
    }

    previousWall = wall;
    previousMono = mono;
  }

  function assertPlan(plan: SignatureInput["expected"]) {
    if (
      canonicalOwnerRecoveryAuthorization(
        structuredClone(plan),
      ) !== canonical
    ) {
      throw new Error("REPLACEMENT_POSSESSION_PLAN_MISMATCH");
    }
  }

  async function confirmEnrollment(
    response: EnrollmentResponse,
    independentPlan: SignatureInput["expected"],
  ) {
    if (enrollmentUsed) {
      throw new Error("REPLACEMENT_ENROLLMENT_CONSUMED");
    }

    enrollmentUsed = true;

    assertFresh();
    assertPlan(independentPlan);

    const enrolled = await enrollment.confirm(
      structuredClone(response),
      structuredClone(independentPlan),
    );

    assertFresh();

    const material = structuredClone(enrolled.evidence);
    const publicKey = Buffer.from(
      material.publicKeyBase64url,
      "base64url",
    );

    if (
      material.status !== "VERIFIED_MATERIAL_NOT_AUTHORIZED" ||
      material.credentialId === expected.targetId ||
      publicKey.toString("base64url") !== material.publicKeyBase64url ||
      digest(publicKey) !== material.publicKeySha256 ||
      material.publicKeySha256 === historicalPublicKeySha256 ||
      !validCounter(material.counter) ||
      replacementCredentialFingerprint({
        id: material.credentialId,
        publicKey: new Uint8Array(publicKey),
        counter: material.counter,
      }) !== expected.replacementFingerprint ||
      material.replacementFingerprint !== expected.replacementFingerprint
    ) {
      throw new Error("REPLACEMENT_POSSESSION_MATERIAL_MISMATCH");
    }

    const challenge = createHash("sha256")
      .update(JSON.stringify([
        "nrdc-owner-replacement-possession-v1",
        enrolled.authorizationDigest,
        enrolled.challengeDigest,
        material.credentialId,
        material.publicKeySha256,
        material.replacementFingerprint,
        material.counter,
        randomBytes(32).toString("base64url"),
        enrollment.expiresAt,
      ]), "utf8")
      .digest("base64url");

    const options = await founderAuthenticationOptions([
      material.credentialId,
    ]);

    assertFresh();

    let assertionUsed = false;

    async function confirmPossession(
      response: AssertionResponse,
      independentPlan: SignatureInput["expected"],
    ) {
      if (assertionUsed) {
        throw new Error("REPLACEMENT_POSSESSION_CONSUMED");
      }

      assertionUsed = true;

      assertFresh();
      assertPlan(independentPlan);

      const assertion = structuredClone(response);

      if (!assertion || assertion.id !== material.credentialId) {
        throw new Error("REPLACEMENT_POSSESSION_CREDENTIAL_MISMATCH");
      }

      const newCounter = await verifyFounderAuthentication(
        assertion,
        challenge,
        {
          id: material.credentialId,
          publicKey: new Uint8Array(publicKey),
          counter: material.counter,
        },
      );

      assertFresh();

      if (
        !validCounter(newCounter) ||
        (
          (material.counter !== 0 || newCounter !== 0) &&
          newCounter <= material.counter
        )
      ) {
        throw new Error("REPLACEMENT_POSSESSION_COUNTER_DENIED");
      }

      return Object.freeze({
        status: "POSSESSION_VERIFIED_NOT_AUTHORIZED" as const,
        authorizationDigest: enrolled.authorizationDigest,
        authorizationId: expected.authorizationId,
        incidentId: expected.incidentId,
        tenantId: expected.tenantId,
        identityId: expected.identityId,
        memberId: expected.memberId,
        membershipId: expected.membershipId,
        historicalCredentialId: expected.targetId,
        historicalPublicKeySha256,
        credentialId: material.credentialId,
        publicKeyBase64url: material.publicKeyBase64url,
        publicKeySha256: material.publicKeySha256,
        replacementFingerprint: material.replacementFingerprint,
        enrollmentCounter: material.counter,
        verifiedCounter: newCounter,
        enrollmentChallengeDigest: enrolled.challengeDigest,
        possessionChallengeDigest: digest(challenge),
        expiresAt: enrollment.expiresAt,
      });
    }

    return Object.freeze({
      options: {
        ...options,
        challenge,
        timeout: Math.max(1, enrollment.expiresAt - Date.now()),
      },
      expiresAt: enrollment.expiresAt,
      confirmPossession,
    });
  }

  return Object.freeze({
    challenge: enrollment.challenge,
    expiresAt: enrollment.expiresAt,
    authorizationDigest: enrollment.authorizationDigest,
    confirmEnrollment,
  });
}
