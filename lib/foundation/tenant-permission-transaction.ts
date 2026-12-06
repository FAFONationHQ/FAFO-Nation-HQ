import type { Prisma } from "@prisma/client";

import { isPermission } from "../domain/authorization";

import {
  authorityEvidenceIdentifierIsValid,
  authorityEvidenceTimestampIsValid,
} from "../domain/authority-evidence";

import {
  validatePermissionGrantScope,
  validatePermissionGrantRecord,
} from "./tenant-permission-lifecycle";

export type InternalPermissionOperation = Readonly<{
  tenantId: string;
  memberId: string;
  membershipId: string;
  permission: string;
  grantId: string;
  operationId: string;
  action: "ISSUE" | "REVOKE";
  expectedVersion: null | 0;
}>;

export type InternalPermissionProvenance = Readonly<{
  subjectId: string;
  evidenceReference: string;
  authorityReference: string;
  recordedAt: string;
}>;

export class PermissionTransactionFault extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "PermissionTransactionFault";
  }
}

function fail(code: string): never {
  throw new PermissionTransactionFault(code);
}

/**
 * Internal persistence primitive only.
 * Requires an enclosing trusted transaction owner.
 * Caller provenance is not administrator authorization.
 * No production composition or bootstrap access.
 * Every thrown fault requires transaction rollback.
 * Returned receipts do not establish committed success.
 */
