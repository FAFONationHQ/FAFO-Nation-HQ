import { describe, expect, it } from "vitest";
import {
  prepareRecoveryPermissionPlan,
} from "../../lib/foundation/owner-recovery-permission-plan.ts";

function fixture() {
  const expectedScope = {
    tenantId: "test-tenant",
    memberId: "test-member",
    membershipId: "test-membership",
  };

  return {
    expectedScope,
    expectedHistoricalGrantId: "initial-permission-manage-v1",
    history: {
      ...expectedScope,
      grantId: "initial-permission-manage-v1",
      permission: "permission.manage",
      state: "REVOKED",
      version: 1,
    },
    reciprocalIssuanceEstablished: true,
    reciprocalRevocationEstablished: true,
    canonicalOwnerActive: true,
    competingActiveGrantCount: 0,
    newGrantId: "recovery-grant-001",
    newOperationId: "recovery-operation-001",
  };
}

describe("owner recovery permission preparation", () => {
  it("prepares a new exact-scope issue operation without authority", () => {
    const input = fixture();
    const before = structuredClone(input);
    const plan = prepareRecoveryPermissionPlan(input);

    expect(plan.status).toBe("PREPARED_NOT_AUTHORIZED");
    expect(plan.historicalGrantId).toBe(input.history.grantId);
    expect(plan.operation).toEqual({
      ...input.expectedScope,
      permission: "permission.manage",
      grantId: input.newGrantId,
      operationId: input.newOperationId,
      action: "ISSUE",
      expectedVersion: null,
    });

    expect(input).toEqual(before);
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.operation)).toBe(true);
  });

  it.each([
    ["tenantId", "other-tenant"],
    ["memberId", "other-member"],
    ["membershipId", "other-membership"],
    ["permission", "system.administer"],
    ["permission", "other.permission"],
    ["grantId", "unrelated-grant"],
    ["state", "ACTIVE"],
    ["version", 0],
    ["version", 2],
  ])("denies historical substitution: %s = %s", (key, value) => {
    const input = fixture();
    input.history[key] = value;
    expect(() => prepareRecoveryPermissionPlan(input)).toThrow();
  });

  it.each([
    ["canonicalOwnerActive", false],
    ["reciprocalIssuanceEstablished", false],
    ["reciprocalRevocationEstablished", false],
    ["competingActiveGrantCount", 1],
    ["competingActiveGrantCount", -1],
    ["competingActiveGrantCount", "0"],
    ["newGrantId", "initial-permission-manage-v1"],
    ["newGrantId", ""],
    ["newOperationId", ""],
    ["newOperationId", "initial-administrator-commissioning-v1"],
    ["expectedHistoricalGrantId", "unrelated-grant"],
  ])("denies invalid preparation facts: %s = %s", (key, value) => {
    const input = fixture();
    input[key] = value;
    expect(() => prepareRecoveryPermissionPlan(input)).toThrow();
  });

  it("rejects absent evidence", () => {
    expect(() => prepareRecoveryPermissionPlan(null)).toThrow();
    expect(() => prepareRecoveryPermissionPlan({})).toThrow();
  });

  it("does not retain mutable input scope", () => {
    const input = fixture();
    const plan = prepareRecoveryPermissionPlan(input);
    input.expectedScope.tenantId = "other-tenant";
    input.history.permission = "system.administer";

    expect(plan.operation.tenantId).toBe("test-tenant");
    expect(plan.operation.permission).toBe("permission.manage");
  });
});
