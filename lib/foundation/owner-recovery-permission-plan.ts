import type {
  InternalPermissionOperation,
} from "./tenant-permission-transaction";

import {
  authorityEvidenceIdentifierIsValid,
} from "../domain/authority-evidence";

import {
  validatePermissionGrantScope,
} from "./tenant-permission-lifecycle";

/**
 * Pure preparation only.
 *
 * Historical facts must be independently resolved by the trusted
 * transaction owner under appropriate database locks.
 * This function neither verifies those facts against persistence
 * nor authorizes or executes a permission mutation.
 */

export type RecoveryPermissionScope = Readonly<{
  tenantId: string;
  memberId: string;
  membershipId: string;
}>;

export type RecoveryPermissionHistory = Readonly<
  RecoveryPermissionScope & {
    grantId: string;
    permission: string;
    state: string;
    version: number;
  }
>;

export type RecoveryPermissionPreparation = Readonly<{
  expectedScope: RecoveryPermissionScope;
  expectedHistoricalGrantId: string;
  history: RecoveryPermissionHistory;
  reciprocalIssuanceEstablished: boolean;
  reciprocalRevocationEstablished: boolean;
  canonicalOwnerActive: boolean;
  competingActiveGrantCount: number;
  newGrantId: string;
  newOperationId: string;
}>;

export type RecoveryPermissionPlan = Readonly<{
  status: "PREPARED_NOT_AUTHORIZED";
  historicalGrantId: string;
  operation: InternalPermissionOperation;
}>;

export function prepareRecoveryPermissionPlan(
  supplied: RecoveryPermissionPreparation,
): RecoveryPermissionPlan {
  const input = structuredClone(supplied);

  const deny = (): never => {
    throw new Error("RECOVERY_PERMISSION_PREPARATION_DENIED");
  };

  if (!input || !input.expectedScope || !input.history) {
    return deny();
  }

  const scope = validatePermissionGrantScope({
    tenantId: input.expectedScope.tenantId,
    memberId: input.expectedScope.memberId,
    membershipId: input.expectedScope.membershipId,
    permission: "permission.manage",
  });

  if (!scope) return deny();

  const history = input.history;

  if (
    scope.tenantId !== input.expectedScope.tenantId ||
    scope.memberId !== input.expectedScope.memberId ||
    scope.membershipId !== input.expectedScope.membershipId ||
    history.tenantId !== scope.tenantId ||
    history.memberId !== scope.memberId ||
    history.membershipId !== scope.membershipId ||
    history.permission !== "permission.manage" ||
    history.grantId !== input.expectedHistoricalGrantId ||
    history.state !== "REVOKED" ||
    history.version !== 1 ||
    input.canonicalOwnerActive !== true ||
    input.reciprocalIssuanceEstablished !== true ||
    input.reciprocalRevocationEstablished !== true ||
    input.competingActiveGrantCount !== 0
  ) {
    return deny();
  }

  if (
    !authorityEvidenceIdentifierIsValid(history.grantId) ||
    !authorityEvidenceIdentifierIsValid(input.newGrantId) ||
    !authorityEvidenceIdentifierIsValid(input.newOperationId) ||
    input.newGrantId === history.grantId ||
    input.newGrantId === "initial-permission-manage-v1" ||
    input.newOperationId === "initial-administrator-commissioning-v1"
  ) {
    return deny();
  }

  const operation: InternalPermissionOperation = Object.freeze({
    tenantId: scope.tenantId,
    memberId: scope.memberId,
    membershipId: scope.membershipId,
    permission: "permission.manage",
    grantId: input.newGrantId,
    operationId: input.newOperationId,
    action: "ISSUE",
    expectedVersion: null,
  });

  return Object.freeze({
    status: "PREPARED_NOT_AUTHORIZED",
    historicalGrantId: history.grantId,
    operation,
  });
}
