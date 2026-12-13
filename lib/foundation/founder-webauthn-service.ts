import { createHash, timingSafeEqual } from "node:crypto";
import type { PrismaClient, Prisma } from "@prisma/client";
import type {
  SessionVerificationQuery,
} from "./verified-session-evidence";
import type {
  PrivilegedSessionObservation,
  PrivilegedSessionObservationAuthority,
  VerifiedAuthenticationFactors,
} from "./privileged-session-verification";
import {
  authorityEvidenceIdentifierIsValid,
  authorityEvidenceTimestampIsValid,
} from "../domain/authority-evidence";

type ObservationIdentity = Pick<
  VerifiedAuthenticationFactors,
  "authorityId" | "authorityVersion"
>;
import {
  createProductionFounderFirstFactorAuthority,
} from "./founder-registration-production";
import type {
  FounderProductionConfiguration,
} from "./founder-registration-binding";
import {
  founderEnrollmentOptions,
  founderAuthenticationOptions,
  verifyFounderEnrollment,
  verifyFounderAuthentication,
} from "./founder-webauthn";

type Tx = Prisma.TransactionClient;
type Purpose = "ENROLL" | "AUTHENTICATE";
type Scope = {
  identityId: string;
  membershipId: string;
  memberId: string;
  tenantId: string;
};

const denied = { status: "DENIED" as const };
const unavailable = { status: "UNAVAILABLE" as const };

