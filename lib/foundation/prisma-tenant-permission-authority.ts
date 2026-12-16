import type { PrismaClient } from "@prisma/client";

import {
  authorityEvidenceIdentifierIsValid,
  authorityEvidenceTimestampIsValid,
} from "../domain/authority-evidence";

import {
  validatePermissionGrantScope,
  validatePermissionGrantRecord,
  type PermissionGrantRecord,
} from "./tenant-permission-lifecycle";

import type {
  TenantPermissionAuthority,
  TenantPermissionDecision,
  TenantPermissionQuery,
} from "./tenant-permission-evidence";

export type PermissionReaderPolicy = Readonly<{
  authorityId: string;
  authorityVersion: number;
  maximumEvidenceAgeMs: number;
}>;

type AuthorityRow = {
  id: string;
  tenantId: string;
  memberId: string;
  membershipId: string;
  permission: string;
  state: string;
  version: number;
  issuedAt: Date;
  issuanceReference: string;
  revokedAt: Date | null;
  revocationReference: string | null;
  memberStatus: string;
  tenantStatus: string;
  membershipStatus: string;
  memberSuspendedAt: Date | null;
  tenantSuspendedAt: Date | null;
  membershipSuspendedAt: Date | null;
  memberSuspensionReason: string | null;
  tenantSuspensionReason: string | null;
  membershipSuspensionReason: string | null;
  eventVersion: number | null;
  eventAction: string | null;
  eventRecordedAt: Date | null;
  eventEvidenceReference: string | null;
  eventAuthorityReference: string | null;
  eventOperationId: string | null;
  eventSubjectId: string | null;
  eventTransactionMarker: string | null;
  eventCount: number;
};

const denied = (): TenantPermissionDecision =>
  Object.freeze({ status: "DENIED" });

const unavailable = (): TenantPermissionDecision =>
  Object.freeze({ status: "UNAVAILABLE" });

/**
 * Internal durable evidence reader.
 * A positive result is not an executable capability.
 * Production composition and execution-time revalidation are separate.
 */
