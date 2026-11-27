import assert from "node:assert/strict";
import { test } from "vitest";

import {
  CONTROL_PLANE_PROTECTED_ACTIONS,
  authorizeControlPlaneAction,
  defineControlPlaneAuthoritySubject,
} from "../../lib/foundation/control-plane-authorization.ts";
import { catalogReadModelManifest } from "../../lib/foundation/catalog-composition.ts";
import { controlPlaneCanonicalRegistry } from "../../lib/foundation/fafo-composition.ts";
import {
  canonicalModuleId,
  defineCanonicalModuleRegistry,
} from "../../lib/foundation/modules.ts";

const catalogTarget = (overrides = {}) => ({
  action: "requalify",
  actorKind: "HUMAN",
  scope: "GLOBAL",
  canonicalModuleId: "NRDC-MOD-0010",
  capabilityId: "catalog.read",
  ...overrides,
});

const catalogAuthority = (overrides = {}) => defineControlPlaneAuthoritySubject({
  subjectId: "human:catalog-owner",
  actorKind: "HUMAN",
  grants: [{ ...catalogTarget() }],
  ...overrides,
});

test("MOD-0010 has the exact canonical read-model identity and lifecycle", () => {
  assert.equal(catalogReadModelManifest.id, "NRDC-MOD-0010");
  assert.deepEqual(catalogReadModelManifest.aliases, ["catalog"]);
  assert.equal(catalogReadModelManifest.name, "Catalog Read Model");
  assert.equal(catalogReadModelManifest.owner.organization, "NRDC");
  assert.deepEqual(catalogReadModelManifest.capabilities, ["catalog.read"]);
  assert.equal(catalogReadModelManifest.implementation.type, "READ_MODEL");
  assert.equal(
    catalogReadModelManifest.implementation.providerBinding.kind,
    "PROVIDER_NEUTRAL",
  );
  assert.equal(catalogReadModelManifest.lifecycle, "EXPERIMENTAL");
  assert.deepEqual(catalogReadModelManifest.roadmap, {
    classification: "V1",
    status: "PARTIAL",
  });
  assert.equal(catalogReadModelManifest.scope, "GLOBAL");
});

test("ID and alias resolve uniquely to the registered MOD-0010 manifest", () => {
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "NRDC-MOD-0010"), "NRDC-MOD-0010");
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "catalog"), "NRDC-MOD-0010");
  assert.equal(controlPlaneCanonicalRegistry.manifests.get("NRDC-MOD-0010"), catalogReadModelManifest);
  assert.deepEqual(
    [...controlPlaneCanonicalRegistry.manifests].filter(([id]) => id === "NRDC-MOD-0010"),
    [["NRDC-MOD-0010", catalogReadModelManifest]],
  );
  assert.deepEqual(
    [...controlPlaneCanonicalRegistry.aliases].filter(([alias]) => alias === "catalog"),
    [["catalog", "NRDC-MOD-0010"]],
  );
});

test("health, failure, blast-radius, and continuity declarations stay truthful and bounded", () => {
  assert.equal(catalogReadModelManifest.healthContract.applicability, "NOT_APPLICABLE");
  assert.match(
    catalogReadModelManifest.healthContract.justification,
    /deterministic in-process operations backed by approved bundled typed\/static data/i,
  );
  assert.deepEqual(catalogReadModelManifest.failureContract.modes, ["FAIL_CLOSED"]);
  assert.match(catalogReadModelManifest.failureContract.blastRadius, /one product, collection, or Catalog read request/i);
  assert.equal(catalogReadModelManifest.continuityContract.classification, "STATELESS");
  assert.deepEqual(catalogReadModelManifest.dependencies, []);
  assert.equal(catalogReadModelManifest.persistenceAuthority, "NONE; this manifest owns no persistence.");
});

test("manifest declares no mutation or unrelated authority", () => {
  const prohibitedCapabilities = [
    "create", "update", "delete", "mutate", "write", "pricing", "rights",
    "qualification", "production", "publication", "inventory", "provider",
    "order", "commerce", "admin",
  ];
  assert.deepEqual(catalogReadModelManifest.capabilities, ["catalog.read"]);
  for (const prohibited of prohibitedCapabilities) {
    assert.equal(
      catalogReadModelManifest.capabilities.some((capability) => capability.includes(prohibited)),
      false,
      prohibited,
    );
  }
});

