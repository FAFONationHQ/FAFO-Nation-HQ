import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  replacementCredentialFingerprint,
} from "../../lib/foundation/owner-recovery-credential-evidence.ts";

import {
  prepareRecoveryPermissionPlan,
} from "../../lib/foundation/owner-recovery-permission-plan.ts";

import {
  classifyOwnerRecoveryOutcome,
} from "../../lib/foundation/owner-recovery-outcome.ts";

import {
  generateKeyPairSync,
  sign,
} from "node:crypto";

import {
  verifyOwnerRecoverySignature,
} from "../../lib/foundation/owner-recovery-authorization.ts";

const id = value => Buffer.from(value).toString("base64url");

const scope = Object.freeze({
  tenantId: "test-tenant",
  memberId: "test-member",
  membershipId: "test-membership",
});

const noOutcomeEvidence = Object.freeze({
  mutationAttempted: false,
  rejectionEstablished: false,
  rollbackEstablished: false,
  durableCommitEstablished: false,
  reciprocalEvidenceEstablished: false,
  deadlineEstablished: false,
});

function permissionFixture() {
  return {
    expectedScope: { ...scope },
    expectedHistoricalGrantId: "initial-permission-manage-v1",
    history: {
      ...scope,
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
}

function credentialFixture() {
  return {
    id: id("replacement-credential"),
    publicKey: new Uint8Array([1, 2, 3]),
    counter: 0,
  };
}

function authorizationFixture() {
  const { publicKey, privateKey } =
    generateKeyPairSync("ed25519");

  const trustedPublicKeyDer = publicKey.export({
    type: "spki",
    format: "der",
  });

  const trustKeyId = createHash("sha256")
    .update(trustedPublicKeyDer).digest("hex");

  const observedAt = 1800000000000;

  const authorization = {
    tenantId: scope.tenantId,
    identityId: "test-identity",
    memberId: scope.memberId,
    membershipId: scope.membershipId,
    incidentId: "test-incident",
    authorizationId: "test-authorization",
    trustKeyId,
    operation: "REPLACE_CREDENTIAL",
    targetId: id("historical-credential"),
    replacementFingerprint:
      replacementCredentialFingerprint(credentialFixture()),
    issuedAt: observedAt - 1000,
    expiresAt: observedAt + 30000,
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

  const signature = sign(
    null,
    Buffer.from(payload, "utf8"),
    privateKey,
  );

  return {
    authorization,
    expected: { ...authorization },
    trustedPublicKeyDer,
    signature,
    observedAt,
  };
}

describe("owner recovery preparation contracts", () => {
  it("does not equate prepared permission work with a committed mutation", () => {
    const plan = prepareRecoveryPermissionPlan(
      permissionFixture(),
    );

    expect(plan.status).toBe("PREPARED_NOT_AUTHORIZED");

    const outcome = classifyOwnerRecoveryOutcome(
      noOutcomeEvidence,
    );

    expect(outcome.status).toBe("TRANSACTION_UNCONFIRMED");
    expect(outcome.authorityConferred).toBe(false);
    expect(outcome.automaticRetryAllowed).toBe(false);
  });

  it("does not equate credential fingerprinting with authority", () => {
    const fingerprint = replacementCredentialFingerprint(
      credentialFixture(),
    );

    expect(fingerprint).toMatch(/^[a-f0-9]{64}$/);

    const outcome = classifyOwnerRecoveryOutcome(
      noOutcomeEvidence,
    );

    expect(outcome.status).toBe("TRANSACTION_UNCONFIRMED");
    expect(outcome.authorityConferred).toBe(false);
  });

  it("does not allow prepared restoration to conceal uncertain execution", () => {
    const plan = prepareRecoveryPermissionPlan(
      permissionFixture(),
    );

    expect(plan.operation.permission).toBe("permission.manage");

    const outcome = classifyOwnerRecoveryOutcome({
      ...noOutcomeEvidence,
      mutationAttempted: true,
    });

    expect(outcome.status).toBe("TRANSACTION_UNCONFIRMED");
    expect(outcome.reconciliationRequired).toBe(true);
    expect(outcome.freshAuthorizationRequired).toBe(true);
  });

  it("preserves deadline uncertainty despite prepared scope and durable evidence", () => {
    const plan = prepareRecoveryPermissionPlan(
      permissionFixture(),
    );

    expect(plan.operation.tenantId).toBe(scope.tenantId);

    const outcome = classifyOwnerRecoveryOutcome({
      ...noOutcomeEvidence,
      mutationAttempted: true,
      durableCommitEstablished: true,
      reciprocalEvidenceEstablished: true,
    });

    expect(outcome.status)
      .toBe("COMMITTED_DEADLINE_UNCONFIRMED");

    expect(outcome.reconciliationRequired).toBe(true);
    expect(outcome.automaticRetryAllowed).toBe(false);
  });

  it("binds replacement fingerprint into a real Ed25519 authorization", () => {
    const input = authorizationFixture();
    const result = verifyOwnerRecoverySignature(input);

    expect(result).toBe(true);
  });

  it("rejects independently expected replacement substitution", () => {
    const input = authorizationFixture();

    const replacementFingerprint =
      replacementCredentialFingerprint({
        ...credentialFixture(),
        id: id("substituted-credential"),
      });

    expect(replacementFingerprint)
      .not.toBe(input.authorization.replacementFingerprint);

    input.expected.replacementFingerprint =
      replacementFingerprint;

    expect(verifyOwnerRecoverySignature(input)).toBe(false);
  });
});
