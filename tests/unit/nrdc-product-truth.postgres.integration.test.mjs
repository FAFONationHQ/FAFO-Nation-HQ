import assert from "node:assert/strict";
import { afterAll, beforeAll, test } from "vitest";
import { PrismaClient } from "@prisma/client";

import {
  PrismaProductTruthRepository,
  ProductAuthorityChangedMaterialConflict,
  ProductAuthorityConflict,
  ProductAuthorityTerminalWithdrawal,
} from "../../lib/foundation/prisma-product-truth-repository.ts";

const prisma = new PrismaClient();
const repository = new PrismaProductTruthRepository(prisma);
const prefix = `pkg1b-${process.pid}-${Date.now()}`;
const tenantA = `${prefix}-tenant-a`;
const tenantB = `${prefix}-tenant-b`;
const productId = `${prefix}-product`;
const variantId = `${prefix}-variant`;
const surfaceId = `${prefix}-surface`;
const editionId = `${prefix}-edition-us`;
const collectionId = `${prefix}-collection`;
const designId = `${prefix}-design`;
const masterId = `${prefix}-master`;
const assetId = `${prefix}-asset`;
const qualificationId = `${prefix}-qualification`;
const createdAt = new Date("2026-11-28T12:00:00.000Z");

const identity = (id, version = "definition-v1", tenantId = tenantA) => ({ tenantId, id, version });
const mappingEvidence = (id) => ({ authority: "synthetic.provider-mapping", id, version: "1" });
const product = (version = "definition-v1", lifecycle = "ACTIVE") => ({
  identity: identity(productId, version),
  lifecycle,
  variantIds: [variantId],
  nationalEditionIds: [editionId],
  collectionIds: [collectionId],
  providerMappings: [{ provider: "printify", providerProductId: `${prefix}-provider-product`, evidence: mappingEvidence(`${prefix}-mapping`) }],
});
const variant = (version = "definition-v1", tenantId = tenantA) => ({
  identity: identity(variantId, version, tenantId),
  productId,
  surfaceIds: [surfaceId],
  providerMappings: [],
});
const surface = (version = "definition-v1", tenantId = tenantA) => ({ identity: identity(surfaceId, version, tenantId), productId, variantId });
const edition = (version = "definition-v1") => ({ identity: identity(editionId, version), productId, editionCode: "US" });
const collection = (version = "definition-v1") => ({ identity: identity(collectionId, version), productIds: [productId], variantIds: [variantId] });
const op = (name, expectedVersion = 0, fingerprint = `${name}-fingerprint`) => ({ operationId: `${prefix}-${name}`, requestFingerprint: fingerprint, expectedVersion });
const reference = (authority, id, version = "1") => ({ authority, id, version });
const qualificationEvidence = (overrides = {}) => ({
  evidence: reference("qualification-evidence", `${prefix}-evidence`, "1"),
  state: "CURRENT",
  observedAt: "2026-11-28T12:00:00.000Z",
  freshUntil: "2027-12-31T12:00:00.000Z",
  source: "AUTHORITATIVE",
  alphaPreflight: reference("alpha-preflight", `${prefix}-alpha`, "1"),
  providerCapability: reference("provider-capability", "dtg-cotton", "4"),
  governedLifecycle: reference("evidence-lifecycle", `${prefix}-evidence-lifecycle`, "1"),
  ...overrides,
});
const decision = ({
  id = qualificationId,
  operation = "qualification-1",
  decisionVersion = "decision-v1",
  state = "COMPATIBLE",
  evidence = [qualificationEvidence()],
  decidedAt = "2026-11-28T12:05:00.000Z",
} = {}) => ({
  decisionId: id,
  operationId: `${prefix}-${operation}`,
  version: decisionVersion,
  key: {
    tenantId: tenantA,
    artworkMaster: reference("NRDC-MOD-0016", masterId, "master-v1"),
    exactAsset: reference("NRDC-MOD-0016", assetId, "asset-v1"),
    product: reference("NRDC-MOD-0045", productId, "definition-v1"),
    variant: reference("NRDC-MOD-0045", variantId, "definition-v1"),
    surface: reference("NRDC-MOD-0045", surfaceId, "definition-v1"),
    nationalEdition: reference("NRDC-MOD-0045", editionId, "definition-v1"),
    manufacturingCapability: reference("provider-capability", "dtg-cotton", "4"),
    policy: reference("qualification-policy", "print-v1", "6"),
    qualificationVersion: "qualification-v9",
  },
  state,
  evidence,
  dependencyProvenance: [reference("NRDC-MOD-0016", assetId, "asset-v1"), reference("NRDC-MOD-0045", productId, "definition-v1")],
  decidedAt,
});
const bindings = { artworkMasterVersion: 1, productVersion: 1, variantVersion: 1, surfaceVersion: 1, nationalEditionVersion: 1 };
let zeroBootstrap = false;
let productRow;
let variantRow;
let surfaceRow;
let editionRow;
let collectionRow;

