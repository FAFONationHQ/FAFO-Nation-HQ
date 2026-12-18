import { createHash, randomBytes } from "node:crypto";
import { semanticCredentialIdentity } from "./owner-recovery-semantic-identity.mjs";
import {
  canonicalOwnerRecoveryAuthorization,
  ownerRecoveryKeyFingerprint,
  verifyOwnerRecoverySignature,
  type OwnerRecoveryAuthorization,
} from "./owner-recovery-authorization";
import {
  replacementCredentialFingerprint,
} from "./owner-recovery-credential-evidence";
import {
  founderEnrollmentOptions,
  founderAuthenticationOptions,
  verifyFounderEnrollment,
  verifyFounderAuthentication,
} from "./founder-webauthn";

type RecoveryScope = Omit<
  OwnerRecoveryAuthorization,
  "replacementFingerprint" | "issuedAt" | "expiresAt"
>;

type EnrollmentResponse =
  Parameters<typeof verifyFounderEnrollment>[0];

type AssertionResponse =
  Parameters<typeof verifyFounderAuthentication>[0];

const digest = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex");

const challengeFor = (values: unknown[]) =>
  createHash("sha256")
    .update(JSON.stringify(values))
    .digest("base64url");

const validCounter = (value: number) =>
  Number.isInteger(value) && value >= 0 && value <= 0xffffffff;

function deny(reason: string): never {
  throw new Error(`RECOVERY_ENROLLMENT_FIRST_${reason}`);
}

/**
 * Private evidence preparation only.
 * The host independently resolves scope and registered trust.
 * No persistence, durable consumption or execution authority.
 */
