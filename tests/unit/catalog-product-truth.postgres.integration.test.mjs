import assert from "node:assert/strict";
import { afterAll, beforeAll, test } from "vitest";
import { PrismaClient } from "@prisma/client";

import {
  PrismaProductTruthRepository,
  ProductAuthorityConflict,
} from "../../lib/foundation/prisma-product-truth-repository.ts";

const prisma = new PrismaClient();
const repository = new PrismaProductTruthRepository(prisma);
const prefix = `pkg1c-d-${process.pid}-${Date.now()}`;
const tenantA = `${prefix}-tenant-a`;
const tenantB = `${prefix}-tenant-b`;
const productId = `${prefix}-product`;
const variantId = `${prefix}-variant`;
const surfaceId = `${prefix}-surface`;
const editionId = `${prefix}-edition-us`;
const designId = `${prefix}-design`;
const masterId = `${prefix}-master`;
const assetId = `${prefix}-asset`;
const decisionId = `${prefix}-qualification-allow`;
const createdAt = new Date("2026-11-29T10:00:00.000Z");

const identity = (id, version = "definition-v1", tenantId = tenantA) => ({ tenantId, id, version });
const ref = (authority, id, version = "1") => ({ authority, id, version });
const product = (version = "definition-v1", lifecycle = "ACTIVE") => ({
  identity: identity(productId, version),
  lifecycle,
  variantIds: [variantId],
  nationalEditionIds: [editionId],
  collectionIds: [],
  providerMappings: [],
});
const variant = (version = "definition-v1") => ({ identity: identity(variantId, version), productId, surfaceIds: [surfaceId], providerMappings: [] });
const surface = (version = "definition-v1") => ({ identity: identity(surfaceId, version), productId, variantId });
const edition = (version = "definition-v1") => ({ identity: identity(editionId, version), productId, editionCode: "US" });
const operation = (name, expectedVersion = 0) => ({ operationId: `${prefix}-${name}`, requestFingerprint: `${name}-fingerprint`, expectedVersion });
const key = (overrides = {}) => ({
  tenantId: tenantA,
  artworkMaster: ref("NRDC-MOD-0016", masterId, "master-v1"),
  exactAsset: ref("NRDC-MOD-0016", assetId, "asset-v1"),
  product: ref("NRDC-MOD-0045", productId, "definition-v1"),
  variant: ref("NRDC-MOD-0045", variantId, "definition-v1"),
  surface: ref("NRDC-MOD-0045", surfaceId, "definition-v1"),
  nationalEdition: ref("NRDC-MOD-0045", editionId, "definition-v1"),
  manufacturingCapability: ref("provider-capability", "dtg-cotton", "4"),
  policy: ref("qualification-policy", "print-v1", "6"),
  qualificationVersion: "qualification-v9",
  ...overrides,
});
const evidence = (overrides = {}) => ({
  evidence: ref("qualification-evidence", `${prefix}-evidence`, "1"),
  state: "CURRENT",
  observedAt: "2026-11-29T10:00:00.000Z",
  freshUntil: "2026-12-29T10:00:00.000Z",
  source: "AUTHORITATIVE",
  alphaPreflight: ref("alpha-preflight", `${prefix}-alpha`, "1"),
  providerCapability: ref("provider-capability", "dtg-cotton", "4"),
  governedLifecycle: ref("evidence-lifecycle", `${prefix}-lifecycle`, "1"),
  ...overrides,
});
const decision = (overrides = {}) => ({
  decisionId,
  operationId: `${prefix}-qualification-allow-operation`,
  version: "decision-v1",
  key: key(),
  state: "COMPATIBLE",
  evidence: [evidence()],
  dependencyProvenance: [ref("NRDC-MOD-0016", assetId, "asset-v1"), ref("NRDC-MOD-0045", productId, "definition-v1")],
  decidedAt: "2026-11-29T10:01:00.000Z",
  ...overrides,
});
const artworkCandidateQuery = (overrides = {}) => ({
  tenantId: tenantA,
  artworkMaster: ref("NRDC-MOD-0016", masterId, "master-v1"),
  artworkMasterPersistenceVersion: 1,
  exactAsset: ref("NRDC-MOD-0016", assetId, "asset-v1"),
  ...overrides,
});
const partialArtworkLineageQuery = (overrides = {}) => ({
  tenantId: tenantA,
  artworkMasterId: masterId,
  artworkMasterReferenceVersion: "master-v1",
  artworkMasterPersistenceVersion: 1,
  exactAssetId: assetId,
  ...overrides,
});
const productCandidateQuery = (overrides = {}) => ({
  product: identity(productId),
  variant: identity(variantId),
  surface: identity(surfaceId),
  nationalEdition: identity(editionId),
  ...overrides,
});

