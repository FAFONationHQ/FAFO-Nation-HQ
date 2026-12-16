import { describe, expect, it } from "vitest";

import {
  deriveAdministratorContextBinding as bind,
} from "../../lib/foundation/administrator-context-binding.ts";

import {
  deriveAdministratorOperationFingerprint,
} from "../../lib/foundation/administrator-operation-fingerprint.ts";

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

const administrator = {
  tenantId: "fafo-nation",
  memberId: "administrator-member",
  membershipId: "administrator-membership",
  identityId: "administrator-identity",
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
      tenantId: "fafo-nation",
      memberId: "administrator-member",
      membershipId: "administrator-membership",
      permission: "permission.manage",
      evaluatedAt: "2026-12-14T12:00:02.000Z",
    },
  },
};

describe("Administrator context binding", () => {
  it("produces deterministic operation and context fingerprints", () => {
    const result = bind(operation, administrator);
    expect(result.contextFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(result.operationFingerprint).toBe(
      deriveAdministratorOperationFingerprint(operation).fingerprint,
    );
    expect(bind(operation, administrator)).toEqual(result);
  });

  it("binds the exact target operation", () => {
    expect(bind({
      ...operation,
      operationId: "operation-2",
    }, administrator).contextFingerprint).not.toBe(
      bind(operation, administrator).contextFingerprint,
    );
  });

  it.each([
    ["identityId", "different-identity"],
    ["evaluatedAt", "2026-12-14T12:00:04.000Z"],
  ])("binds administrator %s", (field, value) => {
    expect(bind(operation, {
      ...administrator,
      [field]: value,
    }).contextFingerprint).not.toBe(
      bind(operation, administrator).contextFingerprint,
    );
  });

  it.each([
    ["sessionId", "sess_other"],
    ["providerSubject", "user_other"],
    ["verificationReference", "verification-2"],
    ["authorityId", "different-authority"],
    ["authorityVersion", 2],
    ["freshUntil", "2026-12-14T12:00:24.000Z"],
  ])("binds session %s", (field, value) => {
    const changed = structuredClone(administrator);
    changed.session[field] = value;
    expect(bind(operation, changed).contextFingerprint).not.toBe(
      bind(operation, administrator).contextFingerprint,
    );
  });

  it.each([
    ["grantId", "different-grant"],
    ["authorityId", "different-authority"],
    ["authorityVersion", 2],
    ["freshUntil", "2026-12-14T12:00:24.000Z"],
  ])("binds permission evidence %s", (field, value) => {
    const changed = structuredClone(administrator);
    changed.grant[field] = value;
    expect(bind(operation, changed).contextFingerprint).not.toBe(
      bind(operation, administrator).contextFingerprint,
    );
  });

  it("binds the credential fingerprint", () => {
    const changed = structuredClone(administrator);
    changed.session.binding.credentialFingerprint = "b".repeat(64);
    expect(bind(operation, changed).contextFingerprint).not.toBe(
      bind(operation, administrator).contextFingerprint,
    );
  });

  it("rejects a foreign tenant", () => {
    expect(() => bind({
      ...operation,
      tenantId: "foreign-tenant",
    }, administrator)).toThrow();
  });

  it.each([
    ["tenantId", "foreign-tenant"],
    ["memberId", "wrong-member"],
    ["membershipId", "wrong-membership"],
    ["permission", "system.administer"],
  ])("rejects mismatched grant binding %s", (field, value) => {
    const changed = structuredClone(administrator);
    changed.grant.binding[field] = value;
    expect(() => bind(operation, changed)).toThrow();
  });

  it("rejects a revoked grant version", () => {
    const changed = structuredClone(administrator);
    changed.grant.grantVersion = 1;
    expect(() => bind(operation, changed)).toThrow();
  });

  it("rejects expired evidence at its recorded evaluation time", () => {
    const changed = structuredClone(administrator);
    changed.evaluatedAt = "2026-12-14T12:00:25.000Z";
    expect(() => bind(operation, changed)).toThrow();
  });

  it("rejects future-dated permission evaluation", () => {
    const changed = structuredClone(administrator);
    changed.grant.binding.evaluatedAt =
      "2026-12-14T12:00:04.000Z";
    expect(() => bind(operation, changed)).toThrow();
  });

  it("rejects malformed credential fingerprints", () => {
    const changed = structuredClone(administrator);
    changed.session.binding.credentialFingerprint = "invalid";
    expect(() => bind(operation, changed)).toThrow();
  });

  it("rejects protected target permissions", () => {
    expect(() => bind({
      ...operation,
      permission: "permission.manage",
    }, administrator)).toThrow();
  });

  it("returns immutable fingerprints without executable authority", () => {
    const result = bind(operation, administrator);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.keys(result).sort()).toEqual([
      "contextFingerprint",
      "operationFingerprint",
    ]);
  });
});