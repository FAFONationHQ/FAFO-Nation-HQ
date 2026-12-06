import assert from "node:assert/strict";
import { test, vi } from "vitest";

import {
  PrismaTenantPermissionAuthority,
} from "../../lib/foundation/prisma-tenant-permission-authority.ts";

import {
  validateTenantPermissionEvidence,
} from "../../lib/foundation/tenant-permission-evidence.ts";

const policy = {
  authorityId: "durable-permission-reader",
  authorityVersion: 1,
  maximumEvidenceAgeMs: 30000,
};

function query() {
  return {
    tenantId: "tenant-a",
    memberId: "member-a",
    membershipId: "membership-a",
    permission: "catalog.operate",
    evaluatedAt: new Date().toISOString(),
  };
}

function record() {
  const issuedAt = new Date(Date.now() - 1000);

  return {
    id: "grant-a",
    tenantId: "tenant-a",
    memberId: "member-a",
    membershipId: "membership-a",
    permission: "catalog.operate",
    state: "ACTIVE",
    version: 0,
    issuedAt,
    issuanceReference: "issue-ref",
    revokedAt: null,
    revocationReference: null,
    memberStatus: "ACTIVE",
    tenantStatus: "ACTIVE",
    membershipStatus: "ACTIVE",
    memberSuspendedAt: null,
    tenantSuspendedAt: null,
    membershipSuspendedAt: null,
    memberSuspensionReason: null,
    tenantSuspensionReason: null,
    membershipSuspensionReason: null,
    eventVersion: 0,
    eventAction: "ISSUE",
    eventRecordedAt: issuedAt,
    eventEvidenceReference: "issue-ref",
    eventAuthorityReference: "issuer-authority",
    eventOperationId: "operation-a",
    eventSubjectId: "issuer-a",
    eventTransactionMarker: "12345",
    eventCount: 1,
  };
}

function authority(rows, selectedPolicy = policy) {
  return new PrismaTenantPermissionAuthority({
    async $queryRaw() {
      return rows;
    },
  }, selectedPolicy);
}

test("durable evidence satisfies existing evidence contract", async () => {
  const input = query();

  const result = await validateTenantPermissionEvidence(
    input,
    authority([record()]),
  );

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.equal(result.evidence.grantId, "grant-a");
  assert.equal(result.evidence.grantVersion, 0);
  assert.deepEqual(result.evidence.binding, input);
  assert.ok(Object.isFrozen(result.evidence));
});

test("missing active grant denies permission", async () => {
  assert.equal(
    (await authority([]).evaluate(query())).status,
    "DENIED",
  );
});

test("competing active grants fail closed", async () => {
  assert.equal(
    (await authority([record(), record()]).evaluate(query())).status,
    "UNAVAILABLE",
  );
});

for (const [field, value] of [
  ["tenantId", "tenant-b"],
  ["memberId", "member-b"],
  ["membershipId", "membership-b"],
  ["permission", "permission.manage"],
  ["version", 1],
  ["state", "UNKNOWN"],
  ["revocationReference", "contradictory-ref"],
  ["eventCount", 0],
  ["eventCount", 2],
  ["eventVersion", 1],
  ["eventAction", "REVOKE"],
  ["eventRecordedAt", null],
  ["eventEvidenceReference", "wrong-ref"],
  ["eventAuthorityReference", ""],
  ["eventOperationId", ""],
  ["eventSubjectId", ""],
  ["eventTransactionMarker", "forged"],
]) {
  test(`inconsistent durable record: ${field} ${value}`, async () => {
    assert.equal(
      (await authority([{
        ...record(),
        [field]: value,
      }]).evaluate(query())).status,
      "UNAVAILABLE",
    );
  });
}

for (const [field, value] of [
  ["memberStatus", "SUSPENDED"],
  ["tenantStatus", "SUSPENDED"],
  ["membershipStatus", "SUSPENDED"],
  ["memberStatus", "UNKNOWN"],
  ["memberSuspendedAt", new Date()],
  ["tenantSuspendedAt", new Date()],
  ["membershipSuspendedAt", new Date()],
  ["memberSuspensionReason", "contradiction"],
  ["tenantSuspensionReason", "contradiction"],
  ["membershipSuspensionReason", "contradiction"],
]) {
  test(`inactive or inconsistent prerequisite: ${field}`, async () => {
    assert.equal(
      (await authority([{
        ...record(),
        [field]: value,
      }]).evaluate(query())).status,
      "DENIED",
    );
  });
}