let productRow;
let variantRow;
let surfaceRow;
let editionRow;

beforeAll(async () => {
  const [identityRow] = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user, inet_server_addr() = inet '127.0.0.1' AS loopback");
  assert.equal(identityRow.database, process.env.PRODUCT_TRUTH_TEST_DATABASE);
  assert.equal(identityRow.user, process.env.PRODUCT_TRUTH_TEST_DATABASE_USER);
  assert.equal(identityRow.loopback, true);
  assert.equal(await prisma.productDefinition.count(), 0, "Package 1C-D requires an empty product-authority test target");

  for (const id of [tenantA, tenantB]) await prisma.tenant.create({ data: { id, status: "ACTIVE", provisioningReference: `test://package-1c-d/${id}` } });
  await prisma.galleryDesign.create({ data: { tenantId: tenantA, id: designId, createdAt } });
  await prisma.galleryProductionMaster.create({ data: { tenantId: tenantA, id: masterId, designId, currentVersion: 1, createdAt } });
  await prisma.galleryMasterVersion.create({ data: { tenantId: tenantA, masterId, version: 1, versionRef: "master-v1", lifecycle: "ACTIVE", provenance: { source: "PACKAGE_1C_D_TEST" }, createdAt } });
  await prisma.galleryAsset.create({ data: { tenantId: tenantA, id: assetId, masterId, masterVersion: 1, role: "PRODUCTION", checksum: `${prefix}-checksum`, mimeType: "image/png", byteSize: 1024n, storageReference: `test://${assetId}`, provenance: { source: "PACKAGE_1C_D_TEST" }, createdAt } });

  productRow = await repository.writeProduct(product(), operation("product-v1"));
  variantRow = await repository.writeVariant(variant(), product(), productRow.version, operation("variant-v1"));
  surfaceRow = await repository.writeSurface(surface(), product(), variant(), productRow.version, variantRow.version, operation("surface-v1"));
  editionRow = await repository.writeNationalEdition(edition(), product(), productRow.version, operation("edition-v1"));
  await repository.recordQualification(decision(), {
    artworkMasterVersion: 1,
    productVersion: productRow.version,
    variantVersion: variantRow.version,
    surfaceVersion: surfaceRow.version,
    nationalEditionVersion: editionRow.version,
  }, "qualification-allow-fingerprint", 0);
});

afterAll(async () => {
  const immutableTriggers = [
    ["ProductArtworkQualification", "ProductArtworkQualification_immutable_trigger"],
    ["ProductSurface", "ProductSurface_immutable_trigger"],
    ["ProductNationalEdition", "ProductNationalEdition_immutable_trigger"],
    ["ProductVariant", "ProductVariant_immutable_trigger"],
    ["ProductDefinition", "ProductDefinition_immutable_trigger"],
    ["GalleryAsset", "GalleryAsset_immutable"],
    ["GalleryMasterVersion", "GalleryMasterVersion_immutable"],
    ["GalleryProductionMaster", "GalleryProductionMaster_history_guard"],
    ["GalleryDesign", "GalleryDesign_immutable"],
  ];
  for (const [table, trigger] of immutableTriggers) await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" DISABLE TRIGGER "${trigger}"`);
  try {
    await prisma.productArtworkQualification.deleteMany({ where: { tenantId: tenantA } });
    await prisma.productSurface.deleteMany({ where: { tenantId: tenantA } });
    await prisma.productNationalEdition.deleteMany({ where: { tenantId: tenantA } });
    await prisma.productVariant.deleteMany({ where: { tenantId: tenantA } });
    await prisma.productDefinition.deleteMany({ where: { tenantId: tenantA } });
    await prisma.galleryAsset.deleteMany({ where: { tenantId: tenantA } });
    await prisma.galleryMasterVersion.deleteMany({ where: { tenantId: tenantA } });
    await prisma.galleryProductionMaster.deleteMany({ where: { tenantId: tenantA } });
    await prisma.galleryDesign.deleteMany({ where: { tenantId: tenantA } });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenantA, tenantB] } } });
  } finally {
    for (const [table, trigger] of immutableTriggers.reverse()) await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" ENABLE TRIGGER "${trigger}"`);
    await prisma.$disconnect();
  }
});

