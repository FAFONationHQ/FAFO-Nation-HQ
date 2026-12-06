import {
  prepareAdministratorPermissionOperation,
  type AdministratorPermissionOperation,
} from "./administrator-permission-operation";

import {
  resolveExecutionEvidence,
  type ExecutionEvidenceCandidate,
  type ExecutionEvidenceDependencies,
} from "./execution-identity-membership";

import {
  evaluateExecutionEvidenceFreshness,
} from "./execution-evidence-freshness";

import {
  authorityEvidenceIdentifierIsValid,
} from "../domain/authority-evidence";

export type AdministratorEvidenceResolution =
  | Readonly<{
      status: "ADMINISTRATOR_EVIDENCE_CANDIDATE";
      operation: AdministratorPermissionOperation;
      administrator: ExecutionEvidenceCandidate;
    }>
  | Readonly<{
      status:
        | "INVALID_REQUEST"
        | "RESTRICTED_PERMISSION"
        | "INVALID"
        | "DENIED"
        | "UNAVAILABLE"
        | "STALE";
    }>;

/**
 * Internal evidence composition only.
 *
 * Never accepts caller-supplied administrator evidence.
 * Does not establish provider authenticity or executable authority.
 * Production composition and transaction-time revalidation remain required.
 */
export async function resolveAdministratorExecutionEvidence(
  supplied: unknown,
  credential: unknown,
  dependencies: ExecutionEvidenceDependencies,
): Promise<AdministratorEvidenceResolution> {
  const reject = (
    status: Exclude<
      AdministratorEvidenceResolution["status"],
      "ADMINISTRATOR_EVIDENCE_CANDIDATE"
    >,
  ): AdministratorEvidenceResolution =>
    Object.freeze({ status });

  const prepared =
    prepareAdministratorPermissionOperation(supplied);

  if (prepared.status !== "PREPARED") {
    return reject(prepared.status);
  }

  const operation = prepared.operation;

  try {
    const deps: ExecutionEvidenceDependencies = Object.freeze({
      sessionVerifier: dependencies.sessionVerifier,
      identities: dependencies.identities,
      members: dependencies.members,
      tenants: dependencies.tenants,
      memberships: dependencies.memberships,
      permissions: dependencies.permissions,
      freshnessPolicy: dependencies.freshnessPolicy
        ? Object.freeze({ ...dependencies.freshnessPolicy })
        : undefined,
    });

    if (
      !deps.sessionVerifier
      || !deps.permissions
      || !deps.freshnessPolicy
    ) return reject("UNAVAILABLE");

    const resolved = await resolveExecutionEvidence(
      Object.freeze({
        credential,
        tenantId: operation.tenantId,
        permission: "permission.manage",
      }),
      deps,
    );

    if (resolved.status !== "EVIDENCE_CANDIDATE") {
      return reject(resolved.status);
    }

    const administrator = resolved.candidate;
    const binding = administrator.grant.binding;

    if (
      administrator.tenantId !== operation.tenantId
      || administrator.permission !== "permission.manage"
      || binding.tenantId !== operation.tenantId
      || binding.memberId !== administrator.memberId
      || binding.membershipId !== administrator.membershipId
      || binding.permission !== "permission.manage"
      || administrator.grant.grantVersion !== 0
      || !authorityEvidenceIdentifierIsValid(
        administrator.identityId,
      )
      || !authorityEvidenceIdentifierIsValid(
        administrator.grant.grantId,
      )
    ) return reject("INVALID");

    const freshness = evaluateExecutionEvidenceFreshness(
      administrator.session,
      administrator.grant,
      new Date().toISOString(),
      deps.freshnessPolicy,
    );

    if (freshness.status !== "FRESH") {
      return reject(
        freshness.status === "POLICY_UNAVAILABLE"
          ? "UNAVAILABLE"
          : freshness.status,
      );
    }

    return Object.freeze({
      status: "ADMINISTRATOR_EVIDENCE_CANDIDATE",
      operation,
      administrator,
    });
  } catch {
    return reject("UNAVAILABLE");
  }
}