beforeAll(async () => {
  const [identityRow] = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user, inet_server_addr() = inet '127.0.0.1' AS loopback");
  assert.equal(identityRow.database, process.env.PRODUCT_TRUTH_TEST_DATABASE);
  assert.equal(identityRow.user, process.env.PRODUCT_TRUTH_TEST_DATABASE_USER);
  assert.equal(identityRow.loopback, true);
  const counts = await Promise.all([
    prisma.productDefinition.count(),
    prisma.productVariant.count(),
    prisma.productSurface.count(),
    prisma.productNationalEdition.count(),
    prisma.productCollection.count(),
    prisma.productCollectionMembership.count(),
    prisma.productArtworkQualification.count(),
  ]);
  zeroBootstrap = counts.every((count) => count === 0);

  for (const id of [tenantA, tenantB]) await prisma.tenant.create({ data: { id, status: "ACTIVE", provisioningReference: `test://package-1b/${id}` } });
  await prisma.galleryDesign.create({ data: { tenantId: tenantA, id: designId, createdAt } });
  await prisma.galleryProductionMaster.create({ data: { tenantId: tenantA, id: masterId, designId, currentVersion: 1, createdAt } });
  await prisma.galleryMasterVersion.create({ data: { tenantId: tenantA, masterId, version: 1, versionRef: "master-v1", lifecycle: "ACTIVE", provenance: { source: "SYNTHETIC_TEST" }, createdAt } });
  await prisma.galleryAsset.create({ data: { tenantId: tenantA, id: assetId, masterId, masterVersion: 1, role: "PRODUCTION", checksum: `${prefix}-checksum`, mimeType: "image/png", byteSize: 1024n, storageReference: `test://${assetId}`, provenance: { source: "SYNTHETIC_TEST" }, createdAt } });

  productRow = await repository.writeProduct(product(), op("product-create"));
  variantRow = await repository.writeVariant(variant(), product(), productRow.version, op("variant-create"));
  surfaceRow = await repository.writeSurface(surface(), product(), variant(), productRow.version, variantRow.version, op("surface-create"));
  editionRow = await repository.writeNationalEdition(edition(), product(), productRow.version, op("edition-create"));
  collectionRow = await repository.writeCollection(collection(), op("collection-create"));
});

afterAll(async () => {
  await prisma.$disconnect();
});

test("Package 1B migration creates zero automatic product, qualification, publication, or commercial authority", async () => {
  assert.equal(zeroBootstrap, true);
  const columns = await prisma.$queryRawUnsafe("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ProductDefinition'");
  const names = new Set(columns.map(({ column_name }) => column_name));
  for (const forbidden of ["price", "currency", "inventory", "published", "available", "productionApproved", "providerSku", "storefrontSlug"]) assert.equal(names.has(forbidden), false);
});

test("MOD-0045 persists exact tenant-qualified product hierarchy, editions, collections, and provider evidence", async () => {
  assert.deepEqual([productRow.version, variantRow.version, surfaceRow.version, editionRow.version, collectionRow.version], [1, 1, 1, 1, 1]);
  assert.equal(productRow.tenantId, tenantA);
  assert.equal(productRow.id, productId);
  assert.equal(productRow.providerMappings[0].providerProductId, `${prefix}-provider-product`);
  assert.notEqual(productRow.id, productRow.providerMappings[0].providerProductId);
  assert.equal(editionRow.editionCode, "US");
  const productMembership = await repository.addCollectionMembership({ membershipId: `${prefix}-membership-product`, collection: collection(), collectionVersion: 1, product: product(), productVersion: 1, operationId: `${prefix}-membership-product-op`, requestFingerprint: "membership-product-fingerprint" });
  const variantMembership = await repository.addCollectionMembership({ membershipId: `${prefix}-membership-variant`, collection: collection(), collectionVersion: 1, product: product(), productVersion: 1, variant: variant(), variantVersion: 1, operationId: `${prefix}-membership-variant-op`, requestFingerprint: "membership-variant-fingerprint" });
  assert.deepEqual([productMembership.memberKind, variantMembership.memberKind], ["PRODUCT", "VARIANT"]);
  assert.equal("currency" in editionRow, false);
});

