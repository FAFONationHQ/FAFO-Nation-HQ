import assert from "node:assert/strict";
import { test } from "vitest";
import {
  validateMappingApprovalEvidence,
} from "../../lib/catalog/mapping-approval-validation.ts";

const query = {
  tenantId: "fixture-tenant",
  kind: "EDITOR_PRODUCT_BINDING",
  scopeKey: `v1:${"a".repeat(64)}`,
  mappingId: "fixture-mapping",
  mappingVersion: 0,
  operationId: "fixture-operation",
  subjectId: "fixture-subject",
  evaluatedAt: "2026-12-05T12:00:00.000Z",
  action: "ESTABLISH",
  requestFingerprint: "b".repeat(64),
};

function approved(binding = query) {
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

const provider = (decision) => ({
  async evaluate() {
    return decision;
  },
});

for (const kind of [
  "EDITOR_PRODUCT_BINDING",
  "STATIC_PRESENTATION",
]) {
  for (const action of [
    "ESTABLISH",
    "REACTIVATE",
    "SUPERSEDE",
  ]) {
    test(`${kind} ${action}: exact evidence accepted`, async () => {
      const input = { ...query, kind, action };

      assert.equal(
        await validateMappingApprovalEvidence(
          input, provider(approved(input)),
        ),
        "EVIDENCE_VALID",
      );
    });
  }
}

test("missing authority remains unavailable", async () => {
  assert.equal(
    await validateMappingApprovalEvidence(query),
    "UNAVAILABLE",
  );
});

for (const status of ["DENIED", "UNAVAILABLE"]) {
  test(`preserves ${status}`, async () => {
    assert.equal(
      await validateMappingApprovalEvidence(
        query, provider({ status }),
      ),
      status,
    );
  });
}

test("provider failure remains unavailable", async () => {
  assert.equal(
    await validateMappingApprovalEvidence(query, {
      async evaluate() {
        throw new Error("Synthetic outage");
      },
    }),
    "UNAVAILABLE",
  );
});

for (const [field, value] of [
  ["tenantId", "foreign-tenant"],
  ["kind", "STATIC_PRESENTATION"],
  ["scopeKey", `v1:${"c".repeat(64)}`],
  ["mappingId", "different-mapping"],
  ["mappingVersion", 1],
  ["operationId", "different-operation"],
  ["subjectId", "different-subject"],
  ["evaluatedAt", "2026-12-05T12:01:00.000Z"],
  ["action", "REACTIVATE"],
  ["requestFingerprint", "c".repeat(64)],
]) {
  test(`rejects mismatched ${field}`, async () => {
    const decision = approved();
    decision.binding[field] = value;

    assert.equal(
      await validateMappingApprovalEvidence(
        query, provider(decision),
      ),
      "INVALID",
    );
  });
}

for (const [field, value] of [
  ["authorityId", ""],
  ["approvalId", ""],
  ["authorityVersion", -1],
  ["approvalVersion", 1.5],
  ["approvedAt", "2026-12-05T12:01:00.000Z"],
  ["freshUntil", "2026-12-05T11:59:00.000Z"],
  ["freshUntil", query.evaluatedAt],
  ["approvedAt", "not-a-timestamp"],
  ["freshUntil", "2026-02-30T13:00:00.000Z"],
]) {
  test(`rejects invalid ${field}: ${value}`, async () => {
    const decision = approved();
    decision[field] = value;

    assert.equal(
      await validateMappingApprovalEvidence(
        query, provider(decision),
      ),
      "INVALID",
    );
  });
}

for (const [field, value] of [
  ["tenantId", ""],
  ["kind", "UNKNOWN"],
  ["scopeKey", "caller-selected-key"],
  ["mappingVersion", -1],
  ["action", "WITHDRAW"],
  ["requestFingerprint", "invalid"],
  ["evaluatedAt", "invalid"],
]) {
  test(`invalid query ${field} never reaches authority`, async () => {
    let calls = 0;

    const result = await validateMappingApprovalEvidence(
      { ...query, [field]: value },
      {
        async evaluate() {
          calls++;
          return approved();
        },
      },
    );

    assert.equal(result, "INVALID");
    assert.equal(calls, 0);
  });
}

test("authority receives immutable query snapshot", async () => {
  const input = { ...query };

  const result = await validateMappingApprovalEvidence(
    input,
    {
      async evaluate(snapshot) {
        assert.equal(Object.isFrozen(snapshot), true);
        input.mappingId = "changed-during-evaluation";
        return approved(snapshot);
      },
    },
  );

  assert.equal(result, "EVIDENCE_VALID");
});

test("unknown authority disposition fails closed", async () => {
  assert.equal(
    await validateMappingApprovalEvidence(
      query, provider({ status: "UNKNOWN" }),
    ),
    "INVALID",
  );
});