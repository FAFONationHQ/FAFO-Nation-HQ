import { Prisma, type PrismaClient } from "@prisma/client";

import {
  canonicalMemberId,
  type CanonicalMemberRecord,
  type ChangeMemberStatusInput,
  type MemberRepository,
  type ProvisionMemberInput,
  validateMemberProvisioning,
} from "../domain/member.ts";

type MemberRow = NonNullable<Awaited<ReturnType<PrismaClient["user"]["findUnique"]>>>;

function record(row: Pick<MemberRow, "id" | "status" | "provisioningReference" | "suspensionEffectiveAt" | "suspensionReason" | "createdAt" | "updatedAt">): CanonicalMemberRecord {
  return {
    id: row.id,
    status: row.status,
    provisioningReference: row.provisioningReference,
    ...(row.suspensionEffectiveAt ? { suspensionEffectiveAt: row.suspensionEffectiveAt.toISOString() } : {}),
    ...(row.suspensionReason ? { suspensionReason: row.suspensionReason } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class MemberPersistenceConflict extends Error {}

export class PrismaMemberRepository implements MemberRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async provision(input: ProvisionMemberInput): Promise<CanonicalMemberRecord> {
    const value = validateMemberProvisioning(input);
    try {
      return record(await this.prisma.user.create({ data: {
        id: value.memberId,
        email: value.email,
        status: value.status,
        provisioningReference: value.provisioningReference,
        suspensionEffectiveAt: value.suspensionEffectiveAt ? new Date(value.suspensionEffectiveAt) : null,
        suspensionReason: value.suspensionReason ?? null,
      } }));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new MemberPersistenceConflict("Canonical Member identity or compatibility field already exists.");
      }
      throw error;
    }
  }

  async read(memberId: string): Promise<CanonicalMemberRecord | null> {
    const row = await this.prisma.user.findUnique({ where: { id: canonicalMemberId(memberId) }, select: { id: true, status: true, provisioningReference: true, suspensionEffectiveAt: true, suspensionReason: true, createdAt: true, updatedAt: true } });
    return row ? record(row) : null;
  }

  async changeStatus(input: ChangeMemberStatusInput): Promise<CanonicalMemberRecord | null> {
    const memberId = canonicalMemberId(input.memberId);
    const suspensionReason = input.suspensionReason?.trim();
    if (input.status === "SUSPENDED"
      && (!input.suspensionEffectiveAt || !suspensionReason || Number.isNaN(Date.parse(input.suspensionEffectiveAt)))) {
      throw new Error("Suspension requires effective time and reason.");
    }
    if (input.status === "ACTIVE" && (input.suspensionEffectiveAt || input.suspensionReason)) {
      throw new Error("Reactivation cannot carry suspension provenance.");
    }
    const result = await this.prisma.user.updateMany({ where: { id: memberId }, data: {
      status: input.status,
      suspensionEffectiveAt: input.status === "SUSPENDED" ? new Date(input.suspensionEffectiveAt!) : null,
      suspensionReason: input.status === "SUSPENDED" ? suspensionReason : null,
    } });
    if (result.count === 0) return null;
    return record(await this.prisma.user.findUniqueOrThrow({ where: { id: memberId } }));
  }
}