test("MOD-0045 exact replay converges, changed material conflicts, and CAS prevents lost updates", async () => {
  const replayed = await repository.writeProduct(product(), op("product-create"));
  assert.deepEqual(replayed, productRow);
  await assert.rejects(repository.writeProduct(product(), op("product-create", 0, "changed-material")), ProductAuthorityChangedMaterialConflict);
  const version2 = await repository.writeProduct(product("definition-v2"), op("product-update", 1));
  assert.equal(version2.version, 2);
  assert.equal(version2.supersedesVersion, 1);
  await assert.rejects(repository.writeProduct(product("definition-v3"), op("product-stale-update", 1)), ProductAuthorityConflict);

  const concurrentId = `${prefix}-concurrent-product`;
  const concurrent = { ...product(), identity: identity(concurrentId), variantIds: [], nationalEditionIds: [], collectionIds: [], providerMappings: [] };
  const attempts = await Promise.allSettled([
    repository.writeProduct(concurrent, op("concurrent-a")),
    repository.writeProduct(concurrent, op("concurrent-b")),
  ]);
  assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(await prisma.productDefinition.count({ where: { tenantId: tenantA, id: concurrentId } }), 1);
});

test("tenant-qualified foreign keys and immutable history resist cross-tenant or direct-SQL substitution", async () => {
  await assert.rejects(repository.writeVariant(variant("definition-v1", tenantB), product(), 1, op("cross-tenant-variant")), /cross tenant/i);
  await assert.rejects(prisma.$executeRawUnsafe(`
    INSERT INTO "ProductVariant" ("tenantId", "id", "version", "definitionVersion", "productId", "productVersion", "operationId", "requestFingerprint", "supersedesVersion", "declaredSurfaceIds", "providerMappings")
    VALUES ($1, $2, 1, 'definition-v1', $3, 1, $4, 'cross-tenant-fingerprint', NULL, '[]'::jsonb, '[]'::jsonb)
  `, tenantB, `${prefix}-cross-tenant-direct`, productId, `${prefix}-cross-tenant-direct-op`));
  await assert.rejects(prisma.$executeRawUnsafe(`UPDATE "ProductDefinition" SET "lifecycle" = 'RETIRED' WHERE "tenantId" = $1 AND "id" = $2 AND "version" = 1`, tenantA, productId), /immutable/i);
  await assert.rejects(prisma.productDefinition.delete({ where: { tenantId_id_version: { tenantId: tenantA, id: productId, version: 1 } } }));
});

test("collection membership shape, exact relationships, and restrictive references are database-enforced", async () => {
  await assert.rejects(repository.addCollectionMembership({ membershipId: `${prefix}-membership-product-duplicate`, collection: collection(), collectionVersion: 1, product: product(), productVersion: 1, operationId: `${prefix}-membership-product-duplicate-op`, requestFingerprint: "duplicate-member" }), ProductAuthorityConflict);
  await assert.rejects(prisma.$executeRawUnsafe(`
    INSERT INTO "ProductCollectionMembership" ("tenantId", "id", "collectionId", "collectionVersion", "memberKind", "productId", "productVersion", "variantId", "variantVersion", "operationId", "requestFingerprint")
    VALUES ($1, $2, $3, 1, 'PRODUCT', $4, 1, $5, 1, $6, 'invalid-shape')
  `, tenantA, `${prefix}-invalid-membership`, collectionId, productId, variantId, `${prefix}-invalid-membership-op`));
  await assert.rejects(prisma.productCollection.delete({ where: { tenantId_id_version: { tenantId: tenantA, id: collectionId, version: 1 } } }));
});

test("MOD-0046 preserves exact immutable evidence history, replay, freshness, scoped reassessment, and terminal withdrawal", async () => {
  const firstDecision = decision();
  const first = await repository.recordQualification(firstDecision, bindings, "qualification-fingerprint-1", 0);
  assert.equal(first.version, 1);
  assert.equal(first.productDefinitionVersion, "definition-v1");
  assert.deepEqual(await repository.recordQualification(firstDecision, bindings, "qualification-fingerprint-1", 0), first);
  await assert.rejects(repository.recordQualification(firstDecision, bindings, "changed-material", 0), ProductAuthorityChangedMaterialConflict);
  assert.deepEqual((await repository.currentQualification(tenantA, qualificationId, "2026-12-01T00:00:00.000Z")).authority, { compatible: true, reason: "CURRENT_COMPATIBLE" });
  assert.deepEqual((await repository.currentQualification(tenantA, qualificationId, "2028-01-01T00:00:00.000Z")).authority, { compatible: false, reason: "STALE_EVIDENCE" });

  const independentId = `${prefix}-qualification-independent`;
  await repository.recordQualification(decision({ id: independentId, operation: "qualification-independent" }), bindings, "qualification-independent-fingerprint", 0);
  await repository.recordQualification(decision({ operation: "qualification-stale", decisionVersion: "decision-v2", state: "STALE" }), bindings, "qualification-fingerprint-2", 1, "provider capability changed");
  assert.deepEqual((await repository.currentQualification(tenantA, qualificationId, "2026-12-01T00:00:00.000Z")).authority, { compatible: false, reason: "NON_COMPATIBLE_DECISION" });
  assert.deepEqual((await repository.currentQualification(tenantA, independentId, "2026-12-01T00:00:00.000Z")).authority, { compatible: true, reason: "CURRENT_COMPATIBLE" });

  await repository.recordQualification(decision({ operation: "qualification-withdrawn", decisionVersion: "decision-v3", state: "WITHDRAWN" }), bindings, "qualification-fingerprint-3", 2, "qualification withdrawn by authority");
  assert.equal(await prisma.productArtworkQualification.count({ where: { tenantId: tenantA, id: qualificationId } }), 3);
  await assert.rejects(repository.recordQualification(decision({ operation: "qualification-resurrection", decisionVersion: "decision-v4" }), bindings, "qualification-fingerprint-4", 3), ProductAuthorityTerminalWithdrawal);
});

