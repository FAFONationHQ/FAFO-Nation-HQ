import type { PrismaClient } from "@prisma/client";
import { productionClerkProvider } from "./community-clerk-namespace";

import type {
  CommunityAuthenticationAuthority,
} from "./clerk-community-authentication";

import type {
  CommunityRegistrationEvidence,
} from "./community-registration-transaction";

import {
  exactProviderSubject,
} from "./authentication-identity";

import { canonicalTenantId } from "./tenant";

export type PrivateMemberDashboard = Readonly<{
  callsign: string;
  membershipNumber: string;
  membershipRecognition: "FOUNDING_MEMBER" | "MEMBER";
  membershipSince: string;
}>;

export type MemberDashboardResult =
  | Readonly<{
      status: "AVAILABLE";
      dashboard: PrivateMemberDashboard;
    }>
  | Readonly<{
      status: "DENIED" | "UNAVAILABLE" | "NOT_REGISTERED";
    }>;

type DashboardReader = Readonly<{
  read(credential: unknown): Promise<MemberDashboardResult>;
}>;

type DashboardRow = {
  callsign: string | null;
  memberNumber: bigint;
  assignedAt: Date;
};

const denied = Object.freeze({
  status: "DENIED" as const,
});

const unavailable = Object.freeze({
  status: "UNAVAILABLE" as const,
});

const notRegistered = Object.freeze({
  status: "NOT_REGISTERED" as const,
});

function fresh(
  evidence: CommunityRegistrationEvidence,
): boolean {
  const verifiedAt = Date.parse(
    evidence.assertion.verifiedAt,
  );

  const expiresAt = Date.parse(evidence.freshUntil);
  const now = Date.now();

  return evidence.assertion.verifiedEmail === true
    && Number.isFinite(verifiedAt)
    && Number.isFinite(expiresAt)
    && verifiedAt <= now
    && expiresAt > now
    && expiresAt > verifiedAt;
}

/**
 * Private member dashboard composition.
 *
 * Tenant and authentication authority are established by
 * trusted server composition, never browser parameters.
 *
 * Identity, active membership, tenant authority and permanent
 * number are resolved together from canonical persistence.
 *
 * Membership recognition never confers administrative power.
 * No public profile, permission grant or consent is inferred.
 *
 * Production issuer isolation remains an activation gate.
 */
export function createCommunityMemberDashboard(
  prisma?: PrismaClient,
  authority?: CommunityAuthenticationAuthority,
  configuredTenant?: string,
  configuredIssuer?: string,
): DashboardReader {
  const disabled: DashboardReader = Object.freeze({
    async read() {
      return unavailable;
    },
  });

  try {
    if (
      !prisma ||
      !authority ||
      typeof authority.verify !== "function" ||
      !configuredTenant
    ) return disabled;

    const tenantId = canonicalTenantId(configuredTenant);
    const provider = configuredIssuer === undefined ? "clerk" : productionClerkProvider(configuredIssuer);

    return Object.freeze({
      async read(
        credential: unknown,
      ): Promise<MemberDashboardResult> {
        try {
          if (
            typeof credential !== "string" ||
            !credential.length ||
            credential.length > 16384 ||
            credential.trim() !== credential ||
            /[\u0000-\u001f\u007f]/.test(credential)
          ) return denied;

          const result = await authority.verify(credential);
          console.warn("NRDC_DASH_TRACE READER_AUTH",
            result.status);

          if (result.status === "UNAVAILABLE") {
            return unavailable;
          }

          if (result.status !== "VERIFIED") return denied;

          const evidence = result.evidence;
          const assertion = evidence.assertion;

          if (
            assertion.actorKind !== "HUMAN" ||
            assertion.purpose !== "CUSTOMER_AUTHENTICATION" ||
            assertion.provider !== provider ||
            !fresh(evidence)
          ) return denied;

          const subject = exactProviderSubject(
            assertion.providerSubject,
          );

          const rows = await prisma.$queryRaw<DashboardRow[]>`
            SELECT
              COALESCE(u."callsignDisplay", u."callsign") AS "callsign",
              n."memberNumber",
              n."assignedAt"
            FROM public."AuthenticationIdentity" a
            JOIN public."User" u
              ON u."id" = a."memberId"
            JOIN public."TenantMembership" m
              ON m."memberId" = u."id"
            JOIN public."Tenant" t
              ON t."id" = m."tenantId"
            JOIN public."CommunityMembershipNumber" n
              ON n."membershipId" = m."id"
              AND n."memberId" = m."memberId"
              AND n."tenantId" = m."tenantId"
            WHERE a."provider" = ${provider}
              AND a."providerSubject" = ${subject}
              AND m."tenantId" = ${tenantId}
              AND a."status"::text = 'ACTIVE'
              AND u."status"::text = 'ACTIVE'
              AND m."status"::text = 'ACTIVE'
              AND t."status"::text = 'ACTIVE'
              AND a."revokedAt" IS NULL
              AND a."revocationReason" IS NULL
              AND u."suspensionEffectiveAt" IS NULL
              AND u."suspensionReason" IS NULL
              AND m."suspensionEffectiveAt" IS NULL
              AND m."suspensionReason" IS NULL
              AND t."suspensionEffectiveAt" IS NULL
              AND t."suspensionReason" IS NULL
            LIMIT 2
          `;

          if (!fresh(evidence)) return denied;

          console.warn("NRDC_DASH_TRACE ROW_COUNT",
            Array.isArray(rows) ? rows.length : "INVALID");
          if (!Array.isArray(rows)) return unavailable;

          if (rows.length === 0) return notRegistered;
          if (rows.length !== 1) return unavailable;

          const row = rows[0];

          console.warn("NRDC_DASH_TRACE ROW_SHAPE",
            JSON.stringify({
              callsignValid: typeof row.callsign === "string" &&
                !!row.callsign.trim() && row.callsign.length <= 128,
              numberValid: typeof row.memberNumber === "bigint" &&
                row.memberNumber > BigInt(0),
              dateValid: row.assignedAt instanceof Date &&
                Number.isFinite(row.assignedAt.getTime()) &&
                row.assignedAt.getTime() <= Date.now(),
            }));

          if (
            typeof row.callsign !== "string" ||
            !row.callsign.trim() ||
            row.callsign.length > 128 ||
            typeof row.memberNumber !== "bigint" ||
            row.memberNumber <= BigInt(0) ||
            !(row.assignedAt instanceof Date) ||
            !Number.isFinite(row.assignedAt.getTime()) ||
            row.assignedAt.getTime() > Date.now()
          ) return unavailable;

          const dashboard: PrivateMemberDashboard =
            Object.freeze({
              callsign: row.callsign,
              membershipNumber:
                row.memberNumber.toString().padStart(6, "0"),
              membershipRecognition:
                row.memberNumber === BigInt(1)
                  ? "FOUNDING_MEMBER"
                  : "MEMBER",
              membershipSince: row.assignedAt.toISOString(),
            });

          return Object.freeze({
            status: "AVAILABLE",
            dashboard,
          });
        } catch (error) {
          const candidate = error as {
            code?: unknown;
            meta?: { code?: unknown };
          } | null;

          const code = candidate?.code;
          const sql = candidate?.meta?.code;

          console.warn("NRDC_DASH_TRACE READER_EXCEPTION",
            typeof code === "string" &&
              /^P[0-9]{4}$/.test(code) ? code : "OTHER",
            typeof sql === "string" &&
              /^[0-9A-Z]{5}$/.test(sql) ? sql : "OTHER");

          return unavailable;
        }
      },
    });
  } catch {
    return disabled;
  }
}