import { describe, expect, it } from "vitest";
import { generateKeyPairSync, sign } from "node:crypto";

import {
  canonicalOwnerRecoveryAuthorization,
  ownerRecoveryKeyFingerprint,
  verifyOwnerRecoverySignature,
} from "../../lib/foundation/owner-recovery-authorization.ts";

function fixture() {
  const keys = generateKeyPairSync("ed25519");
  const publicKey = keys.publicKey.export({
    format: "der",
    type: "spki",
  });

  const authorization = {
    tenantId: "fafo-nation",
    identityId: "founder-identity",
    memberId: "founder-member",
    membershipId: "founder-membership",
    incidentId: "incident-001",
    authorizationId: "authorization-001",
    trustKeyId: ownerRecoveryKeyFingerprint(publicKey),
    operation: "REPLACE_CREDENTIAL",
    targetId: "old_credential",
    replacementFingerprint: "a".repeat(64),
    issuedAt: 1000000,
    expiresAt: 1060000,
  };

  const signature = sign(
    null,
    Buffer.from(canonicalOwnerRecoveryAuthorization(authorization)),
    keys.privateKey,
  );

  return {
    authorization,
    expected: { ...authorization },
    trustedPublicKeyDer: publicKey,
    signature,
    observedAt: 1000001,
  };
}

describe("owner recovery cryptographic authorization", () => {
  it("verifies an exact independently expected authorization", () => {
    expect(verifyOwnerRecoverySignature(fixture())).toBe(true);
  });

  it.each([
    ["tenantId", "other-tenant"],
    ["identityId", "other-identity"],
    ["memberId", "other-member"],
    ["membershipId", "other-membership"],
    ["incidentId", "other-incident"],
    ["authorizationId", "other-authorization"],
    ["trustKeyId", "b".repeat(64)],
    ["targetId", "other_credential"],
    ["replacementFingerprint", "b".repeat(64)],
    ["expiresAt", 1070000],
  ])("rejects substituted %s", (field, value) => {
    const input = fixture();
    input.authorization[field] = value;
    expect(verifyOwnerRecoverySignature(input)).toBe(false);
  });

  it("rejects tampering even when expected input is also changed", () => {
    const input = fixture();
    input.authorization.incidentId = "changed-incident";
    input.expected.incidentId = "changed-incident";
    expect(verifyOwnerRecoverySignature(input)).toBe(false);
  });

  it("rejects expiry at the exact deadline", () => {
    const input = fixture();
    input.observedAt = input.authorization.expiresAt;
    expect(verifyOwnerRecoverySignature(input)).toBe(false);
  });

  it("rejects authorization before issuance", () => {
    const input = fixture();
    input.observedAt = input.authorization.issuedAt - 1;
    expect(verifyOwnerRecoverySignature(input)).toBe(false);
  });

  it("rejects excessive lifetime", () => {
    const input = fixture();
    input.authorization.expiresAt =
      input.authorization.issuedAt + 300001;
    expect(verifyOwnerRecoverySignature(input)).toBe(false);
  });

  it("rejects a substituted recovery key", () => {
    const input = fixture();
    input.trustedPublicKeyDer = fixture().trustedPublicKeyDer;
    expect(verifyOwnerRecoverySignature(input)).toBe(false);
  });

  it("rejects a malformed public key", () => {
    const input = fixture();
    input.trustedPublicKeyDer = Buffer.alloc(44);
    expect(verifyOwnerRecoverySignature(input)).toBe(false);
  });

  it("rejects a corrupted signature", () => {
    const input = fixture();
    input.signature[0] ^= 1;
    expect(verifyOwnerRecoverySignature(input)).toBe(false);
  });

  it("rejects malformed signature length", () => {
    const input = fixture();
    input.signature = Buffer.alloc(63);
    expect(verifyOwnerRecoverySignature(input)).toBe(false);
  });

  it("rejects unsupported privileged restoration", () => {
    const input = fixture();
    input.authorization.operation = "RESTORE_SYSTEM_ADMINISTER";
    expect(verifyOwnerRecoverySignature(input)).toBe(false);
  });

  it("rejects ambiguous replacement data on grant restoration", () => {
    const input = fixture();
    input.authorization.operation = "RESTORE_PERMISSION_MANAGE";
    expect(verifyOwnerRecoverySignature(input)).toBe(false);
  });

  it("rejects non-finite observation time", () => {
    const input = fixture();
    input.observedAt = Number.NaN;
    expect(verifyOwnerRecoverySignature(input)).toBe(false);
  });

  it("accepts an exact signed permission.manage restoration payload", () => {
    const input = fixture();
    const keys = generateKeyPairSync("ed25519");
    input.trustedPublicKeyDer = keys.publicKey.export({
      format: "der",
      type: "spki",
    });
    input.authorization.trustKeyId =
      ownerRecoveryKeyFingerprint(input.trustedPublicKeyDer);
    input.authorization.operation = "RESTORE_PERMISSION_MANAGE";
    input.authorization.targetId = "revoked-grant";
    input.authorization.replacementFingerprint = null;
    input.expected = { ...input.authorization };
    input.signature = sign(
      null,
      Buffer.from(canonicalOwnerRecoveryAuthorization(input.authorization)),
      keys.privateKey,
    );
    expect(verifyOwnerRecoverySignature(input)).toBe(true);
  });
});