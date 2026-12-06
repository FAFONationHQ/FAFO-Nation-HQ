import assert from "node:assert/strict";
import { test } from "vitest";

import {
  applyPermissionTransaction,
} from "../../lib/foundation/tenant-permission-transaction.ts";

const operation = {
  tenantId: "tenant-a",
  memberId: "member-a",
  membershipId: "membership-a",
  permission: "catalog.operate",
  grantId: "grant-a",
  operationId: "operation-a",
  action: "ISSUE",
  expectedVersion: null,
};

const provenance = {
  subjectId: "synthetic-issuer",
  evidenceReference: "evidence-a",
  authorityReference: "authority-a",
  recordedAt: "2026-12-05T20:01:00.000Z",
};

function currentGrant() {
  return {
    tenantId: "tenant-a",
    id: "grant-a",
    memberId: "member-a",
    membershipId: "membership-a",
    permission: "catalog.operate",
    state: "ACTIVE",
    version: 0,
    issuedAt: new Date("2026-12-05T20:00:00.000Z"),
    issuanceReference: "issue-ref",
    revokedAt: null,
    revocationReference: null,
  };
}

function currentHistory() {
  return [{
    version: 0,
    action: "ISSUE",
    operationId: "original-issue",
    recordedAt: new Date("2026-12-05T20:00:00.000Z"),
    evidenceReference: "issue-ref",
    authorityReference: "authority-a",
    transactionMarker: "12345",
  }];
}

function harness(options = {}) {
  const writes = [];

  const tx = {
    tenantPermissionGrant: {
      async findUnique() {
        return options.current ?? null;
      },
      async findFirst() {
        return options.competing ?? null;
      },
    },
    tenantPermissionGrantEvent: {
      async findUnique() {
        return options.previousEvent ?? null;
      },
      async findMany() {
        return options.history ?? currentHistory();
      },
    },
    async $executeRaw(strings, ...values) {
      const sql = strings.join("?");

      writes.push({ sql, values });

      if (options.failAt === writes.length) {
        throw new Error("synthetic database failure");
      }

      if (options.zeroAt === writes.length) return 0;

      return 1;
    },
  };

  return { tx, writes };
}

function revoke(overrides = {}) {
  return {
    ...operation,
    action: "REVOKE",
    expectedVersion: 0,
    ...overrides,
  };
}

test("issuance writes grant and audit before deferred validation", async () => {
  const { tx, writes } = harness();

  const result = await applyPermissionTransaction(
    tx,
    operation,
    provenance,
  );

  assert.equal(result.status, "APPLIED_UNCOMMITTED");
  assert.equal(result.version, 0);
  assert.ok(Object.isFrozen(result));
  assert.equal(writes.length, 3);
  assert.match(writes[0].sql, /INSERT INTO "TenantPermissionGrant"/);
  assert.match(writes[1].sql, /INSERT INTO "TenantPermissionGrantEvent"/);
  assert.match(writes[2].sql, /SET CONSTRAINTS ALL IMMEDIATE/);

  for (const write of writes.slice(0, 2)) {
    assert.ok(write.sql.includes("AT TIME ZONE 'UTC'"));
    assert.ok(write.values.some(
      value => value instanceof Date
        && value.toISOString() === provenance.recordedAt,
    ));
  }
});

test("revocation uses exact scope and version comparison", async () => {
  const { tx, writes } = harness({
    current: currentGrant(),
  });

  const result = await applyPermissionTransaction(
    tx,
    revoke(),
    provenance,
  );

  assert.equal(result.status, "APPLIED_UNCOMMITTED");
  assert.equal(result.version, 1);
  assert.equal(writes.length, 3);
  assert.match(writes[0].sql, /UPDATE "TenantPermissionGrant"/);
  assert.ok(writes[0].sql.includes('"version"=0'));
  assert.ok(writes[0].sql.includes('"state"=\'ACTIVE\''));
  assert.ok(writes[0].sql.includes("AT TIME ZONE 'UTC'"));
  assert.ok(writes[1].sql.includes("AT TIME ZONE 'UTC'"));
});

for (const [field, value, code] of [
  ["tenantId", " tenant-a", "INVALID_SCOPE"],
  ["permission", "*", "INVALID_SCOPE"],
  ["grantId", "", "INVALID_PROVENANCE"],
  ["operationId", "", "INVALID_PROVENANCE"],
  ["action", "REACTIVATE", "INVALID_TRANSITION"],
  ["expectedVersion", 0, "INVALID_TRANSITION"],
  ["permission", null, "INVALID_SCOPE"],
  ["permission", 123, "INVALID_SCOPE"],
]) {
  test(`invalid operation ${field}: ${value}`, async () => {
    const { tx, writes } = harness();

    await assert.rejects(
      applyPermissionTransaction(
        tx,
        { ...operation, [field]: value },
        provenance,
      ),
      { code },
    );

    assert.equal(writes.length, 0);
  });
}

