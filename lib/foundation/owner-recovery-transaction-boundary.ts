import {
  replacementCredentialFingerprint,
} from "./owner-recovery-credential-evidence";

import { createHash } from "node:crypto";
import {
  consumeEnrollmentFirstRecoveryEvidence,
} from "./owner-recovery-enrollment-first";

type RecoveryMutation =
  | {
      operation: "REPLACE_CREDENTIAL";
      material: ReturnType<typeof consumeEnrollmentFirstRecoveryEvidence>;
    }
  | {
      operation: "RESTORE_PERMISSION_MANAGE";
    };

import type { PrismaClient } from "@prisma/client";
import {
  canonicalOwnerRecoveryAuthorization,
  type OwnerRecoveryAuthorization,
} from "./owner-recovery-authorization";
import {
  stageOwnerRecoveryAuthorization,
} from "./owner-recovery-trust";
import {
  classifyOwnerRecoveryOutcome,
} from "./owner-recovery-outcome";

/**
 * Private isolated-development transaction boundary.
 *
 * Deliberately rollback-only until reciprocal mutation enforcement
 * and independently resolved operation-specific authority exist.
 *
 * No public composition, mutation callback or success path.
 */
async function runRecoveryTransactionBoundary(
  db: PrismaClient,
  independentPlan: OwnerRecoveryAuthorization,
  supplied: OwnerRecoveryAuthorization,
  signature: Uint8Array,
  resultReference: string,
  mutation?: RecoveryMutation,
  laboratoryCommit = false,
) {
  const rejected = () => classifyOwnerRecoveryOutcome({
    mutationAttempted: false,
    rejectionEstablished: true,
    rollbackEstablished: false,
    durableCommitEstablished: false,
    reciprocalEvidenceEstablished: false,
    deadlineEstablished: false,
  });

  let expected: OwnerRecoveryAuthorization;
  let authorization: OwnerRecoveryAuthorization;
  let sig: Uint8Array;

  try {
    expected = structuredClone(independentPlan);
    authorization = structuredClone(supplied);
    sig = new Uint8Array(signature);

    if (
      canonicalOwnerRecoveryAuthorization(expected) !==
        canonicalOwnerRecoveryAuthorization(authorization) ||
      sig.byteLength !== 64 ||
      typeof resultReference !== "string" ||
      !/^[a-f0-9]{64}$/.test(resultReference)
    ) return rejected();
  } catch {
    return rejected();
  }

  const wallStart = Date.now();
  const monoStart = performance.now();

  const budget = Math.floor(Math.min(
    15000,
    expected.expiresAt - wallStart - 1000,
  ));

  if (wallStart < expected.issuedAt || budget < 1000) {
    return rejected();
  }

  const maxWait = Math.min(5000, Math.floor(budget / 3));
  const timeout = budget - maxWait;

  const remaining = () => {
    const wall = Date.now();
    const mono = performance.now();

    if (wall < wallStart || mono < monoStart) {
      throw new Error("RECOVERY_CLOCK_INVALID");
    }

    const value = Math.floor(Math.min(
      budget - (wall - wallStart),
      budget - (mono - monoStart),
      expected.expiresAt - wall - 1000,
    ));

    if (!Number.isFinite(value) || value <= 0) {
      throw new Error("RECOVERY_DEADLINE_EXCEEDED");
    }

    return value;
  };

  try {
    await db.$transaction(async tx => {
      const ms = String(remaining());

      await tx.$queryRaw`
        SELECT
          set_config('statement_timeout', ${ms}, true),
          set_config('lock_timeout', ${ms}, true),
          set_config('transaction_timeout', ${ms}, true),
          set_config('synchronous_commit', 'on', true)
      `;

      remaining();

      if (mutation) {
        const [admission] = await tx.$queryRaw<
          { admitted: boolean }[]
        >`
          SELECT true AS admitted
          FROM pg_roles
          WHERE rolname = current_user
            AND current_user = session_user
            AND current_user = 'a4_lab_owner'
            AND rolsuper
            AND current_database() ~ '^a4_[a-f0-9]{12}$'
            AND inet_server_addr() = '127.0.0.1'
            AND inet_server_port() = 61349
        `;

        if (admission?.admitted !== true) {
          throw new Error("RECOVERY_LAB_OWNER_ADMISSION_DENIED");
        }

        if (laboratoryCommit) {
          const [commitment] = await tx.$queryRaw<
            { n: number }[]
          >`
            SELECT count(*)::int AS n
            FROM pg_trigger t
            JOIN (
              VALUES
                ('owner_recovery_requires_mutation',
                 'public.require_owner_recovery_freshness()'),
                ('owner_recovery_commit_freshness',
                 'public.require_owner_recovery_freshness()'),
                ('owner_recovery_permission_reciprocity',
                 'public.require_owner_recovery_permission_evidence()'),
                ('owner_recovery_credential_reciprocity',
                 'public.require_owner_recovery_credential_evidence()')
            ) AS required(trigger_name, function_name)
              ON t.tgname = required.trigger_name
             AND t.tgfoid = required.function_name::regprocedure
            WHERE t.tgrelid =
                  'public."OwnerRecoveryExecution"'::regclass
              AND t.tgenabled = 'O'
              AND t.tgdeferrable
              AND t.tginitdeferred
              AND t.tgtype = 5
          `;

          if (commitment?.n !== 4) {
            throw new Error("RECOVERY_COMMITMENT_NOT_QUALIFIED");
          }
        }

        remaining();

        await tx.$executeRawUnsafe(
          "SET LOCAL SESSION AUTHORIZATION a4_lab_verifier",
        );
      }

      await stageOwnerRecoveryAuthorization(
        tx, expected, authorization, sig, resultReference,
      );

      if (mutation) {
        await tx.$executeRawUnsafe("RESET SESSION AUTHORIZATION");
      }

      remaining();

      if (mutation) {
        if (mutation.operation !== expected.operation) {
          throw new Error("RECOVERY_OPERATION_MISMATCH");
        }

        if (mutation.operation === "REPLACE_CREDENTIAL") {
          const material = mutation.material;

          const rows = await tx.$queryRaw<
            { keyHash: string }[]
          >`
            SELECT encode(sha256(c."publicKey"), 'hex') AS "keyHash"
            FROM public."FounderWebAuthnCredential" c
            WHERE c.id = ${expected.targetId}
              AND c."tenantId" = ${expected.tenantId}
              AND c."identityId" = ${expected.identityId}
              AND c."memberId" = ${expected.memberId}
              AND c."membershipId" = ${expected.membershipId}
              AND c."revokedAt" IS NULL
          `;

          if (
            rows.length !== 1 ||
            rows[0].keyHash !== material.historicalPublicKeySha256
          ) {
            throw new Error("RECOVERY_HISTORICAL_KEY_MISMATCH");
          }

          remaining();

          await tx.$executeRaw`
            SELECT public.execute_owner_recovery_credential_mutation(
              ${expected.tenantId},
              ${expected.authorizationId},
              ${material.credentialId},
              ${Buffer.from(material.publicKey)},
              ${BigInt(material.verifiedCounter)}
            )
          `;
        } else {
          remaining();

          await tx.$executeRaw`
            SELECT public.execute_owner_recovery_permission_mutation(
              ${expected.tenantId},
              ${expected.authorizationId}
            )
          `;
        }

        remaining();
      }

      if (laboratoryCommit && mutation) {
        remaining();

        // The admitted laboratory candidate must enforce all
        // deferred constraints. Independent reconciliation remains
        // mandatory; returning here does not confer authority.
        return;
      }

      throw new Error("RECOVERY_MUTATION_ENFORCEMENT_PENDING");
    }, {
      isolationLevel: "Serializable",
      maxWait,
      timeout,
    });
  } catch {
    // A thrown transaction or missing acknowledgement is not,
    // by itself, independent proof of durable rollback.
  }

  return classifyOwnerRecoveryOutcome({
    mutationAttempted: true,
    rejectionEstablished: false,
    rollbackEstablished: false,
    durableCommitEstablished: false,
    reciprocalEvidenceEstablished: false,
    deadlineEstablished: false,
  });
}


