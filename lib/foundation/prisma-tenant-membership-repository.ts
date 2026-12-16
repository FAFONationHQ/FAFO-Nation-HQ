import { Prisma, type PrismaClient } from "@prisma/client";

import { canonicalMemberId } from "../domain/member.ts";
import { canonicalTenantId } from "./tenant.ts";

import {
  canonicalTenantMembershipId,
  type ChangeTenantMembershipStatusInput,
  type ProvisionTenantMembershipInput,
  type TenantMembershipRecord,
  type TenantMembershipRepository,
  validateTenantMembershipProvisioning,
} from "./tenant-membership.ts";

type TenantMembershipRow = NonNullable<Awaited<ReturnType<PrismaClient["tenantMembership"]["findUnique"]>>>;

function record(row: Pick<TenantMembershipRow, "id" | "memberId" | "tenantId" | "status" | "provisioningReference" | "suspensionEffectiveAt" | "suspensionReason" | "createdAt" | "updatedAt">): TenantMembershipRecord {
  return {
    id: row.id, memberId: row.memberId, tenantId: row.tenantId, status: row.status,
    provisioningReference: row.provisioningReference,
    ...(row.suspensionEffectiveAt ? { suspensionEffectiveAt: row.suspensionEffectiveAt.toISOString() } : {}),
    ...(row.suspensionReason ? { suspensionReason: row.suspensionReason } : {}),
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  };
}

export class TenantMembershipPersistenceConflict extends Error {}
export class TenantMembershipPrerequisiteNotEstablished extends Error {}

export class PrismaTenantMembershipRepository implements TenantMembershipRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async provision(input: ProvisionTenantMembershipInput): Promise<TenantMembershipRecord> {
    const value = validateTenantMembershipProvisioning(input);
    try {
      return record(await this.prisma.tenantMembership.create({ data: {
        memberId: value.memberId, tenantId: value.tenantId, status: value.status,
        provisioningReference: value.provisioningReference,
        suspensionEffectiveAt: value.suspensionEffectiveAt ? new Date(value.suspensionEffectiveAt) : null,
        suspensionReason: value.suspensionReason ?? null,
      } }));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new TenantMembershipPersistenceConflict("TenantMembership already exists for this Member and Tenant.");
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") throw new TenantMembershipPrerequisiteNotEstablished("Canonical Member or Tenant does not exist.");
      throw error;
    }
  }

  async read(memberId: string, tenantId: string): Promise<TenantMembershipRecord | null> {
    const row = await this.prisma.tenantMembership.findUnique({ where: { memberId_tenantId: { memberId: canonicalMemberId(memberId), tenantId: canonicalTenantId(tenantId) } }, select: { id: true, memberId: true, tenantId: true, status: true, provisioningReference: true, suspensionEffectiveAt: true, suspensionReason: true, createdAt: true, updatedAt: true } });
    return row ? record(row) : null;
  }

  async readById(membershipId: string): Promise<TenantMembershipRecord | null> {
    const row = await this.prisma.tenantMembership.findUnique({ where: { id: canonicalTenantMembershipId(membershipId) } });
    return row ? record(row) : null;
  }

  async changeStatus(input: ChangeTenantMembershipStatusInput): Promise<TenantMembershipRecord | null> {
    const membershipId = canonicalTenantMembershipId(input.membershipId);
    const suspensionReason = input.suspensionReason?.trim();
    if (input.status === "SUSPENDED" && (!input.suspensionEffectiveAt || !suspensionReason || suspensionReason.length > 500 || Number.isNaN(Date.parse(input.suspensionEffectiveAt)))) throw new Error("Suspension requires bounded effective time and reason.");
    if (input.status === "ACTIVE" && (input.suspensionEffectiveAt || input.suspensionReason)) throw new Error("Reactivation cannot carry suspension provenance.");
    if (!(input.status === "ACTIVE" || input.status === "SUSPENDED")) throw new Error("Unsupported TenantMembership status.");
    const result = await this.prisma.tenantMembership.updateMany({ where: { id: membershipId }, data: {
      status: input.status,
      suspensionEffectiveAt: input.status === "SUSPENDED" ? new Date(input.suspensionEffectiveAt!) : null,
      suspensionReason: input.status === "SUSPENDED" ? suspensionReason : null,
    } });
    if (result.count === 0) return null;
    return record(await this.prisma.tenantMembership.findUniqueOrThrow({ where: { id: membershipId } }));
  }
}
