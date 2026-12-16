import { Prisma, type PrismaClient } from "@prisma/client";

import { canonicalMemberId } from "../domain/member.ts";
import {
  authenticationIdentityDecision,
  canonicalAuthenticationProvider,
  exactProviderSubject,
  validateAuthenticationRevocation,
  validateTrustedAuthenticationLink,
  type AuthenticationIdentityDecision,
  type AuthenticationIdentityRecord,
  type AuthenticationIdentityRepository,
  type LinkAuthenticationIdentityInput,
  type RevokeAuthenticationIdentityInput,
} from "./authentication-identity.ts";

type IdentityRow = NonNullable<Awaited<ReturnType<PrismaClient["authenticationIdentity"]["findUnique"]>>>;

function record(row: Pick<IdentityRow, "id" | "memberId" | "provider" | "providerSubject" | "status" | "verifiedAt" | "verificationReference" | "revokedAt" | "revocationReason" | "createdAt" | "updatedAt">): AuthenticationIdentityRecord {
  return {
    id: row.id,
    memberId: row.memberId,
    provider: row.provider,
    providerSubject: row.providerSubject,
    status: row.status,
    verifiedAt: row.verifiedAt.toISOString(),
    verificationReference: row.verificationReference,
    ...(row.revokedAt ? { revokedAt: row.revokedAt.toISOString() } : {}),
    ...(row.revocationReason ? { revocationReason: row.revocationReason } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class AuthenticationIdentityPersistenceConflict extends Error {}
export class AuthenticationIdentityMemberNotEstablished extends Error {}

export class PrismaAuthenticationIdentityRepository implements AuthenticationIdentityRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async link(input: LinkAuthenticationIdentityInput): Promise<AuthenticationIdentityRecord> {
    const value = validateTrustedAuthenticationLink(input);
    try {
      return record(await this.prisma.authenticationIdentity.create({ data: {
        memberId: value.memberId,
        provider: value.assertion.provider,
        providerSubject: value.assertion.providerSubject,
        status: "ACTIVE",
        verifiedAt: new Date(value.assertion.verifiedAt),
        verificationReference: value.assertion.verificationReference,
      } }));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new AuthenticationIdentityPersistenceConflict("Provider identity mapping already exists and cannot be reassigned.");
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
        throw new AuthenticationIdentityMemberNotEstablished("Canonical HUMAN Member does not exist.");
      }
      throw error;
    }
  }

  async resolve(provider: string, providerSubject: string): Promise<AuthenticationIdentityDecision> {
    let key: { provider: string; providerSubject: string };
    try {
      key = { provider: canonicalAuthenticationProvider(provider), providerSubject: exactProviderSubject(providerSubject) };
    } catch {
      return { established: false, reason: "INVALID_MAPPING" };
    }
    const row = await this.prisma.authenticationIdentity.findUnique({ where: { provider_providerSubject: key }, select: { id: true, memberId: true, provider: true, providerSubject: true, status: true, verifiedAt: true, verificationReference: true, revokedAt: true, revocationReason: true, createdAt: true, updatedAt: true } });
    return authenticationIdentityDecision(row ? record(row) : null);
  }

  async listForMember(memberId: string): Promise<readonly AuthenticationIdentityRecord[]> {
    const rows = await this.prisma.authenticationIdentity.findMany({
      where: { memberId: canonicalMemberId(memberId) },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return Object.freeze(rows.map(record));
  }

  async revoke(input: RevokeAuthenticationIdentityInput): Promise<AuthenticationIdentityDecision> {
    const value = validateAuthenticationRevocation(input);
    const key = { provider: value.provider, providerSubject: value.providerSubject };
    const changed = await this.prisma.authenticationIdentity.updateMany({
      where: { ...key, status: "ACTIVE" },
      data: { status: "REVOKED", revokedAt: new Date(value.revokedAt), revocationReason: value.revocationReason },
    });
    const row = await this.prisma.authenticationIdentity.findUnique({ where: { provider_providerSubject: key } });
    if (changed.count === 0 && !row) return { established: false, reason: "NOT_ESTABLISHED" };
    return authenticationIdentityDecision(record(row!));
  }
}
