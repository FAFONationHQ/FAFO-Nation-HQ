import {
  deriveAdministratorOperationSnapshot,
} from "./administrator-operation-fingerprint";

import {
  restoreAdministratorContextSnapshot,
  matchesFreshAdministratorContext,
} from "./administrator-context-binding";

import {
  deriveAdministratorExecutionBudget,
} from "./administrator-challenge-lifetime";


/**
 * Internal trusted-composition input.
 * Must originate from protected issuance and retained context.
 * Never construct this object directly from an external request.
 */
export type ProtectedAdministratorExecutionProof = Readonly<{
  proofId: string;
  secret: string;
  issuedAt: string;
  expiresAt: string;
  retained: Parameters<typeof restoreAdministratorContextSnapshot>[0];
}>;

type ProtectedCommittedReceipt = Readonly<{
  status: "COMMITTED" | "COMMITTED_DEADLINE_UNCONFIRMED";
  tenantId: string;
  grantId: string;
  operationId: string;
  action: "ISSUE" | "REVOKE";
  version: number;
  recordedAt: string;
  proofId: string;
}>;

export type ProtectedAdministratorTransactionResult =
  | ProtectedCommittedReceipt
  | Readonly<{ status: Rejection }>;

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
export type ProtectedAdministratorConnectionGuard = (
  connection: Pick<PrismaClient, "$queryRaw">,
) => Promise<void>;

export class InternalAdministratorPermissionTransactionOwner {
  private readonly dependencies: ExecutionEvidenceDependencies;

