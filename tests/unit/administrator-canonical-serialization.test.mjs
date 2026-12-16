import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  deriveAdministratorOperationFingerprint,
  deriveAdministratorOperationSnapshot,
} from "../../lib/foundation/administrator-operation-fingerprint.ts";

import {
  deriveAdministratorContextBinding,
  deriveAdministratorContextSnapshot,
  restoreAdministratorContextSnapshot,
  matchesFreshAdministratorContext,
} from "../../lib/foundation/administrator-context-binding.ts";

const hash = (value) => createHash("sha256")
  .update(value, "utf8")
  .digest("hex");

const operation = Object.freeze({
  tenantId: "fafo-nation",
  memberId: "lab-target",
  membershipId: "lab-target-membership",
  permission: "catalog.operate",
  grantId: "lab-target-grant",
  operationId: "lab-operation",
  action: "ISSUE",
  expectedVersion: null,
});

const observed = "2026-12-14T12:00:00.000Z";
const earlier = "2026-12-14T11:59:55.000Z";
const freshUntil = "2026-12-14T12:00:25.000Z";

function administratorFixture() {
  return {
    tenantId: "fafo-nation",
    identityId: "lab-identity",
    memberId: "lab-member",
    membershipId: "lab-membership",
    permission: "permission.manage",
    evaluatedAt: observed,
    session: {
      status: "VERIFIED",
      actorKind: "HUMAN",
      provider: "clerk",
      providerSubject: "user_eng02_lab",
      sessionId: "lab-session",
      authorityId: "lab-session-authority",
      authorityVersion: 1,
      verificationReference: "lab-verification",
      authenticatedAt: observed,
      verifiedAt: observed,
      freshUntil,
      binding: {
        credentialFingerprint: hash("synthetic-session-evidence"),
        evaluatedAt: observed,
      },
    },
    grant: {
      status: "GRANTED",
      authorityId: "lab-permission-authority",
      authorityVersion: 1,
      grantId: "lab-administrator-grant",
      grantVersion: 0,
      effectiveAt: earlier,
      freshUntil,
      binding: {
        tenantId: "fafo-nation",
        memberId: "lab-member",
        membershipId: "lab-membership",
        permission: "permission.manage",
        evaluatedAt: observed,
      },
    },
  };
}

const expectedOperation = JSON.stringify([
  "nrdc-administrator-operation-v1",
  "fafo-nation",
  "lab-target",
  "lab-target-membership",
  "catalog.operate",
  "lab-target-grant",
  "lab-operation",
  "ISSUE",
  null,
]);

const expectedContext = JSON.stringify([
  "nrdc-administrator-context-v1",
  1,
  hash(expectedOperation),
  "fafo-nation",
  "lab-identity",
  "lab-member",
  "lab-membership",
  "permission.manage",
  "clerk",
  "user_eng02_lab",
  "lab-session",
  "lab-session-authority",
  1,
  "lab-verification",
  hash("synthetic-session-evidence"),
  observed,
  observed,
  observed,
  freshUntil,
  "lab-permission-authority",
  1,
  "lab-administrator-grant",
  0,
  earlier,
  observed,
  freshUntil,
  observed,
]);

