import assert from "node:assert/strict";
import { test } from "vitest";
import {
  validateTenantPermissionEvidence,
  unavailableTenantPermissionAuthority,
} from "../../lib/foundation/tenant-permission-evidence.ts";

const query = {
  tenantId: "tenant-a",
  memberId: "member-a",
  membershipId: "membership-a",
  permission: "catalog.operate",
  evaluatedAt: "2026-12-05T20:00:00.000Z",
};

function grant(binding = query, overrides = {}) {
  return {
    status: "GRANTED",
    authorityId: "permission-authority",
    authorityVersion: 1,
    grantId: "permission-grant",
    grantVersion: 1,
    effectiveAt: "2026-12-05T19:59:00.000Z",
    freshUntil: "2026-12-05T20:01:00.000Z",
    binding: { ...binding },
    ...overrides,
  };
}

const provider = decision => ({
  async evaluate() { return decision; },
});

for (const permission of [
  "catalog.operate",
  "custom-shop.operate",
  "permission.manage",
]) {
  test(`valid exact permission evidence: ${permission}`, async () => {
    const input = { ...query, permission };
    const result = await validateTenantPermissionEvidence(
      input, provider(grant(input)),
    );

    assert.equal(result.status, "EVIDENCE_VALID");
    assert.equal(result.evidence.binding.permission, permission);
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.evidence));
    assert.ok(Object.isFrozen(result.evidence.binding));
  });
}

for (const [field, value] of [
  ["tenantId", "tenant-b"],
  ["memberId", "member-b"],
  ["membershipId", "membership-b"],
  ["permission", "custom-shop.operate"],
  ["evaluatedAt", "2026-12-05T20:00:01.000Z"],
]) {
  test(`reject mismatched ${field}`, async () => {
    const result = await validateTenantPermissionEvidence(
      query,
      provider(grant({ ...query, [field]: value })),
    );
    assert.equal(result.status, "INVALID");
  });
}

for (const [field, value] of [
  ["authorityId", ""],
  ["grantId", ""],
  ["authorityVersion", -1],
  ["grantVersion", 1.5],
  ["effectiveAt", "2026-12-05T20:00:01.000Z"],
  ["freshUntil", query.evaluatedAt],
  ["freshUntil", "2026-12-05T19:59:59.000Z"],
  ["effectiveAt", "2026-02-30T00:00:00.000Z"],
]) {
  test(`reject invalid evidence ${field}: ${value}`, async () => {
    const result = await validateTenantPermissionEvidence(
      query, provider(grant(query, { [field]: value })),
    );
    assert.equal(result.status, "INVALID");
  });
}

for (const permission of [
  "*",
  "OWNER_OPERATOR",
  "MEMBER",
  "unknown.permission",
]) {
  test(`reject non-permission ${permission}`, async () => {
    let calls = 0;

    const result = await validateTenantPermissionEvidence(
      { ...query, permission },
      { async evaluate() { calls++; return grant(); } },
    );

    assert.equal(result.status, "INVALID");
    assert.equal(calls, 0);
  });
}

test("missing authority is unavailable", async () => {
  assert.equal(
    (await validateTenantPermissionEvidence(query)).status,
    "UNAVAILABLE",
  );
});

test("default authority cannot grant permission", async () => {
  assert.equal(
    (await validateTenantPermissionEvidence(
      query, unavailableTenantPermissionAuthority,
    )).status,
    "UNAVAILABLE",
  );
});

test("explicit denial remains denial", async () => {
  assert.equal(
    (await validateTenantPermissionEvidence(
      query, provider({ status: "DENIED" }),
    )).status,
    "DENIED",
  );
});

test("provider failure is unavailable", async () => {
  assert.equal(
    (await validateTenantPermissionEvidence(query, {
      async evaluate() { throw new Error("unavailable"); },
    })).status,
    "UNAVAILABLE",
  );
});

test("malformed decision cannot grant permission", async () => {
  assert.equal(
    (await validateTenantPermissionEvidence(
      query, provider({ status: "GRANTED" }),
    )).status,
    "INVALID",
  );
});

test("invalid evaluation timestamp prevents authority call", async () => {
  let calls = 0;

  const result = await validateTenantPermissionEvidence(
    { ...query, evaluatedAt: "yesterday" },
    { async evaluate() { calls++; return grant(); } },
  );

  assert.equal(result.status, "INVALID");
  assert.equal(calls, 0);
});

test("caller mutation cannot change evaluated permission", async () => {
  const input = { ...query };

  const result = await validateTenantPermissionEvidence(input, {
    async evaluate(snapshot) {
      input.permission = "permission.manage";
      assert.ok(Object.isFrozen(snapshot));
      return grant(snapshot);
    },
  });

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.equal(result.evidence.binding.permission, "catalog.operate");
});

test("retained evidence is independent of provider mutation", async () => {
  const decision = grant();

  const result = await validateTenantPermissionEvidence(
    query, provider(decision),
  );

  decision.binding.tenantId = "tenant-b";
  decision.grantId = "changed";

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.equal(result.evidence.binding.tenantId, "tenant-a");
  assert.equal(result.evidence.grantId, "permission-grant");
});

test("unknown provider fields do not enter retained evidence", async () => {
  const result = await validateTenantPermissionEvidence(
    query,
    provider(grant(query, { globalAdministrator: true })),
  );

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.equal(
    Object.hasOwn(result.evidence, "globalAdministrator"),
    false,
  );
});

test("permission evidence is not an authorization subject", async () => {
  const result = await validateTenantPermissionEvidence(
    query, provider(grant()),
  );

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.equal(Object.hasOwn(result, "allowed"), false);
  assert.equal(Object.hasOwn(result, "authorization"), false);
  assert.equal(Object.hasOwn(result.evidence, "permissions"), false);
});