function recoveryResultReference(plan: OwnerRecoveryAuthorization) {
  return createHash("sha256")
    .update(canonicalOwnerRecoveryAuthorization(plan))
    .digest("hex");
}

function rejectedRecovery() {
  return classifyOwnerRecoveryOutcome({
    mutationAttempted: false,
    rejectionEstablished: true,
    rollbackEstablished: false,
    durableCommitEstablished: false,
    reciprocalEvidenceEstablished: false,
    deadlineEstablished: false,
  });
}

// Retain the previously qualified staging-only interface.
export async function qualifyRecoveryTransactionBoundary(
  db: PrismaClient,
  independentPlan: OwnerRecoveryAuthorization,
  supplied: OwnerRecoveryAuthorization,
  signature: Uint8Array,
  resultReference: string,
) {
  return runRecoveryTransactionBoundary(
    db, independentPlan, supplied, signature, resultReference,
  );
}

// Credential execution accepts only genuine, single-use ceremony evidence.
async function credentialRecoveryMutation(
  db: PrismaClient,
  independentPlan: OwnerRecoveryAuthorization,
  evidence: object,
  laboratoryCommit: boolean,
) {
  try {
    const expected = structuredClone(independentPlan);

    if (expected.operation !== "REPLACE_CREDENTIAL") {
      return rejectedRecovery();
    }

    const material = consumeEnrollmentFirstRecoveryEvidence(
      evidence, expected,
    );

    return runRecoveryTransactionBoundary(
      db,
      expected,
      material.authorization,
      material.signature,
      recoveryResultReference(expected),
      { operation: "REPLACE_CREDENTIAL", material },
      laboratoryCommit,
    );
  } catch {
    return rejectedRecovery();
  }
}

