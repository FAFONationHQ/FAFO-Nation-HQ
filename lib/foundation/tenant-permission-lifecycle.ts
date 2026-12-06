import {
  isPermission,
  type Permission,
} from "../domain/authorization";

import {
  authorityEvidenceIdentifierIsValid,
  parseAuthorityEvidenceTimestamp,
} from "../domain/authority-evidence";

import { canonicalMemberId } from "../domain/member";
import { canonicalTenantId } from "./tenant";
import { canonicalTenantMembershipId } from "./tenant-membership";

export type PermissionGrantState = "ACTIVE" | "REVOKED";
export type PermissionGrantAction = "ISSUE" | "REVOKE";

export type PermissionGrantScope = Readonly<{
  tenantId: string;
  memberId: string;
  membershipId: string;
  permission: Permission;
}>;

export type PermissionGrantTransition = Readonly<{
  state: PermissionGrantState;
  version: number;
}>;

/**
 * Structural lifecycle rules only.
 * No issuance authority, persistence, or executable authorization.
 */
export function validatePermissionGrantScope(
  input: PermissionGrantScope,
): PermissionGrantScope | null {
  try {
    const scope = {
      tenantId: canonicalTenantId(input.tenantId),
      memberId: canonicalMemberId(input.memberId),
      membershipId: canonicalTenantMembershipId(input.membershipId),
      permission: input.permission,
    };

    if (
      scope.tenantId !== input.tenantId
      || scope.memberId !== input.memberId
      || scope.membershipId !== input.membershipId
      || !isPermission(scope.permission)
    ) return null;

    return Object.freeze(scope);
  } catch {
    return null;
  }
}

export function nextPermissionGrantTransition(
  current: PermissionGrantTransition | null,
  action: PermissionGrantAction,
): PermissionGrantTransition | null {
  if (current === null && action === "ISSUE") {
    return Object.freeze({ state: "ACTIVE", version: 0 });
  }

  if (
    current?.state === "ACTIVE"
    && current.version === 0
    && action === "REVOKE"
  ) {
    return Object.freeze({ state: "REVOKED", version: 1 });
  }

  return null;
}

export type PermissionGrantRecord = Readonly<{
  id: string;
  scope: PermissionGrantScope;
  state: PermissionGrantState;
  version: number;
  issuedAt: string;
  issuanceReference: string;
  revokedAt?: string;
  revocationReference?: string;
}>;

export function validatePermissionGrantRecord(
  input: PermissionGrantRecord,
): PermissionGrantRecord | null {
  try {
    const scope = validatePermissionGrantScope(input.scope);
    const issued = parseAuthorityEvidenceTimestamp(input.issuedAt);

    if (
      !scope
      || !issued
      || !authorityEvidenceIdentifierIsValid(input.id)
      || !authorityEvidenceIdentifierIsValid(input.issuanceReference)
    ) return null;

    const base = {
      id: input.id,
      scope,
      issuedAt: issued.original,
      issuanceReference: input.issuanceReference,
    };

    if (
      input.state === "ACTIVE"
      && input.version === 0
      && input.revokedAt === undefined
      && input.revocationReference === undefined
    ) {
      return Object.freeze({
        ...base,
        state: "ACTIVE",
        version: 0,
      });
    }

    if (input.state !== "REVOKED" || input.version !== 1) {
      return null;
    }

    const revoked = parseAuthorityEvidenceTimestamp(input.revokedAt);

    if (
      !revoked
      || revoked.epochMilliseconds < issued.epochMilliseconds
      || !authorityEvidenceIdentifierIsValid(input.revocationReference)
    ) return null;

    return Object.freeze({
      ...base,
      state: "REVOKED",
      version: 1,
      revokedAt: revoked.original,
      revocationReference: input.revocationReference,
    });
  } catch {
    return null;
  }
}
