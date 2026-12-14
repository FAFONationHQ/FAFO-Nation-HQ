import type {
  PrivilegedAuthenticationPolicy,
} from "./privileged-session-verification";

import type {
  ExecutionFreshnessPolicy,
} from "./execution-evidence-freshness";

/**
 * Owner-approved ENG-02F-D policy.
 *
 * These are maximum permitted ages, not extensions
 * of any stricter upstream authority expiration.
 *
 * This policy establishes no executable authority.
 */
export const restrictedAdministratorAuthenticationPolicy:
  PrivilegedAuthenticationPolicy = Object.freeze({
    maximumFirstFactorAgeMs: 300_000,
    maximumSecondFactorAgeMs: 120_000,
  });

export const restrictedAdministratorExecutionPolicy:
  ExecutionFreshnessPolicy = Object.freeze({
    maximumAuthenticationAgeMs: 300_000,
    maximumSessionVerificationAgeMs: 30_000,
    maximumPermissionEvaluationAgeMs: 30_000,
  });

export const restrictedAdministratorOperationProofPolicy =
  Object.freeze({
    policyVersion: 1,
    maximumAgeMs: 30_000,
    maximumUses: 1,
    tenantId: "fafo-nation",
  } as const);