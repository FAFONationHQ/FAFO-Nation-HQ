import assert from "node:assert/strict";
import { test } from "vitest";
import {
  unavailableMappingApprovalAuthority,
} from "../../lib/catalog/mapping-approval-authority.ts";

const query = {
  tenantId: "fixture-tenant",
  kind: "EDITOR_PRODUCT_BINDING",
  scopeKey: `v1:${"a".repeat(64)}`,
  mappingId: "fixture-mapping",
  mappingVersion: 0,
  operationId: "fixture-operation",
  subjectId: "fixture-subject",
  evaluatedAt: "2026-12-05T12:00:00.000Z",
};

for (const kind of [
  "EDITOR_PRODUCT_BINDING",
  "STATIC_PRESENTATION",
]) {
  test(`${kind} requires a connected authority`, async () => {
    const result =
      await unavailableMappingApprovalAuthority.evaluate({
        ...query,
        kind,
      });

    assert.deepEqual(result, {
      status: "UNAVAILABLE",
    });
    assert.equal(Object.isFrozen(result), true);
  });
}

test("caller supplied approval cannot override unavailable authority", async () => {
  const result =
    await unavailableMappingApprovalAuthority.evaluate({
      ...query,
      approved: true,
      authorityId: "claimed-authority",
      approvalId: "claimed-approval",
    });

  assert.equal(result.status, "UNAVAILABLE");
  assert.equal("approvalId" in result, false);
});

test("unavailable authority implementation is frozen", () => {
  assert.equal(
    Object.isFrozen(unavailableMappingApprovalAuthority),
    true,
  );
});