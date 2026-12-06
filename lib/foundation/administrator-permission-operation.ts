import {
  isPermission,
  type Permission,
} from "../domain/authorization";

import {
  authorityEvidenceIdentifierIsValid,
} from "../domain/authority-evidence";

import {
  validatePermissionGrantScope,
} from "./tenant-permission-lifecycle";

import type {
  InternalPermissionOperation,
} from "./tenant-permission-transaction";

export type AdministratorPermissionOperation = Readonly<
  InternalPermissionOperation & {
    permission: Permission;
  }
>;

export type AdministratorOperationPreparation =
  | Readonly<{
      status: "PREPARED";
      operation: AdministratorPermissionOperation;
    }>
  | Readonly<{
      status: "INVALID_REQUEST" | "RESTRICTED_PERMISSION";
    }>;

const fields = [
  "tenantId",
  "memberId",
  "membershipId",
  "permission",
  "grantId",
  "operationId",
  "action",
  "expectedVersion",
] as const;

const invalid = (): AdministratorOperationPreparation =>
  Object.freeze({ status: "INVALID_REQUEST" });

/**
 * Internal request preparation only.
 * Does not establish administrator identity or authorization.
 * Privileged delegation and bootstrap are separate policy boundaries.
 */
export function prepareAdministratorPermissionOperation(
  supplied: unknown,
): AdministratorOperationPreparation {
  try {
    if (
      !supplied
      || typeof supplied !== "object"
      || Array.isArray(supplied)
    ) return invalid();

    const prototype = Object.getPrototypeOf(supplied);

    if (
      prototype !== Object.prototype
      && prototype !== null
    ) return invalid();

    const keys = Reflect.ownKeys(supplied);

    if (
      keys.length !== fields.length
      || keys.some(key =>
        typeof key !== "string"
        || !(fields as readonly string[]).includes(key)
      )
    ) return invalid();

    const values: Record<string, unknown> =
      Object.create(null);

    for (const field of fields) {
      const descriptor =
        Object.getOwnPropertyDescriptor(supplied, field);

      if (
        !descriptor
        || !descriptor.enumerable
        || !Object.hasOwn(descriptor, "value")
      ) return invalid();

      values[field] = descriptor.value;
    }

    const {
      tenantId,
      memberId,
      membershipId,
      permission,
      grantId,
      operationId,
      action,
      expectedVersion,
    } = values;

    if (
      typeof tenantId !== "string"
      || typeof memberId !== "string"
      || typeof membershipId !== "string"
      || typeof permission !== "string"
      || !isPermission(permission)
      || typeof grantId !== "string"
      || typeof operationId !== "string"
      || !authorityEvidenceIdentifierIsValid(grantId)
      || !authorityEvidenceIdentifierIsValid(operationId)
    ) return invalid();

    const scope = validatePermissionGrantScope({
      tenantId,
      memberId,
      membershipId,
      permission,
    });

    if (
      !scope
      || scope.tenantId !== tenantId
      || scope.memberId !== memberId
      || scope.membershipId !== membershipId
      || scope.permission !== permission
    ) return invalid();

    if (
      (action !== "ISSUE" && action !== "REVOKE")
      || (action === "ISSUE" && expectedVersion !== null)
      || (action === "REVOKE" && expectedVersion !== 0)
      || Object.is(expectedVersion, -0)
    ) return invalid();

    if (
      permission === "permission.manage"
      || permission === "system.administer"
    ) {
      return Object.freeze({
        status: "RESTRICTED_PERMISSION",
      });
    }

    const operation: AdministratorPermissionOperation =
      Object.freeze({
        ...scope,
        grantId,
        operationId,
        action,
        expectedVersion: action === "ISSUE" ? null : 0,
      });

    return Object.freeze({
      status: "PREPARED",
      operation,
    });
  } catch {
    return invalid();
  }
}