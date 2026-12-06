import type { PrismaClient } from "@prisma/client";

import type {
  ExecutionEvidenceDependencies,
} from "./execution-identity-membership";

import {
  prepareAdministratorPermissionOperation,
} from "./administrator-permission-operation";

import {
  resolveAdministratorExecutionEvidence,
} from "./administrator-execution-evidence";

import {
  lockAdministratorAuthority,
} from "./administrator-authority-lock";

import {
  evaluateExecutionEvidenceFreshness,
} from "./execution-evidence-freshness";

import {
  applyPermissionTransaction,
} from "./tenant-permission-transaction";

type Rejection =
  | "INVALID_REQUEST"
  | "RESTRICTED_PERMISSION"
  | "INVALID"
  | "DENIED"
  | "UNAVAILABLE"
  | "STALE"
  | "TRANSACTION_UNCONFIRMED";

export type AdministratorTransactionResult =
  | Readonly<{
      status: "COMMITTED";
      tenantId: string;
      grantId: string;
      operationId: string;
      action: "ISSUE" | "REVOKE";
      version: number;
      recordedAt: string;
    }>
  | Readonly<{ status: Rejection }>;

class AdministratorTransactionAbort extends Error {
  constructor(readonly status: Rejection) {
    super(status);
  }
}

/**
 * Internal transaction owner.
 *
 * Dependencies must eventually be supplied by trusted
 * server composition, never by an external request.
 * Synthetic providers do not establish genuine authority.
 *
 * No automatic retries, bootstrap or public activation.
 */
export class InternalAdministratorPermissionTransactionOwner {
  private readonly dependencies: ExecutionEvidenceDependencies;

  constructor(
    private readonly client: PrismaClient,
    dependencies: ExecutionEvidenceDependencies,
  ) {
    this.dependencies = Object.freeze({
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
  }

  async execute(
    supplied: unknown,
    credential: unknown,
  ): Promise<AdministratorTransactionResult> {
    const reject = (
      status: Rejection,
    ): AdministratorTransactionResult =>
      Object.freeze({ status });

    const prepared =
      prepareAdministratorPermissionOperation(supplied);

    if (prepared.status !== "PREPARED") {
      return reject(prepared.status);
    }

    const operation = prepared.operation;

    try {
      const resolved =
        await resolveAdministratorExecutionEvidence(
          operation,
          credential,
          this.dependencies,
        );

      if (
        resolved.status !== "ADMINISTRATOR_EVIDENCE_CANDIDATE"
      ) return reject(resolved.status);

      const administrator =
        structuredClone(resolved.administrator);

      const policy = this.dependencies.freshnessPolicy;

      const requireFreshness = () => {
        const freshness =
          evaluateExecutionEvidenceFreshness(
            administrator.session,
            administrator.grant,
            new Date().toISOString(),
            policy,
          );

        if (freshness.status !== "FRESH") {
          throw new AdministratorTransactionAbort(
            freshness.status === "POLICY_UNAVAILABLE"
              ? "UNAVAILABLE"
              : freshness.status,
          );
        }
      };

      const receipt = await this.client.$transaction(
        async tx => {
          const locked = await lockAdministratorAuthority(
            tx,
            administrator,
            operation.tenantId,
            policy,
          );

          if (
            locked.status !== "DURABLE_AUTHORITY_LOCKED"
          ) {
            throw new AdministratorTransactionAbort(
              locked.status,
            );
          }

          requireFreshness();

          const recordedAt = new Date().toISOString();

          const applied = await applyPermissionTransaction(
            tx,
            operation,
            {
              subjectId: administrator.memberId,
              evidenceReference:
                administrator.session.verificationReference,
              authorityReference:
                administrator.grant.grantId,
              recordedAt,
            },
          );

          if (
            applied.status !== "APPLIED_UNCOMMITTED"
            || applied.tenantId !== operation.tenantId
            || applied.grantId !== operation.grantId
            || applied.operationId !== operation.operationId
            || applied.action !== operation.action
            || applied.version !== (
              operation.action === "ISSUE" ? 0 : 1
            )
            || applied.recordedAt !== recordedAt
          ) {
            throw new AdministratorTransactionAbort(
              "TRANSACTION_UNCONFIRMED",
            );
          }

          requireFreshness();

          return applied;
        },
        {
          isolationLevel: "Serializable",
          maxWait: 5000,
          timeout: 15000,
        },
      );

      return Object.freeze({
        status: "COMMITTED",
        tenantId: receipt.tenantId,
        grantId: receipt.grantId,
        operationId: receipt.operationId,
        action: receipt.action,
        version: receipt.version,
        recordedAt: receipt.recordedAt,
      });
    } catch (error) {
      return reject(
        error instanceof AdministratorTransactionAbort
          ? error.status
          : "TRANSACTION_UNCONFIRMED",
      );
    }
  }
}