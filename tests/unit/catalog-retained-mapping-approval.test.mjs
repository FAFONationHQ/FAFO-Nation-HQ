import assert from "node:assert/strict";
import { test } from "vitest";
import {
  retainMappingApproval,
} from "../../lib/catalog/retained-mapping-approval.ts";

const time = "2026-12-05T20:00:00.000Z";

function operation(changes = {}) {
  return {
    tenantId: "fixture-tenant",
    kind: "EDITOR_PRODUCT_BINDING",
    scope: { productId: "fixture-product" },
    mappingId: "fixture-mapping",
    operationId: "fixture-operation",
    subjectId: "fixture-subject",
    action: "ESTABLISH",
    expectedVersion: null,
    replacementId: null,
    mappingPayload: { syntheticFixture: true },
    dependencyProvenance: [{ reference: "fixture-dependency" }],
    ...changes,
  };
}

function approved(binding, changes = {}) {
  return {
    status: "APPROVED",
    authorityId: "fixture-authority",
    authorityVersion: 1,
    approvalId: "fixture-approval",
    approvalVersion: 2,
    approvedAt: "2026-12-05T19:00:00.000Z",
    freshUntil: "2026-12-05T21:00:00.000Z",
    binding: { ...binding },
    ...changes,
  };
}

for (const kind of [
  "EDITOR_PRODUCT_BINDING",
  "STATIC_PRESENTATION",
]) {
  test(`${kind}: exact evidence retained from one evaluation`, async () => {
    let calls = 0;
    let original;

    const result = await retainMappingApproval(
      operation({ kind }),
      time,
      {
        async evaluate(query) {
          calls += 1;
          original = approved(query);
          return original;
        },
      },
    );

    assert.equal(calls, 1);
    assert.equal(result.evaluation.evidence.status, "EVIDENCE_VALID");
    assert.deepEqual(result.approvalEvidence, original);
    assert.notEqual(result.approvalEvidence, original);
    assert.ok(Object.isFrozen(result.approvalEvidence));
    assert.ok(Object.isFrozen(result.approvalEvidence.binding));

    original.approvalId = "changed-approval";
    original.binding.subjectId = "changed-subject";

    assert.equal(
      result.approvalEvidence.approvalId,
      "fixture-approval",
    );

    assert.equal(
      result.approvalEvidence.binding.subjectId,
      "fixture-subject",
    );

    assert.equal(
      result.approvalEvidence.binding.requestFingerprint,
      result.evaluation.prepared.requestFingerprint,
    );
  });
}

test("denied approval cannot produce retained evidence", async () => {
  const result = await retainMappingApproval(
    operation(),
    time,
    { async evaluate() { return { status: "DENIED" }; } },
  );

  assert.equal(result.evaluation.evidence.status, "DENIED");
  assert.equal(result.approvalEvidence, null);
});

test("missing provider cannot produce retained evidence", async () => {
  const result = await retainMappingApproval(operation(), time);

  assert.equal(result.evaluation.evidence.status, "UNAVAILABLE");
  assert.equal(result.approvalEvidence, null);
});

test("provider failure cannot produce retained evidence", async () => {
  const result = await retainMappingApproval(
    operation(),
    time,
    { async evaluate() { throw new Error("Unavailable"); } },
  );

  assert.equal(result.evaluation.evidence.status, "UNAVAILABLE");
  assert.equal(result.approvalEvidence, null);
});

test("expired approval cannot produce retained evidence", async () => {
  const result = await retainMappingApproval(
    operation(),
    time,
    {
      async evaluate(query) {
        return approved(query, { freshUntil: time });
      },
    },
  );

  assert.equal(result.evaluation.evidence.status, "INVALID");
  assert.equal(result.approvalEvidence, null);
});

test("mismatched operation cannot produce retained evidence", async () => {
  const result = await retainMappingApproval(
    operation(),
    time,
    {
      async evaluate(query) {
        return approved({
          ...query,
          operationId: "different-operation",
        });
      },
    },
  );

  assert.equal(result.evaluation.evidence.status, "INVALID");
  assert.equal(result.approvalEvidence, null);
});

for (const action of ["INVALIDATE", "WITHDRAW"]) {
  test(`${action}: no fabricated approval evidence`, async () => {
    let calls = 0;

    const result = await retainMappingApproval(
      operation({
        action,
        expectedVersion: 0,
        mappingPayload: null,
        dependencyProvenance: null,
      }),
      time,
      {
        async evaluate(query) {
          calls += 1;
          return approved(query);
        },
      },
    );

    assert.equal(calls, 0);
    assert.equal(result.evaluation.evidence.status, "NOT_APPLICABLE");
    assert.equal(result.approvalEvidence, null);
  });
}

test("invalid timestamp never reaches provider", async () => {
  let calls = 0;

  const result = await retainMappingApproval(
    operation(),
    "invalid-time",
    {
      async evaluate(query) {
        calls += 1;
        return approved(query);
      },
    },
  );

  assert.equal(calls, 0);
  assert.equal(result, undefined);
});