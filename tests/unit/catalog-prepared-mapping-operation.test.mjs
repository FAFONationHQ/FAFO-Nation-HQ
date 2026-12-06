import assert from "node:assert/strict";
import { test } from "vitest";
import {
  prepareMappingOperation as prepare,
  evaluatePreparedMappingOperation as evaluate,
} from "../../lib/catalog/prepared-mapping-operation.ts";
import {
  deriveMappingOperationFingerprint as derive,
} from "../../lib/catalog/mapping-operation-fingerprint.ts";

const time = "2026-12-05T12:00:00.000Z";

function fixture() {
  return {
    tenantId: "fixture-tenant",
    kind: "EDITOR_PRODUCT_BINDING",
    scope: { product: { id: "product-a", version: 1 } },
    mappingId: "mapping-a",
    operationId: "operation-a",
    subjectId: "subject-a",
    action: "ESTABLISH",
    expectedVersion: null,
    replacementId: null,
    mappingPayload: {
      config: { id: "config-a", version: 1 },
    },
    dependencyProvenance: [
      { id: "dependency-a", version: 1 },
    ],
  };
}

function approved(binding) {
  return {
    status: "APPROVED",
    authorityId: "synthetic-authority",
    authorityVersion: 1,
    approvalId: "synthetic-approval",
    approvalVersion: 1,
    approvedAt: "2026-12-05T11:00:00.000Z",
    freshUntil: "2026-12-05T13:00:00.000Z",
    binding: { ...binding },
  };
}

test("prepared operation preserves calculated identity", () => {
  const input = fixture();
  const result = prepare(input);

  assert.equal(result.scopeKey, derive(input).scopeKey);
  assert.equal(
    result.requestFingerprint,
    derive(input).requestFingerprint,
  );
  assert.notEqual(result.operation, input);
});

test("all nested operation contents are frozen", () => {
  const result = prepare(fixture());
  const op = result.operation;

  for (const value of [
    result,
    op,
    op.scope,
    op.scope.product,
    op.mappingPayload,
    op.mappingPayload.config,
    op.dependencyProvenance,
    op.dependencyProvenance[0],
  ]) {
    assert.equal(Object.isFrozen(value), true);
  }

  assert.throws(() => {
    op.mappingPayload.config.version = 2;
  });

  assert.throws(() => {
    op.dependencyProvenance.push({ id: "unexpected" });
  });
});

test("caller contents remain independent and mutable", () => {
  const input = fixture();
  const result = prepare(input);

  input.scope.product.version = 2;
  input.mappingPayload.config.version = 3;
  input.dependencyProvenance[0].version = 4;

  assert.equal(result.operation.scope.product.version, 1);
  assert.equal(result.operation.mappingPayload.config.version, 1);
  assert.equal(result.operation.dependencyProvenance[0].version, 1);
});

test("unrecognized caller fields cannot enter prepared operation", () => {
  const result = prepare({
    ...fixture(),
    approved: true,
    requestFingerprint: "f".repeat(64),
    scopeKey: "caller-key",
  });

  assert.equal("approved" in result.operation, false);
  assert.equal("requestFingerprint" in result.operation, false);
  assert.equal("scopeKey" in result.operation, false);
});

for (const kind of [
  "EDITOR_PRODUCT_BINDING",
  "STATIC_PRESENTATION",
]) {
  test(`${kind}: mutation during approval cannot alter prepared operation`, async () => {
    const input = { ...fixture(), kind };
    const original = derive(input);

    const result = await evaluate(input, time, {
      async evaluate(query) {
        input.scope.product.version = 9;
        input.mappingPayload.config.version = 9;
        input.dependencyProvenance[0].version = 9;

        await Promise.resolve();

        return approved(query);
      },
    });

    assert.equal(result.evidence.status, "EVIDENCE_VALID");
    assert.equal(
      result.prepared.requestFingerprint,
      original.requestFingerprint,
    );
    assert.equal(
      derive(result.prepared.operation).requestFingerprint,
      original.requestFingerprint,
    );
    assert.equal(
      result.prepared.operation.mappingPayload.config.version,
      1,
    );
  });
}

test("missing provider remains unavailable", async () => {
  const result = await evaluate(fixture(), time);
  assert.equal(result.evidence.status, "UNAVAILABLE");
});

test("denied evidence remains denied", async () => {
  const result = await evaluate(fixture(), time, {
    async evaluate() {
      return { status: "DENIED" };
    },
  });

  assert.equal(result.evidence.status, "DENIED");
});

test("invalid timestamp never reaches authority", async () => {
  let calls = 0;

  const result = await evaluate(fixture(), "invalid", {
    async evaluate(query) {
      calls++;
      return approved(query);
    },
  });

  assert.equal(result, undefined);
  assert.equal(calls, 0);
});

for (const action of ["INVALIDATE", "WITHDRAW"]) {
  test(`${action}: immutable preparation does not grant permission`, async () => {
    const result = await evaluate({
      ...fixture(),
      action,
      expectedVersion: 0,
      mappingPayload: null,
      dependencyProvenance: null,
    }, time);

    assert.equal(result.evidence.status, "NOT_APPLICABLE");
    assert.equal("authorized" in result, false);
    assert.equal(Object.isFrozen(result.prepared.operation), true);
  });
}

test("invalid nested contents are rejected before approval", async () => {
  let calls = 0;

  const result = await evaluate({
    ...fixture(),
    mappingPayload: { value: undefined },
  }, time, {
    async evaluate(query) {
      calls++;
      return approved(query);
    },
  });

  assert.equal(result, undefined);
  assert.equal(calls, 0);
});