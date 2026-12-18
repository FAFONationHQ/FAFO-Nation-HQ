import {
  createHash,
  createPublicKey,
  verify,
} from "node:crypto";

export const OWNER_RECOVERY_DOMAIN =
  "nrdc-owner-recovery-authorization-v1";

export const OWNER_RECOVERY_MAX_LIFETIME_MS = 300_000;

export type OwnerRecoveryOperation =
  | "REPLACE_CREDENTIAL"
  | "RESTORE_PERMISSION_MANAGE";

export interface OwnerRecoveryAuthorization {
  readonly tenantId: string;
  readonly identityId: string;
  readonly memberId: string;
  readonly membershipId: string;
  readonly incidentId: string;
  readonly authorizationId: string;
  readonly trustKeyId: string;
  readonly operation: OwnerRecoveryOperation;
  readonly targetId: string;
  readonly replacementFingerprint: string | null;
  readonly issuedAt: number;
  readonly expiresAt: number;
}

const identifierPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const credentialPattern = /^[A-Za-z0-9_-]{1,1024}$/;

function validAuthorization(
  value: OwnerRecoveryAuthorization,
): boolean {
  if (!value || typeof value !== "object") return false;

  const identifiers = [
    value.tenantId,
    value.identityId,
    value.memberId,
    value.membershipId,
    value.incidentId,
    value.authorizationId,
  ];

  if (!identifiers.every(
    (id) => typeof id === "string" && identifierPattern.test(id),
  )) return false;

  if (
    typeof value.trustKeyId !== "string" ||
    !digestPattern.test(value.trustKeyId)
  ) return false;

  if (value.operation === "REPLACE_CREDENTIAL") {
    if (
      typeof value.targetId !== "string" ||
      !credentialPattern.test(value.targetId) ||
      typeof value.replacementFingerprint !== "string" ||
      !digestPattern.test(value.replacementFingerprint)
    ) return false;
  } else if (value.operation === "RESTORE_PERMISSION_MANAGE") {
    if (
      typeof value.targetId !== "string" ||
      !identifierPattern.test(value.targetId) ||
      value.replacementFingerprint !== null
    ) return false;
  } else {
    return false;
  }

  return (
    Number.isSafeInteger(value.issuedAt) &&
    Number.isSafeInteger(value.expiresAt) &&
    value.issuedAt >= 0 &&
    value.expiresAt > value.issuedAt &&
    value.expiresAt - value.issuedAt <=
      OWNER_RECOVERY_MAX_LIFETIME_MS
  );
}

export function canonicalOwnerRecoveryAuthorization(
  value: OwnerRecoveryAuthorization,
): string {
  if (!validAuthorization(value)) {
    throw new Error("Invalid owner recovery authorization");
  }

  return JSON.stringify([
    OWNER_RECOVERY_DOMAIN,
    value.tenantId,
    value.identityId,
    value.memberId,
    value.membershipId,
    value.incidentId,
    value.authorizationId,
    value.trustKeyId,
    value.operation,
    value.targetId,
    value.replacementFingerprint,
    value.issuedAt,
    value.expiresAt,
  ]);
}

function recoveryPublicKey(publicKeyDer: Uint8Array) {
  if (publicKeyDer.byteLength !== 44) {
    throw new Error("Invalid recovery public key");
  }

  const supplied = Buffer.from(publicKeyDer);
  const key = createPublicKey({
    key: supplied,
    format: "der",
    type: "spki",
  });

  if (
    key.asymmetricKeyType !== "ed25519" ||
    !key.export({ format: "der", type: "spki" }).equals(supplied)
  ) {
    throw new Error("Invalid recovery public key");
  }

  return key;
}

export function ownerRecoveryKeyFingerprint(
  publicKeyDer: Uint8Array,
): string {
  const key = recoveryPublicKey(publicKeyDer);

  return createHash("sha256")
    .update(key.export({ format: "der", type: "spki" }))
    .digest("hex");
}

/**
 * Pure cryptographic verification only.
 * Does not establish registered trust, current owner authority,
 * authorization consumption, or permission to execute recovery.
 * Callers must obtain expected authorization and trusted public key
 * independently from the submitted signed authorization.
 */
export function verifyOwnerRecoverySignature(input: {
  readonly authorization: OwnerRecoveryAuthorization;
  readonly expected: OwnerRecoveryAuthorization;
  readonly trustedPublicKeyDer: Uint8Array;
  readonly signature: Uint8Array;
  readonly observedAt: number;
}): boolean {
  try {
    const canonical = canonicalOwnerRecoveryAuthorization(
      input.authorization,
    );

    if (
      canonical !== canonicalOwnerRecoveryAuthorization(input.expected) ||
      !Number.isSafeInteger(input.observedAt) ||
      input.observedAt < input.authorization.issuedAt ||
      input.observedAt >= input.authorization.expiresAt ||
      input.signature.byteLength !== 64 ||
      ownerRecoveryKeyFingerprint(input.trustedPublicKeyDer) !==
        input.authorization.trustKeyId
    ) return false;

    return verify(
      null,
      Buffer.from(canonical, "utf8"),
      recoveryPublicKey(input.trustedPublicKeyDer),
      Buffer.from(input.signature),
    );
  } catch {
    return false;
  }
}