import assert from "node:assert/strict";
import { test } from "vitest";

import {
  EditorDomainError,
  createEditorBuild,
  editorBuildTransitionIsAllowed,
  editorRevisionId,
  editorStateFingerprint,
  reviseEditorBuild,
} from "../../lib/domain/editor.ts";

const owner = { kind: "GUEST", guestId: "guest-1" };
const product = {
  catalogProductId: "product-1",
  variantId: "variant-black-large",
  nationalEditionId: "edition-canada",
  productionConfigurationId: "configuration-1",
  productionMethodId: "dtg",
  productionSurfaceId: "front",
};
const artwork = {
  elementId: "element-1",
  layerId: "layer-1",
  order: 0,
  surfaceId: "front",
  kind: "ARTWORK",
  active: true,
  visible: true,
  position: { x: 0.25, y: 0.2, unit: "NORMALIZED" },
  dimensions: { width: 0.5, height: 0.4, unit: "NORMALIZED" },
  transform: {
    scaleX: 1,
    scaleY: 1,
    rotationDegrees: 0,
    orientation: "NORMAL",
    permitted: ["POSITION", "SCALE", "ROTATION"],
  },
  source: {
    designId: "design-1",
    nationalEditionId: "edition-canada",
    productionMasterId: "master-1",
    productionMasterVersion: "master-v1",
    derivativeId: "derivative-1",
    assetId: "asset-1",
  },
};
const canonicalState = () => ({ product: { ...product }, elements: [{ ...artwork }] });

test("constructs one tenant-aware canonical build/session with exact product binding", () => {
  const inputState = canonicalState();
  const build = createEditorBuild({ buildId: "build-1", tenantId: "tenant-1", owner, createdAt: "2026-09-07T01:00:00.000Z", state: inputState });
  assert.equal(build.buildId, "build-1");
  assert.equal(build.tenantId, "tenant-1");
  assert.equal(build.owner.kind, "GUEST");
  assert.deepEqual(build.product, product);
  assert.equal(build.currentRevision.revisionId, "build-1:revision:1");
  assert.notEqual(build.currentRevision.state, inputState);
  assert.equal(Object.isFrozen(build.currentRevision.state), true);
  assert.equal(Object.isFrozen(build.currentRevision.state.elements[0].source), true);
});

test("keeps national edition separate and rejects commerce/provider execution fields", () => {
  assert.equal("commerceRegion" in product, false);
  assert.equal("fulfillmentDestination" in product, false);
  assert.throws(
    () => createEditorBuild({ buildId: "build-2", tenantId: "tenant-1", owner, createdAt: "2026-09-07T01:00:00.000Z", state: { ...canonicalState(), commerceRegion: "CA" } }),
    (error) => error instanceof EditorDomainError && error.code === "PROHIBITED_BOUNDARY",
  );
  assert.throws(
    () => createEditorBuild({ buildId: "build-2", tenantId: "tenant-1", owner, createdAt: "2026-09-07T01:00:00.000Z", state: { product: { ...product, currency: "CAD" }, elements: [] } }),
    (error) => error instanceof EditorDomainError && error.code === "PROHIBITED_BOUNDARY",
  );
});

test("validates editable placements and preserves master and derivative identity", () => {
  const build = createEditorBuild({ buildId: "build-3", tenantId: "tenant-1", owner, createdAt: "2026-09-07T01:00:00.000Z", state: canonicalState() });
  const source = build.currentRevision.state.elements[0].source;
  assert.equal(source.productionMasterId, "master-1");
  assert.equal(source.derivativeId, "derivative-1");
  assert.notEqual(source.productionMasterId, source.derivativeId);
  assert.throws(
    () => createEditorBuild({ buildId: "bad", tenantId: "tenant-1", owner, createdAt: "2026-09-07T01:00:00.000Z", state: { product, elements: [{ ...artwork, dimensions: { ...artwork.dimensions, width: 0 } }] } }),
    (error) => error instanceof EditorDomainError && error.code === "INVALID_ELEMENT",
  );
  assert.throws(
    () => createEditorBuild({ buildId: "bad", tenantId: "tenant-1", owner, createdAt: "2026-09-07T01:00:00.000Z", state: { product, elements: [{ ...artwork, transform: { ...artwork.transform, scaleX: 2, permitted: ["POSITION"] } }] } }),
    (error) => error instanceof EditorDomainError && error.code === "INVALID_ELEMENT",
  );
  const withText = createEditorBuild({
    buildId: "build-text",
    tenantId: "tenant-1",
    owner,
    createdAt: "2026-09-07T01:00:00.000Z",
    state: {
      product,
      elements: [{
        ...artwork,
        elementId: "text-1",
        layerId: "text-layer-1",
        kind: "TEXT",
        contentReferenceId: "content-1",
        contentVersion: "content-v1",
      }],
    },
  });
  assert.equal(withText.currentRevision.state.elements[0].kind, "TEXT");
});

