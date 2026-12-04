import assert from "node:assert/strict";
import { test } from "vitest";

import {
  controlPlaneCanonicalRegistry,
  tenantMembershipManifest,
} from "../../lib/foundation/fafo-composition.ts";
import {
  productCompatibilityQualificationManifest,
  productDefinitionRegistryManifest,
  productTruthManifests,
  stableSetDeliveryManifest,
} from "../../lib/foundation/product-truth-composition.ts";
import { canonicalModuleId } from "../../lib/foundation/modules.ts";

test("Package 1A canonical module identities and aliases are registered without collision", () => {
  assert.deepEqual(productTruthManifests.map(({ id }) => id), ["NRDC-MOD-0044", "NRDC-MOD-0045", "NRDC-MOD-0046"]);
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "stable-set-delivery"), "NRDC-MOD-0044");
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "product-definition-registry"), "NRDC-MOD-0045");
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "product-compatibility-qualification"), "NRDC-MOD-0046");
  for (const id of ["NRDC-MOD-0044", "NRDC-MOD-0045", "NRDC-MOD-0046"]) assert.equal(controlPlaneCanonicalRegistry.manifests.has(id), true);
});

test("Package manifests truthfully declare foundation status and package-specific persistence authority", () => {
  for (const manifest of productTruthManifests) {
    assert.equal(manifest.lifecycle, "EXPERIMENTAL");
    assert.equal(manifest.scope, "TENANT");
    assert.equal(manifest.implementation.providerBinding.kind, "PROVIDER_NEUTRAL");
    assert.equal(manifest.roadmap.status, "FOUNDATION");
    assert.match(manifest.evidenceContract, /synthetic/i);
  }
  assert.equal(stableSetDeliveryManifest.persistenceAuthority, "NONE in Package 1A; consumers retain any durable state authority until a separately approved package.");
  assert.equal(productDefinitionRegistryManifest.persistenceAuthority, "ProductDefinition, ProductVariant, ProductSurface, ProductNationalEdition, ProductCollection, and ProductCollectionMembership immutable tenant-qualified records.");
  assert.equal(productCompatibilityQualificationManifest.persistenceAuthority, "ProductArtworkQualification immutable tenant-qualified decision and evidence history only; Gallery, publication, Catalog, payment, and production authorities remain external.");
});

test("Package 1A dependency declarations preserve authority separation", () => {
  assert.deepEqual(stableSetDeliveryManifest.dependencies.map(({ moduleId }) => moduleId), ["NRDC-MOD-0006", "NRDC-MOD-0016", "NRDC-MOD-0014"]);
  assert.deepEqual(productDefinitionRegistryManifest.dependencies.map(({ moduleId }) => moduleId), ["NRDC-MOD-0006"]);
  assert.deepEqual(productCompatibilityQualificationManifest.dependencies.map(({ moduleId }) => moduleId), ["NRDC-MOD-0006", "NRDC-MOD-0045", "NRDC-MOD-0016", "NRDC-MOD-0017"]);
  assert.match(productCompatibilityQualificationManifest.securityBoundary, /no Gallery mutation/);
  assert.match(productDefinitionRegistryManifest.securityBoundary, /no pricing, compatibility, publication/);
  assert.match(stableSetDeliveryManifest.securityBoundary, /no recommendation, publication/);
});

test("Package 1A registration preserves existing certified manifest identity and definitions", () => {
  assert.equal(controlPlaneCanonicalRegistry.manifests.get("NRDC-MOD-0043"), tenantMembershipManifest);
  assert.deepEqual(tenantMembershipManifest.aliases, ["canonical-tenant-membership"]);
  assert.deepEqual(tenantMembershipManifest.capabilities, ["tenant-membership.provision", "tenant-membership.read", "tenant-membership.lifecycle"]);
  assert.equal(controlPlaneCanonicalRegistry.manifests.size, 31);
});