for (const [field, value] of [
  ["subjectId", ""],
  ["evidenceReference", ""],
  ["authorityReference", ""],
  ["recordedAt", "invalid"],
]) {
  test(`invalid provenance ${field}`, async () => {
    const { tx, writes } = harness();

    await assert.rejects(
      applyPermissionTransaction(
        tx,
        operation,
        { ...provenance, [field]: value },
      ),
      { code: "INVALID_PROVENANCE" },
    );

    assert.equal(writes.length, 0);
  });
}

for (const [label, options, request, code] of [
  [
    "reused operation identity",
    { previousEvent: {} },
    operation,
    "OPERATION_ALREADY_RECORDED",
  ],
  [
    "existing grant identity",
    { current: currentGrant() },
    operation,
    "GRANT_ALREADY_EXISTS",
  ],
  [
    "competing active grant",
    { competing: {} },
    operation,
    "ACTIVE_SCOPE_EXISTS",
  ],
  [
    "missing revocation target",
    {},
    revoke(),
    "GRANT_NOT_FOUND",
  ],
  [
    "cross-member revocation",
    { current: { ...currentGrant(), memberId: "other" } },
    revoke(),
    "SCOPE_MISMATCH",
  ],
  [
    "cross-tenant revocation",
    { current: { ...currentGrant(), tenantId: "other" } },
    revoke(),
    "SCOPE_MISMATCH",
  ],
  [
    "incorrect permission",
    { current: { ...currentGrant(), permission: "audit.view" } },
    revoke(),
    "SCOPE_MISMATCH",
  ],
  [
    "incorrect membership",
    { current: { ...currentGrant(), membershipId: "other" } },
    revoke(),
    "SCOPE_MISMATCH",
  ],
  [
    "terminal grant",
    {
      current: {
        ...currentGrant(),
        state: "REVOKED",
        version: 1,
        revokedAt: new Date(provenance.recordedAt),
        revocationReference: "revoke-ref",
      },
    },
    revoke(),
    "INVALID_CURRENT_GRANT",
  ],
  [
    "unknown persisted state",
    { current: { ...currentGrant(), state: "UNKNOWN" } },
    revoke(),
    "INVALID_CURRENT_GRANT",
  ],
  [
    "incorrect persisted version",
    { current: { ...currentGrant(), version: 2 } },
    revoke(),
    "INVALID_CURRENT_GRANT",
  ],
  [
    "missing history",
    { current: currentGrant(), history: [] },
    revoke(),
    "INVALID_CURRENT_HISTORY",
  ],
  [
    "inconsistent history",
    {
      current: currentGrant(),
      history: [{
        ...currentHistory()[0],
        evidenceReference: "wrong-ref",
      }],
    },
    revoke(),
    "INVALID_CURRENT_HISTORY",
  ],
]) {
  test(label, async () => {
    const { tx, writes } = harness(options);

    await assert.rejects(
      applyPermissionTransaction(tx, request, provenance),
      { code },
    );

    assert.equal(writes.length, 0);
  });
}

test("backdated revocation is rejected before writes", async () => {
  const { tx, writes } = harness({
    current: currentGrant(),
  });

  await assert.rejects(
    applyPermissionTransaction(tx, revoke(), {
      ...provenance,
      recordedAt: "2026-12-05T19:59:00.000Z",
    }),
    { code: "BACKDATED_REVOCATION" },
  );

  assert.equal(writes.length, 0);
});

test("stale compare-and-set prevents audit insertion", async () => {
  const { tx, writes } = harness({
    current: currentGrant(),
    zeroAt: 1,
  });

  await assert.rejects(
    applyPermissionTransaction(tx, revoke(), provenance),
    { code: "STALE_GRANT" },
  );

  assert.equal(writes.length, 1);
});

test("missing grant write prevents audit insertion", async () => {
  const { tx, writes } = harness({ zeroAt: 1 });

  await assert.rejects(
    applyPermissionTransaction(tx, operation, provenance),
    { code: "GRANT_WRITE_FAILED" },
  );

  assert.equal(writes.length, 1);
});

test("missing audit write prevents success receipt", async () => {
  const { tx } = harness({ zeroAt: 2 });

  await assert.rejects(
    applyPermissionTransaction(tx, operation, provenance),
    { code: "AUDIT_WRITE_FAILED" },
  );
});

for (const failAt of [1, 2, 3]) {
  test(`database failure at write boundary ${failAt}`, async () => {
    const { tx, writes } = harness({ failAt });

    await assert.rejects(
      applyPermissionTransaction(tx, operation, provenance),
      /synthetic database failure/,
    );

    assert.equal(writes.length, failAt);
  });
}

test("caller mutation cannot alter captured operation or provenance", async () => {
  const input = { ...operation };
  const evidence = { ...provenance };

  const { tx, writes } = harness();

  tx.tenantPermissionGrantEvent.findUnique = async () => {
    input.permission = "permission.manage";
    input.grantId = "substituted";
    evidence.subjectId = "substituted";

    return null;
  };

  const result = await applyPermissionTransaction(
    tx,
    input,
    evidence,
  );

  assert.equal(result.grantId, operation.grantId);
  assert.ok(writes[0].values.includes(operation.permission));
  assert.ok(writes[1].values.includes(provenance.subjectId));
  assert.ok(!writes[1].values.includes("substituted"));
});
