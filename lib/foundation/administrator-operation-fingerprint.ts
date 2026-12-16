import { createHash } from "node:crypto";

import {
  prepareAdministratorPermissionOperation,
  type AdministratorPermissionOperation,
} from "./administrator-permission-operation";

/**
 * Deterministic identity of an exact, validated administrative operation.
 *
 * This fingerprint establishes no authentication, permission,
 * proof issuance or executable authority.
 */
export function deriveAdministratorOperationSnapshot(
  supplied: unknown,
): Readonly<{
  operation: AdministratorPermissionOperation;
  fingerprint: string;
  canonical: string;
}> {
  const prepared = prepareAdministratorPermissionOperation(supplied);

  if (prepared.status !== "PREPARED") {
    throw new Error("INVALID_ADMINISTRATOR_OPERATION");
  }

  const operation = prepared.operation;

  // Fixed, versioned field order avoids ambiguous concatenation
  // and dependence on caller-controlled property ordering.
  const canonical = JSON.stringify([
    "nrdc-administrator-operation-v1",
    operation.tenantId,
    operation.memberId,
    operation.membershipId,
    operation.permission,
    operation.grantId,
    operation.operationId,
    operation.action,
    operation.expectedVersion,
  ]);

  return Object.freeze({
    operation,
    canonical,
    fingerprint: createHash("sha256")
      .update(canonical, "utf8")
      .digest("hex"),
  });
}

/**
 * Compatibility interface.
 * Retains the established return shape and fingerprint algorithm.
 */
export function deriveAdministratorOperationFingerprint(
  supplied: unknown,
): Readonly<{
  operation: AdministratorPermissionOperation;
  fingerprint: string;
}> {
  const { operation, fingerprint } =
    deriveAdministratorOperationSnapshot(supplied);

  return Object.freeze({ operation, fingerprint });
}