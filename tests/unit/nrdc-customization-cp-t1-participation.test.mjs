import assert from "node:assert/strict";
import { test } from "vitest";

import {
  CONTROL_PLANE_PROTECTED_ACTIONS,
  authorizeControlPlaneAction,
  defineControlPlaneAuthoritySubject,
} from "../../lib/foundation/control-plane-authorization.ts";
import {
  cloudflareR2StorageManifest,
  customizationManifests,
  durableObjectStorageManifest,
  galleryEligibilityManifest,
  galleryPublicationManifest,
  customerPresentationManifest,
  galleryRetrievalManifest,
  galleryRightsQualificationManifest,
  galleryTransformationManifest,
} from "../../lib/foundation/customization-composition.ts";
import { controlPlaneCanonicalRegistry } from "../../lib/foundation/fafo-composition.ts";
import { canonicalModuleId, defineCanonicalModuleRegistry } from "../../lib/foundation/modules.ts";

const expected = [
  ["NRDC-MOD-0013", "custom-build-gate"],
  ["NRDC-MOD-0014", "canonical-editor-state"],
  ["NRDC-MOD-0015", "editor-continuity"],
  ["NRDC-MOD-0016", "gallery-lineage"],
  ["NRDC-MOD-0017", "gallery-rights-qualification"],
  ["NRDC-MOD-0018", "gallery-storage-ledger"],
  ["NRDC-MOD-0019", "durable-object-storage"],
  ["NRDC-MOD-0020", "cloudflare-r2-storage"],
  ["NRDC-MOD-0021", "gallery-ingestion"],
  ["NRDC-MOD-0022", "gallery-binary-validation"],
  ["NRDC-MOD-0023", "gallery-transformation"],
  ["NRDC-MOD-0024", "gallery-eligibility"],
  ["NRDC-MOD-0025", "gallery-retrieval"],
  ["NRDC-MOD-0026", "gallery-publication"],
  ["NRDC-MOD-0027", "customer-presentation"],
];

test("MOD-0013 through MOD-0027 register exactly once with unique aliases", () => {
  assert.equal(customizationManifests.length, 15);
  assert.equal(new Set(customizationManifests.map(({ id }) => id)).size, 15);
  assert.equal(new Set(customizationManifests.flatMap(({ aliases }) => aliases)).size, 15);
  for (const [id, alias] of expected) {
    assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, id), id);
    assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, alias), id);
    assert.equal([...controlPlaneCanonicalRegistry.manifests].filter(([key]) => key === id).length, 1);
  }
});

test("MOD-0013 requires registered MOD-0010 catalog.read and declares fail-closed absence", () => {
  const customBuild = controlPlaneCanonicalRegistry.manifests.get("NRDC-MOD-0013");
  const catalog = controlPlaneCanonicalRegistry.manifests.get("NRDC-MOD-0010");
  const catalogDependency = customBuild.dependencies.find(({ moduleId }) => moduleId === "NRDC-MOD-0010");
  assert.deepEqual(catalogDependency, {
    moduleId: "NRDC-MOD-0010",
    classification: "REQUIRED",
    capabilities: ["catalog.read"],
    rationale: "Resolve the exact published product and require its Custom Build action to be AVAILABLE.",
  });
  assert.equal(catalog.capabilities.includes("catalog.read"), true);
  assert.equal(customBuild.failureContract.modes.includes("FAIL_CLOSED"), true);
  assert.match(customBuild.degradedModeContract.reason, /Missing products.*unpublished products.*unavailable required actions/i);
  assert.equal([...controlPlaneCanonicalRegistry.manifests].filter(([id]) => id === "NRDC-MOD-0010").length, 1);
});

