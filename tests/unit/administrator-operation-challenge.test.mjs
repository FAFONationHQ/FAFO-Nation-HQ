import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  deriveAdministratorOperationChallenge,
  createAdministratorOperationChallenge,
} from "../../lib/foundation/administrator-operation-challenge.ts";

const operation = {
  tenantId: "fafo-nation",
  memberId: "target-member",
  membershipId: "target-membership",
  permission: "catalog.operate",
  grantId: "target-grant",
  operationId: "operation-1",
  action: "ISSUE",
  expectedVersion: null,
};

const scope = {
  tenantId: "fafo-nation",
  memberId: "founder-member",
  membershipId: "founder-membership",
  identityId: "founder-identity",
};

const administrator = {
  ...scope,
  permission: "permission.manage",
  evaluatedAt: "2026-12-14T12:00:03.000Z",
  session: {
    status: "VERIFIED",
    actorKind: "HUMAN",
    provider: "clerk",
    providerSubject: "user_test",
    sessionId: "sess_test",
    authorityId: "session-authority",
    authorityVersion: 1,
    verificationReference: "verification-1",
    authenticatedAt: "2026-12-14T12:00:00.000Z",
    verifiedAt: "2026-12-14T12:00:01.000Z",
    freshUntil: "2026-12-14T12:00:25.000Z",
    binding: {
      credentialFingerprint: "a".repeat(64),
      evaluatedAt: "2026-12-14T12:00:01.000Z",
    },
  },
  grant: {
    status: "GRANTED",
    authorityId: "permission-authority",
    authorityVersion: 1,
    grantId: "administrator-grant",
    grantVersion: 0,
    effectiveAt: "2026-12-13T12:00:00.000Z",
    freshUntil: "2026-12-14T12:00:25.000Z",
    binding: {
      tenantId: scope.tenantId,
      memberId: scope.memberId,
      membershipId: scope.membershipId,
      permission: "permission.manage",
      evaluatedAt: "2026-12-14T12:00:02.000Z",
    },
  },
};

// Synthetic comparison fixture, not a genuine WebAuthn credential.
const publicKey = Uint8Array.from([11, 22, 33, 44]);

const anchor = {
  ...scope,
  credentialId: "credential_test",
  publicKeySha256: createHash("sha256")
    .update(publicKey).digest("hex"),
  version: 0,
  revokedAt: null,
};

const credential = {
  ...scope,
  id: anchor.credentialId,
  publicKey,
  revokedAt: null,
};

const nonce = "b".repeat(64);

const derive = (
  op = operation,
  admin = administrator,
  trusted = anchor,
  observed = credential,
  challengeNonce = nonce,
) => deriveAdministratorOperationChallenge(
  op, admin, trusted, observed, challengeNonce,
);

