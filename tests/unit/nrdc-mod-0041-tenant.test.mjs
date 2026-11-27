import assert from "node:assert/strict";
import { test } from "vitest";

import { controlPlaneCanonicalRegistry, tenantPersistenceManifest, tenantScopeManifest } from "../../lib/foundation/fafo-composition.ts";
import { canonicalTenantId, tenantAuthority, validateTenantProvisioning } from "../../lib/foundation/tenant.ts";

test("MOD-0041 preserves exact MOD-0006 TenantId normalization", () => {
  assert.equal(canonicalTenantId("  Tenant.Mixed-1  "), "Tenant.Mixed-1");
  assert.throws(() => canonicalTenantId("   "));
  assert.deepEqual(validateTenantProvisioning({ tenantId: " neutral-tenant ", status: "ACTIVE", provisioningReference: " provision://owner/1 " }), {
    tenantId: "neutral-tenant", status: "ACTIVE", provisioningReference: "provision://owner/1",
  });
});

test("Tenant authority is narrow and fails closed", () => {
  assert.deepEqual(tenantAuthority({ id: "tenant-a", status: "ACTIVE" }), { satisfied: true, tenantId: "tenant-a" });
  assert.deepEqual(tenantAuthority({ id: "tenant-a", status: "SUSPENDED" }), { satisfied: false, reason: "SUSPENDED" });
  assert.deepEqual(tenantAuthority(null), { satisfied: false, reason: "NOT_ESTABLISHED" });
  for (const value of [{ id: " tenant-a", status: "ACTIVE" }, { id: "tenant-a", status: "UNKNOWN" }, { status: "ACTIVE" }]) {
    assert.deepEqual(tenantAuthority(value), { satisfied: false, reason: "INVALID_TENANT" });
  }
  const decision = tenantAuthority({ id: "tenant-a", status: "ACTIVE", membership: true, permissions: ["system.administer"] });
  assert.deepEqual(decision, { satisfied: true, tenantId: "tenant-a" });
  assert.equal("permissions" in decision, false);
});

test("suspension requires truthful provenance and ACTIVE carries none", () => {
  assert.throws(() => validateTenantProvisioning({ tenantId: "tenant-a", status: "SUSPENDED", provisioningReference: "provision://1" }));
  assert.throws(() => validateTenantProvisioning({ tenantId: "tenant-a", status: "ACTIVE", provisioningReference: "provision://1", suspensionReason: "not allowed" }));
  assert.equal(validateTenantProvisioning({ tenantId: "tenant-a", status: "SUSPENDED", provisioningReference: "provision://1", suspensionEffectiveAt: "2026-09-13T12:00:00.000Z", suspensionReason: " owner hold " }).suspensionReason, "owner hold");
});

test("MOD-0041 is canonical, NRDC-owned, provider-neutral, and depends exactly on unchanged MOD-0006", () => {
  assert.equal(tenantPersistenceManifest.id, "NRDC-MOD-0041");
  assert.equal(tenantPersistenceManifest.name, "Canonical Tenant Persistence Authority");
  assert.equal(tenantPersistenceManifest.owner.organization, "NRDC");
  assert.deepEqual(tenantPersistenceManifest.dependencies, [{ moduleId: "NRDC-MOD-0006", classification: "REQUIRED", capabilities: ["platform.tenant-scope"], rationale: "Durable Tenant identity preserves the exact stateless TenantId semantics owned by MOD-0006." }]);
  assert.equal(tenantPersistenceManifest.implementation.providerBinding.kind, "PROVIDER_NEUTRAL");
  assert.equal(tenantScopeManifest.persistenceAuthority, "No persistence; consuming authorities persist their own scope keys.");
  assert.equal(controlPlaneCanonicalRegistry.manifests.get("NRDC-MOD-0041"), tenantPersistenceManifest);
  assert.equal([...controlPlaneCanonicalRegistry.canonicalIds].filter((id) => id === "NRDC-MOD-0041").length, 1);
  assert.deepEqual(tenantPersistenceManifest.capabilities, ["platform.tenant-persistence"]);
  assert.match(tenantPersistenceManifest.securityBoundary, /membership, roles, permissions, and GalleryAccess are outside authority/);
  assert.match(tenantPersistenceManifest.persistenceAuthority, /no legacy tenant foreign keys, membership, roles, permissions, or authentication/);
});
