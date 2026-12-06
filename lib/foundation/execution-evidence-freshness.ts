import {
  authorityEvidenceTimestampIsValid,
} from "../domain/authority-evidence";

import type {
  VerifiedSessionEvidence,
} from "./verified-session-evidence";

import type {
  TenantPermissionEvidence,
} from "./tenant-permission-evidence";

export type ExecutionFreshnessPolicy = Readonly<{
  maximumAuthenticationAgeMs: number;
  maximumSessionVerificationAgeMs: number;
  maximumPermissionEvaluationAgeMs: number;
}>;

export type ExecutionFreshnessResult = Readonly<{
  status:
    | "FRESH"
    | "STALE"
    | "INVALID"
    | "POLICY_UNAVAILABLE";
}>;

function validLimit(value: unknown): value is number {
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && value > 0;
}

function timestamp(value: string): number {
  return authorityEvidenceTimestampIsValid(value)
    ? Date.parse(value)
    : Number.NaN;
}

/**
 * Temporal validation only.
 *
 * Does not establish provider authenticity, identity, membership,
 * permission authority or executable authorization.
 *
 * Production policy must be supplied by trusted server composition.
 * No permissive defaults or automatic policy expansion.
 */
export function evaluateExecutionEvidenceFreshness(
  session: VerifiedSessionEvidence,
  permission: TenantPermissionEvidence,
  evaluatedAt: string,
  policy?: ExecutionFreshnessPolicy,
): ExecutionFreshnessResult {
  const result = (
    status: ExecutionFreshnessResult["status"],
  ): ExecutionFreshnessResult => Object.freeze({ status });

  try {
    if (!policy) return result("POLICY_UNAVAILABLE");

    const limits = {
      authentication: policy.maximumAuthenticationAgeMs,
      verification: policy.maximumSessionVerificationAgeMs,
      permission: policy.maximumPermissionEvaluationAgeMs,
    };

    if (!Object.values(limits).every(validLimit)) {
      return result("INVALID");
    }

    if (
      session.status !== "VERIFIED"
      || session.actorKind !== "HUMAN"
      || permission.status !== "GRANTED"
    ) return result("INVALID");

    const now = timestamp(evaluatedAt);
    const authenticated = timestamp(session.authenticatedAt);
    const verified = timestamp(session.verifiedAt);
    const sessionEvaluated = timestamp(
      session.binding.evaluatedAt,
    );
    const sessionExpiry = timestamp(session.freshUntil);
    const permissionEffective = timestamp(permission.effectiveAt);
    const permissionEvaluated = timestamp(
      permission.binding.evaluatedAt,
    );
    const permissionExpiry = timestamp(permission.freshUntil);

    if (![
      now,
      authenticated,
      verified,
      sessionEvaluated,
      sessionExpiry,
      permissionEffective,
      permissionEvaluated,
      permissionExpiry,
    ].every(Number.isFinite)) {
      return result("INVALID");
    }

    if (
      authenticated > verified
      || verified > sessionEvaluated
      || sessionEvaluated > now
      || sessionExpiry <= sessionEvaluated
      || permissionEffective > permissionEvaluated
      || permissionEvaluated < sessionEvaluated
      || permissionEvaluated > now
      || permissionExpiry <= permissionEvaluated
    ) return result("INVALID");

    if (
      now >= sessionExpiry
      || now >= permissionExpiry
      || now - authenticated >= limits.authentication
      || now - verified >= limits.verification
      || now - permissionEvaluated >= limits.permission
    ) return result("STALE");

    return result("FRESH");
  } catch {
    return result("INVALID");
  }
}