describe("administrator canonical serialization integration", () => {
  it("retains exact operation bytes", () => {
    const snapshot = deriveAdministratorOperationSnapshot(operation);
    expect(snapshot.canonical).toBe(expectedOperation);
    expect(snapshot.fingerprint).toBe(hash(expectedOperation));
  });

  it("preserves the existing operation binding contract", () => {
    const snapshot = deriveAdministratorOperationSnapshot(operation);
    const original = deriveAdministratorOperationFingerprint(operation);

    expect(original).toStrictEqual({
      operation: snapshot.operation,
      fingerprint: snapshot.fingerprint,
    });

    expect(Object.isFrozen(original)).toBe(true);
  });

  it("retains the exact 27-element canonical context", () => {
    const snapshot = deriveAdministratorContextSnapshot(
      operation, administratorFixture(),
    );

    expect(snapshot.operationCanonical).toBe(expectedOperation);
    expect(snapshot.contextCanonical).toBe(expectedContext);
    expect(JSON.parse(snapshot.contextCanonical)).toHaveLength(27);
  });

  it("binds both fingerprints to their retained bytes", () => {
    const snapshot = deriveAdministratorContextSnapshot(
      operation, administratorFixture(),
    );

    expect(snapshot.operationFingerprint)
      .toBe(hash(snapshot.operationCanonical));

    expect(snapshot.contextFingerprint)
      .toBe(hash(snapshot.contextCanonical));
  });

  it("preserves the existing context binding contract", () => {
    const admin = administratorFixture();

    const snapshot = deriveAdministratorContextSnapshot(
      operation, admin,
    );

    const original = deriveAdministratorContextBinding(
      operation, admin,
    );

    expect(original).toStrictEqual({
      operationFingerprint: snapshot.operationFingerprint,
      contextFingerprint: snapshot.contextFingerprint,
    });

    expect(Object.isFrozen(original)).toBe(true);
  });

  it("is deterministic despite caller property ordering", () => {
    const reversed = Object.fromEntries(
      Object.entries(operation).reverse(),
    );

    expect(
      deriveAdministratorContextSnapshot(
        reversed, administratorFixture(),
      ),
    ).toStrictEqual(
      deriveAdministratorContextSnapshot(
        operation, administratorFixture(),
      ),
    );
  });

  it("retains the original snapshot after caller mutation", () => {
    const admin = administratorFixture();

    const snapshot = deriveAdministratorContextSnapshot(
      operation, admin,
    );

    admin.session.sessionId = "changed-session";
    admin.grant.authorityVersion = 2;

    expect(snapshot.contextCanonical).toBe(expectedContext);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(
      deriveAdministratorOperationSnapshot(operation),
    )).toBe(true);
  });

  it("distinguishes refreshed context from the original operation", () => {
    const admin = administratorFixture();

    const before = deriveAdministratorContextSnapshot(
      operation, admin,
    );

    admin.session.binding.credentialFingerprint =
      hash("refreshed-synthetic-evidence");

    const after = deriveAdministratorContextSnapshot(
      operation, admin,
    );

    expect(after.operationFingerprint)
      .toBe(before.operationFingerprint);

    expect(after.contextFingerprint)
      .not.toBe(before.contextFingerprint);
  });

  it("excludes unexpected raw credential material", () => {
    const admin = administratorFixture();

    admin.credential = "synthetic-raw-bearer-material";
    admin.session.credential = "synthetic-session-secret";

    const snapshot = deriveAdministratorContextSnapshot(
      operation, admin,
    );

    expect(snapshot.contextCanonical).toBe(expectedContext);
    expect(snapshot.contextCanonical)
      .not.toContain("synthetic-raw-bearer-material");

    expect(snapshot.contextCanonical)
      .not.toContain("synthetic-session-secret");
  });

  it("preserves fail-closed operation and context validation", () => {
    expect(() => deriveAdministratorOperationSnapshot({
      ...operation,
      permission: "permission.manage",
    })).toThrow();

    const admin = administratorFixture();
    admin.grant.grantVersion = 1;

    expect(() => deriveAdministratorContextSnapshot(
      operation, admin,
    )).toThrow();
  });
});