describe("Administrator operation challenge binding", () => {
  it("produces a deterministic 32-byte challenge", () => {
    const result = derive();

    expect(result.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(result.challenge, "base64url").length).toBe(32);
    expect(derive()).toEqual(result);
  });

  it("preserves the exact versioned challenge encoding", () => {
    const result = derive();

    const canonical = JSON.stringify([
      "nrdc-administrator-operation-challenge-v1",
      result.policyVersion,
      nonce,
      result.operationFingerprint,
      result.contextFingerprint,
      anchor.tenantId,
      anchor.identityId,
      anchor.memberId,
      anchor.membershipId,
      anchor.credentialId,
      anchor.publicKeySha256,
      anchor.version,
    ]);

    expect(result.challenge).toBe(
      createHash("sha256").update(canonical).digest("base64url"),
    );
  });

  it("generates fresh random challenge material", () => {
    const results = Array.from({ length: 32 }, () =>
      createAdministratorOperationChallenge(
        operation, administrator, anchor, credential,
      ),
    );

    expect(new Set(results.map(r => r.nonce)).size).toBe(32);
    expect(new Set(results.map(r => r.challenge)).size).toBe(32);

    for (const result of results) {
      expect(result.nonce).toMatch(/^[a-f0-9]{64}$/);
      expect(result).toEqual(
        derive(operation, administrator, anchor, credential, result.nonce),
      );
    }
  });

  it("binds the unique nonce", () => {
    expect(derive(
      operation, administrator, anchor, credential, "c".repeat(64),
    ).challenge).not.toBe(derive().challenge);
  });

  it.each([
    ["memberId", "target-other"],
    ["membershipId", "membership-other"],
    ["permission", "media.publish"],
    ["grantId", "grant-other"],
    ["operationId", "operation-other"],
  ])("binds the exact operation %s", (field, value) => {
    expect(derive({
      ...operation, [field]: value,
    }).challenge).not.toBe(derive().challenge);
  });

  it("distinguishes issuance and revocation", () => {
    expect(derive({
      ...operation,
      action: "REVOKE",
      expectedVersion: 0,
    }).challenge).not.toBe(derive().challenge);
  });

  it("binds the exact session", () => {
    const changed = structuredClone(administrator);
    changed.session.sessionId = "sess_other";

    expect(derive(operation, changed).challenge).not.toBe(
      derive().challenge,
    );
  });

  it("binds administrator authority", () => {
    const changed = structuredClone(administrator);
    changed.grant.grantId = "different-grant";

    expect(derive(operation, changed).challenge).not.toBe(
      derive().challenge,
    );
  });

  it("binds the independent anchor version", () => {
    expect(derive(operation, administrator, {
      ...anchor, version: 1,
    }).challenge).not.toBe(derive().challenge);
  });

  it("binds the exact credential identity", () => {
    expect(derive(
      operation,
      administrator,
      { ...anchor, credentialId: "other_credential" },
      { ...credential, id: "other_credential" },
    ).challenge).not.toBe(derive().challenge);
  });

  it("binds the anchored public key", () => {
    const key = Uint8Array.from([44, 33, 22, 11]);

    expect(derive(
      operation,
      administrator,
      {
        ...anchor,
        publicKeySha256: createHash("sha256")
          .update(key).digest("hex"),
      },
      { ...credential, publicKey: key },
    ).challenge).not.toBe(derive().challenge);
  });

  it("rejects an unanchored credential", () => {
    expect(() => derive(
      operation, administrator, null, credential,
    )).toThrow();
  });

  it("rejects a substituted public key", () => {
    expect(() => derive(
      operation, administrator, anchor,
      { ...credential, publicKey: Uint8Array.from([1, 2]) },
    )).toThrow();
  });

  it("rejects a revoked anchor", () => {
    expect(() => derive(operation, administrator, {
      ...anchor,
      revokedAt: "2026-12-14T12:00:00.000Z",
    })).toThrow();
  });

  it("rejects a revoked credential", () => {
    expect(() => derive(
      operation, administrator, anchor,
      { ...credential, revokedAt: "2026-12-14T12:00:00.000Z" },
    )).toThrow();
  });

  it("rejects mismatched credential ownership", () => {
    expect(() => derive(
      operation, administrator, anchor,
      { ...credential, identityId: "another-identity" },
    )).toThrow();
  });

  it("rejects cross-tenant operations", () => {
    expect(() => derive({
      ...operation, tenantId: "foreign-tenant",
    })).toThrow();
  });

  it.each(["permission.manage", "system.administer"])(
    "rejects protected target permission %s",
    permission => {
      expect(() => derive({ ...operation, permission })).toThrow();
    },
  );

  it.each([
    "", "invalid", "A".repeat(64), "a".repeat(63),
    "a".repeat(65), "a".repeat(64) + "\n", null,
  ])("rejects malformed nonce material", value => {
    expect(() => derive(
      operation, administrator, anchor, credential, value,
    )).toThrow();
  });

  it("returns immutable binding data, never executable authority", () => {
    const result = derive();

    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.keys(result).sort()).toEqual([
      "challenge",
      "contextFingerprint",
      "credentialAnchorVersion",
      "credentialId",
      "nonce",
      "operationFingerprint",
      "policyVersion",
    ]);
  });
});