export class PrismaTenantPermissionAuthority
implements TenantPermissionAuthority {
  readonly #client: PrismaClient;
  readonly #policy?: PermissionReaderPolicy;

  constructor(
    client: PrismaClient,
    policy?: PermissionReaderPolicy,
  ) {
    this.#client = client;
    this.#policy = policy
      ? Object.freeze({ ...policy })
      : undefined;
  }

  async evaluate(
    input: TenantPermissionQuery,
  ): Promise<TenantPermissionDecision> {
    try {
      const scope = validatePermissionGrantScope(input);

      if (
        !scope
        || !authorityEvidenceTimestampIsValid(input.evaluatedAt)
      ) return denied();

      const query = Object.freeze({
        ...scope,
        evaluatedAt: input.evaluatedAt,
      });

      const policy = this.#policy;

      if (
        !policy
        || !authorityEvidenceIdentifierIsValid(policy.authorityId)
        || !Number.isSafeInteger(policy.authorityVersion)
        || policy.authorityVersion < 0
        || !Number.isSafeInteger(policy.maximumEvidenceAgeMs)
        || policy.maximumEvidenceAgeMs <= 0
      ) return unavailable();

      const evaluated = Date.parse(query.evaluatedAt);
      const started = Date.now();

      if (
        !Number.isFinite(evaluated)
        || evaluated > started
        || started - evaluated >= policy.maximumEvidenceAgeMs
      ) return denied();

      const expires = evaluated + policy.maximumEvidenceAgeMs;

      if (!Number.isSafeInteger(expires)) return unavailable();

      const freshUntil = new Date(expires).toISOString();

      if (!authorityEvidenceTimestampIsValid(freshUntil)) {
        return unavailable();
      }

      // One statement gives a consistent PostgreSQL read snapshot.
      // No global role or membership-derived permission inference.
      const rows = await this.#client.$queryRaw<AuthorityRow[]>`
        SELECT
          g."id",
          g."tenantId",
          g."memberId",
          g."membershipId",
          g."permission",
          g."state",
          g."version",
          g."issuedAt",
          g."issuanceReference",
          g."revokedAt",
          g."revocationReference",
          u."status"::text AS "memberStatus",
          t."status"::text AS "tenantStatus",
          m."status"::text AS "membershipStatus",
          u."suspensionEffectiveAt" AS "memberSuspendedAt",
          t."suspensionEffectiveAt" AS "tenantSuspendedAt",
          m."suspensionEffectiveAt" AS "membershipSuspendedAt",
          u."suspensionReason" AS "memberSuspensionReason",
          t."suspensionReason" AS "tenantSuspensionReason",
          m."suspensionReason" AS "membershipSuspensionReason",
          e."version" AS "eventVersion",
          e."action" AS "eventAction",
          e."recordedAt" AS "eventRecordedAt",
          e."evidenceReference" AS "eventEvidenceReference",
          e."authorityReference" AS "eventAuthorityReference",
          e."operationId" AS "eventOperationId",
          e."subjectId" AS "eventSubjectId",
          e."transactionMarker" AS "eventTransactionMarker",
          (
            SELECT count(*)::int
            FROM "TenantPermissionGrantEvent" h
            WHERE h."tenantId" = g."tenantId"
              AND h."grantId" = g."id"
          ) AS "eventCount"
        FROM "TenantPermissionGrant" g
        JOIN "TenantMembership" m
          ON m."id" = g."membershipId"
          AND m."memberId" = g."memberId"
          AND m."tenantId" = g."tenantId"
        JOIN "User" u ON u."id" = g."memberId"
        JOIN "Tenant" t ON t."id" = g."tenantId"
        LEFT JOIN "TenantPermissionGrantEvent" e
          ON e."tenantId" = g."tenantId"
          AND e."grantId" = g."id"
          AND e."version" = g."version"
        WHERE g."tenantId" = ${scope.tenantId}
          AND g."memberId" = ${scope.memberId}
          AND g."membershipId" = ${scope.membershipId}
          AND g."permission" = ${scope.permission}
          AND g."state" = 'ACTIVE'
        LIMIT 2
      `;

      if (rows.length === 0) return denied();
      if (rows.length !== 1) return unavailable();

      const row = structuredClone(rows[0]);

      if (
        row.tenantId !== scope.tenantId
        || row.memberId !== scope.memberId
        || row.membershipId !== scope.membershipId
        || row.permission !== scope.permission
      ) return unavailable();

      if (
        row.memberStatus !== "ACTIVE"
        || row.tenantStatus !== "ACTIVE"
        || row.membershipStatus !== "ACTIVE"
        || row.memberSuspendedAt !== null
        || row.tenantSuspendedAt !== null
        || row.membershipSuspendedAt !== null
        || row.memberSuspensionReason !== null
        || row.tenantSuspensionReason !== null
        || row.membershipSuspensionReason !== null
      ) return denied();

      const grant = validatePermissionGrantRecord({
        id: row.id,
        scope,
        state: row.state,
        version: row.version,
        issuedAt: row.issuedAt.toISOString(),
        issuanceReference: row.issuanceReference,
        revokedAt: row.revokedAt?.toISOString(),
        revocationReference: row.revocationReference ?? undefined,
      } as PermissionGrantRecord);

      if (!grant) return unavailable();
      if (grant.state !== "ACTIVE") return denied();

      if (
        row.eventCount !== 1
        || row.eventVersion !== 0
        || row.eventAction !== "ISSUE"
        || row.eventRecordedAt?.toISOString() !== grant.issuedAt
        || row.eventEvidenceReference !== grant.issuanceReference
        || !authorityEvidenceIdentifierIsValid(row.eventAuthorityReference)
        || !authorityEvidenceIdentifierIsValid(row.eventOperationId)
        || typeof row.eventSubjectId !== "string"
        || row.eventSubjectId.length === 0
        || row.eventSubjectId.trim() !== row.eventSubjectId
        || typeof row.eventTransactionMarker !== "string"
        || !/^[0-9]+$/.test(row.eventTransactionMarker)
      ) return unavailable();

      const finished = Date.now();

      if (
        Date.parse(grant.issuedAt) > evaluated
        || finished < started
        || finished >= expires
      ) return denied();

      return Object.freeze({
        status: "GRANTED",
        authorityId: policy.authorityId,
        authorityVersion: policy.authorityVersion,
        grantId: grant.id,
        grantVersion: grant.version,
        effectiveAt: grant.issuedAt,
        freshUntil,
        binding: query,
      });
    } catch {
      return unavailable();
    }
  }
}