export async function applyPermissionTransaction(
  tx: Prisma.TransactionClient,
  supplied: InternalPermissionOperation,
  suppliedProvenance: InternalPermissionProvenance,
) {
  const input = Object.freeze(structuredClone(supplied));
  const provenance = Object.freeze(
    structuredClone(suppliedProvenance),
  );

  // Narrow untrusted permission strings before entering
  // the existing typed lifecycle contract.
  if (
    typeof input.permission !== "string"
    || !isPermission(input.permission)
  ) fail("INVALID_SCOPE");

  const scope = validatePermissionGrantScope({
    tenantId: input.tenantId,
    memberId: input.memberId,
    membershipId: input.membershipId,
    permission: input.permission,
  });

  if (!scope) fail("INVALID_SCOPE");

  if (
    !authorityEvidenceIdentifierIsValid(input.grantId)
    || !authorityEvidenceIdentifierIsValid(input.operationId)
    || !authorityEvidenceIdentifierIsValid(
      provenance.evidenceReference,
    )
    || !authorityEvidenceIdentifierIsValid(
      provenance.authorityReference,
    )
    || typeof provenance.subjectId !== "string"
    || provenance.subjectId.length === 0
    || provenance.subjectId.trim() !== provenance.subjectId
    || !authorityEvidenceTimestampIsValid(
      provenance.recordedAt,
    )
  ) fail("INVALID_PROVENANCE");

  if (
    (input.action === "ISSUE"
      && input.expectedVersion !== null)
    || (input.action === "REVOKE"
      && input.expectedVersion !== 0)
    || (input.action !== "ISSUE"
      && input.action !== "REVOKE")
  ) fail("INVALID_TRANSITION");

  const recordedAt = new Date(provenance.recordedAt);

  if (!Number.isFinite(recordedAt.getTime())) {
    fail("INVALID_TIMESTAMP");
  }

  // Reused operation identities are rejected.
  // No automatic replay or retry is authorized.
  const previousEvent =
    await tx.tenantPermissionGrantEvent.findUnique({
      where: {
        tenantId_operationId: {
          tenantId: scope.tenantId,
          operationId: input.operationId,
        },
      },
    });

  if (previousEvent) fail("OPERATION_ALREADY_RECORDED");

  const key = {
    tenantId: scope.tenantId,
    id: input.grantId,
  };

  const current = await tx.tenantPermissionGrant.findUnique({
    where: { tenantId_id: key },
  });

  if (input.action === "ISSUE") {
    if (current) fail("GRANT_ALREADY_EXISTS");

    const competing =
      await tx.tenantPermissionGrant.findFirst({
        where: {
          ...scope,
          state: "ACTIVE",
        },
      });

    if (competing) fail("ACTIVE_SCOPE_EXISTS");

    const inserted = await tx.$executeRaw`
      INSERT INTO "TenantPermissionGrant" (
        "tenantId","id","memberId","membershipId",
        "permission","state","version","issuedAt",
        "issuanceReference"
      ) VALUES (
        ${scope.tenantId},
        ${input.grantId},
        ${scope.memberId},
        ${scope.membershipId},
        ${scope.permission},
        'ACTIVE',0,
        (${recordedAt}::timestamptz AT TIME ZONE 'UTC')::timestamp(3),
        ${provenance.evidenceReference}
      )
    `;

    if (inserted !== 1) fail("GRANT_WRITE_FAILED");
  } else {
    if (!current) fail("GRANT_NOT_FOUND");

    if (
      current.tenantId !== scope.tenantId
      || current.id !== input.grantId
      || current.memberId !== scope.memberId
      || current.membershipId !== scope.membershipId
      || current.permission !== scope.permission
    ) fail("SCOPE_MISMATCH");

    // Only an active version-zero grant may be revoked.
    // Explicit narrowing avoids trusting arbitrary DB strings.
    if (
      current.state !== "ACTIVE"
      || current.version !== 0
    ) fail("INVALID_CURRENT_GRANT");

    const validated = validatePermissionGrantRecord({
      id: current.id,
      scope,
      state: current.state,
      version: current.version,
      issuedAt: current.issuedAt.toISOString(),
      issuanceReference: current.issuanceReference,
      revokedAt: current.revokedAt?.toISOString(),
      revocationReference:
        current.revocationReference ?? undefined,
    });

    if (
      !validated
      || validated.state !== "ACTIVE"
      || validated.version !== 0
    ) fail("INVALID_CURRENT_GRANT");

    const history =
      await tx.tenantPermissionGrantEvent.findMany({
        where: {
          tenantId: scope.tenantId,
          grantId: input.grantId,
        },
        take: 2,
      });

    const issuance = history[0];

    if (
      history.length !== 1
      || issuance.version !== 0
      || issuance.action !== "ISSUE"
      || issuance.recordedAt.toISOString()
        !== current.issuedAt.toISOString()
      || issuance.evidenceReference
        !== current.issuanceReference
      || !authorityEvidenceIdentifierIsValid(
        issuance.authorityReference,
      )
      || !authorityEvidenceIdentifierIsValid(
        issuance.operationId,
      )
      || !/^[0-9]+$/.test(issuance.transactionMarker)
    ) fail("INVALID_CURRENT_HISTORY");

    if (recordedAt.getTime() < current.issuedAt.getTime()) {
      fail("BACKDATED_REVOCATION");
    }

    const changed = await tx.$executeRaw`
      UPDATE "TenantPermissionGrant"
      SET "state"='REVOKED',
          "version"=1,
          "revokedAt"=
            (${recordedAt}::timestamptz AT TIME ZONE 'UTC')::timestamp(3),
          "revocationReference"=${provenance.evidenceReference}
      WHERE "tenantId"=${scope.tenantId}
        AND "id"=${input.grantId}
        AND "memberId"=${scope.memberId}
        AND "membershipId"=${scope.membershipId}
        AND "permission"=${scope.permission}
        AND "state"='ACTIVE'
        AND "version"=0
    `;

    if (changed !== 1) fail("STALE_GRANT");
  }

  const version = input.action === "ISSUE" ? 0 : 1;

  const inserted = await tx.$executeRaw`
    INSERT INTO "TenantPermissionGrantEvent" (
      "tenantId","grantId","version","action",
      "operationId","subjectId","evidenceReference",
      "authorityReference","recordedAt"
    ) VALUES (
      ${scope.tenantId},
      ${input.grantId},
      ${version},
      ${input.action},
      ${input.operationId},
      ${provenance.subjectId},
      ${provenance.evidenceReference},
      ${provenance.authorityReference},
      (${recordedAt}::timestamptz AT TIME ZONE 'UTC')::timestamp(3)
    )
  `;

  if (inserted !== 1) fail("AUDIT_WRITE_FAILED");

  await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;

  return Object.freeze({
    status: "APPLIED_UNCOMMITTED" as const,
    tenantId: scope.tenantId,
    grantId: input.grantId,
    operationId: input.operationId,
    action: input.action,
    version,
    recordedAt: recordedAt.toISOString(),
  });
}