// Permission execution remains exact-scope and independently governed.
// Existing database lineage and scope guards remain authoritative.
async function permissionRecoveryMutation(
  db: PrismaClient,
  independentPlan: OwnerRecoveryAuthorization,
  supplied: OwnerRecoveryAuthorization,
  signature: Uint8Array,
  laboratoryCommit: boolean,
) {
  try {
    const expected = structuredClone(independentPlan);

    if (
      expected.operation !== "RESTORE_PERMISSION_MANAGE" ||
      expected.replacementFingerprint !== null
    ) {
      return rejectedRecovery();
    }

    return runRecoveryTransactionBoundary(
      db,
      expected,
      supplied,
      signature,
      recoveryResultReference(expected),
      { operation: "RESTORE_PERMISSION_MANAGE" },
      laboratoryCommit,
    );
  } catch {
    return rejectedRecovery();
  }
}

export async function qualifyCredentialRecoveryMutation(
  db: PrismaClient,
  independentPlan: OwnerRecoveryAuthorization,
  evidence: object,
) {
  return credentialRecoveryMutation(
    db, independentPlan, evidence, false,
  );
}

export async function qualifyPermissionRecoveryMutation(
  db: PrismaClient,
  independentPlan: OwnerRecoveryAuthorization,
  supplied: OwnerRecoveryAuthorization,
  signature: Uint8Array,
) {
  return permissionRecoveryMutation(
    db, independentPlan, supplied, signature, false,
  );
}

// Private disposable-laboratory entry points only.
// Neither successful acknowledgement nor an exception establishes
// the durable result. The existing outcome policy requires
// independent reconciliation and forbids automatic retry.

export async function executeCredentialRecoveryInLaboratory(
  db: PrismaClient,
  independentPlan: OwnerRecoveryAuthorization,
  evidence: object,
) {
  return credentialRecoveryMutation(
    db, independentPlan, evidence, true,
  );
}

export async function executePermissionRecoveryInLaboratory(
  db: PrismaClient,
  independentPlan: OwnerRecoveryAuthorization,
  supplied: OwnerRecoveryAuthorization,
  signature: Uint8Array,
) {
  return permissionRecoveryMutation(
    db, independentPlan, supplied, signature, true,
  );
}

// Independent observation only. Use a separate database client
// after the mutation transaction has ended.
// No absence-based rollback inference and no re-entry authority.

