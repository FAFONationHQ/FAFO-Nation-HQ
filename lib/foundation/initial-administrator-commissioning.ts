import type { PrismaClient } from "@prisma/client";

import {
  authorityEvidenceIdentifierIsValid,
} from "../domain/authority-evidence";

import {
  applyPermissionTransaction,
} from "./tenant-permission-transaction";

type OwnerCommissioning = Readonly<{
  tenantId: string;
  provider: string;
  providerSubject: string;
  approvalReference: string;
}>;

class CommissioningDenied extends Error {}

/**
 * Offline database-owner commissioning only.
 *
 * Never expose this operation through an application route.
 * Membership, callsign, authentication and MFA alone cannot
 * establish commissioning authority.
 *
 * Database ownership is the independent trust boundary.
 * The approval reference records offline owner authorization;
 * it is not a browser credential or an MFA assertion.
 */
export async function commissionInitialAdministrator(
  client: PrismaClient,
  supplied: OwnerCommissioning,
) {
  try {
    const input = Object.freeze(structuredClone(supplied));

    if (
      !authorityEvidenceIdentifierIsValid(input.tenantId) ||
      !authorityEvidenceIdentifierIsValid(input.approvalReference) ||
      !input.approvalReference.startsWith("owner-approval-") ||
      typeof input.provider !== "string" ||
      input.provider.length === 0 ||
      input.provider.trim() !== input.provider ||
      typeof input.providerSubject !== "string" ||
      input.providerSubject.length === 0 ||
      input.providerSubject.trim() !== input.providerSubject
    ) return Object.freeze({ status: "DENIED" as const });

    const receipt = await client.$transaction(
      async tx => {
        const [ownership] = await tx.$queryRaw<
          { owned: number }[]
        >`
          SELECT count(*)::int AS owned
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          JOIN pg_roles r ON r.oid = c.relowner
          WHERE n.nspname = 'public'
            AND c.relname IN (
              'TenantPermissionGrant',
              'TenantPermissionGrantEvent'
            )
            AND r.rolname = current_user
        `;

        if (ownership?.owned !== 2) {
          throw new CommissioningDenied();
        }

        // Serialize offline commissioning against concurrent
        // grant issuance and other commissioning attempts.
        await tx.$executeRaw`
          LOCK TABLE public."TenantPermissionGrant",
                     public."TenantPermissionGrantEvent"
          IN SHARE ROW EXCLUSIVE MODE
        `;

        const founders = await tx.$queryRaw<
          { memberId: string; membershipId: string }[]
        >`
          SELECT n."memberId", n."membershipId"
          FROM public."CommunityMembershipNumber" n
          JOIN public."TenantMembership" m
            ON m."id" = n."membershipId"
            AND m."memberId" = n."memberId"
            AND m."tenantId" = n."tenantId"
          JOIN public."User" u ON u."id" = n."memberId"
          JOIN public."Tenant" t ON t."id" = n."tenantId"
          JOIN public."AuthenticationIdentity" i
            ON i."memberId" = n."memberId"
          WHERE n."tenantId" = ${input.tenantId}
            AND n."memberNumber" = 1
            AND i."provider" = ${input.provider}
            AND i."providerSubject" = ${input.providerSubject}
            AND i."status" = 'ACTIVE'
            AND i."revokedAt" IS NULL
            AND i."revocationReason" IS NULL
            AND m."status" = 'ACTIVE'
            AND u."status" = 'ACTIVE'
            AND t."status" = 'ACTIVE'
            AND m."suspensionEffectiveAt" IS NULL
            AND u."suspensionEffectiveAt" IS NULL
            AND t."suspensionEffectiveAt" IS NULL
            AND m."suspensionReason" IS NULL
            AND u."suspensionReason" IS NULL
            AND t."suspensionReason" IS NULL
          FOR SHARE OF n, m, u, t, i
        `;

        if (founders.length !== 1) {
          throw new CommissioningDenied();
        }

        // A previously revoked privileged grant also blocks
        // initial commissioning. Recovery is a separate policy.
        const existing = await tx.tenantPermissionGrant.count({
          where: {
            tenantId: input.tenantId,
            permission: {
              in: ["permission.manage", "system.administer"],
            },
          },
        });

        if (existing !== 0) {
          throw new CommissioningDenied();
        }

        const founder = founders[0];

        return applyPermissionTransaction(
          tx,
          {
            tenantId: input.tenantId,
            memberId: founder.memberId,
            membershipId: founder.membershipId,
            permission: "permission.manage",
            grantId: "initial-permission-manage-v1",
            operationId: "initial-administrator-commissioning-v1",
            action: "ISSUE",
            expectedVersion: null,
          },
          {
            subjectId: founder.memberId,
            evidenceReference: input.approvalReference,
            authorityReference: "offline-database-owner-v1",
            recordedAt: new Date().toISOString(),
          },
        );
      },
      {
        isolationLevel: "Serializable",
        maxWait: 5000,
        timeout: 15000,
      },
    );

    return Object.freeze({
      ...receipt,
      status: "COMMITTED" as const,
    });
  } catch (error) {
    return Object.freeze({
      status: error instanceof CommissioningDenied
        ? "DENIED" as const
        : "TRANSACTION_UNCONFIRMED" as const,
    });
  }
}