test("revoked grant cannot confer permission", async () => {
  assert.equal(
    (await authority([{
      ...record(),
      state: "REVOKED",
      version: 1,
      revokedAt: new Date(),
      revocationReference: "revoke-ref",
    }]).evaluate(query())).status,
    "DENIED",
  );
});

test("future issuance cannot confer permission", async () => {
  const issuedAt = new Date(Date.now() + 60000);

  assert.equal(
    (await authority([{
      ...record(),
      issuedAt,
      eventRecordedAt: issuedAt,
    }]).evaluate(query())).status,
    "DENIED",
  );
});

for (const [field, value] of [
  ["tenantId", " tenant-a"],
  ["permission", "*"],
  ["evaluatedAt", "invalid"],
  ["evaluatedAt", "2099-01-01T00:00:00Z"],
  ["evaluatedAt", "2020-01-01T00:00:00Z"],
]) {
  test(`invalid or stale query: ${field} ${value}`, async () => {
    assert.equal(
      (await authority([record()]).evaluate({
        ...query(),
        [field]: value,
      })).status,
      "DENIED",
    );
  });
}

test("missing freshness policy fails closed", async () => {
  const reader = new PrismaTenantPermissionAuthority({
    async $queryRaw() {
      throw new Error("must not read");
    },
  });

  assert.equal(
    (await reader.evaluate(query())).status,
    "UNAVAILABLE",
  );
});

for (const [field, value] of [
  ["authorityId", ""],
  ["authorityVersion", -1],
  ["maximumEvidenceAgeMs", 0],
  ["maximumEvidenceAgeMs", Infinity],
]) {
  test(`invalid reader policy: ${field} ${value}`, async () => {
    assert.equal(
      (await authority([record()], {
        ...policy,
        [field]: value,
      }).evaluate(query())).status,
      "UNAVAILABLE",
    );
  });
}

test("database failure fails closed", async () => {
  const reader = new PrismaTenantPermissionAuthority({
    async $queryRaw() {
      throw new Error("database unavailable");
    },
  }, policy);

  assert.equal(
    (await reader.evaluate(query())).status,
    "UNAVAILABLE",
  );
});

test("query and policy snapshots resist caller mutation", async () => {
  const input = query();
  const mutablePolicy = { ...policy };
  const original = { ...input };

  const reader = new PrismaTenantPermissionAuthority({
    async $queryRaw() {
      input.permission = "permission.manage";
      mutablePolicy.authorityId = "substituted";
      return [record()];
    },
  }, mutablePolicy);

  const result = await reader.evaluate(input);

  assert.equal(result.status, "GRANTED");
  assert.deepEqual(result.binding, original);
  assert.equal(result.authorityId, policy.authorityId);
});

test("expiry during database read denies permission", async () => {
  vi.useFakeTimers();

  try {
    const input = query();
    const row = record();

    const reader = new PrismaTenantPermissionAuthority({
      async $queryRaw() {
        vi.setSystemTime(Date.now() + 30000);
        return [row];
      },
    }, policy);

    assert.equal(
      (await reader.evaluate(input)).status,
      "DENIED",
    );
  } finally {
    vi.useRealTimers();
  }
});

test("query binds exact tenant member membership and permission", async () => {
  const input = query();

  const reader = new PrismaTenantPermissionAuthority({
    async $queryRaw(strings, ...values) {
      assert.deepEqual(values, [
        input.tenantId,
        input.memberId,
        input.membershipId,
        input.permission,
      ]);

      const sql = strings.join("?");

      assert.ok(sql.includes("JOIN \"TenantMembership\""));
      assert.ok(sql.includes("JOIN \"User\""));
      assert.ok(sql.includes("JOIN \"Tenant\""));
      assert.ok(sql.includes("LEFT JOIN \"TenantPermissionGrantEvent\""));

      return [record()];
    },
  }, policy);

  assert.equal(
    (await reader.evaluate(input)).status,
    "GRANTED",
  );
});