test("direct SQL cannot promote synthetic evidence, rewrite history, or bypass exact Gallery and product relationships", async () => {
  await assert.rejects(prisma.$executeRawUnsafe(`
    INSERT INTO "ProductArtworkQualification" (
      "tenantId", "id", "version", "decisionVersion", "operationId", "requestFingerprint", "supersedesVersion", "state",
      "artworkMasterAuthority", "artworkMasterId", "artworkMasterVersion", "artworkMasterVersionRef", "exactAssetAuthority", "exactAssetId", "exactAssetVersion",
      "productId", "productVersion", "productDefinitionVersion", "variantId", "variantVersion", "variantDefinitionVersion", "surfaceId", "surfaceVersion", "surfaceDefinitionVersion",
      "nationalEditionId", "nationalEditionVersion", "nationalEditionDefinitionVersion", "manufacturingAuthority", "manufacturingCapabilityId", "manufacturingCapabilityVersion",
      "policyAuthority", "policyId", "policyVersion", "qualificationVersion", "evidence", "dependencyProvenance", "invalidationReason", "decidedAt"
    ) SELECT
      "tenantId", $1, 1, 'synthetic-decision', $2, 'synthetic-fingerprint', NULL, 'COMPATIBLE',
      "artworkMasterAuthority", "artworkMasterId", "artworkMasterVersion", "artworkMasterVersionRef", "exactAssetAuthority", "exactAssetId", "exactAssetVersion",
      "productId", "productVersion", "productDefinitionVersion", "variantId", "variantVersion", "variantDefinitionVersion", "surfaceId", "surfaceVersion", "surfaceDefinitionVersion",
      "nationalEditionId", "nationalEditionVersion", "nationalEditionDefinitionVersion", "manufacturingAuthority", "manufacturingCapabilityId", "manufacturingCapabilityVersion",
      "policyAuthority", "policyId", "policyVersion", "qualificationVersion",
      '[{"evidence":{"authority":"synthetic","id":"fake","version":"1"},"state":"CURRENT","observedAt":"2026-11-28T12:00:00.000Z","freshUntil":"2027-12-31T12:00:00.000Z","source":"SYNTHETIC_TEST"}]'::jsonb,
      "dependencyProvenance", NULL, "decidedAt"
    FROM "ProductArtworkQualification" WHERE "tenantId" = $3 AND "id" = $4 AND "version" = 1
  `, `${prefix}-synthetic-qualification`, `${prefix}-synthetic-qualification-op`, tenantA, qualificationId));
  await assert.rejects(prisma.$executeRawUnsafe(`UPDATE "ProductArtworkQualification" SET "state" = 'COMPATIBLE' WHERE "tenantId" = $1 AND "id" = $2 AND "version" = 2`, tenantA, qualificationId), /immutable/i);
  assert.equal(await prisma.productArtworkQualification.count({ where: { tenantId: tenantA, id: `${prefix}-synthetic-qualification` } }), 0);
});

test("qualification compatibility remains non-transitive to publication, availability, payment, or production", async () => {
  const columns = await prisma.$queryRawUnsafe("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ProductArtworkQualification'");
  const names = new Set(columns.map(({ column_name }) => column_name));
  for (const forbidden of ["publicationState", "available", "paymentAdmitted", "productionApproved", "currency", "priceMinor"]) assert.equal(names.has(forbidden), false);
  assert.equal(await prisma.galleryPublicationAuthority.count({ where: { tenantId: tenantA } }), 0);
  assert.equal(await prisma.commercePayment.count({ where: { tenantId: tenantA } }), 0);
});