describe("protected administrator context reconstruction", () => {
  const retained = () => deriveAdministratorContextSnapshot(
    operation,
    administratorFixture(),
  );

  function rehashContext(snapshot, modify) {
    const fields = JSON.parse(snapshot.contextCanonical);
    modify(fields);

    const contextCanonical = JSON.stringify(fields);

    return {
      ...snapshot,
      contextCanonical,
      contextFingerprint: hash(contextCanonical),
    };
  }

  it("reconstructs the exact original operation and evidence", () => {
    const snapshot = retained();
    const restored = restoreAdministratorContextSnapshot(snapshot);

    expect(restored.operation).toStrictEqual(operation);

    expect(restored.administrator)
      .toStrictEqual(administratorFixture());

    expect(deriveAdministratorContextSnapshot(
      restored.operation,
      restored.administrator,
    )).toStrictEqual(snapshot);
  });

  it("preserves a canonical REVOKE operation", () => {
    const revoke = {
      ...operation,
      action: "REVOKE",
      expectedVersion: 0,
    };

    const snapshot = deriveAdministratorContextSnapshot(
      revoke,
      administratorFixture(),
    );

    expect(
      restoreAdministratorContextSnapshot(snapshot).operation,
    ).toStrictEqual(revoke);
  });

  it("preserves original timezone offsets exactly", () => {
    const admin = administratorFixture();

    admin.evaluatedAt = "2026-12-14T17:30:00.000+05:30";
    admin.session.authenticatedAt = admin.evaluatedAt;
    admin.session.verifiedAt = admin.evaluatedAt;
    admin.session.binding.evaluatedAt = admin.evaluatedAt;
    admin.grant.binding.evaluatedAt = admin.evaluatedAt;

    const snapshot = deriveAdministratorContextSnapshot(
      operation,
      admin,
    );

    const restored = restoreAdministratorContextSnapshot(snapshot);

    expect(restored.administrator.evaluatedAt)
      .toBe(admin.evaluatedAt);

    expect(deriveAdministratorContextSnapshot(
      restored.operation,
      restored.administrator,
    )).toStrictEqual(snapshot);
  });

  it("rejects a substituted operation fingerprint", () => {
    expect(() => restoreAdministratorContextSnapshot({
      ...retained(),
      operationFingerprint: "a".repeat(64),
    })).toThrow();
  });

  it("rejects a substituted context fingerprint", () => {
    expect(() => restoreAdministratorContextSnapshot({
      ...retained(),
      contextFingerprint: "b".repeat(64),
    })).toThrow();
  });

  it("rejects rehashed but noncanonical JSON bytes", () => {
    const snapshot = retained();
    const contextCanonical = snapshot.contextCanonical + " ";

    expect(() => restoreAdministratorContextSnapshot({
      ...snapshot,
      contextCanonical,
      contextFingerprint: hash(contextCanonical),
    })).toThrow();
  });

  it("rejects missing and additional context fields", () => {
    const snapshot = retained();

    for (const modify of [
      fields => fields.pop(),
      fields => fields.push("unexpected"),
    ]) {
      expect(() => restoreAdministratorContextSnapshot(
        rehashContext(snapshot, modify),
      )).toThrow();
    }
  });

  it("rejects invalid retained authority versions", () => {
    for (const version of [-1, 1.5, "1", 9007199254740992]) {
      expect(() => restoreAdministratorContextSnapshot(
        rehashContext(retained(), fields => {
          fields[12] = version;
        }),
      )).toThrow();
    }
  });

  it("rejects foreign domains and invalid grant state", () => {
    for (const modify of [
      fields => { fields[0] = "another-context-domain"; },
      fields => { fields[1] = 2; },
      fields => { fields[22] = 1; },
      fields => { fields[7] = "system.administer"; },
    ]) {
      expect(() => restoreAdministratorContextSnapshot(
        rehashContext(retained(), modify),
      )).toThrow();
    }
  });

  it("returns immutable historical evidence without raw credentials", () => {
    const restored = restoreAdministratorContextSnapshot(retained());

    expect(Object.isFrozen(restored)).toBe(true);
    expect(Object.isFrozen(restored.administrator)).toBe(true);
    expect(Object.isFrozen(restored.administrator.session)).toBe(true);
    expect(Object.isFrozen(restored.administrator.session.binding))
      .toBe(true);
    expect(Object.isFrozen(restored.administrator.grant)).toBe(true);
    expect(Object.isFrozen(restored.administrator.grant.binding))
      .toBe(true);

    expect(restored.administrator).not.toHaveProperty("credential");
    expect(restored.administrator.session)
      .not.toHaveProperty("credential");

    expect(restored).not.toHaveProperty("authorized");
    expect(restored).not.toHaveProperty("proof");
  });
});

