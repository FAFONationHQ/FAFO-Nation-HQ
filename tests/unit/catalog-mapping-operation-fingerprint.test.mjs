import assert from "node:assert/strict";
import { test } from "vitest";
import {
  deriveMappingOperationFingerprint as derive,
} from "../../lib/catalog/mapping-operation-fingerprint.ts";

const input = {
  tenantId: "fixture-tenant",
  kind: "EDITOR_PRODUCT_BINDING",
  scope: { product: "product-a", version: 1 },
  mappingId: "mapping-a",
  operationId: "operation-a",
  subjectId: "subject-a",
  action: "ESTABLISH",
  expectedVersion: null,
  replacementId: null,
  mappingPayload: { config: "config-a", version: 1 },
  dependencyProvenance: [
    { id: "dependency-a", version: 1 },
  ],
};

test("deterministic versioned operation fingerprint", () => {
  const result = derive(input);

  assert.deepEqual(result, derive(input));
  assert.match(result.scopeKey, /^v1:[a-f0-9]{64}$/);
  assert.match(result.requestFingerprint, /^[a-f0-9]{64}$/);
  assert.equal(Object.isFrozen(result), true);
  assert.notEqual(
    result.scopeKey.slice(3),
    result.requestFingerprint,
  );
});

test("equivalent property ordering preserves fingerprint", () => {
  assert.deepEqual(
    derive(input),
    derive({
      ...input,
      scope: { version: 1, product: "product-a" },
      mappingPayload: { version: 1, config: "config-a" },
    }),
  );
});

for (const [field, value] of [
  ["tenantId", "other-tenant"],
  ["kind", "STATIC_PRESENTATION"],
  ["scope", { product: "product-b", version: 1 }],
  ["mappingId", "mapping-b"],
  ["operationId", "operation-b"],
  ["subjectId", "subject-b"],
  ["mappingPayload", { config: "config-b", version: 1 }],
  ["dependencyProvenance", [{ id: "dependency-a", version: 2 }]],
]) {
  test(`changed ${field} changes fingerprint`, () => {
    assert.notEqual(
      derive(input).requestFingerprint,
      derive({ ...input, [field]: value }).requestFingerprint,
    );
  });
}

for (const action of [
  "INVALIDATE", "REACTIVATE", "SUPERSEDE", "WITHDRAW",
]) {
  test(`${action} has distinct operation identity`, () => {
    const result = derive({
      ...input,
      action,
      expectedVersion: 0,
      replacementId: action === "SUPERSEDE"
        ? "replacement-a"
        : null,
    });

    assert.notEqual(
      result.requestFingerprint,
      derive(input).requestFingerprint,
    );
  });
}

test("expected version changes fingerprint", () => {
  const operation = {
    ...input,
    action: "REACTIVATE",
    expectedVersion: 1,
  };

  assert.notEqual(
    derive(operation).requestFingerprint,
    derive({
      ...operation,
      expectedVersion: 2,
    }).requestFingerprint,
  );
});

test("replacement identity changes fingerprint", () => {
  const operation = {
    ...input,
    action: "SUPERSEDE",
    expectedVersion: 1,
    replacementId: "replacement-a",
  };

  assert.notEqual(
    derive(operation).requestFingerprint,
    derive({
      ...operation,
      replacementId: "replacement-b",
    }).requestFingerprint,
  );
});

test("dependency ordering remains significant", () => {
  const a = { id: "dependency-a", version: 1 };
  const b = { id: "dependency-b", version: 1 };

  assert.notEqual(
    derive({
      ...input,
      dependencyProvenance: [a, b],
    }).requestFingerprint,
    derive({
      ...input,
      dependencyProvenance: [b, a],
    }).requestFingerprint,
  );
});

for (const [label, changes] of [
  ["invalid mapping identity", { mappingId: "" }],
  ["invalid operation identity", { operationId: "" }],
  ["invalid subject identity", { subjectId: "" }],
  ["invalid action", { action: "UNKNOWN" }],
  ["establishment prior version", { expectedVersion: 0 }],
  ["missing prior version", { action: "REACTIVATE" }],
  ["negative version", {
    action: "REACTIVATE", expectedVersion: -1,
  }],
  ["fractional version", {
    action: "REACTIVATE", expectedVersion: 1.5,
  }],
  ["unexpected replacement", { replacementId: "replacement-a" }],
  ["missing replacement", {
    action: "SUPERSEDE", expectedVersion: 0,
  }],
  ["self replacement", {
    action: "SUPERSEDE",
    expectedVersion: 0,
    replacementId: input.mappingId,
  }],
  ["invalid payload", { mappingPayload: undefined }],
  ["invalid dependencies", { dependencyProvenance: undefined }],
]) {
  test(`rejects ${label}`, () => {
    assert.throws(() => derive({ ...input, ...changes }));
  });
}