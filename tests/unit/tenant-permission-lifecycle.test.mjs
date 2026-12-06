import assert from "node:assert/strict";
import { test } from "vitest";

import {
  validatePermissionGrantScope,
  nextPermissionGrantTransition,
  validatePermissionGrantRecord,
} from "../../lib/foundation/tenant-permission-lifecycle.ts";

const scope = {
  tenantId: "tenant-a",
  memberId: "member-a",
  membershipId: "membership-a",
  permission: "catalog.operate",
};

const active = {
  id: "grant-a",
  scope,
  state: "ACTIVE",
  version: 0,
  issuedAt: "2026-12-05T20:00:00.000Z",
  issuanceReference: "issuance-a",
};

const revoked = {
  ...active,
  state: "REVOKED",
  version: 1,
  revokedAt: "2026-12-05T20:01:00.000Z",
  revocationReference: "revocation-a",
};

for (const [current, action, expected] of [
  [null, "ISSUE", { state: "ACTIVE", version: 0 }],
  [null, "REVOKE", null],
  [{ state: "ACTIVE", version: 0 }, "ISSUE", null],
  [{ state: "ACTIVE", version: 0 }, "REVOKE", { state: "REVOKED", version: 1 }],
  [{ state: "REVOKED", version: 1 }, "ISSUE", null],
  [{ state: "REVOKED", version: 1 }, "REVOKE", null],
  [{ state: "ACTIVE", version: 1 }, "REVOKE", null],
  [{ state: "UNKNOWN", version: 0 }, "REVOKE", null],
  [null, "REACTIVATE", null],
]) {
  test(`lifecycle ${JSON.stringify(current)} ${action}`, () => {
    assert.deepEqual(
      nextPermissionGrantTransition(current, action),
      expected,
    );
  });
}

for (const permission of [
  "catalog.operate",
  "custom-shop.operate",
  "permission.manage",
]) {
  test(`exact permission scope ${permission}`, () => {
    const result = validatePermissionGrantScope({
      ...scope,
      permission,
    });

    assert.deepEqual(result, { ...scope, permission });
    assert.ok(Object.isFrozen(result));
  });
}

for (const [field, value] of [
  ["tenantId", ""],
  ["tenantId", " tenant-a"],
  ["memberId", ""],
  ["memberId", "member-a "],
  ["membershipId", ""],
  ["membershipId", " membership-a"],
  ["membershipId", "x".repeat(256)],
  ["permission", "*"],
  ["permission", "OWNER_OPERATOR"],
  ["permission", "CATALOG.OPERATE"],
]) {
  test(`invalid scope ${field}: ${value}`, () => {
    assert.equal(
      validatePermissionGrantScope({ ...scope, [field]: value }),
      null,
    );
  });
}

test("active grant structural acceptance", () => {
  const result = validatePermissionGrantRecord(active);
  assert.deepEqual(result, active);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.scope));
});

test("revoked grant historical acceptance", () => {
  assert.deepEqual(validatePermissionGrantRecord(revoked), revoked);
});

for (const [field, value] of [
  ["id", ""],
  ["id", " grant-a"],
  ["issuanceReference", ""],
  ["issuedAt", "invalid"],
  ["issuedAt", "2026-02-30T20:00:00Z"],
  ["state", "UNKNOWN"],
  ["version", 1],
  ["version", -1],
  ["version", 0.5],
  ["revokedAt", revoked.revokedAt],
  ["revocationReference", "revocation-a"],
]) {
  test(`invalid active grant ${field}: ${value}`, () => {
    assert.equal(
      validatePermissionGrantRecord({ ...active, [field]: value }),
      null,
    );
  });
}

for (const [field, value] of [
  ["version", 0],
  ["revokedAt", undefined],
  ["revokedAt", "2026-12-05T19:59:59Z"],
  ["revokedAt", "invalid"],
  ["revocationReference", undefined],
  ["revocationReference", ""],
]) {
  test(`invalid revoked grant ${field}: ${value}`, () => {
    assert.equal(
      validatePermissionGrantRecord({ ...revoked, [field]: value }),
      null,
    );
  });
}

test("equivalent offset timestamps preserve chronology", () => {
  assert.ok(validatePermissionGrantRecord({
    ...revoked,
    revokedAt: "2026-12-05T15:00:00-05:00",
  }));
});

test("invalid nested scope rejects entire grant", () => {
  assert.equal(validatePermissionGrantRecord({
    ...active,
    scope: { ...scope, permission: "*" },
  }), null);
});

test("record snapshot excludes fabricated authority fields", () => {
  const input = {
    ...active,
    scope: { ...scope, role: "OWNER_OPERATOR" },
    allowed: true,
    authorization: { permissions: ["*"] },
  };

  const result = validatePermissionGrantRecord(input);

  input.scope.tenantId = "tenant-b";

  assert.deepEqual(result, active);
  assert.equal(Object.hasOwn(result, "allowed"), false);
  assert.equal(Object.hasOwn(result, "authorization"), false);
  assert.equal(Object.hasOwn(result.scope, "role"), false);
});

test("malformed records fail closed", () => {
  assert.equal(validatePermissionGrantRecord(null), null);
  assert.equal(validatePermissionGrantScope(null), null);
});