export async function reconcileOwnerRecoveryInLaboratory(
  reader: PrismaClient,
  independentPlan: OwnerRecoveryAuthorization,
) {
  const uncertain = () => classifyOwnerRecoveryOutcome({
    mutationAttempted: true,
    rejectionEstablished: false,
    rollbackEstablished: false,
    durableCommitEstablished: false,
    reciprocalEvidenceEstablished: false,
    deadlineEstablished: false,
  });

  try {
    const expected = structuredClone(independentPlan);
    const canonical = canonicalOwnerRecoveryAuthorization(expected);
    const reference = recoveryResultReference(expected);

    return await reader.$transaction(async tx => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");

      const [admission] = await tx.$queryRaw<
        { admitted: boolean }[]
      >`
        SELECT true AS admitted
        WHERE current_user = session_user
          AND current_user = 'a4_lab_owner'
          AND current_database() ~ '^a4_[a-f0-9]{12}$'
          AND inet_server_addr() = '127.0.0.1'
          AND inet_server_port() = 61349
      `;

      if (admission?.admitted !== true) return uncertain();

      const executions = await tx.$queryRaw<
        { marker: string }[]
      >`
        SELECT e."transactionMarker"::text AS marker
        FROM public."OwnerRecoveryExecution" e
        WHERE e."tenantId" = ${expected.tenantId}
          AND e."identityId" = ${expected.identityId}
          AND e."memberId" = ${expected.memberId}
          AND e."membershipId" = ${expected.membershipId}
          AND e."trustKeyId" = ${expected.trustKeyId}
          AND e."incidentId" = ${expected.incidentId}
          AND e."authorizationId" = ${expected.authorizationId}
          AND e."operation" = ${expected.operation}
          AND e."targetId" = ${expected.targetId}
          AND e."replacementFingerprint"
              IS NOT DISTINCT FROM ${expected.replacementFingerprint}
          AND e."authorizationCanonical" = ${canonical}
          AND e."authorizationDigest" = ${reference}
          AND e."resultReference" = ${reference}
      `;

      if (executions.length !== 1) return uncertain();

      const marker = executions[0].marker;
      let reciprocal = false;

      if (expected.operation === "RESTORE_PERMISSION_MANAGE") {
        const [row] = await tx.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n
          FROM public."TenantPermissionGrantEvent" e
          JOIN public."TenantPermissionGrant" g
            ON g."tenantId" = e."tenantId"
           AND g.id = e."grantId"
          WHERE e."tenantId" = ${expected.tenantId}
            AND e."grantId" = ${"owner-recovery-" + reference}
            AND e.version = 0
            AND e.action = 'ISSUE'
            AND e."operationId" = ${reference}
            AND e."subjectId" = ${expected.memberId}
            AND e."authorityReference" = ${expected.trustKeyId}
            AND e."evidenceReference" = ${reference}
            AND e."transactionMarker"::text = ${marker}
            AND g."memberId" = ${expected.memberId}
            AND g."membershipId" = ${expected.membershipId}
            AND g.permission = 'permission.manage'
            AND g."issuanceReference" = ${reference}
            AND g."issuedAt" = e."recordedAt"
        `;

        reciprocal = row?.n === 1;
      } else if (expected.operation === "REPLACE_CREDENTIAL") {
        const evidence = await tx.$queryRaw<
          { mutationKind: string; objectId: string }[]
        >`
          SELECT "mutationKind", "objectId"
          FROM public."OwnerRecoveryMutationEvidence"
          WHERE "tenantId" = ${expected.tenantId}
            AND "authorizationId" = ${expected.authorizationId}
            AND "transactionMarker"::text = ${marker}
        `;

        if (evidence.length !== 4) return uncertain();

        const kinds = new Map(
          evidence.map(e => [e.mutationKind, e.objectId]),
        );

        const replacementId =
          kinds.get("REPLACEMENT_CREDENTIAL_CREATED");

        if (
          kinds.size !== 4 ||
          !replacementId ||
          replacementId === expected.targetId ||
          kinds.get("HISTORICAL_CREDENTIAL_REVOKED") !== expected.targetId ||
          kinds.get("HISTORICAL_ANCHOR_REVOKED") !== expected.targetId ||
          kinds.get("REPLACEMENT_ANCHOR_CREATED") !== replacementId
        ) return uncertain();

        const credentials = await tx.$queryRaw<
          { publicKey: Uint8Array; counter: string }[]
        >`
          SELECT c."publicKey", c.counter::text AS counter
          FROM public."FounderWebAuthnCredential" c
          WHERE c.id = ${replacementId}
            AND c."tenantId" = ${expected.tenantId}
            AND c."identityId" = ${expected.identityId}
            AND c."memberId" = ${expected.memberId}
            AND c."membershipId" = ${expected.membershipId}
        `;

        reciprocal = credentials.length === 1 &&
          replacementCredentialFingerprint({
            id: replacementId,
            publicKey: new Uint8Array(credentials[0].publicKey),
            counter: Number(credentials[0].counter),
          }) === expected.replacementFingerprint;
      }

      // Physical commit-time evidence remains ENG-02-RR-01.
      // Durable observation never silently certifies that deadline.

      return classifyOwnerRecoveryOutcome({
        mutationAttempted: true,
        rejectionEstablished: false,
        rollbackEstablished: false,
        durableCommitEstablished: true,
        reciprocalEvidenceEstablished: reciprocal,
        deadlineEstablished: false,
      });
    }, {
      isolationLevel: "Serializable",
      maxWait: 3000,
      timeout: 10000,
    });
  } catch {
    return uncertain();
  }
}