export function createFounderWebAuthnService(
  db: PrismaClient,
  config: FounderProductionConfiguration,
  enrollmentDigest?: string,
) {
  const firstFactor =
    createProductionFounderFirstFactorAuthority(config);

  function enrollmentAllowed(code: unknown) {
    if (typeof code !== "string" ||
        !/^[a-f0-9]{64}$/.test(code) ||
        !enrollmentDigest ||
        !/^[a-f0-9]{64}$/.test(enrollmentDigest)) return false;

    return timingSafeEqual(
      createHash("sha256").update(code).digest(),
      Buffer.from(enrollmentDigest, "hex"),
    );
  }

  async function authenticate(token: string) {
    const result = await firstFactor.verify(token);
    if (result.status !== "FIRST_FACTOR_VERIFIED") return null;
    if (!fresh(result)) return null;
    return result;
  }

  type Factor = NonNullable<Awaited<ReturnType<typeof authenticate>>>;

  async function scope(tx: Tx, factor: Factor): Promise<Scope | null> {
    const rows = await tx.$queryRaw<Scope[]>`
      SELECT i."id" AS "identityId",
             m."id" AS "membershipId",
             m."memberId", m."tenantId"
      FROM public."AuthenticationIdentity" i
      JOIN public."TenantMembership" m
        ON m."memberId" = i."memberId"
      JOIN public."CommunityMembershipNumber" n
        ON n."membershipId" = m."id"
        AND n."memberId" = m."memberId"
        AND n."tenantId" = m."tenantId"
      JOIN public."User" u ON u."id" = m."memberId"
      JOIN public."Tenant" t ON t."id" = m."tenantId"
      WHERE i."provider" = ${factor.provider}
        AND i."providerSubject" = ${factor.providerSubject}
        AND m."tenantId" = ${factor.tenantId}
        AND n."memberNumber" = 1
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
      FOR SHARE OF i, m, u, t
    `;
    return rows.length === 1 ? rows[0] : null;
  }

  function fresh(factor: {
    firstFactorVerifiedAt: string;
    freshUntil: string;
  }) {
    const now = Date.now();
    const verified = Date.parse(factor.firstFactorVerifiedAt);
    const deadline = Date.parse(factor.freshUntil);
    const age = now - verified;
    return Number.isFinite(verified) &&
      Number.isFinite(deadline) &&
      age >= 0 && age < 300000 &&
      deadline > now;
  }

  return Object.freeze({
    async observePrivileged(
      query: SessionVerificationQuery,
      authority: ObservationIdentity,
    ): Promise<PrivilegedSessionObservation> {
      try {
        if (!authority ||
            !authorityEvidenceIdentifierIsValid(authority.authorityId) ||
            !Number.isSafeInteger(authority.authorityVersion) ||
            authority.authorityVersion < 0) return unavailable;

        if (typeof query.credential !== "string" ||
            query.credential.length === 0 ||
            query.credential.length > 16384 ||
            query.credential !== query.credential.trim() ||
            /[\u0000-\u001f\u007f]/.test(query.credential) ||
            !authorityEvidenceTimestampIsValid(query.binding.evaluatedAt)) {
          return denied;
        }

        const fingerprint = createHash("sha256")
          .update("nrdc-session-evidence-v1\0")
          .update(query.credential, "utf8")
          .digest("hex");

        if (fingerprint !== query.binding.credentialFingerprint) {
          return denied;
        }

        const evaluated = Date.parse(query.binding.evaluatedAt);

        if (evaluated > Date.now()) return denied;

        const factor = await authenticate(query.credential);
        if (!factor) return denied;

        const result = await db.$transaction(async tx => {
          const owner = await scope(tx, factor);
          if (!owner || !fresh(factor)) return denied;

          const proof = await tx.founderWebAuthnChallenge.findUnique({
            where: {
              identityId_purpose: {
                identityId: owner.identityId,
                purpose: "AUTHENTICATE",
              },
            },
          });

          if (!proof ||
              proof.identityId !== owner.identityId ||
              proof.membershipId !== owner.membershipId ||
              proof.memberId !== owner.memberId ||
              proof.tenantId !== owner.tenantId ||
              proof.purpose !== "AUTHENTICATE" ||
              proof.sessionId !== factor.sessionId ||
              !proof.consumedAt ||
              !proof.verifiedAt ||
              !proof.firstFactorVerifiedAt ||
              !proof.verifiedCredentialId ||
              !proof.verificationReference ||
              !/^[a-f0-9]{64}$/.test(proof.verificationReference)) {
            return denied;
          }

          const second = proof.verifiedAt.getTime();
          const storedFirst = proof.firstFactorVerifiedAt.getTime();
          const liveFirst = Date.parse(factor.firstFactorVerifiedAt);
          const consumed = proof.consumedAt.getTime();
          const created = proof.createdAt.getTime();
          const expires = proof.expiresAt.getTime();

          if (![second, storedFirst, liveFirst, consumed, created, expires]
                .every(Number.isFinite) ||
              created > consumed ||
              consumed > second ||
              storedFirst > consumed ||
              liveFirst > second ||
              second > evaluated ||
              second >= expires ||
              expires > created + 120000) return denied;

          const stored = await tx.founderWebAuthnCredential.findFirst({
            where: {
              ...owner,
              id: proof.verifiedCredentialId,
              revokedAt: null,
            },
          });

          if (!stored ||
              stored.id !== proof.verifiedCredentialId ||
              stored.identityId !== owner.identityId ||
              stored.membershipId !== owner.membershipId ||
              stored.memberId !== owner.memberId ||
              stored.tenantId !== owner.tenantId ||
              stored.revokedAt !== null ||
              !stored.lastUsedAt ||
              stored.lastUsedAt.getTime() < consumed ||
              stored.lastUsedAt.getTime() > second ||
              stored.createdAt.getTime() > consumed) return denied;

          // Token renewal cannot make historical factors newer.
          const first = Math.min(storedFirst, liveFirst);
          const deadline = Math.min(
            Date.parse(factor.freshUntil),
            expires,
            first + 300000,
            second + 120000,
          );

          if (!fresh(factor) ||
              !Number.isFinite(deadline) ||
              deadline <= evaluated ||
              deadline <= Date.now()) return denied;

          const firstFactorVerifiedAt = new Date(first).toISOString();
          const secondFactorVerifiedAt = new Date(second).toISOString();

          const shared = Object.freeze({
            provider: factor.provider,
            providerSubject: factor.providerSubject,
            sessionId: factor.sessionId,
            authorityId: authority.authorityId,
            authorityVersion: authority.authorityVersion,
            binding: Object.freeze({ ...query.binding }),
          });

          const verificationReference = createHash("sha256")
            .update("nrdc-founder-device-observation-v1\0")
            .update(proof.verificationReference)
            .update("\0")
            .update(factor.verificationReference)
            .update("\0")
            .update(fingerprint)
            .digest("hex");

          return Object.freeze({
            status: "VERIFIED" as const,
            session: Object.freeze({
              ...shared,
              status: "VERIFIED" as const,
              actorKind: "HUMAN" as const,
              verificationReference,
              authenticatedAt: firstFactorVerifiedAt,
              verifiedAt: query.binding.evaluatedAt,
              freshUntil: new Date(deadline).toISOString(),
            }),
            factors: Object.freeze({
              ...shared,
              firstFactorVerifiedAt,
              secondFactorVerifiedAt,
            }),
          });
        }, { isolationLevel: "Serializable" });

        if (result.status === "VERIFIED" &&
            Date.parse(result.session.freshUntil) <= Date.now()) {
          return denied;
        }

        return result;
      } catch {
        return unavailable;
      }
    },

    async begin(token: string, purpose: Purpose, code?: string) {
      try {
        if (purpose !== "ENROLL" && purpose !== "AUTHENTICATE")
          return denied;
        if (purpose === "ENROLL" && !enrollmentAllowed(code))
          return denied;

        const factor = await authenticate(token);
        if (!factor) return denied;

        return await db.$transaction(async tx => {
          const owner = await scope(tx, factor);
          if (!owner || !fresh(factor)) return denied;

          const credentials =
            await tx.founderWebAuthnCredential.findMany({
              where: owner,
              select: { id: true, revokedAt: true },
              take: 32,
            });

          if (purpose === "ENROLL" && credentials.length)
            return denied;

          const active = credentials
            .filter(c => c.revokedAt === null).map(c => c.id);

          if (purpose === "AUTHENTICATE" && !active.length)
            return denied;

          const options = purpose === "ENROLL"
            ? await founderEnrollmentOptions(owner.identityId)
            : await founderAuthenticationOptions(active);

          if (!fresh(factor)) return denied;
          const createdAt = new Date();
          const data = {
            ...owner,
            purpose,
            sessionId: factor.sessionId,
            challenge: options.challenge,
            createdAt,
            expiresAt: new Date(createdAt.getTime() + 120000),
            consumedAt: null,
            verifiedAt: null,
            verifiedCredentialId: null,
            firstFactorVerifiedAt: null,
            verificationReference: null,
          };

          await tx.founderWebAuthnChallenge.upsert({
            where: {
              identityId_purpose: {
                identityId: owner.identityId, purpose,
              },
            },
            create: data,
            update: data,
          });

          return { status: "CHALLENGE_READY" as const, options };
        }, { isolationLevel: "Serializable" });
      } catch { return unavailable; }
    },

    async finish(
      token: string,
      purpose: Purpose,
      response: unknown,
      code?: string,
    ) {
      try {
        if (purpose !== "ENROLL" && purpose !== "AUTHENTICATE")
          return denied;
        if (purpose === "ENROLL" && !enrollmentAllowed(code))
          return denied;

        const factor = await authenticate(token);
        if (!factor) return denied;

        return await db.$transaction(async tx => {
          const owner = await scope(tx, factor);
          if (!owner || !fresh(factor)) return denied;

          const challenge =
            await tx.founderWebAuthnChallenge.findUnique({
              where: {
                identityId_purpose: {
                  identityId: owner.identityId, purpose,
                },
              },
            });

          const now = new Date();
          if (!challenge || challenge.consumedAt ||
              challenge.expiresAt <= now ||
              challenge.sessionId !== factor.sessionId ||
              challenge.memberId !== owner.memberId ||
              challenge.membershipId !== owner.membershipId ||
              challenge.tenantId !== owner.tenantId) return denied;

          const consumed =
            await tx.founderWebAuthnChallenge.updateMany({
              where: {
                ...owner, purpose,
                challenge: challenge.challenge,
                sessionId: factor.sessionId,
                consumedAt: null,
                expiresAt: { gt: now },
              },
              data: { consumedAt: now },
            });

          if (consumed.count !== 1) return denied;

          if (purpose === "ENROLL") {
            if (await tx.founderWebAuthnCredential.count({
              where: { identityId: owner.identityId },
            })) return denied;

            let credential;
            try {
              credential = await verifyFounderEnrollment(
                response as Parameters<typeof verifyFounderEnrollment>[0],
                challenge.challenge,
              );
            } catch { return denied; }

            if (!fresh(factor) ||
                new Date() >= challenge.expiresAt) return denied;

            await tx.founderWebAuthnCredential.create({
              data: {
                ...owner,
                id: credential.id,
                publicKey: new Uint8Array(credential.publicKey),
                counter: BigInt(credential.counter),
              },
            });

            if (!fresh(factor) ||
                new Date() >= challenge.expiresAt) {
              throw new Error("ENROLLMENT_VERIFICATION_EXPIRED");
            }

            return { status: "ENROLLED" as const };
          }

          const id = (response as { id?: unknown } | null)?.id;
          if (typeof id !== "string") return denied;

          const stored = await tx.founderWebAuthnCredential.findFirst({
            where: { ...owner, id, revokedAt: null },
          });
          if (!stored) return denied;

          let counter;
          try {
            counter = await verifyFounderAuthentication(
              response as Parameters<typeof verifyFounderAuthentication>[0],
              challenge.challenge,
              {
                id: stored.id,
                publicKey: new Uint8Array(stored.publicKey),
                counter: Number(stored.counter),
              },
            );
          } catch { return denied; }

          if (!fresh(factor)) return denied;

          const updated =
            await tx.founderWebAuthnCredential.updateMany({
              where: {
                ...owner, id, revokedAt: null,
                counter: stored.counter,
              },
              data: {
                counter: BigInt(counter),
                lastUsedAt: new Date(),
              },
            });

          if (updated.count !== 1) return denied;

          const verifiedAt = new Date();
          if (!fresh(factor) || verifiedAt >= challenge.expiresAt) {
            throw new Error("VERIFICATION_EXPIRED");
          }

          const verificationReference = createHash("sha256")
            .update(factor.verificationReference)
            .update(challenge.challenge)
            .update(id).digest("hex");

          const proof = await tx.founderWebAuthnChallenge.updateMany({
            where: {
              ...owner, purpose,
              sessionId: factor.sessionId,
              challenge: challenge.challenge,
              consumedAt: now,
              verifiedAt: null,
            },
            data: {
              verifiedAt,
              verifiedCredentialId: id,
              firstFactorVerifiedAt: new Date(factor.firstFactorVerifiedAt),
              verificationReference,
            },
          });

          if (proof.count !== 1) {
            throw new Error("VERIFICATION_PERSISTENCE_FAILED");
          }

          // Internal evidence only. Never a client-side admin claim.
          return {
            status: "SECOND_FACTOR_VERIFIED" as const,
            scope: owner,
            sessionId: factor.sessionId,
            provider: factor.provider,
            providerSubject: factor.providerSubject,
            firstFactorVerifiedAt: factor.firstFactorVerifiedAt,
            secondFactorVerifiedAt: verifiedAt.toISOString(),
            freshUntil: factor.freshUntil,
            verificationReference: createHash("sha256")
              .update(factor.verificationReference)
              .update(challenge.challenge)
              .update(id).digest("hex"),
          };
        }, { isolationLevel: "Serializable" });
      } catch { return unavailable; }
    },
  });
}


/**
 * Internal observation boundary for existing privileged composition.
 * Does not grant permissions, provision administrators or activate routes.
 */
export function createFounderWebAuthnObservationAuthority(
  db: PrismaClient,
  config: FounderProductionConfiguration,
  authority: ObservationIdentity,
): PrivilegedSessionObservationAuthority {
  const identity = Object.freeze({ ...authority });
  const service = createFounderWebAuthnService(db, config);

  return Object.freeze({
    observe: (query: SessionVerificationQuery) =>
      service.observePrivileged(query, identity),
  });
}