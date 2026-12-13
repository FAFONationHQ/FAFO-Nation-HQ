import { createHash, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";

import {
  validateMemberProvisioning,
  validateCallsign,
  formatCallsignDisplay,
  isEligibleForMemberAccount,
} from "../domain/member";

import {
  validateTrustedAuthenticationLink,
  type TrustedAuthenticationAssertion,
} from "./authentication-identity";

import {
  validateTenantMembershipProvisioning,
} from "./tenant-membership";

import { canonicalTenantId } from "./tenant";

import {
  evaluateCommunityRegistration,
  type RegistrationPolicy,
  type EstablishedFounder,
} from "./community-registration-policy";

export type CommunityRegistrationEvidence = Readonly<{
  assertion: TrustedAuthenticationAssertion;
  verifiedEmail: string;
  freshUntil: string;
}>;

export type CommunityRegistrationInput = Readonly<{
  callsign: string;
  birthDate: string;
}>;

export type CommunityRegistrationResult =
  | Readonly<{
      status: "REGISTERED" | "ALREADY_REGISTERED";
      memberNumber: string;
    }>
  | Readonly<{
      status: "DENIED" | "CONFLICT" | "UNAVAILABLE";
      reason: string;
    }>;

class RegistrationRejected extends Error {}

function evidenceIsFresh(
  evidence: CommunityRegistrationEvidence,
): boolean {
  const now = Date.now();
  const verified = Date.parse(evidence.assertion.verifiedAt);
  const expires = Date.parse(evidence.freshUntil);

  return evidence.assertion.verifiedEmail === true
    && Number.isFinite(verified)
    && Number.isFinite(expires)
    && verified <= now
    && now < expires;
}

/**
 * Internal transaction composition only.
 *
 * Evidence must originate from independently verified
 * server-side authentication, not from a browser request.
 *
 * Policy must originate from trusted server configuration.
 * Neither this service nor a membership number grants
 * administrative permissions.
 *
 * No public route, production activation or profile
 * publication is established by this module.
 */
export async function registerCommunityMember(
  prisma: PrismaClient,
  evidence: CommunityRegistrationEvidence,
  policy: RegistrationPolicy,
  input: CommunityRegistrationInput,
): Promise<CommunityRegistrationResult> {
  try {
    if (!evidenceIsFresh(evidence)) {
      return { status: "DENIED", reason: "INVALID_IDENTITY_EVIDENCE" };
    }

    const tenantId = canonicalTenantId(policy.tenantId);

    const candidateId = randomUUID();

    const assertion = validateTrustedAuthenticationLink({
      memberId: candidateId,
      assertion: evidence.assertion,
    }).assertion;

    const email = evidence.verifiedEmail.trim().toLowerCase();

    if (
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      return { status: "DENIED", reason: "INVALID_EMAIL" };
    }

    const callsign = validateCallsign(input.callsign);
    const callsignDisplay = formatCallsignDisplay(input.callsign);

    if (!callsign.valid || callsignDisplay === null) {
      return { status: "DENIED", reason: "INVALID_CALLSIGN" };
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.birthDate)) {
      return { status: "DENIED", reason: "INVALID_BIRTH_DATE" };
    }

    const birthDate = new Date(input.birthDate + "T00:00:00.000Z");

    if (
      Number.isNaN(birthDate.getTime()) ||
      birthDate.toISOString().slice(0, 10) !== input.birthDate ||
      !isEligibleForMemberAccount(birthDate)
    ) {
      return { status: "DENIED", reason: "AGE_ELIGIBILITY_NOT_ESTABLISHED" };
    }

    const provenance = "community-registration:" +
      createHash("sha256")
        .update(JSON.stringify([
          assertion.provider,
          assertion.providerSubject,
          assertion.verificationReference,
          tenantId,
        ]))
        .digest("hex");

    return await prisma.$transaction(
      async (tx): Promise<CommunityRegistrationResult> => {
        // Serialize registration decisions within each tenant.
        const tenants = await tx.$queryRaw<Array<{
          status: string;
          suspensionEffectiveAt: Date | null;
          suspensionReason: string | null;
        }>>`
          SELECT "status"::text AS status,
                 "suspensionEffectiveAt",
                 "suspensionReason"
          FROM "Tenant"
          WHERE "id" = ${tenantId}
          FOR UPDATE
        `;

        if (
          tenants.length !== 1 ||
          tenants[0].status !== "ACTIVE" ||
          tenants[0].suspensionEffectiveAt !== null ||
          tenants[0].suspensionReason !== null
        ) {
          throw new RegistrationRejected("TENANT_NOT_ACTIVE");
        }

        if (!evidenceIsFresh(evidence)) {
          throw new RegistrationRejected("STALE_IDENTITY_EVIDENCE");
        }

        const founderRows = await tx.$queryRaw<
          Array<EstablishedFounder>
        >`
          SELECT n."tenantId",
                 n."memberNumber",
                 a."provider",
                 a."providerSubject",
                 u."status"::text AS "memberStatus",
                 m."status"::text AS "membershipStatus",
                 a."status"::text AS "identityStatus"
          FROM "CommunityMembershipNumber" n
          JOIN "TenantMembership" m
            ON m."id" = n."membershipId"
            AND m."memberId" = n."memberId"
            AND m."tenantId" = n."tenantId"
          JOIN "User" u ON u."id" = n."memberId"
          JOIN "AuthenticationIdentity" a
            ON a."memberId" = n."memberId"
            AND a."provider" = ${policy.founderProvider}
            AND a."providerSubject" = ${policy.founderProviderSubject}
          WHERE n."tenantId" = ${tenantId}
            AND n."memberNumber" = 1
            AND u."suspensionEffectiveAt" IS NULL
            AND u."suspensionReason" IS NULL
            AND m."suspensionEffectiveAt" IS NULL
            AND m."suspensionReason" IS NULL
            AND a."revokedAt" IS NULL
            AND a."revocationReason" IS NULL
          FOR SHARE OF n, m, u, a
        `;

        if (founderRows.length > 1) {
          throw new RegistrationRejected("FOUNDER_STATE_INVALID");
        }

        if (founderRows.length === 0) {
          const assignedFounder = await tx.$queryRaw<
            Array<{ present: number }>
          >`
            SELECT 1 AS present
            FROM "CommunityMembershipNumber"
            WHERE "tenantId" = ${tenantId}
              AND "memberNumber" = 1
          `;

          if (assignedFounder.length !== 0) {
            throw new RegistrationRejected("FOUNDER_STATE_INVALID");
          }
        }

        const decision = evaluateCommunityRegistration(
          {
            provider: assertion.provider,
            providerSubject: assertion.providerSubject,
            verifiedEmail: assertion.verifiedEmail === true,
          },
          policy,
          founderRows[0] ?? null,
        );

        const identityLocks = await tx.$queryRaw<
          Array<{ id: string }>
        >`
          SELECT "id"
          FROM "AuthenticationIdentity"
          WHERE "provider" = ${assertion.provider}
            AND "providerSubject" = ${assertion.providerSubject}
          FOR SHARE
        `;

        const identity = identityLocks[0]
          ? await tx.authenticationIdentity.findUniqueOrThrow({
              where: { id: identityLocks[0].id },
            })
          : null;

        let memberId: string = candidateId;

        if (identity) {
          if (
            identity.status !== "ACTIVE" ||
            identity.revokedAt !== null ||
            identity.revocationReason !== null
          ) {
            throw new RegistrationRejected("IDENTITY_REVOKED");
          }

          memberId = identity.memberId;
        }

        if (identity) {
          await tx.$queryRaw`
            SELECT "id"
            FROM "User"
            WHERE "id" = ${memberId}
            FOR UPDATE
          `;
        }

        const member = identity
          ? await tx.user.findUnique({ where: { id: memberId } })
          : null;

        if (
          identity &&
          (
            !member ||
            member.status !== "ACTIVE" ||
            member.suspensionEffectiveAt !== null ||
            member.suspensionReason !== null
          )
        ) {
          throw new RegistrationRejected("MEMBER_NOT_ACTIVE");
        }

        const membershipLocks = identity
          ? await tx.$queryRaw<Array<{ id: string }>>`
              SELECT "id"
              FROM "TenantMembership"
              WHERE "memberId" = ${memberId}
                AND "tenantId" = ${tenantId}
              FOR SHARE
            `
          : [];

        const membership = membershipLocks[0]
          ? await tx.tenantMembership.findUniqueOrThrow({
              where: { id: membershipLocks[0].id },
            })
          : null;

        if (
          membership &&
          (
            membership.status !== "ACTIVE" ||
            membership.suspensionEffectiveAt !== null ||
            membership.suspensionReason !== null
          )
        ) {
          throw new RegistrationRejected("MEMBERSHIP_NOT_ACTIVE");
        }

        if (membership) {
          const existing = await tx.$queryRaw<
            Array<{ memberNumber: bigint }>
          >`
            SELECT "memberNumber"
            FROM "CommunityMembershipNumber"
            WHERE "membershipId" = ${membership.id}
              AND "memberId" = ${memberId}
              AND "tenantId" = ${tenantId}
          `;

          if (existing.length === 1) {
            if (
              decision.allowed ||
              decision.reason === "FOUNDER_ALREADY_ESTABLISHED"
            ) {
              if (!evidenceIsFresh(evidence)) {
                throw new RegistrationRejected("STALE_IDENTITY_EVIDENCE");
              }

              return {
                status: "ALREADY_REGISTERED",
                memberNumber: existing[0].memberNumber.toString(),
              };
            }
          }
        }

        if (!decision.allowed) {
          return { status: "DENIED", reason: decision.reason };
        }

        if (!identity) {
          // Email matches never authorize automatic account linking.
          const existingEmail = await tx.user.findFirst({
            where: {
              email: { equals: email, mode: "insensitive" },
            },
            select: { id: true },
          });

          if (existingEmail) {
            throw new RegistrationRejected("IDENTITY_LINK_REQUIRED");
          }

          const provision = validateMemberProvisioning({
            memberId,
            actorKind: "HUMAN",
            email,
            status: "ACTIVE",
            provisioningReference: provenance,
          });

          await tx.user.create({
            data: {
              id: provision.memberId,
              email: provision.email,
              status: provision.status,
              provisioningReference: provision.provisioningReference,
              callsign: callsign.callsign,
              callsignDisplay,
              role: "MEMBER",
            },
          });

          await tx.authenticationIdentity.create({
            data: {
              memberId,
              provider: assertion.provider,
              providerSubject: assertion.providerSubject,
              status: "ACTIVE",
              verifiedAt: new Date(assertion.verifiedAt),
              verificationReference: assertion.verificationReference,
            },
          });
        } else {
          if (member?.email.trim().toLowerCase() !== email) {
            throw new RegistrationRejected("EMAIL_RECONCILIATION_REQUIRED");
          }

          if (member.callsign && member.callsign !== callsign.callsign) {
            throw new RegistrationRejected("CALLSIGN_RECONCILIATION_REQUIRED");
          }

          if (!member.callsign) {
            await tx.user.update({
              where: { id: memberId },
              data: { callsign: callsign.callsign, callsignDisplay },
            });
          }
        }

        let membershipId = membership?.id;

        if (!membershipId) {
          const provision = validateTenantMembershipProvisioning({
            memberId,
            tenantId,
            status: "ACTIVE",
            provisioningReference: provenance,
          });

          const created = await tx.tenantMembership.create({
            data: {
              memberId: provision.memberId,
              tenantId: provision.tenantId,
              status: provision.status,
              provisioningReference: provision.provisioningReference,
            },
          });

          membershipId = created.id;
        }

        // PostgreSQL alone allocates the permanent number.
        const assigned = await tx.$queryRaw<
          Array<{ memberNumber: bigint }>
        >`
          INSERT INTO "CommunityMembershipNumber"
            ("membershipId", "memberId", "tenantId")
          VALUES (${membershipId}, ${memberId}, ${tenantId})
          RETURNING "memberNumber"
        `;

        if (assigned.length !== 1) {
          throw new RegistrationRejected("NUMBER_ASSIGNMENT_FAILED");
        }

        const number = assigned[0].memberNumber;

        if (
          (decision.mode === "FOUNDER" && number !== BigInt(1)) ||
          (decision.mode === "PUBLIC" && number <= BigInt(1))
        ) {
          throw new RegistrationRejected("FOUNDER_NUMBER_INTEGRITY_FAILURE");
        }

        if (!evidenceIsFresh(evidence)) {
          throw new RegistrationRejected("STALE_IDENTITY_EVIDENCE");
        }

        return {
          status: "REGISTERED",
          memberNumber: number.toString(),
        };
      },
      { maxWait: 5000, timeout: 15000 },
    );
  } catch (error) {
    if (error instanceof RegistrationRejected) {
      return { status: "DENIED", reason: error.message };
    }

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return { status: "CONFLICT", reason: "REGISTRATION_CONFLICT" };
    }

    return { status: "UNAVAILABLE", reason: "REGISTRATION_UNAVAILABLE" };
  }
}