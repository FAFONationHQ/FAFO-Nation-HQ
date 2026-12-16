import { Prisma, type PrismaClient } from "@prisma/client";

import { canonicalTenantId, type ChangeTenantStatusInput, type ProvisionTenantInput, type TenantRecord, type TenantRepository, validateTenantProvisioning } from "./tenant.ts";

type TenantRow = NonNullable<Awaited<ReturnType<PrismaClient["tenant"]["findUnique"]>>>;

function record(row: Pick<TenantRow, "id" | "status" | "provisioningReference" | "suspensionEffectiveAt" | "suspensionReason" | "createdAt" | "updatedAt">): TenantRecord {
  return { id: row.id, status: row.status, provisioningReference: row.provisioningReference,
    ...(row.suspensionEffectiveAt ? { suspensionEffectiveAt: row.suspensionEffectiveAt.toISOString() } : {}),
    ...(row.suspensionReason ? { suspensionReason: row.suspensionReason } : {}),
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

export class TenantPersistenceConflict extends Error {}

export class PrismaTenantRepository implements TenantRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async provision(input: ProvisionTenantInput): Promise<TenantRecord> {
    const value = validateTenantProvisioning(input);
    try {
      return record(await this.prisma.tenant.create({ data: { id: value.tenantId, status: value.status,
        provisioningReference: value.provisioningReference,
        suspensionEffectiveAt: value.suspensionEffectiveAt ? new Date(value.suspensionEffectiveAt) : null,
        suspensionReason: value.suspensionReason ?? null } }));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new TenantPersistenceConflict("Tenant already exists.");
      throw error;
    }
  }

  async read(tenantId: string): Promise<TenantRecord | null> {
    const row = await this.prisma.tenant.findUnique({ where: { id: canonicalTenantId(tenantId) }, select: { id: true, status: true, provisioningReference: true, suspensionEffectiveAt: true, suspensionReason: true, createdAt: true, updatedAt: true } });
    return row ? record(row) : null;
  }

  async changeStatus(input: ChangeTenantStatusInput): Promise<TenantRecord | null> {
    const tenantId = canonicalTenantId(input.tenantId);
    const suspensionReason = input.suspensionReason?.trim();
    if (input.status === "SUSPENDED" && (!input.suspensionEffectiveAt || !suspensionReason || Number.isNaN(Date.parse(input.suspensionEffectiveAt)))) throw new Error("Suspension requires effective time and reason.");
    if (input.status === "ACTIVE" && (input.suspensionEffectiveAt || input.suspensionReason)) throw new Error("Reactivation cannot carry suspension provenance.");
    const result = await this.prisma.tenant.updateMany({ where: { id: tenantId }, data: { status: input.status,
      suspensionEffectiveAt: input.status === "SUSPENDED" ? new Date(input.suspensionEffectiveAt!) : null,
      suspensionReason: input.status === "SUSPENDED" ? suspensionReason : null } });
    if (result.count === 0) return null;
    return record(await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }));
  }
}
