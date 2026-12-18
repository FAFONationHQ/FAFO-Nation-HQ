import {
  createHash,
  generateKeyPairSync,
  sign,
} from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  bindRecoveryPermissionPreparation,
} from "../../lib/foundation/owner-recovery-plan-binding.ts";

function fixture(overrides = {}) {
  const { publicKey, privateKey } =
    generateKeyPairSync("ed25519");

  const trustedPublicKeyDer = publicKey.export({
    type: "spki",
    format: "der",
  });

  const observedAt = 1800000000000;

  const authorization = {
    tenantId: "test-tenant",
    identityId: "test-identity",
    memberId: "test-member",
    membershipId: "test-membership",
    incidentId: "test-incident",
    authorizationId: "test-authorization",
    trustKeyId: createHash("sha256")
      .update(trustedPublicKeyDer).digest("hex"),
    operation: "RESTORE_PERMISSION_MANAGE",
    targetId: "initial-permission-manage-v1",
    replacementFingerprint: null,
    issuedAt: observedAt - 1000,
    expiresAt: observedAt + 30000,
    ...overrides,
  };

  const payload = JSON.stringify([
    "nrdc-owner-recovery-authorization-v1",
    authorization.tenantId,
    authorization.identityId,
    authorization.memberId,
    authorization.membershipId,
    authorization.incidentId,
    authorization.authorizationId,
    authorization.trustKeyId,
    authorization.operation,
    authorization.targetId,
    authorization.replacementFingerprint,
    authorization.issuedAt,
    authorization.expiresAt,
  ]);

  const signatureInput = {
    authorization,
    expected: { ...authorization },
    trustedPublicKeyDer,
    signature: sign(
      null,
      Buffer.from(payload, "utf8"),
      privateKey,
    ),
    observedAt,
  };

  const expectedScope = {
    tenantId: "test-tenant",
    memberId: "test-member",
    membershipId: "test-membership",
  };

  const preparation = {
    expectedScope,
    expectedHistoricalGrantId: "initial-permission-manage-v1",
    history: {
      ...expectedScope,
      grantId: "initial-permission-manage-v1",
      permission: "permission.manage",
      state: "REVOKED",
      version: 1,
    },
    reciprocalIssuanceEstablished: true,
    reciprocalRevocationEstablished: true,
    canonicalOwnerActive: true,
    competingActiveGrantCount: 0,
    newGrantId: "recovery-grant-001",
    newOperationId: "recovery-operation-001",
  };

  return { signatureInput, preparation };
}

function bind(input) {
  return bindRecoveryPermissionPreparation(
    input.signatureInput,
    input.preparation,
  );
}

describe("recovery permission signature binding", () => {
  it("binds real Ed25519 evidence to exact historical scope", () => {
    const input = fixture();
    const result = bind(input);

    expect(result.status)
      .toBe("SIGNATURE_BOUND_NOT_EXECUTABLE");

    expect(result.authorizationId)
      .toBe("test-authorization");

    expect(result.incidentId)
      .toBe("test-incident");

    expect(result.identityId)
      .toBe("test-identity");

    expect(result.plan.status)
      .toBe("PREPARED_NOT_AUTHORIZED");

    expect(result.plan.operation.permission)
      .toBe("permission.manage");

    expect(result.plan.historicalGrantId)
      .toBe("initial-permission-manage-v1");

    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.plan)).toBe(true);
    expect(Object.isFrozen(result.plan.operation)).toBe(true);
  });

  it.each([
    ["tenantId", "other-tenant"],
    ["memberId", "other-member"],
    ["membershipId", "other-membership"],
    ["targetId", "other-historical-grant"],
  ])("rejects valid signatures for unrelated scope: %s", (key, value) => {
    expect(() => bind(fixture({
      [key]: value,
    }))).toThrow();
  });

  it.each([
    ["incidentId", "other-incident"],
    ["identityId", "other-identity"],
    ["authorizationId", "other-authorization"],
    ["trustKeyId", "a".repeat(64)],
  ])("rejects independently expected authorization substitution: %s", (key, value) => {
    const input = fixture();
    input.signatureInput.expected[key] = value;
    expect(() => bind(input)).toThrow();
  });

  it("rejects a credential replacement authorization", () => {
    const input = fixture({
      operation: "REPLACE_CREDENTIAL",
      targetId: Buffer.from("old-credential")
        .toString("base64url"),
      replacementFingerprint: "a".repeat(64),
    });

    expect(() => bind(input)).toThrow();
  });

  it("rejects an invalid restoration fingerprint", () => {
    expect(() => bind(fixture({
      replacementFingerprint: "a".repeat(64),
    }))).toThrow();
  });

  it("rejects tampered signatures", () => {
    const input = fixture();
    input.signatureInput.signature[0] ^= 1;
    expect(() => bind(input)).toThrow();
  });

  it("rejects an expired authorization", () => {
    const input = fixture();

    input.signatureInput.observedAt =
      input.signatureInput.authorization.expiresAt;

    expect(() => bind(input)).toThrow();
  });

  it("rejects a different recovery trust key", () => {
    const input = fixture();
    const other = fixture();

    input.signatureInput.trustedPublicKeyDer =
      other.signatureInput.trustedPublicKeyDer;

    expect(() => bind(input)).toThrow();
  });

  it("rejects competing active authority", () => {
    const input = fixture();
    input.preparation.competingActiveGrantCount = 1;
    expect(() => bind(input)).toThrow();
  });

  it("rejects suspended owner evidence", () => {
    const input = fixture();
    input.preparation.canonicalOwnerActive = false;
    expect(() => bind(input)).toThrow();
  });

  it("rejects excess permissions despite a valid signature", () => {
    const input = fixture();
    input.preparation.history.permission = "system.administer";
    expect(() => bind(input)).toThrow();
  });

  it("rejects absent reciprocal issuance evidence", () => {
    const input = fixture();
    input.preparation.reciprocalIssuanceEstablished = false;
    expect(() => bind(input)).toThrow();
  });

  it("rejects absent reciprocal revocation evidence", () => {
    const input = fixture();
    input.preparation.reciprocalRevocationEstablished = false;
    expect(() => bind(input)).toThrow();
  });

  it("does not retain mutable caller-owned plan material", () => {
    const input = fixture();
    const result = bind(input);

    input.preparation.newGrantId = "substituted-grant";
    input.signatureInput.expected.incidentId = "other-incident";

    expect(result.plan.operation.grantId)
      .toBe("recovery-grant-001");

    expect(result.incidentId).toBe("test-incident");
  });

  it("never represents repeated pure verification as consumption", () => {
    const input = fixture();

    expect(bind(input).status)
      .toBe("SIGNATURE_BOUND_NOT_EXECUTABLE");

    expect(bind(input).status)
      .toBe("SIGNATURE_BOUND_NOT_EXECUTABLE");
  });
});