test("ownership, scope, maturity, and provider declarations remain bounded", () => {
  assert.equal(customizationManifests.every(({ owner }) => owner.organization === "NRDC"), true);
  assert.equal(customizationManifests.every(({ scope }) => scope === "TENANT" || scope === "GLOBAL"), true);
  assert.equal(customizationManifests.find(({ id }) => id === "NRDC-MOD-0013").roadmap.status, "PARTIAL");
  assert.equal(customizationManifests.find(({ id }) => id === "NRDC-MOD-0014").roadmap.status, "FOUNDATION");
  assert.equal(customizationManifests.find(({ id }) => id === "NRDC-MOD-0015").roadmap.status, "PARTIAL");
  assert.equal(customizationManifests.find(({ id }) => id === "NRDC-MOD-0017").roadmap.status, "FOUNDATION");
  assert.equal(cloudflareR2StorageManifest.roadmap.status, "PARTIAL");
  assert.match(cloudflareR2StorageManifest.evidenceContract, /LIVE STATE UNVERIFIED/);
  assert.equal(
    customizationManifests.filter(({ implementation }) => implementation.providerBinding.kind === "PROVIDER_BOUND").length,
    1,
  );
});

test("R2 remains provider-bound behind distinct provider-neutral durable storage", () => {
  assert.notEqual(cloudflareR2StorageManifest.id, durableObjectStorageManifest.id);
  assert.deepEqual(durableObjectStorageManifest.implementation.providerBinding, { kind: "PROVIDER_NEUTRAL" });
  assert.deepEqual(cloudflareR2StorageManifest.implementation.providerBinding, {
    kind: "PROVIDER_BOUND",
    provider: "cloudflare-r2",
  });
  assert.deepEqual(
    cloudflareR2StorageManifest.dependencies.find(({ moduleId }) => moduleId === "NRDC-MOD-0019").capabilities,
    ["gallery.durable-object-storage"],
  );
});

test("transformation, retrieval, and publication stay separate from presentation", () => {
  assert.deepEqual(galleryTransformationManifest.capabilities, ["gallery.transformation"]);
  assert.equal(customizationManifests.filter(({ id }) => id === "NRDC-MOD-0023").length, 1);
  assert.equal(galleryRetrievalManifest.implementation.type, "READ_MODEL");
  assert.deepEqual(galleryRetrievalManifest.capabilities, ["gallery.retrieval"]);
  assert.doesNotMatch(galleryRetrievalManifest.dataAuthority, /customer presentation authority/i);
  assert.deepEqual(galleryPublicationManifest.capabilities, ["gallery.publication"]);
  assert.match(galleryPublicationManifest.evidenceContract, /no delivery or customer presentation/i);
  assert.deepEqual(customerPresentationManifest.capabilities, ["gallery.customer-presentation"]);
  assert.equal(customerPresentationManifest.implementation.type, "READ_MODEL");
});

test("rights, qualification, eligibility, and publication remain distinct authorities", () => {
  assert.deepEqual(galleryRightsQualificationManifest.capabilities, [
    "gallery.rights-assessment",
    "gallery.qualification",
  ]);
  assert.deepEqual(galleryEligibilityManifest.capabilities, ["gallery.eligibility"]);
  assert.deepEqual(galleryPublicationManifest.capabilities, ["gallery.publication"]);
  assert.match(galleryRightsQualificationManifest.replacementContract, /ALLOW, DENY, REQUIRE_REVIEW/);
  assert.match(galleryRightsQualificationManifest.securityBoundary, /HUMAN-controlled/);
});

test("no FAFO owner, legacy rights authority, candidate ID, or unsupported broad capability enters manifests", () => {
  const serialized = JSON.stringify(customizationManifests);
  assert.doesNotMatch(serialized, /CUST-CAND-/);
  assert.doesNotMatch(serialized, /FAFO_RIGHTS|RightsVocabulary|rights\.(?:grant|approve)/);
  assert.equal(customizationManifests.some(({ owner }) => owner.organization === "FAFO"), false);
  for (const capability of customizationManifests.flatMap(({ capabilities }) => capabilities)) {
    assert.doesNotMatch(capability, /system\.administer|media-delivery|checkout|production-policy/);
  }
});

