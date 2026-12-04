import { canonicalMemberId } from "../domain/member.ts";
import { canonicalTenantId } from "./tenant.ts";
import type { TenantId } from "./scope.ts";

export const TENANT_MEMBERSHIP_STATUSES = ["ACTIVE", "SUSPENDED"] as const;
export type TenantMembershipStatus = (typeof TENANT_MEMBERSHIP_STATUSES)[number];

export type TenantMembershipRecord = Readonly<{
  id: string;
  memberId: string;
  tenantId: TenantId;
  status: TenantMembershipStatus;
  provisioningReference: string;
  suspensionEffectiveAt?: string;
  suspensionReason?: string;
  createdAt: string;
  updatedAt: string;
}>;

export type ProvisionTenantMembershipInput = Readonly<{
  memberId: string;
  tenantId: TenantId;
  status: TenantMembershipStatus;
  provisioningReference: string;
  suspensionEffectiveAt?: string;
  suspensionReason?: string;
}>;

export type ChangeTenantMembershipStatusInput = Readonly<{
  membershipId: string;
  status: TenantMembershipStatus;
  suspensionEffectiveAt?: string;
  suspensionReason?: string;
}>;

export type TenantMembershipAuthorityDecision =
  | Readonly<{ satisfied: true; membershipId: string; memberId: string; tenantId: TenantId }>
  | Readonly<{ satisfied: false; reason: "NOT_ESTABLISHED" | "SUSPENDED" | "INVALID_MEMBERSHIP" }>;

export interface TenantMembershipRepository {
  provision(input: ProvisionTenantMembershipInput): Promise<TenantMembershipRecord>;
  read(memberId: string, tenantId: TenantId): Promise<TenantMembershipRecord | null>;
  readById(membershipId: string): Promise<TenantMembershipRecord | null>;
  changeStatus(input: ChangeTenantMembershipStatusInput): Promise<TenantMembershipRecord | null>;
}

const boundedExact = (value: string, label: string, maxLength: number): string => {
  if (typeof value !== "string" || !value || value !== value.trim() || value.length > maxLength) {
    throw new Error(`${label} must be an exact nonblank string of at most ${maxLength} characters.`);
  }
  return value;
};

export function canonicalTenantMembershipId(value: string): string {
  return boundedExact(value, "Canonical TenantMembership id", 255);
}

export function tenantMembershipAuthority(value: unknown): TenantMembershipAuthorityDecision {
  if (value === null || value === undefined) return { satisfied: false, reason: "NOT_ESTABLISHED" };
  if (typeof value !== "object") return { satisfied: false, reason: "INVALID_MEMBERSHIP" };
  const candidate = value as { id?: unknown; memberId?: unknown; tenantId?: unknown; status?: unknown };
  if (typeof candidate.id !== "string" || typeof candidate.memberId !== "string" || typeof candidate.tenantId !== "string") {
    return { satisfied: false, reason: "INVALID_MEMBERSHIP" };
  }
  let id: string;
  let memberId: string;
  let tenantId: TenantId;
  try {
    id = canonicalTenantMembershipId(candidate.id);
    memberId = canonicalMemberId(candidate.memberId);
    tenantId = canonicalTenantId(candidate.tenantId);
  } catch {
    return { satisfied: false, reason: "INVALID_MEMBERSHIP" };
  }
  if (candidate.status === "ACTIVE") return { satisfied: true, membershipId: id, memberId, tenantId };
  if (candidate.status === "SUSPENDED") return { satisfied: false, reason: "SUSPENDED" };
  return { satisfied: false, reason: "INVALID_MEMBERSHIP" };
}

export function validateTenantMembershipProvisioning(input: ProvisionTenantMembershipInput): ProvisionTenantMembershipInput {
  const memberId = canonicalMemberId(input.memberId);
  const tenantId = canonicalTenantId(input.tenantId);
  const provisioningReference = input.provisioningReference.trim();
  if (!provisioningReference || provisioningReference.length > 500) throw new Error("TenantMembership provisioning requires bounded provenance.");
  if (!(TENANT_MEMBERSHIP_STATUSES as readonly string[]).includes(input.status)) throw new Error("Unsupported TenantMembership status.");
  if (input.status === "ACTIVE") {
    if (input.suspensionEffectiveAt || input.suspensionReason) throw new Error("An active TenantMembership cannot carry suspension provenance.");
    return { memberId, tenantId, status: "ACTIVE", provisioningReference };
  }
  const suspensionReason = input.suspensionReason?.trim();
  if (!input.suspensionEffectiveAt || !suspensionReason || suspensionReason.length > 500 || Number.isNaN(Date.parse(input.suspensionEffectiveAt))) {
    throw new Error("A suspended TenantMembership requires bounded effective time and reason.");
  }
  return { memberId, tenantId, status: "SUSPENDED", provisioningReference, suspensionEffectiveAt: input.suspensionEffectiveAt, suspensionReason };
}
