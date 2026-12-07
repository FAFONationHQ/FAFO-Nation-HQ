import type { PrismaClient } from "@prisma/client";

import type {
  ExecutionEvidenceDependencies,
} from "./execution-identity-membership";

import {
  createPrivilegedSessionVerificationAuthority,
  type PrivilegedAuthenticationPolicy,
  type PrivilegedSessionObservationAuthority,
} from "./privileged-session-verification";

import {
  InternalAdministratorPermissionTransactionOwner,
} from "./administrator-permission-transaction-owner";

export type PrivilegedAdministratorDependencies = Omit<
  ExecutionEvidenceDependencies,
  "sessionVerifier"
>;

/**
 * Internal server composition boundary only.
 *
 * Ordinary session verification cannot replace privileged
 * factor verification within this composition.
 *
 * The observation authority and policies must originate
 * from independently trusted server configuration.
 *
 * Existing identity, membership, permission, transaction,
 * locking and freshness checks remain mandatory.
 *
 * No provider selection, bootstrap, public activation
 * or default production policy.
 */
export function createPrivilegedAdministratorTransactionOwner(
  client: PrismaClient,
  dependencies: PrivilegedAdministratorDependencies,
  observationAuthority?: PrivilegedSessionObservationAuthority,
  authenticationPolicy?: PrivilegedAuthenticationPolicy,
): InternalAdministratorPermissionTransactionOwner {
  return new InternalAdministratorPermissionTransactionOwner(
    client,
    Object.freeze({
      sessionVerifier:
        createPrivilegedSessionVerificationAuthority(
          observationAuthority,
          authenticationPolicy,
        ),
      identities: dependencies.identities,
      members: dependencies.members,
      tenants: dependencies.tenants,
      memberships: dependencies.memberships,
      permissions: dependencies.permissions,
      freshnessPolicy: dependencies.freshnessPolicy
        ? Object.freeze({ ...dependencies.freshnessPolicy })
        : undefined,
    }),
  );
}