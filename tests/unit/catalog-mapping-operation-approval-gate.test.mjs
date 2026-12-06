import assert from "node:assert/strict";
import { test } from "vitest";
import {
  evaluateMappingOperationApproval as evaluate,
} from "../../lib/catalog/mapping-operation-approval-gate.ts";
import {
  deriveMappingOperationFingerprint as derive,
} from "../../lib/catalog/mapping-operation-fingerprint.ts";

const time = "2026-12-05T12:00:00.000Z";

const operation = {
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
  dependencyProvenance: [{ id: "dependency-a", version: 1 }],
};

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

function harness(transform = approved) {
  const calls = [];
  return {
    calls,
    authority: {
      async evaluate(query) {
        calls.push(query);
        return transform(query);
      },
    },
  };
}

for (const kind of [
  "EDITOR_PRODUCT_BINDING",
  "STATIC_PRESENTATION",
]) {
  for (const action of [
    "ESTABLISH", "REACTIVATE", "SUPERSEDE",
  ]) {
    test(`${kind} ${action}: calculated identity reaches approval authority`, async () => {
      const input = {
        ...operation,
        kind,
        action,
        expectedVersion: action === "ESTABLISH" ? null : 2,
        replacementId: action === "SUPERSEDE"
          ? "replacement-a" : null,
      };

      const h = harness();
      const result = await evaluate(input, time, h.authority);

      assert.deepEqual(result, {
        status: "EVIDENCE_VALID",
        ...derive(input),
      });

      assert.equal(h.calls.length, 1);
      assert.equal(h.calls[0].action, action);
      assert.equal(
        h.calls[0].mappingVersion,
        input.expectedVersion ?? 0,
      );
      assert.equal(Object.isFrozen(result), true);
      assert.equal("productionAuthorized" in result, false);
    });
  }
}

test("missing authority remains unavailable", async () => {
  assert.deepEqual(
    await evaluate(operation, time),
    { status: "UNAVAILABLE" },
  );
});

for (const status of ["DENIED", "UNAVAILABLE"]) {
  test(`preserves authority ${status}`, async () => {
    const h = harness(() => ({ status }));
    assert.deepEqual(
      await evaluate(operation, time, h.authority),
      { status },
    );
  });
}

test("caller supplied fingerprint cannot override calculated identity", async () => {
  const h = harness();
  const input = {
    ...operation,
    requestFingerprint: "f".repeat(64),
    scopeKey: "caller-selected-scope",
  };

  const result = await evaluate(input, time, h.authority);

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.deepEqual(
    {
      scopeKey: h.calls[0].scopeKey,
      requestFingerprint: h.calls[0].requestFingerprint,
    },
    derive(operation),
  );
});

for (const [field, value] of [
  ["mappingPayload", { config: "changed", version: 1 }],
  ["dependencyProvenance", [{ id: "dependency-a", version: 2 }]],
  ["scope", { product: "product-b", version: 1 }],
  ["subjectId", "different-subject"],
  ["operationId", "different-operation"],
]) {
  test(`prior approval cannot authorize changed ${field}`, async () => {
    const first = harness();
    await evaluate(operation, time, first.authority);
    const oldApproval = approved(first.calls[0]);

    const second = harness(() => oldApproval);

    assert.deepEqual(
      await evaluate(
        { ...operation, [field]: value },
        time,
        second.authority,
      ),
      { status: "INVALID" },
    );
  });
}

for (const action of ["INVALIDATE", "WITHDRAW"]) {
  test(`${action} does not manufacture approval`, async () => {
    const h = harness();

    assert.deepEqual(
      await evaluate({
        ...operation,
        action,
        expectedVersion: 0,
        mappingPayload: null,
        dependencyProvenance: null,
      }, time, h.authority),
      { status: "NOT_APPLICABLE" },
    );

    assert.equal(h.calls.length, 0);
  });
}

for (const [label, changes] of [
  ["invalid identity", { mappingId: "" }],
  ["missing payload", { mappingPayload: null }],
  ["empty payload", { mappingPayload: {} }],
  ["array payload", { mappingPayload: ["fixture"] }],
  ["missing dependencies", { dependencyProvenance: null }],
  ["empty dependencies", { dependencyProvenance: [] }],
  ["invalid replacement", { replacementId: "unexpected" }],
]) {
  test(`${label} rejected before approval lookup`, async () => {
    const h = harness();

    assert.deepEqual(
      await evaluate(
        { ...operation, ...changes },
        time,
        h.authority,
      ),
      { status: "INVALID" },
    );

    assert.equal(h.calls.length, 0);
  });
}

test("expired approval cannot pass operation gate", async () => {
  const h = harness((query) => ({
    ...approved(query),
    freshUntil: time,
  }));

  assert.deepEqual(
    await evaluate(operation, time, h.authority),
    { status: "INVALID" },
  );
});

test("provider exception remains unavailable", async () => {
  const h = harness(() => {
    throw new Error("Synthetic outage");
  });

  assert.deepEqual(
    await evaluate(operation, time, h.authority),
    { status: "UNAVAILABLE" },
  );
});