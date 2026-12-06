import {
  isPermission,
  type Permission,
} from "../domain/authorization";
import {
  authorityEvidenceIdentifierIsValid,
  authorityEvidenceTimestampIsValid,
} from "../domain/authority-evidence";
import { canonicalMemberId } from "../domain/member";
import { canonicalTenantId } from "./tenant";
import {
  canonicalTenantMembershipId,
} from "./tenant-membership";
import { isDeepStrictEqual } from "node:util";

export type TenantPermissionQuery = Readonly<{
  tenantId: string;
  memberId: string;
  membershipId: string;
  permission: Permission;
  evaluatedAt: string;
}>;

export type TenantPermissionEvidence = Readonly<{
  status: "GRANTED";
  authorityId: string;
  authorityVersion: number;
  grantId: string;
  grantVersion: number;
  effectiveAt: string;
  freshUntil: string;
  binding: TenantPermissionQuery;
}>;

export type TenantPermissionDecision =
  | TenantPermissionEvidence
  | Readonly<{ status: "DENIED" | "UNAVAILABLE" }>;

export interface TenantPermissionAuthority {
  evaluate(
    query: TenantPermissionQuery,
  ): Promise<TenantPermissionDecision>;
}

export type TenantPermissionEvidenceResult =
  | Readonly<{
      status: "EVIDENCE_VALID";
      evidence: TenantPermissionEvidence;
    }>
  | Readonly<{
      status: "DENIED" | "INVALID" | "UNAVAILABLE";
    }>;

const validVersion = (value: unknown): boolean =>
  typeof value === "number"
  && Number.isSafeInteger(value)
  && value >= 0;

export const unavailableTenantPermissionAuthority:
  TenantPermissionAuthority = Object.freeze({
    async evaluate() {
      return Object.freeze({ status: "UNAVAILABLE" as const });
    },
  });

/**
 * Validates evidence supplied by an authority.
 * Does not authenticate that authority, establish a session,
 * or confer executable permissions.
 */
export async function validateTenantPermissionEvidence(
  input: TenantPermissionQuery,
  authority?: TenantPermissionAuthority,
): Promise<TenantPermissionEvidenceResult> {
  const invalid = Object.freeze({ status: "INVALID" as const });
  const unavailable = Object.freeze({
    status: "UNAVAILABLE" as const,
  });

  let query: TenantPermissionQuery;

  try {
    query = Object.freeze({
      tenantId: canonicalTenantId(input.tenantId),
      memberId: canonicalMemberId(input.memberId),
      membershipId: canonicalTenantMembershipId(
        input.membershipId,
      ),
      permission: input.permission,
      evaluatedAt: input.evaluatedAt,
    });

    if (
      query.tenantId !== input.tenantId
      || query.memberId !== input.memberId
      || query.membershipId !== input.membershipId
      || !isPermission(query.permission)
      || !authorityEvidenceTimestampIsValid(query.evaluatedAt)
    ) return invalid;
  } catch {
    return invalid;
  }

  if (!authority) return unavailable;

  let decision: TenantPermissionDecision;

  try {
    decision = structuredClone(await authority.evaluate(query));
  } catch {
    return unavailable;
  }

  try {
    if (!decision || typeof decision !== "object") {
      return invalid;
    }

    if (decision.status === "DENIED") {
      return Object.freeze({ status: "DENIED" });
    }

    if (decision.status === "UNAVAILABLE") {
      return unavailable;
    }

    if (decision.status !== "GRANTED") return invalid;

    if (
      !isDeepStrictEqual(decision.binding, query)
      || !authorityEvidenceIdentifierIsValid(decision.authorityId)
      || !authorityEvidenceIdentifierIsValid(decision.grantId)
      || !validVersion(decision.authorityVersion)
      || !validVersion(decision.grantVersion)
      || !authorityEvidenceTimestampIsValid(decision.effectiveAt)
      || !authorityEvidenceTimestampIsValid(decision.freshUntil)
    ) return invalid;

    const effective = Date.parse(decision.effectiveAt);
    const evaluated = Date.parse(query.evaluatedAt);
    const expires = Date.parse(decision.freshUntil);

    if (
      !Number.isFinite(effective)
      || !Number.isFinite(evaluated)
      || !Number.isFinite(expires)
      || effective > evaluated
      || evaluated >= expires
    ) return invalid;

    const evidence: TenantPermissionEvidence = Object.freeze({
      status: "GRANTED",
      authorityId: decision.authorityId,
      authorityVersion: decision.authorityVersion,
      grantId: decision.grantId,
      grantVersion: decision.grantVersion,
      effectiveAt: decision.effectiveAt,
      freshUntil: decision.freshUntil,
      binding: query,
    });

    return Object.freeze({
      status: "EVIDENCE_VALID",
      evidence,
    });
  } catch {
    return invalid;
  }
}