test("MOD-0007 protected actions and exact HUMAN/SERVICE isolation remain unchanged", () => {
  assert.deepEqual(CONTROL_PLANE_PROTECTED_ACTIONS, [
    "enable", "disable", "transition", "quarantine", "recovery.initiate", "requalify", "reenter",
  ]);
  const human = catalogAuthority();
  assert.deepEqual(authorizeControlPlaneAction(human, catalogTarget()), { allowed: true });
  assert.equal(authorizeControlPlaneAction(human, catalogTarget({ actorKind: "SERVICE" })).reason, "ACTOR_KIND_MISMATCH");
  assert.equal(authorizeControlPlaneAction(human, catalogTarget({ action: "reenter" })).reason, "ACTION_NOT_GRANTED");
  assert.equal(authorizeControlPlaneAction(human, catalogTarget({ scope: "TENANT", tenantId: "tenant-a" })).reason, "SCOPE_MISMATCH");
  assert.equal(authorizeControlPlaneAction(human, catalogTarget({ canonicalModuleId: "NRDC-MOD-0011" })).reason, "MODULE_MISMATCH");
  assert.equal(authorizeControlPlaneAction(human, catalogTarget({ capabilityId: "catalog.write" })).reason, "CAPABILITY_MISMATCH");

  const service = catalogAuthority({
    subjectId: "service:catalog-observer",
    actorKind: "SERVICE",
    grants: [{ ...catalogTarget({ actorKind: "SERVICE" }) }],
  });
  assert.equal(
    authorizeControlPlaneAction(service, catalogTarget({ actorKind: "SERVICE", action: "reenter" })).reason,
    "ACTION_NOT_GRANTED",
  );
});

test("MOD-0013 can represent its required dependency on registered catalog.read", () => {
  const customBuildCatalogDependency = {
    moduleId: "NRDC-MOD-0010",
    classification: "REQUIRED",
    capabilities: ["catalog.read"],
    rationale: "Resolve the exact published product and its Custom Build capability availability.",
  };
  assert.equal(
    canonicalModuleId(controlPlaneCanonicalRegistry, customBuildCatalogDependency.moduleId),
    "NRDC-MOD-0010",
  );
  assert.equal(
    customBuildCatalogDependency.capabilities.every((capability) =>
      catalogReadModelManifest.capabilities.includes(capability)),
    true,
  );
});

test("registry collision protection rejects duplicate IDs and aliases", () => {
  assert.throws(
    () => defineCanonicalModuleRegistry([catalogReadModelManifest, catalogReadModelManifest]),
    /Duplicate canonical module ID: NRDC-MOD-0010/,
  );
  assert.throws(
    () => defineCanonicalModuleRegistry(
      [catalogReadModelManifest],
      [{ canonicalId: "NRDC-MOD-0099", aliases: ["catalog"] }],
    ),
    /Legacy alias catalog cannot name multiple canonical modules/,
  );
});

test("FAFO rights and candidate vocabulary do not enter canonical Catalog authority", () => {
  const serialized = JSON.stringify(catalogReadModelManifest);
  assert.doesNotMatch(serialized, /CUST-CAND-/);
  assert.doesNotMatch(serialized, /rights\.(?:decide|grant|qualify)|FAFO_RIGHTS|RightsVocabulary/);
});

test("authorized MOD-0013 through MOD-0026 registration preserves MOD-0010", () => {
  for (let moduleNumber = 13; moduleNumber <= 26; moduleNumber += 1) {
    const moduleId = `NRDC-MOD-${String(moduleNumber).padStart(4, "0")}`;
    assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, moduleId), moduleId);
  }
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "NRDC-MOD-0010"), "NRDC-MOD-0010");
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "catalog"), "NRDC-MOD-0010");
  assert.equal(controlPlaneCanonicalRegistry.manifests.get("NRDC-MOD-0010"), catalogReadModelManifest);
  assert.deepEqual(catalogReadModelManifest.capabilities, ["catalog.read"]);
});