describe("fresh administrator authority continuity", () => {
  const currentTime = "2026-12-14T12:00:01.000Z";

  const retained = () => deriveAdministratorContextSnapshot(
    operation,
    administratorFixture(),
  );

  function freshFixture() {
    const admin = administratorFixture();

    admin.evaluatedAt = currentTime;
    admin.session.verifiedAt = currentTime;
    admin.session.binding.evaluatedAt = currentTime;
    admin.grant.binding.evaluatedAt = currentTime;

    admin.session.binding.credentialFingerprint =
      hash("new-synthetic-session-credential");

    admin.session.verificationReference =
      "new-synthetic-verification";

    return admin;
  }

  function matches(fresh, now = currentTime, original = retained()) {
    return matchesFreshAdministratorContext(
      original,
      fresh,
      now,
    );
  }

  it("accepts fresh evidence for the original administrator", () => {
    expect(matches(freshFixture())).toBe(true);
  });

  it("accepts legitimate credential and verification-reference rotation", () => {
    const original = retained();
    const fresh = freshFixture();

    const renewed = deriveAdministratorContextSnapshot(
      operation,
      fresh,
    );

    expect(renewed.contextFingerprint)
      .not.toBe(original.contextFingerprint);

    expect(matches(fresh, currentTime, original)).toBe(true);
  });

  it("rejects a different session or provider identity", () => {
    for (const change of [
      { sessionId: "another-session" },
      { providerSubject: "user_another_identity" },
      { provider: "another-provider" },
    ]) {
      const fresh = freshFixture();
      Object.assign(fresh.session, change);

      expect(matches(fresh)).toBe(false);
    }
  });

  it("rejects substituted administrator identity and scope", () => {
    for (const [field, value] of [
      ["identityId", "another-identity"],
      ["memberId", "another-member"],
      ["membershipId", "another-membership"],
      ["tenantId", "another-tenant"],
      ["permission", "system.administer"],
    ]) {
      const fresh = freshFixture();
      fresh[field] = value;

      expect(matches(fresh)).toBe(false);
    }
  });

  it("rejects substituted permission grants or authority versions", () => {
    for (const change of [
      { grantId: "another-grant" },
      { grantVersion: 1 },
      { authorityId: "another-authority" },
      { authorityVersion: 2 },
    ]) {
      const fresh = freshFixture();
      Object.assign(fresh.grant, change);

      expect(matches(fresh)).toBe(false);
    }
  });

  it("rejects session verification authority changes", () => {
    for (const change of [
      { authorityId: "another-session-authority" },
      { authorityVersion: 2 },
    ]) {
      const fresh = freshFixture();
      Object.assign(fresh.session, change);

      expect(matches(fresh)).toBe(false);
    }
  });

  it("rejects changed original authentication or grant effective times", () => {
    const changedAuthentication = freshFixture();

    changedAuthentication.session.authenticatedAt =
      "2026-12-14T11:59:59.000Z";

    expect(matches(changedAuthentication)).toBe(false);

    const changedGrant = freshFixture();

    changedGrant.grant.effectiveAt =
      "2026-12-14T11:59:54.000Z";

    expect(matches(changedGrant)).toBe(false);
  });

  it("accepts equivalent timestamp offsets for stable instants", () => {
    const fresh = freshFixture();

    fresh.session.authenticatedAt =
      "2026-12-14T17:30:00.000+05:30";

    fresh.grant.effectiveAt =
      "2026-12-14T17:29:55.000+05:30";

    expect(matches(fresh)).toBe(true);
  });

  it("rejects expired, future and regressing fresh evidence", () => {
    expect(matches(
      freshFixture(),
      "2026-12-14T12:00:25.000Z",
    )).toBe(false);

    expect(matches(
      freshFixture(),
      "2026-12-14T12:00:00.000Z",
    )).toBe(false);

    const older = administratorFixture();
    const oldTime = "2026-12-14T11:59:59.000Z";

    older.evaluatedAt = oldTime;
    older.session.authenticatedAt = oldTime;
    older.session.verifiedAt = oldTime;
    older.session.binding.evaluatedAt = oldTime;
    older.grant.binding.evaluatedAt = oldTime;

    expect(matches(older)).toBe(false);
  });

  it("fails closed for corrupted retained or unavailable fresh context", () => {
    expect(matches(
      freshFixture(),
      currentTime,
      {
        ...retained(),
        contextFingerprint: "a".repeat(64),
      },
    )).toBe(false);

    expect(matches(null)).toBe(false);
    expect(matches(freshFixture(), "invalid-time")).toBe(false);
  });
});