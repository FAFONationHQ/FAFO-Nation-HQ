import { describe, expect, it } from "vitest";

import {
  restrictedAdministratorAuthenticationPolicy as authentication,
  restrictedAdministratorExecutionPolicy as execution,
  restrictedAdministratorOperationProofPolicy as proof,
} from "../../lib/foundation/restricted-administrator-policy.ts";

describe("Owner-approved restricted administrator policy", () => {
  it("preserves the five-minute first-factor ceiling", () => {
    expect(authentication.maximumFirstFactorAgeMs).toBe(300000);
  });

  it("preserves the two-minute second-factor ceiling", () => {
    expect(authentication.maximumSecondFactorAgeMs).toBe(120000);
  });

  it("preserves the overall authentication ceiling", () => {
    expect(execution.maximumAuthenticationAgeMs).toBe(300000);
  });

  it("limits session verification to thirty seconds", () => {
    expect(execution.maximumSessionVerificationAgeMs).toBe(30000);
  });

  it("limits permission evaluation to thirty seconds", () => {
    expect(execution.maximumPermissionEvaluationAgeMs).toBe(30000);
  });

  it("limits operation proof lifetime to thirty seconds", () => {
    expect(proof.maximumAgeMs).toBe(30000);
  });

  it("requires single-use authorization", () => {
    expect(proof.maximumUses).toBe(1);
  });

  it("binds V1 policy to the approved tenant", () => {
    expect(proof.tenantId).toBe("fafo-nation");
  });

  it("establishes an explicit policy version", () => {
    expect(proof.policyVersion).toBe(1);
  });

  it("freezes every approved policy", () => {
    expect(Object.isFrozen(authentication)).toBe(true);
    expect(Object.isFrozen(execution)).toBe(true);
    expect(Object.isFrozen(proof)).toBe(true);
  });

  it("rejects runtime expansion of authentication limits", () => {
    expect(() => {
      authentication.maximumFirstFactorAgeMs = 600000;
    }).toThrow(TypeError);
    expect(authentication.maximumFirstFactorAgeMs).toBe(300000);
  });

  it("rejects runtime expansion of execution limits", () => {
    expect(() => {
      execution.maximumPermissionEvaluationAgeMs = 60000;
    }).toThrow(TypeError);
    expect(execution.maximumPermissionEvaluationAgeMs).toBe(30000);
  });

  it("rejects runtime expansion of proof reuse", () => {
    expect(() => {
      proof.maximumUses = 2;
    }).toThrow(TypeError);
    expect(proof.maximumUses).toBe(1);
  });

  it("rejects runtime tenant substitution", () => {
    expect(() => {
      proof.tenantId = "foreign-tenant";
    }).toThrow(TypeError);
    expect(proof.tenantId).toBe("fafo-nation");
  });
});