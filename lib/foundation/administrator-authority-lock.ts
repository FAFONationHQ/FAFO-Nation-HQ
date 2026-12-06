import type { Prisma } from "@prisma/client";

import type {
  ExecutionEvidenceCandidate,
} from "./execution-identity-membership";

import {
  evaluateExecutionEvidenceFreshness,
  type ExecutionFreshnessPolicy,
} from "./execution-evidence-freshness";

import {
  authorityEvidenceIdentifierIsValid,
} from "../domain/authority-evidence";

import {
  validatePermissionGrantScope,
} from "./tenant-permission-lifecycle";

export type AdministratorLockResult = Readonly<{
  status:
    | "DURABLE_AUTHORITY_LOCKED"
    | "DENIED"
    | "INVALID"
    | "STALE"
    | "UNAVAILABLE";
}>;

/**
 * Internal transaction-bound durable authority check.
 *
 * The caller must own the transaction and roll back on any
 * non-success result. Locks remain effective only inside
 * that transaction.
 *
 * This is not a session verifier, executable capability,
 * bootstrap mechanism or public authorization boundary.
 */
export async function lockAdministratorAuthority(
  tx: Prisma.TransactionClient,
  supplied: ExecutionEvidenceCandidate,
  tenantId: string,
  suppliedPolicy?: ExecutionFreshnessPolicy,
): Promise<AdministratorLockResult> {
  const result = (
    status: AdministratorLockResult["status"],
  ): AdministratorLockResult => Object.freeze({ status });

  try {
    const administrator = structuredClone(supplied);
    const policy = suppliedPolicy
      ? Object.freeze({ ...suppliedPolicy })
      : undefined;

    const scope = validatePermissionGrantScope({
      tenantId,
      memberId: administrator.memberId,
      membershipId: administrator.membershipId,
      permission: "permission.manage",
    });

    const grant = administrator.grant;
    const session = administrator.session;

    if (
      !scope
      || scope.tenantId !== tenantId
      || scope.memberId !== administrator.memberId
      || scope.membershipId !== administrator.membershipId
      || administrator.tenantId !== tenantId
      || administrator.permission !== "permission.manage"
      || grant.status !== "GRANTED"
      || grant.grantVersion !== 0
      || grant.binding.tenantId !== tenantId
      || grant.binding.memberId !== administrator.memberId
      || grant.binding.membershipId !== administrator.membershipId
      || grant.binding.permission !== "permission.manage"
      || !authorityEvidenceIdentifierIsValid(administrator.identityId)
      || !authorityEvidenceIdentifierIsValid(grant.grantId)
    ) return result("INVALID");

    const freshness = () =>
      evaluateExecutionEvidenceFreshness(
        session,
        grant,
        new Date().toISOString(),
        policy,
      ).status;

    const before = freshness();

    if (before !== "FRESH") {
      return result(
        before === "POLICY_UNAVAILABLE"
          ? "UNAVAILABLE"
          : before,
      );
    }

    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT g."id"
      FROM "TenantPermissionGrant" g
      JOIN "TenantMembership" m
        ON m."id" = g."membershipId"
        AND m."memberId" = g."memberId"
        AND m."tenantId" = g."tenantId"
      JOIN "User" u ON u."id" = g."memberId"
      JOIN "Tenant" t ON t."id" = g."tenantId"
      JOIN "AuthenticationIdentity" i
        ON i."memberId" = u."id"
      JOIN "TenantPermissionGrantEvent" e
        ON e."tenantId" = g."tenantId"
        AND e."grantId" = g."id"
        AND e."version" = 0
      WHERE g."tenantId" = ${tenantId}
        AND g."id" = ${grant.grantId}
        AND g."memberId" = ${administrator.memberId}
        AND g."membershipId" = ${administrator.membershipId}
        AND g."permission" = 'permission.manage'
        AND g."state" = 'ACTIVE'
        AND g."version" = 0
        AND g."revokedAt" IS NULL
        AND g."revocationReference" IS NULL
        AND g."issuedAt" =
          (${new Date(grant.effectiveAt)}::timestamptz
            AT TIME ZONE 'UTC')::timestamp(3)
        AND i."id" = ${administrator.identityId}
        AND i."provider" = ${session.provider}
        AND i."providerSubject" = ${session.providerSubject}
        AND i."status" = 'ACTIVE'
        AND i."revokedAt" IS NULL
        AND i."revocationReason" IS NULL
        AND u."status" = 'ACTIVE'
        AND u."suspensionEffectiveAt" IS NULL
        AND u."suspensionReason" IS NULL
        AND t."status" = 'ACTIVE'
        AND t."suspensionEffectiveAt" IS NULL
        AND t."suspensionReason" IS NULL
        AND m."status" = 'ACTIVE'
        AND m."suspensionEffectiveAt" IS NULL
        AND m."suspensionReason" IS NULL
        AND e."action" = 'ISSUE'
        AND e."recordedAt" = g."issuedAt"
        AND e."evidenceReference" = g."issuanceReference"
        AND e."authorityReference" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
        AND e."operationId" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
        AND length(e."subjectId") > 0
        AND e."subjectId" = btrim(e."subjectId")
        AND e."transactionMarker" ~ '^[0-9]+$'
        AND (
          SELECT count(*)
          FROM "TenantPermissionGrantEvent" h
          WHERE h."tenantId" = g."tenantId"
            AND h."grantId" = g."id"
        ) = 1
      FOR SHARE OF g, m, u, t, i
    `;

    if (rows.length === 0) return result("DENIED");

    if (
      rows.length !== 1
      || rows[0].id !== grant.grantId
    ) return result("UNAVAILABLE");

    const after = freshness();

    if (after !== "FRESH") {
      return result(
        after === "POLICY_UNAVAILABLE"
          ? "UNAVAILABLE"
          : after,
      );
    }

    return result("DURABLE_AUTHORITY_LOCKED");
  } catch {
    return result("UNAVAILABLE");
  }
}