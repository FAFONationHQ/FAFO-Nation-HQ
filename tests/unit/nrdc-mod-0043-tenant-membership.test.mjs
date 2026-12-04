import assert from "node:assert/strict";
import { test } from "vitest";

import { controlPlaneCanonicalRegistry, tenantMembershipManifest } from "../../lib/foundation/fafo-composition.ts";
import {
  canonicalTenantMembershipId,
  tenantMembershipAuthority,
  TENANT_MEMBERSHIP_STATUSES,
  validateTenantMembershipProvisioning,
} from "../../lib/foundation/tenant-membership.ts";

test("MOD-0043 validates exact identities, explicit lifecycle, provenance, and suspension evidence", () => {
  assert.equal(canonicalTenantMembershipId("membership-1"), "membership-1");
  for (const value of ["", " membership-1", "membership-1 ", "x".repeat(256)]) assert.throws(() => canonicalTenantMembershipId(value));
  assert.deepEqual(validateTenantMembershipProvisioning({ memberId: "member-1", tenantId: " tenant-a ", status: "ACTIVE", provisioningReference: " provision://1 " }), { memberId: "member-1", tenantId: "tenant-a", status: "ACTIVE", provisioningReference: "provision://1" });
  for (const input of [
    { memberId: " member-1", tenantId: "tenant-a", status: "ACTIVE", provisioningReference: "p" },
    { memberId: "member-1", tenantId: "tenant-a", provisioningReference: "p" },
    { memberId: "member-1", tenantId: "tenant-a", status: "UNKNOWN", provisioningReference: "p" },
    { memberId: "member-1", tenantId: "tenant-a", status: "SUSPENDED", provisioningReference: "p" },
    { memberId: "member-1", tenantId: "tenant-a", status: "ACTIVE", provisioningReference: "p", suspensionReason: "not allowed" },
  ]) assert.throws(() => validateTenantMembershipProvisioning(input));
  assert.equal(validateTenantMembershipProvisioning({ memberId: "member-1", tenantId: "tenant-a", status: "SUSPENDED", provisioningReference: "p", suspensionEffectiveAt: "2026-09-15T12:00:00.000Z", suspensionReason: " hold " }).suspensionReason, "hold");
});

test("MOD-0043 authority is membership-stage only and fails closed", () => {
  const active = tenantMembershipAuthority({ id: "membership-1", memberId: "member-1", tenantId: "tenant-a", status: "ACTIVE", role: "OWNER_OPERATOR", permissions: ["system.administer"], galleryAccess: true });
  assert.deepEqual(active, { satisfied: true, membershipId: "membership-1", memberId: "member-1", tenantId: "tenant-a" });
  assert.equal("permissions" in active, false);
  assert.deepEqual(tenantMembershipAuthority({ id: "membership-1", memberId: "member-1", tenantId: "tenant-a", status: "SUSPENDED" }), { satisfied: false, reason: "SUSPENDED" });
  assert.deepEqual(tenantMembershipAuthority(null), { satisfied: false, reason: "NOT_ESTABLISHED" });
  assert.deepEqual(tenantMembershipAuthority({ id: " membership-1", memberId: "member-1", tenantId: "tenant-a", status: "ACTIVE" }), { satisfied: false, reason: "INVALID_MEMBERSHIP" });
});

test("MOD-0043 lifecycle vocabulary and repository surface are bounded", async () => {
  assert.deepEqual(TENANT_MEMBERSHIP_STATUSES, ["ACTIVE", "SUSPENDED"]);
  const { PrismaTenantMembershipRepository } = await import("../../lib/foundation/prisma-tenant-membership-repository.ts");
  assert.deepEqual(Object.getOwnPropertyNames(PrismaTenantMembershipRepository.prototype).sort(), ["changeStatus", "constructor", "provision", "read", "readById"]);
});

test("MOD-0043 is registered once as NRDC provider-neutral authority with exact predecessors", () => {
  assert.equal(tenantMembershipManifest.id, "NRDC-MOD-0043");
  assert.equal(tenantMembershipManifest.owner.organization, "NRDC");
  assert.equal(tenantMembershipManifest.implementation.providerBinding.kind, "PROVIDER_NEUTRAL");
  assert.deepEqual(tenantMembershipManifest.dependencies.map(({ moduleId }) => moduleId), ["NRDC-MOD-0036", "NRDC-MOD-0041"]);
  assert.equal(tenantMembershipManifest.dependencies.some(({ moduleId }) => moduleId === "NRDC-MOD-0042"), false);
  assert.equal(controlPlaneCanonicalRegistry.manifests.get("NRDC-MOD-0043"), tenantMembershipManifest);
  assert.equal([...controlPlaneCanonicalRegistry.canonicalIds].filter((id) => id === "NRDC-MOD-0043").length, 1);
  assert.match(tenantMembershipManifest.isolationContract, /no role, permission, trusted context, GalleryAccess, or Editor authorization/);
});