test("tenant-qualified discovery returns stable current contracts and canonical absence", async () => {
  const found = await repository.discoverCurrentProducts(tenantA);
  assert.equal(found.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(found.products.length, 1);
  assert.deepEqual(found.products[0].definition.identity, identity(productId));
  assert.equal(found.products[0].persistenceVersion, 1);
  assert.deepEqual(found.products[0].authorityProvenance, [ref("NRDC-MOD-0045", productId, "definition-v1")]);
  for (const privateField of ["operationId", "requestFingerprint", "supersedesVersion"]) assert.equal(privateField in found.products[0], false);

  assert.deepEqual(await repository.discoverCurrentProducts(tenantB), {
    disposition: "CANONICAL_ABSENCE",
    products: [],
    reason: "PRODUCTS_NOT_FOUND",
    authorityProvenance: [],
  });
});

test("exact product hierarchy resolution preserves every identity and version", async () => {
  const query = { product: identity(productId), variant: identity(variantId), surface: identity(surfaceId), nationalEdition: identity(editionId) };
  const resolved = await repository.resolveProductRelationships(query);
  assert.equal(resolved.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(resolved.value.product.persistenceVersion, productRow.version);
  assert.equal(resolved.value.variant.persistenceVersion, variantRow.version);
  assert.equal(resolved.value.surface.persistenceVersion, surfaceRow.version);
  assert.equal(resolved.value.nationalEdition.persistenceVersion, editionRow.version);
  assert.deepEqual(resolved.authorityProvenance, [
    ref("NRDC-MOD-0045", productId, "definition-v1"),
    ref("NRDC-MOD-0045", variantId, "definition-v1"),
    ref("NRDC-MOD-0045", surfaceId, "definition-v1"),
    ref("NRDC-MOD-0045", editionId, "definition-v1"),
  ]);

  assert.equal((await repository.resolveProductRelationships({ ...query, surface: identity(surfaceId, "definition-v2") })).disposition, "CANONICAL_ABSENCE");
  await assert.rejects(repository.resolveProductRelationships({ ...query, variant: identity(variantId, "definition-v1", tenantB) }), /tenant/);
  await assert.rejects(repository.resolveProductRelationships({ product: identity(productId), surface: identity(surfaceId) }), /requires an exact variant/);
});

test("exact composite qualification discovery requires no decision ID and preserves evidence", async () => {
  const allowed = await repository.discoverQualificationByExactKey(key(), "2026-11-30T10:00:00.000Z");
  assert.equal(allowed.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(allowed.reason, "CURRENT_COMPATIBLE");
  assert.equal(allowed.value.decision.decisionId, decisionId);
  assert.deepEqual(allowed.value.decision.key, key());
  assert.deepEqual(allowed.value.decision.evidence, [evidence()]);
  assert.deepEqual(allowed.authorityProvenance, [
    ref("NRDC-MOD-0046", decisionId, "decision-v1"),
    ref("NRDC-MOD-0016", assetId, "asset-v1"),
    ref("NRDC-MOD-0045", productId, "definition-v1"),
  ]);

  const missing = await repository.discoverQualificationByExactKey(key({ surface: ref("NRDC-MOD-0045", surfaceId, "definition-v2") }), "2026-11-30T10:00:00.000Z");
  assert.deepEqual(missing, { disposition: "CANONICAL_ABSENCE", reason: "QUALIFICATION_NOT_FOUND", authorityProvenance: [] });
  await assert.rejects(repository.discoverQualificationByExactKey(key({ product: ref("provider", productId, "definition-v1") }), "2026-11-30T10:00:00.000Z"), /NRDC-MOD-0045/);
});

test("artwork-first candidate enumeration preserves exact master asset relationship and provenance", async () => {
  const found = await repository.discoverQualificationCandidatesForArtwork(
    artworkCandidateQuery(),
    "2026-11-30T10:00:00.000Z",
  );
  assert.equal(found.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(found.reason, "CURRENT_COMPATIBLE_CANDIDATE");
  assert.equal(found.candidates.length, 1);
  const candidate = found.candidates[0];
  assert.equal(candidate.disposition, "AUTHORITATIVE_ALLOW");
  assert.deepEqual(candidate.qualification.decision.key, key());
  assert.equal(candidate.qualification.persistenceVersion, 1);
  assert.deepEqual(candidate.artworkLineage, {
    tenantId: tenantA,
    artworkMaster: ref("NRDC-MOD-0016", masterId, "master-v1"),
    artworkMasterPersistenceVersion: 1,
    exactAsset: ref("NRDC-MOD-0016", assetId, "asset-v1"),
  });
  assert.deepEqual(candidate.relationship, {
    product: { identity: identity(productId), persistenceVersion: productRow.version },
    variant: { identity: identity(variantId), persistenceVersion: variantRow.version },
    surface: { identity: identity(surfaceId), persistenceVersion: surfaceRow.version },
    nationalEdition: { identity: identity(editionId), persistenceVersion: editionRow.version },
  });
  assert.deepEqual(candidate.authorityProvenance, [
    ref("NRDC-MOD-0046", decisionId, "decision-v1"),
    ref("NRDC-MOD-0016", assetId, "asset-v1"),
    ref("NRDC-MOD-0045", productId, "definition-v1"),
  ]);
  for (const privateField of ["operationId", "requestFingerprint", "productVersion"]) {
    assert.equal(privateField in candidate, false);
  }
});

test("product-first candidate enumeration enforces every exact relationship identity and version", async () => {
  const found = await repository.discoverQualificationCandidatesForProduct(
    productCandidateQuery(),
    "2026-11-30T10:00:00.000Z",
  );
  assert.equal(found.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(found.candidates.length, 1);
  assert.deepEqual(found.candidates[0].relationship.product.identity, identity(productId));
  assert.deepEqual(found.candidates[0].relationship.variant.identity, identity(variantId));
  assert.deepEqual(found.candidates[0].relationship.surface.identity, identity(surfaceId));
  assert.deepEqual(found.candidates[0].relationship.nationalEdition.identity, identity(editionId));

  for (const changed of [
    productCandidateQuery({ product: identity(productId, "definition-v2") }),
    productCandidateQuery({ variant: identity(variantId, "definition-v2") }),
    productCandidateQuery({ surface: identity(surfaceId, "definition-v2") }),
    productCandidateQuery({ nationalEdition: identity(editionId, "definition-v2") }),
  ]) {
    const absent = await repository.discoverQualificationCandidatesForProduct(changed, "2026-11-30T10:00:00.000Z");
    assert.deepEqual(absent, {
      disposition: "CANONICAL_ABSENCE",
      candidates: [],
      reason: "QUALIFICATION_CANDIDATES_NOT_FOUND",
      authorityProvenance: [],
    });
  }
  await assert.rejects(
    repository.discoverQualificationCandidatesForProduct({ product: identity(productId) }, "2026-11-30T10:00:00.000Z"),
    /requires exact variant and surface/,
  );
});

test("candidate enumeration contains tenant and artwork lineage absence exactly", async () => {
  const tenantAbsent = await repository.discoverQualificationCandidatesForArtwork(
    artworkCandidateQuery({ tenantId: tenantB }),
    "2026-11-30T10:00:00.000Z",
  );
  assert.equal(tenantAbsent.disposition, "CANONICAL_ABSENCE");
  const masterAbsent = await repository.discoverQualificationCandidatesForArtwork(
    artworkCandidateQuery({ artworkMasterPersistenceVersion: 2 }),
    "2026-11-30T10:00:00.000Z",
  );
  assert.equal(masterAbsent.disposition, "CANONICAL_ABSENCE");
  const assetAbsent = await repository.discoverQualificationCandidatesForArtwork(
    artworkCandidateQuery({ exactAsset: ref("NRDC-MOD-0016", assetId, "asset-v2") }),
    "2026-11-30T10:00:00.000Z",
  );
  assert.equal(assetAbsent.disposition, "CANONICAL_ABSENCE");
  await assert.rejects(
    repository.discoverQualificationCandidatesForProduct(
      productCandidateQuery({ variant: identity(variantId, "definition-v1", tenantB) }),
      "2026-11-30T10:00:00.000Z",
    ),
    /tenant/,
  );
});

test("authoritative negative qualification remains distinct from canonical absence", async () => {
  const deniedDecisionId = `${prefix}-qualification-deny`;
  await repository.recordQualification(decision({
    decisionId: deniedDecisionId,
    operationId: `${prefix}-qualification-deny-operation`,
    version: "decision-deny-v1",
    state: "INCOMPATIBLE",
    decidedAt: "2026-11-29T11:01:00.000Z",
  }), {
    artworkMasterVersion: 1,
    productVersion: productRow.version,
    variantVersion: variantRow.version,
    surfaceVersion: surfaceRow.version,
    nationalEditionVersion: editionRow.version,
  }, "qualification-deny-fingerprint", 0);
  const denied = await repository.discoverQualificationByExactKey(key(), "2026-11-30T10:00:00.000Z");
  assert.equal(denied.disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(denied.reason, "NON_COMPATIBLE_DECISION");
  assert.equal(denied.value.decision.decisionId, deniedDecisionId);
});

test("candidate enumeration selects current decisions and preserves every negative evidence class", async () => {
  const negativeEvidence = [
    ["stale", "STALE", { state: "STALE" }, "stale-authority"],
    ["withdrawn", "WITHDRAWN", { state: "WITHDRAWN" }, "withdrawn-authority"],
    ["conflicting", "INCOMPATIBLE", { state: "CONFLICTING" }, undefined],
    ["synthetic", "INCOMPATIBLE", { source: "SYNTHETIC_TEST" }, undefined],
  ];
  for (const [name, state, evidenceOverride, invalidationReason] of negativeEvidence) {
    const qualificationVersion = `qualification-${name}`;
    await repository.recordQualification(decision({
      decisionId: `${prefix}-qualification-${name}`,
      operationId: `${prefix}-qualification-${name}-operation`,
      version: `decision-${name}-v1`,
      key: key({ qualificationVersion }),
      state,
      evidence: [evidence(evidenceOverride)],
      decidedAt: `2026-11-29T1${negativeEvidence.findIndex(([candidate]) => candidate === name) + 2}:01:00.000Z`,
    }), {
      artworkMasterVersion: 1,
      productVersion: productRow.version,
      variantVersion: variantRow.version,
      surfaceVersion: surfaceRow.version,
      nationalEditionVersion: editionRow.version,
    }, `qualification-${name}-fingerprint`, 0, invalidationReason);
  }

  const artworkCandidates = await repository.discoverQualificationCandidatesForArtwork(
    artworkCandidateQuery(),
    "2026-11-30T10:00:00.000Z",
  );
  assert.equal(artworkCandidates.disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(artworkCandidates.reason, "NO_CURRENT_COMPATIBLE_CANDIDATE");
  assert.equal(artworkCandidates.candidates.length, 5);
  assert.equal(artworkCandidates.candidates.every(({ reason }) => reason === "NON_COMPATIBLE_DECISION"), true);
  assert.deepEqual([...new Set(artworkCandidates.candidates.flatMap(({ qualification }) =>
    qualification.decision.evidence.map(({ state }) => state)))].sort(), ["CONFLICTING", "CURRENT", "STALE", "WITHDRAWN"].sort());
  assert.equal(artworkCandidates.candidates.some(({ qualification }) =>
    qualification.decision.evidence.some(({ source }) => source === "SYNTHETIC_TEST")), true);
  assert.equal(artworkCandidates.candidates.some(({ qualification }) =>
    qualification.decision.decisionId === decisionId), false, "superseded allowance must not survive current-key selection");

  const productCandidates = await repository.discoverQualificationCandidatesForProduct(
    productCandidateQuery(),
    "2026-11-30T10:00:00.000Z",
  );
  assert.equal(productCandidates.disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(productCandidates.candidates.length, 5);
  assert.equal(productCandidates.candidates.every(({ disposition }) => disposition === "AUTHORITATIVE_DENIAL"), true);
});

test("newer lifecycle authority denies both withdrawn current and stale historical definitions", async () => {
  const withdrawn = await repository.writeProduct(product("definition-v2", "WITHDRAWN"), operation("product-v2-withdrawn", 1));
  assert.equal(withdrawn.version, 2);
  const discovery = await repository.discoverCurrentProducts(tenantA);
  assert.equal(discovery.products[0].disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(discovery.products[0].reason, "NON_ACTIVE_LIFECYCLE");

  const current = await repository.resolveProductRelationships({ product: identity(productId, "definition-v2") });
  assert.equal(current.disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(current.reason, "NON_ACTIVE_LIFECYCLE");
  const historical = await repository.resolveProductRelationships({ product: identity(productId, "definition-v1") });
  assert.equal(historical.disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(historical.reason, "STALE_PRODUCT_DEFINITION");
});

test("read contracts expose no commercial authority and existing CAS writes remain protected", async () => {
  const current = await repository.resolveProductRelationships({ product: identity(productId, "definition-v2") });
  const serialized = JSON.stringify(current);
  for (const authority of ["price", "inventory", "checkout", "productionApproved", "available"]) assert.equal(serialized.includes(`\"${authority}\"`), false);
  await assert.rejects(repository.writeProduct(product("definition-v3"), operation("stale-write", 0)), ProductAuthorityConflict);
});

test("verified guarded endpoint reports infrastructure failure separately", async () => {
  const missing = new URL(process.env.DATABASE_URL);
  missing.pathname = "/nrdc_product_truth_intentionally_missing";
  const unavailablePrisma = new PrismaClient({ datasourceUrl: missing.toString() });
  try {
    const unavailableRepository = new PrismaProductTruthRepository(unavailablePrisma);
    const unavailable = await unavailableRepository.discoverCurrentProducts(tenantA);
    assert.deepEqual(unavailable, {
      disposition: "INFRASTRUCTURE_UNAVAILABLE",
      products: [],
      reason: "PERSISTENCE_UNAVAILABLE",
      authorityProvenance: [],
    });
    assert.deepEqual(
      await unavailableRepository.discoverQualificationCandidatesForArtwork(
        artworkCandidateQuery(),
        "2026-11-30T10:00:00.000Z",
      ),
      {
        disposition: "INFRASTRUCTURE_UNAVAILABLE",
        candidates: [],
        reason: "PERSISTENCE_UNAVAILABLE",
        authorityProvenance: [],
      },
    );
    assert.deepEqual(
      await unavailableRepository.discoverQualificationCandidatesForProduct(
        productCandidateQuery(),
        "2026-11-30T10:00:00.000Z",
      ),
      {
        disposition: "INFRASTRUCTURE_UNAVAILABLE",
        candidates: [],
        reason: "PERSISTENCE_UNAVAILABLE",
        authorityProvenance: [],
      },
    );
  } finally {
    await unavailablePrisma.$disconnect();
  }
});

test("artwork authority reference discovery resolves one exact tuple from identical durable references", async () => {
  const duplicateDecisionId = `${prefix}-artwork-reference-duplicate`;
  await repository.recordQualification(decision({
    decisionId: duplicateDecisionId,
    operationId: `${prefix}-artwork-reference-duplicate-operation`,
    version: "artwork-reference-duplicate-v1",
    key: key({ qualificationVersion: "artwork-reference-duplicate" }),
    state: "INCOMPATIBLE",
    decidedAt: "2026-11-29T18:01:00.000Z",
  }), {
    artworkMasterVersion: 1,
    productVersion: productRow.version,
    variantVersion: variantRow.version,
    surfaceVersion: surfaceRow.version,
    nationalEditionVersion: editionRow.version,
  }, "artwork-reference-duplicate-fingerprint", 0);

  const found = await repository.discoverArtworkAuthorityReferences(partialArtworkLineageQuery());
  assert.equal(found.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(found.reason, "AUTHORITATIVE_ARTWORK_REFERENCE_CONFIRMED");
  assert.equal(found.references.length, 1, "identical durable tuples must be consolidated");
  assert.deepEqual(found.references[0].artworkMaster, ref("NRDC-MOD-0016", masterId, "master-v1"));
  assert.equal(found.references[0].artworkMasterPersistenceVersion, 1);
  assert.deepEqual(found.references[0].exactAsset, ref("NRDC-MOD-0016", assetId, "asset-v1"));
  assert.equal(found.references[0].authorityProvenance.some(({ authority, id }) =>
    authority === "NRDC-MOD-0046" && id === duplicateDecisionId), true);
  for (const commercialAuthority of ["price", "inventory", "checkout", "productionApproved", "available"]) {
    assert.equal(JSON.stringify(found).includes(`\"${commercialAuthority}\"`), false);
  }
});

test("artwork authority reference discovery requires the exact artwork master identity", async () => {
  assert.deepEqual(
    await repository.discoverArtworkAuthorityReferences(partialArtworkLineageQuery({ artworkMasterId: `${masterId}-other` })),
    {
      disposition: "CANONICAL_ABSENCE",
      references: [],
      reason: "ARTWORK_AUTHORITY_REFERENCE_NOT_FOUND",
      authorityProvenance: [],
    },
  );
});

test("artwork authority reference discovery requires exact reference and persistence versions", async () => {
  for (const query of [
    partialArtworkLineageQuery({ artworkMasterReferenceVersion: "master-v2" }),
    partialArtworkLineageQuery({ artworkMasterPersistenceVersion: 2 }),
  ]) {
    assert.equal((await repository.discoverArtworkAuthorityReferences(query)).disposition, "CANONICAL_ABSENCE");
  }
});

test("artwork authority reference discovery requires the exact asset identity", async () => {
  assert.equal((await repository.discoverArtworkAuthorityReferences(
    partialArtworkLineageQuery({ exactAssetId: `${assetId}-other` }),
  )).disposition, "CANONICAL_ABSENCE");
});

test("artwork authority reference discovery preserves tenant isolation", async () => {
  assert.equal((await repository.discoverArtworkAuthorityReferences(
    partialArtworkLineageQuery({ tenantId: tenantB }),
  )).disposition, "CANONICAL_ABSENCE");
});

test("artwork authority reference discovery fails closed for conflicting authoritative tuples", async () => {
  const conflictDecisionId = `${prefix}-artwork-reference-conflict`;
  await repository.recordQualification(decision({
    decisionId: conflictDecisionId,
    operationId: `${prefix}-artwork-reference-conflict-operation`,
    version: "artwork-reference-conflict-v1",
    key: key({
      exactAsset: ref("NRDC-MOD-0016", assetId, "asset-v2"),
      qualificationVersion: "artwork-reference-conflict",
    }),
    state: "INCOMPATIBLE",
    dependencyProvenance: [
      ref("NRDC-MOD-0016", assetId, "asset-v2"),
      ref("NRDC-MOD-0045", productId, "definition-v1"),
    ],
    decidedAt: "2026-11-29T19:01:00.000Z",
  }), {
    artworkMasterVersion: 1,
    productVersion: productRow.version,
    variantVersion: variantRow.version,
    surfaceVersion: surfaceRow.version,
    nationalEditionVersion: editionRow.version,
  }, "artwork-reference-conflict-fingerprint", 0);

  const found = await repository.discoverArtworkAuthorityReferences(partialArtworkLineageQuery());
  assert.equal(found.disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(found.reason, "CONFLICTING_ARTWORK_AUTHORITY_REFERENCES");
  assert.equal(found.references.length, 2);
  assert.deepEqual(found.references.map(({ exactAsset }) => exactAsset.version), ["asset-v1", "asset-v2"]);
  assert.equal(found.authorityProvenance.some(({ authority, id }) =>
    authority === "NRDC-MOD-0046" && id === conflictDecisionId), true);
});

test("artwork authority reference discovery confirms canonical absence without synthesizing references", async () => {
  const absent = await repository.discoverArtworkAuthorityReferences(partialArtworkLineageQuery({
    artworkMasterId: `${prefix}-absent-master`,
    exactAssetId: `${prefix}-absent-asset`,
  }));
  assert.deepEqual(absent, {
    disposition: "CANONICAL_ABSENCE",
    references: [],
    reason: "ARTWORK_AUTHORITY_REFERENCE_NOT_FOUND",
    authorityProvenance: [],
  });
});

test("artwork authority reference discovery contains infrastructure unavailability", async () => {
  const missing = new URL(process.env.DATABASE_URL);
  missing.pathname = "/nrdc_product_truth_artwork_reference_intentionally_missing";
  const unavailablePrisma = new PrismaClient({ datasourceUrl: missing.toString() });
  try {
    const unavailableRepository = new PrismaProductTruthRepository(unavailablePrisma);
    assert.deepEqual(
      await unavailableRepository.discoverArtworkAuthorityReferences(partialArtworkLineageQuery()),
      {
        disposition: "INFRASTRUCTURE_UNAVAILABLE",
        references: [],
        reason: "PERSISTENCE_UNAVAILABLE",
        authorityProvenance: [],
      },
    );
  } finally {
    await unavailablePrisma.$disconnect();
  }
});