test("creates deterministic immutable revisions rather than mutating history", () => {
  const first = createEditorBuild({ buildId: "build-4", tenantId: "tenant-1", owner, createdAt: "2026-09-07T01:00:00.000Z", state: canonicalState() });
  const edited = canonicalState();
  edited.elements[0] = { ...edited.elements[0], position: { x: 0.3, y: 0.2, unit: "NORMALIZED" } };
  const second = reviseEditorBuild(first, { createdAt: "2026-09-07T01:01:00.000Z", createdBy: owner, state: edited });
  assert.equal(first.version, 1);
  assert.equal(first.currentRevision.state.elements[0].position.x, 0.25);
  assert.equal(second.version, 2);
  assert.equal(second.currentRevision.revisionId, "build-4:revision:2");
  assert.equal(second.currentRevision.parentRevisionId, first.currentRevision.revisionId);
  assert.equal(second.currentRevision.state.elements[0].position.x, 0.3);
  assert.notEqual(second.currentRevision.stateFingerprint, first.currentRevision.stateFingerprint);
});

test("revision identity and state fingerprints are deterministic", () => {
  assert.equal(editorRevisionId("build-5", 7), "build-5:revision:7");
  const reordered = canonicalState();
  reordered.product = {
    productionMethodId: product.productionMethodId,
    productionConfigurationId: product.productionConfigurationId,
    nationalEditionId: product.nationalEditionId,
    variantId: product.variantId,
    catalogProductId: product.catalogProductId,
    productionSurfaceId: product.productionSurfaceId,
  };
  assert.equal(editorStateFingerprint(canonicalState()), editorStateFingerprint(reordered));
  assert.throws(() => editorRevisionId("build-5", 0), (error) => error instanceof EditorDomainError && error.code === "INVALID_REVISION");
});

test("defines governed lifecycle progression without implementing later systems", () => {
  assert.equal(editorBuildTransitionIsAllowed("DRAFT", "EDITING"), true);
  assert.equal(editorBuildTransitionIsAllowed("PREFLIGHT_REQUIRED", "PROOF_READY"), true);
  assert.equal(editorBuildTransitionIsAllowed("APPROVAL_PENDING", "APPROVED"), true);
  assert.equal(editorBuildTransitionIsAllowed("DRAFT", "APPROVED"), false);
  assert.equal(editorBuildTransitionIsAllowed("APPROVED", "EDITING"), false);
  assert.equal(editorBuildTransitionIsAllowed("SUPERSEDED", "DRAFT"), false);
  const build = createEditorBuild({ buildId: "approved-build", tenantId: "tenant-1", owner, createdAt: "2026-09-07T01:00:00.000Z", state: canonicalState() });
  assert.throws(
    () => reviseEditorBuild({ ...build, state: "APPROVED" }, { createdAt: "2026-09-07T01:01:00.000Z", createdBy: owner, state: canonicalState() }),
    (error) => error instanceof EditorDomainError && error.code === "INVALID_LIFECYCLE",
  );
});

test("rejects malformed bindings, mismatched editions, duplicate layers and invalid timestamps", () => {
  assert.throws(() => createEditorBuild({ buildId: "bad id", tenantId: "tenant-1", owner, createdAt: "2026-09-07T01:00:00.000Z", state: canonicalState() }), EditorDomainError);
  assert.throws(() => createEditorBuild({ buildId: "build-6", tenantId: "tenant-1", owner, createdAt: "not-a-date", state: canonicalState() }), EditorDomainError);
  assert.throws(
    () => createEditorBuild({ buildId: "build-6", tenantId: "tenant-1", owner, createdAt: "2026-09-07T01:00:00.000Z", state: { product, elements: [{ ...artwork, source: { ...artwork.source, nationalEditionId: "edition-usa" } }] } }),
    (error) => error instanceof EditorDomainError && error.code === "INVALID_BINDING",
  );
  assert.throws(
    () => createEditorBuild({ buildId: "build-6", tenantId: "tenant-1", owner, createdAt: "2026-09-07T01:00:00.000Z", state: { product, elements: [artwork, { ...artwork, elementId: "element-2" }] } }),
    (error) => error instanceof EditorDomainError && error.code === "INVALID_ELEMENT",
  );
  assert.throws(
    () => createEditorBuild({ buildId: "build-6", tenantId: "tenant-1", owner, createdAt: "2026-09-07T01:00:00.000Z", state: { product, elements: [{ ...artwork, transform: { ...artwork.transform, orientation: "SIDEWAYS" } }] } }),
    (error) => error instanceof EditorDomainError && error.code === "INVALID_ELEMENT",
  );
});

test("contains no checkout, order, fulfillment, currency or provider-job authority", () => {
  const build = createEditorBuild({ buildId: "build-7", tenantId: "tenant-1", owner, createdAt: "2026-09-07T01:00:00.000Z", state: canonicalState() });
  for (const forbidden of ["cart", "checkout", "currency", "fulfillmentDestination", "order", "providerJob", "retailPrice"]) {
    assert.equal(Object.hasOwn(build, forbidden), false);
    assert.equal(Object.hasOwn(build.currentRevision.state, forbidden), false);
    assert.equal(Object.hasOwn(build.product, forbidden), false);
  }
});