  constructor(
    private readonly client: PrismaClient,
    dependencies: ExecutionEvidenceDependencies,
    private readonly protectedConnectionGuard?: ProtectedAdministratorConnectionGuard,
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

  /**
   * Closed internal proof-bound execution pathway.
   *
   * The client must be independently restricted, and the
   * proof and dependencies must originate from trusted composition.
   * The existing historical execute method is not an authorized
   * production fallback for this pathway.
   *
   * No automatic retries or public activation.
   */
  async executeProtected(
    supplied: unknown,
    credential: unknown,
    suppliedProof: ProtectedAdministratorExecutionProof,
  ): Promise<ProtectedAdministratorTransactionResult> {
    const reject = (
      status: Rejection,
    ): ProtectedAdministratorTransactionResult =>
      Object.freeze({ status });

    const prepared = prepareAdministratorPermissionOperation(supplied);

    if (prepared.status !== "PREPARED") {
      return reject(prepared.status);
    }

    const operation = prepared.operation;

    let transactionStarted = false;

    try {
      const proof = structuredClone(suppliedProof);

      if (
        typeof proof.proofId !== "string"
        || !/^[a-f0-9]{64}$/.test(proof.proofId)
        || typeof proof.secret !== "string"
        || !/^[A-Za-z0-9_-]{43}$/.test(proof.secret)
      ) {
        return reject("INVALID");
      }

      const snapshot = deriveAdministratorOperationSnapshot(operation);
      const retained = restoreAdministratorContextSnapshot(proof.retained);

      if (
        snapshot.canonical !== proof.retained.operationCanonical
        || snapshot.fingerprint !== proof.retained.operationFingerprint
        || retained.operation.operationId !== operation.operationId
      ) {
        return reject("INVALID");
      }

      // Resolve fresh authority before acquiring the transaction.
      // Never accept externally supplied session or grant evidence.

      const resolved = await resolveAdministratorExecutionEvidence(
        operation,
        credential,
        this.dependencies,
      );

      if (resolved.status !== "ADMINISTRATOR_EVIDENCE_CANDIDATE") {
        return reject(resolved.status);
      }

      const administrator = structuredClone(resolved.administrator);
      const wallStart = Date.now();
      const monotonicStart = performance.now();

      const observedAt = new Date(wallStart).toISOString();

      if (
        !matchesFreshAdministratorContext(
          proof.retained,
          administrator,
          observedAt,
        )
      ) {
        return reject("DENIED");
      }

      let initialBudget;

      try {
        initialBudget = deriveAdministratorExecutionBudget(
          administrator,
          proof,
          observedAt,
        );
      } catch {
        return reject("STALE");
      }

      let previousWall = wallStart;
      let previousMonotonic = monotonicStart;

      const remainingBudget = (): number => {
        const wall = Date.now();
        const monotonic = performance.now();

        if (
          !Number.isFinite(wall)
          || !Number.isFinite(monotonic)
          || wall < previousWall
          || monotonic < previousMonotonic
        ) {
          throw new AdministratorTransactionAbort("STALE");
        }

        previousWall = wall;
        previousMonotonic = monotonic;

        let refreshedBudget;

        try {
          refreshedBudget = deriveAdministratorExecutionBudget(
            administrator,
            proof,
            new Date(wall).toISOString(),
          );
        } catch {
          throw new AdministratorTransactionAbort("STALE");
        }

        const remaining = Math.floor(Math.min(
          initialBudget.transactionTimeoutMs
            - (monotonic - monotonicStart),
          initialBudget.transactionTimeoutMs
            - (wall - wallStart),
          Date.parse(initialBudget.mustFinishBy) - wall,
          refreshedBudget.transactionTimeoutMs,
        ));

        if (!Number.isSafeInteger(remaining) || remaining <= 0) {
          throw new AdministratorTransactionAbort("STALE");
        }

        return remaining;
      };

      const totalBudget = remainingBudget();

      // Reserve the connection-acquisition budget within
      // the total transaction deadline.

      const maxWait = Math.min(
        5000,
        Math.floor(totalBudget / 3),
      );

      if (maxWait < 1 || totalBudget - maxWait < 1) {
        return reject("STALE");
      }

      transactionStarted = true;

      const applied = await this.client.$transaction(
        async tx => {
          // Acquisition time is included in the original budget.
          // Do not reset the deadline after obtaining the connection.

          const available = remainingBudget();
          const timeoutValue = `${available}ms`;

          await tx.$queryRaw`
            SELECT
              pg_catalog.set_config(
                'transaction_timeout', ${timeoutValue}, true
              ),
              pg_catalog.set_config(
                'statement_timeout', ${timeoutValue}, true
              ),
              pg_catalog.set_config(
                'lock_timeout', ${timeoutValue}, true
              ),
              pg_catalog.set_config(
                'synchronous_commit', 'on', true
              )
          `;

          remainingBudget();

          // The database function revalidates and locks current
          // authority, then performs atomic permission execution.
          // All request values are bound SQL parameters.

          if (this.protectedConnectionGuard) {
            await this.protectedConnectionGuard(tx);
            remainingBudget();
          }

          const rows = await tx.$queryRaw<
            { receipt: Record<string, unknown> }[]
          >`
            SELECT public.execute_administrator_operation_proof(
              ${proof.proofId}::text,
              ${proof.secret}::text,
              ${snapshot.canonical}::text,
              ${administrator.session.sessionId}::text
            ) AS receipt
          `;

          const receipt = rows.length === 1
            ? rows[0].receipt
            : null;

          if (
            !receipt
            || receipt.status !== "APPLIED_UNCOMMITTED"
            || receipt.tenantId !== operation.tenantId
            || receipt.grantId !== operation.grantId
            || receipt.operationId !== operation.operationId
            || receipt.action !== operation.action
            || receipt.version !== (operation.action === "ISSUE" ? 0 : 1)
            || receipt.proofId !== proof.proofId
            || typeof receipt.recordedAt !== "string"
          ) {
            throw new AdministratorTransactionAbort(
              "TRANSACTION_UNCONFIRMED",
            );
          }

          const recorded = Date.parse(receipt.recordedAt);

          if (
            !Number.isFinite(recorded)
            || new Date(recorded).toISOString() !== receipt.recordedAt
            || recorded < Date.parse(proof.issuedAt)
            || recorded >= Date.parse(initialBudget.authorityExpiresAt)
            || recorded > Date.now()
          ) {
            throw new AdministratorTransactionAbort(
              "TRANSACTION_UNCONFIRMED",
            );
          }

          // The execution function already checks the historical
          // grant and reciprocal audit constraints.
          // Do not force all deferred constraints to execute early.

          remainingBudget();

          return Object.freeze({
            tenantId: operation.tenantId,
            grantId: operation.grantId,
            operationId: operation.operationId,
            action: operation.action,
            version: operation.action === "ISSUE" ? 0 : 1,
            recordedAt: receipt.recordedAt,
            proofId: proof.proofId,
          });
        },
        {
          isolationLevel: "Serializable",
          maxWait,
          timeout: totalBudget - maxWait,
        },
      );

      // A resolved transaction confirms commit acknowledgment,
      // not the exact physical commit instant.
      // Never disguise a confirmed commit as a rollback.

      let status: ProtectedCommittedReceipt["status"] = "COMMITTED";

      try {
        remainingBudget();
      } catch {
        status = "COMMITTED_DEADLINE_UNCONFIRMED";
      }

      return Object.freeze({
        status,
        ...applied,
      });

    } catch (error) {
      if (error instanceof AdministratorTransactionAbort) {
        return reject(error.status);
      }

      return reject(
        transactionStarted
          ? "TRANSACTION_UNCONFIRMED"
          : "UNAVAILABLE",
      );
    }
  }

  /**
   * Intended entry point for future private administrator
   * composition.
   *
   * The supplied handle contains only a proof identifier
   * and secret. All authorization metadata is retrieved
   * from protected database persistence.
   *
   * Dependencies and the restricted database client must
   * originate from trusted server composition.
   *
   * Observation is not authorization or proof consumption.
   * executeProtected resolves fresh authority again and
   * independently validates the proof during execution.
   */
  async executeObserved(
    supplied: unknown,
    credential: unknown,
    suppliedHandle: unknown,
  ): Promise<ProtectedAdministratorTransactionResult> {
    const reject = (
      status: Rejection,
    ): ProtectedAdministratorTransactionResult =>
      Object.freeze({ status });

    const exactRecord = (
      value: unknown,
      keys: readonly string[],
    ): value is Record<string, unknown> => {
      return (
        value !== null
        && typeof value === "object"
        && !Array.isArray(value)
        && Object.keys(value).length === keys.length
        && keys.every(key =>
          Object.prototype.hasOwnProperty.call(value, key)
        )
      );
    };

    const prepared = prepareAdministratorPermissionOperation(supplied);

    if (prepared.status !== "PREPARED") {
      return reject(prepared.status);
    }

    const operation = prepared.operation;

    try {
      const handle = structuredClone(suppliedHandle);

      if (
        !exactRecord(handle, ["proofId", "secret"])
        || typeof handle.proofId !== "string"
        || !/^[a-f0-9]{64}$/.test(handle.proofId)
        || typeof handle.secret !== "string"
        || !/^[A-Za-z0-9_-]{43}$/.test(handle.secret)
      ) {
        return reject("INVALID");
      }

      const proofId = handle.proofId;
      const secret = handle.secret;

      const snapshot = deriveAdministratorOperationSnapshot(
        operation,
      );

      const resolved = await resolveAdministratorExecutionEvidence(
        operation,
        credential,
        this.dependencies,
      );

      if (resolved.status !== "ADMINISTRATOR_EVIDENCE_CANDIDATE") {
        return reject(resolved.status);
      }

      const administrator = structuredClone(
        resolved.administrator,
      );

      const sessionId = administrator.session.sessionId;

      // The observation is read-only and parameterized.
      // Neither raw secrets nor database exception details
      // are included in returned application results.

      const observe = (connection: Pick<PrismaClient, "$queryRaw">) => connection.$queryRaw<
        { receipt: unknown }[]
      >`
        SELECT public.observe_administrator_execution_proof(
          ${proofId}::text,
          ${secret}::text,
          ${snapshot.canonical}::text,
          ${sessionId}::text
        ) AS receipt
      `;

      const guard = this.protectedConnectionGuard;

      const rows = guard
        ? await this.client.$transaction(
            async (tx) => {
              await guard(tx);
              return observe(tx);
            },
            { isolationLevel: "Serializable", maxWait: 1000, timeout: 3000 },
          )
        : await observe(this.client);

      if (!Array.isArray(rows) || rows.length !== 1) {
        return reject("UNAVAILABLE");
      }

      const receipt = structuredClone(rows[0].receipt);

      if (
        !exactRecord(receipt, [
          "status",
          "proofId",
          "issuedAt",
          "expiresAt",
          "retained",
        ])
        || receipt.status !== "PROOF_OBSERVED"
        || receipt.proofId !== proofId
        || typeof receipt.issuedAt !== "string"
        || typeof receipt.expiresAt !== "string"
      ) {
        return reject("UNAVAILABLE");
      }

      const retained = receipt.retained;

      if (
        !exactRecord(retained, [
          "operationCanonical",
          "operationFingerprint",
          "contextCanonical",
          "contextFingerprint",
        ])
        || typeof retained.operationCanonical !== "string"
        || typeof retained.operationFingerprint !== "string"
        || typeof retained.contextCanonical !== "string"
        || typeof retained.contextFingerprint !== "string"
      ) {
        return reject("UNAVAILABLE");
      }

      if (
        retained.operationCanonical !== snapshot.canonical
        || retained.operationFingerprint !== snapshot.fingerprint
      ) {
        return reject("INVALID");
      }

      const context = Object.freeze({
        operationCanonical: retained.operationCanonical,
        operationFingerprint: retained.operationFingerprint,
        contextCanonical: retained.contextCanonical,
        contextFingerprint: retained.contextFingerprint,
      });

      try {
        restoreAdministratorContextSnapshot(context);
      } catch {
        return reject("INVALID");
      }

      const proof: ProtectedAdministratorExecutionProof =
        Object.freeze({
          proofId,
          secret,
          issuedAt: receipt.issuedAt,
          expiresAt: receipt.expiresAt,
          retained: context,
        });

      const observedAt = new Date().toISOString();

      if (
        !matchesFreshAdministratorContext(
          context,
          administrator,
          observedAt,
        )
      ) {
        return reject("DENIED");
      }

      try {
        deriveAdministratorExecutionBudget(
          administrator,
          proof,
          observedAt,
        );
      } catch {
        return reject("STALE");
      }

      // Reuse the verified D34 transaction owner.
      // No historical execution fallback or automatic retry.

      return await this.executeProtected(
        operation,
        credential,
        proof,
      );

    } catch {
      return reject("UNAVAILABLE");
    }
  }
}