test("all customization dependencies use canonical registered module IDs and provided capabilities", () => {
  for (const manifest of customizationManifests) {
    for (const item of manifest.dependencies) {
      assert.match(item.moduleId, /^NRDC-MOD-\d{4}$/);
      const provider = controlPlaneCanonicalRegistry.manifests.get(item.moduleId);
      assert.ok(provider, `${manifest.id} dependency ${item.moduleId} is registered`);
      assert.equal(item.capabilities.every((capability) => provider.capabilities.includes(capability)), true);
    }
  }
});

test("failure, containment, continuity, and recovery are nonempty and object-bounded", () => {
  for (const manifest of customizationManifests) {
    assert.ok(manifest.failureContract.modes.length > 0, manifest.id);
    assert.ok(manifest.failureContract.blastRadius.trim(), manifest.id);
    assert.ok(manifest.isolationContract.trim(), manifest.id);
    assert.ok(manifest.continuityContract.strategy.trim(), manifest.id);
    assert.ok(manifest.recoveryContract.trim(), manifest.id);
    assert.ok(manifest.requalificationContract.trim(), manifest.id);
    assert.ok(manifest.reentryContract.trim(), manifest.id);
  }
});

test("MOD-0007 action vocabulary and exact HUMAN/SERVICE isolation remain unchanged", () => {
  assert.deepEqual(CONTROL_PLANE_PROTECTED_ACTIONS, [
    "enable", "disable", "transition", "quarantine", "recovery.initiate", "requalify", "reenter",
  ]);
  const grant = {
    action: "requalify",
    actorKind: "HUMAN",
    scope: "TENANT",
    tenantId: "tenant-a",
    canonicalModuleId: "NRDC-MOD-0017",
    capabilityId: "gallery.qualification",
  };
  const human = defineControlPlaneAuthoritySubject({
    subjectId: "human:rights-reviewer",
    actorKind: "HUMAN",
    grants: [grant],
  });
  assert.deepEqual(authorizeControlPlaneAction(human, grant), { allowed: true });
  assert.equal(authorizeControlPlaneAction(human, { ...grant, actorKind: "SERVICE" }).reason, "ACTOR_KIND_MISMATCH");
  assert.equal(authorizeControlPlaneAction(human, { ...grant, tenantId: "tenant-b" }).reason, "TENANT_MISMATCH");
  assert.equal(authorizeControlPlaneAction(human, { ...grant, canonicalModuleId: "NRDC-MOD-0026" }).reason, "MODULE_MISMATCH");
  assert.equal(authorizeControlPlaneAction(human, { ...grant, capabilityId: "gallery.publication" }).reason, "CAPABILITY_MISMATCH");
  assert.equal(authorizeControlPlaneAction(human, { ...grant, action: "reenter" }).reason, "ACTION_NOT_GRANTED");

  const service = defineControlPlaneAuthoritySubject({
    subjectId: "service:gallery-recovery",
    actorKind: "SERVICE",
    grants: [{ ...grant, action: "recovery.initiate", actorKind: "SERVICE" }],
  });
  assert.equal(
    authorizeControlPlaneAction(service, { ...grant, action: "reenter", actorKind: "SERVICE" }).reason,
    "ACTION_NOT_GRANTED",
  );
});

test("registry collision protection remains fail-closed", () => {
  assert.throws(
    () => defineCanonicalModuleRegistry([customizationManifests[0], customizationManifests[0]]),
    /Duplicate canonical module ID/,
  );
  assert.throws(
    () => defineCanonicalModuleRegistry(
      [customizationManifests[0]],
      [{ canonicalId: "NRDC-MOD-0099", aliases: ["custom-build-gate"] }],
    ),
    /cannot name multiple canonical modules/,
  );
});
