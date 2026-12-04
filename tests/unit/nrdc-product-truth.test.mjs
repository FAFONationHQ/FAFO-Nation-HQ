import assert from "node:assert/strict";
import { test } from "vitest";

import {
  defineNationalEdition,
  definePrintableSurface,
  defineProduct,
  defineProductCollection,
  defineProductVariant,
  defineRegionalPriceReference,
  sameCanonicalIdentity,
} from "../../lib/foundation/product-truth.ts";

const identity = (id, tenantId = "tenant-a", version = "1") => ({ tenantId, id, version });
const evidence = (id) => ({ authority: "synthetic.mapping", id, version: "1" });
const product = () => defineProduct({
  identity: identity("product-1"),
  lifecycle: "ACTIVE",
  variantIds: ["variant-1"],
  nationalEditionIds: ["edition-us"],
  collectionIds: ["collection-1"],
  providerMappings: [{ provider: "printify", providerProductId: "provider-product-77", evidence: evidence("mapping-1") }],
});

test("MOD-0045 preserves explicit product, variant, surface, edition, and collection identities", () => {
  const canonicalProduct = product();
  const variant = defineProductVariant({ identity: identity("variant-1"), productId: "product-1", surfaceIds: ["surface-front"], providerMappings: [] }, canonicalProduct);
  const surface = definePrintableSurface({ identity: identity("surface-front"), productId: "product-1", variantId: "variant-1" }, canonicalProduct, variant);
  const edition = defineNationalEdition({ identity: identity("edition-us"), productId: "product-1", editionCode: "US" }, canonicalProduct);
  const collection = defineProductCollection({ identity: identity("collection-1"), productIds: ["product-1"], variantIds: ["variant-1"] });
  assert.equal(variant.productId, canonicalProduct.identity.id);
  assert.equal(surface.variantId, variant.identity.id);
  assert.equal(edition.editionCode, "US");
  assert.deepEqual(collection.productIds, ["product-1"]);
  assert.equal(sameCanonicalIdentity(canonicalProduct.identity, identity("product-1")), true);
  assert.equal(sameCanonicalIdentity(canonicalProduct.identity, identity("product-1", "tenant-b")), false);
});

test("MOD-0045 enforces tenant-qualified relationship boundaries", () => {
  const canonicalProduct = product();
  assert.throws(() => defineProductVariant({ identity: identity("variant-1", "tenant-b"), productId: "product-1", surfaceIds: [], providerMappings: [] }, canonicalProduct), /tenant/);
  assert.throws(() => defineNationalEdition({ identity: identity("edition-ca"), productId: "product-1", editionCode: "CA" }, canonicalProduct), /explicitly belong/);
});

test("MOD-0045 provider identifiers remain evidence mappings and never canonical identity", () => {
  const canonicalProduct = product();
  assert.equal(canonicalProduct.identity.id, "product-1");
  assert.equal(canonicalProduct.providerMappings[0].providerProductId, "provider-product-77");
  assert.notEqual(canonicalProduct.identity.id, canonicalProduct.providerMappings[0].providerProductId);
  assert.equal("price" in canonicalProduct, false);
  assert.equal("compatible" in canonicalProduct, false);
  assert.equal("published" in canonicalProduct, false);
  assert.equal("available" in canonicalProduct, false);
  assert.equal("inventory" in canonicalProduct, false);
  assert.equal("productionApproved" in canonicalProduct, false);
});

test("MOD-0045 national edition and regional currency remain independent axes", () => {
  const canonicalProduct = product();
  const edition = defineNationalEdition({ identity: identity("edition-us"), productId: "product-1", editionCode: "US" }, canonicalProduct);
  const usd = defineRegionalPriceReference({ region: "NA", currency: "USD", priceVersion: evidence("price-usd-v1"), marginPolicy: evidence("margin-v1") });
  const cad = defineRegionalPriceReference({ region: "CA", currency: "CAD", priceVersion: evidence("price-cad-v1"), marginPolicy: evidence("margin-v1"), authorizedException: evidence("exception-1") });
  assert.equal(edition.editionCode, "US");
  assert.deepEqual([usd.currency, cad.currency], ["USD", "CAD"]);
  assert.equal("currency" in edition, false);
  assert.equal("nationalEdition" in usd, false);
});

test("MOD-0045 fixtures remain explicitly synthetic and confer no commercial truth", () => {
  const synthetic = product();
  assert.equal(synthetic.providerMappings[0].evidence.authority, "synthetic.mapping");
  for (const forbidden of ["priceAuthority", "publicationAuthority", "availabilityAuthority", "productionAuthority"]) {
    assert.equal(forbidden in synthetic, false);
  }
});
