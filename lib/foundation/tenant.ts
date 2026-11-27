import { tenantScope, type TenantId } from "./scope.ts";

export const TENANT_STATUSES = ["ACTIVE", "SUSPENDED"] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export type TenantRecord = Readonly<{
  id: TenantId;
  status: TenantStatus;
  provisioningReference: string;
  suspensionEffectiveAt?: string;
  suspensionReason?: string;
  createdAt: string;
  updatedAt: string;
}>;

export type ProvisionTenantInput = Readonly<{
  tenantId: TenantId;
  status: TenantStatus;
  provisioningReference: string;
  suspensionEffectiveAt?: string;
  suspensionReason?: string;
}>;

export type ChangeTenantStatusInput = Readonly<{
  tenantId: TenantId;
  status: TenantStatus;
  suspensionEffectiveAt?: string;
  suspensionReason?: string;
}>;

export type TenantAuthorityDecision =
  | Readonly<{ satisfied: true; tenantId: TenantId }>
  | Readonly<{ satisfied: false; reason: "NOT_ESTABLISHED" | "SUSPENDED" | "INVALID_TENANT" }>;

export interface TenantRepository {
  provision(input: ProvisionTenantInput): Promise<TenantRecord>;
  read(tenantId: TenantId): Promise<TenantRecord | null>;
  changeStatus(input: ChangeTenantStatusInput): Promise<TenantRecord | null>;
}

export function canonicalTenantId(value: string): TenantId {
  const scope = tenantScope(value);
  if (scope.kind !== "TENANT") throw new Error("Canonical Tenant identity requires tenant scope.");
  return scope.tenantId;
}

export function tenantAuthority(value: unknown): TenantAuthorityDecision {
  if (value === null || value === undefined) return { satisfied: false, reason: "NOT_ESTABLISHED" };
  if (typeof value !== "object") return { satisfied: false, reason: "INVALID_TENANT" };
  const candidate = value as { id?: unknown; status?: unknown };
  if (typeof candidate.id !== "string") return { satisfied: false, reason: "INVALID_TENANT" };
  let tenantId: string;
  try { tenantId = canonicalTenantId(candidate.id); } catch { return { satisfied: false, reason: "INVALID_TENANT" }; }
  if (tenantId !== candidate.id) return { satisfied: false, reason: "INVALID_TENANT" };
  if (candidate.status === "ACTIVE") return { satisfied: true, tenantId };
  if (candidate.status === "SUSPENDED") return { satisfied: false, reason: "SUSPENDED" };
  return { satisfied: false, reason: "INVALID_TENANT" };
}

export function validateTenantProvisioning(input: ProvisionTenantInput): ProvisionTenantInput {
  const tenantId = canonicalTenantId(input.tenantId);
  const provisioningReference = input.provisioningReference.trim();
  if (!provisioningReference) throw new Error("Tenant provisioning requires a provenance reference.");
  if (!(TENANT_STATUSES as readonly string[]).includes(input.status)) throw new Error("Unsupported Tenant status.");
  if (input.status === "ACTIVE") {
    if (input.suspensionEffectiveAt || input.suspensionReason) throw new Error("An active Tenant cannot carry suspension provenance.");
    return { tenantId, status: "ACTIVE", provisioningReference };
  }
  const suspensionReason = input.suspensionReason?.trim();
  if (!input.suspensionEffectiveAt || !suspensionReason || Number.isNaN(Date.parse(input.suspensionEffectiveAt))) throw new Error("A suspended Tenant requires effective time and reason.");
  return { tenantId, status: "SUSPENDED", provisioningReference, suspensionEffectiveAt: input.suspensionEffectiveAt, suspensionReason };
}