export async function beginEnrollmentFirstRecovery(
  suppliedScope: RecoveryScope,
  trustedPublicKeyDer: Uint8Array,
  historicalPublicKey: Uint8Array,
) {
  const scope = structuredClone(suppliedScope);
  const trust = new Uint8Array(trustedPublicKeyDer);
  if (!(historicalPublicKey instanceof Uint8Array)) {
    deny("HISTORICAL_MATERIAL");
  }
  const historical = new Uint8Array(historicalPublicKey);
  const historicalPublicKeySha256 = digest(historical);
  const historicalIdentity = semanticCredentialIdentity(historical);
  const start = Date.now();
  const monoStart = performance.now();
  const deadline = start + 120000;

  let previousWall = start;
  let previousMono = monoStart;

  if (
    scope.operation !== "REPLACE_CREDENTIAL" ||
    !/^[a-f0-9]{64}$/.test(historicalPublicKeySha256) ||
    ownerRecoveryKeyFingerprint(trust) !== scope.trustKeyId ||
    Buffer.from(scope.targetId, "base64url").toString("base64url") !==
      scope.targetId
  ) {
    deny("SCOPE_DENIED");
  }

  const scopeBinding = canonicalOwnerRecoveryAuthorization({
    ...scope,
    replacementFingerprint: "0".repeat(64),
    issuedAt: start,
    expiresAt: deadline,
  });

  function assertFresh(limit = deadline) {
    const wall = Date.now();
    const mono = performance.now();

    if (
      !Number.isSafeInteger(wall) ||
      !Number.isFinite(mono) ||
      wall < previousWall ||
      mono < previousMono ||
      wall >= limit ||
      mono - monoStart >= limit - start
    ) {
      deny("EXPIRED");
    }

    previousWall = wall;
    previousMono = mono;
    return wall;
  }

  const enrollmentChallenge = challengeFor([
    "nrdc-recovery-enrollment-first-v1",
    scopeBinding,
    historicalPublicKeySha256,
    randomBytes(32).toString("base64url"),
  ]);

  const enrollmentOptions = await founderEnrollmentOptions(
    scope.identityId,
    [scope.targetId],
  );

  assertFresh();

  let enrollmentUsed = false;

  async function confirmEnrollment(response: EnrollmentResponse) {
    if (enrollmentUsed) deny("ENROLLMENT_CONSUMED");
    enrollmentUsed = true;

    assertFresh();

    const material = await verifyFounderEnrollment(
      structuredClone(response),
      enrollmentChallenge,
    );

    const observedAt = assertFresh();
    const publicKey = new Uint8Array(material.publicKey);
    const credentialId = material.id;
    const enrollmentCounter = material.counter;
    const publicKeySha256 = digest(publicKey);

    if (
      credentialId === scope.targetId ||
      publicKeySha256 === historicalPublicKeySha256 ||
      semanticCredentialIdentity(publicKey) === historicalIdentity ||
      !validCounter(enrollmentCounter)
    ) {
      deny("HISTORICAL_MATERIAL");
    }

    const fingerprint = replacementCredentialFingerprint({
      id: credentialId,
      publicKey,
      counter: enrollmentCounter,
    });

    const expected = Object.freeze({
      ...scope,
      replacementFingerprint: fingerprint,
      issuedAt: observedAt,
      expiresAt: deadline,
    });

    const canonical = canonicalOwnerRecoveryAuthorization(expected);
    const authorizationDigest = digest(canonical);

    let authorizationUsed = false;

    async function confirmAuthorization(
      suppliedAuthorization: OwnerRecoveryAuthorization,
      suppliedSignature: Uint8Array,
    ) {
      if (authorizationUsed) deny("AUTHORIZATION_CONSUMED");
      authorizationUsed = true;

      const authorization = structuredClone(suppliedAuthorization);
      const signature = new Uint8Array(suppliedSignature);

      function assertAuthorized() {
        const observedAt = assertFresh(expected.expiresAt);

        if (!verifyOwnerRecoverySignature({
          authorization,
          expected,
          trustedPublicKeyDer: trust,
          signature,
          observedAt,
        })) {
          deny("SIGNATURE_DENIED");
        }
      }

      assertAuthorized();

      const possessionChallenge = challengeFor([
        "nrdc-recovery-enrollment-first-possession-v1",
        authorizationDigest,
        digest(enrollmentChallenge),
        credentialId,
        publicKeySha256,
        fingerprint,
        enrollmentCounter,
        randomBytes(32).toString("base64url"),
        deadline,
      ]);

      const options = await founderAuthenticationOptions([
        credentialId,
      ]);

      assertAuthorized();

      let possessionUsed = false;

      async function confirmPossession(response: AssertionResponse) {
        if (possessionUsed) deny("POSSESSION_CONSUMED");
        possessionUsed = true;

        assertAuthorized();

        const assertion = structuredClone(response);

        if (!assertion || assertion.id !== credentialId) {
          deny("CREDENTIAL_MISMATCH");
        }

        const verifiedCounter = await verifyFounderAuthentication(
          assertion,
          possessionChallenge,
          {
            id: credentialId,
            publicKey: new Uint8Array(publicKey),
            counter: enrollmentCounter,
          },
        );

        assertAuthorized();

        if (
          !validCounter(verifiedCounter) ||
          (
            (enrollmentCounter !== 0 || verifiedCounter !== 0) &&
            verifiedCounter <= enrollmentCounter
          )
        ) {
          deny("COUNTER_DENIED");
        }

        const evidence = Object.freeze({
          status: "POSSESSION_VERIFIED_NOT_AUTHORIZED" as const,
          authorizationDigest,
          authorizationId: expected.authorizationId,
          incidentId: expected.incidentId,
          tenantId: expected.tenantId,
          identityId: expected.identityId,
          memberId: expected.memberId,
          membershipId: expected.membershipId,
          historicalCredentialId: expected.targetId,
          historicalPublicKeySha256,
          credentialId,
          publicKeyBase64url: Buffer.from(publicKey).toString("base64url"),
          publicKeySha256,
          replacementFingerprint: fingerprint,
          enrollmentCounter,
          verifiedCounter,
          enrollmentChallengeDigest: digest(enrollmentChallenge),
          possessionChallengeDigest: digest(possessionChallenge),
          expiresAt: deadline,
        });

        verifiedRecoveryEvidence.set(evidence, {
          expected: structuredClone(expected),
          authorization: structuredClone(authorization),
          signature: new Uint8Array(signature),
          credentialId,
          publicKey: new Uint8Array(publicKey),
          historicalPublicKeySha256,
          verifiedCounter,
        });

        return evidence;
      }

      return Object.freeze({
        options: {
          ...options,
          challenge: possessionChallenge,
          timeout: Math.max(1, deadline - Date.now()),
        },
        confirmPossession,
      });
    }

    return Object.freeze({
      status: "ENROLLMENT_VERIFIED_NOT_AUTHORIZED" as const,
      expected,
      canonical,
      confirmAuthorization,
    });
  }

  return Object.freeze({
    options: {
      ...enrollmentOptions,
      challenge: enrollmentChallenge,
      timeout: Math.max(1, deadline - Date.now()),
    },
    expiresAt: deadline,
    confirmEnrollment,
  });
}


// Process-private evidence identity. Public evidence fields alone
// cannot establish that the enrollment and possession ceremony ran.
type VerifiedRecoveryMaterial = {
  expected: OwnerRecoveryAuthorization;
  authorization: OwnerRecoveryAuthorization;
  signature: Uint8Array;
  credentialId: string;
  publicKey: Uint8Array;
  historicalPublicKeySha256: string;
  verifiedCounter: number;
};

const verifiedRecoveryEvidence =
  new WeakMap<object, VerifiedRecoveryMaterial>();

/**
 * Single-use transfer to the trusted transaction owner.
 * Does not establish database authority or durable consumption.
 */
export function consumeEnrollmentFirstRecoveryEvidence(
  evidence: object,
  independentPlan: OwnerRecoveryAuthorization,
): VerifiedRecoveryMaterial {
  const material = verifiedRecoveryEvidence.get(evidence);

  if (!material) {
    deny("UNRECOGNIZED_EVIDENCE");
  }

  verifiedRecoveryEvidence.delete(evidence);

  if (
    canonicalOwnerRecoveryAuthorization(material.expected) !==
      canonicalOwnerRecoveryAuthorization(independentPlan) ||
    Date.now() < material.expected.issuedAt ||
    Date.now() >= material.expected.expiresAt
  ) {
    deny("EXECUTION_BINDING_DENIED");
  }

  return structuredClone(material);
}
