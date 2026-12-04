import assert from "node:assert/strict";
import { test } from "vitest";

import { fafoStorefrontCatalog } from "../../lib/catalog/fafo-storefront-catalog.ts";
import {
  GovernedEditorProductBindingResolver,
  ProductTruthCatalogCandidateAuthorityAdapter,
  ProductTruthCatalogCustomerPresentationAuthorityAdapter,
  ProductTruthCatalogGalleryEligibilityAuthorityAdapter,
  ProductTruthCatalogGalleryPublicationAuthorityAdapter,
} from "../../lib/catalog/product-truth-gallery-authorities.ts";
import { ProductTruthCatalog } from "../../lib/catalog/product-truth-catalog.ts";
import {
  compatibilityAuthority,
  compatibilityConfersOnlyQualification,
  defineCompatibilityDecision,
} from "../../lib/foundation/product-compatibility.ts";
import {
  defineNationalEdition,
  definePrintableSurface,
  defineProduct,
  defineProductVariant,
  sameCanonicalIdentity,
} from "../../lib/foundation/product-truth.ts";
import { projectCustomerPresentation } from "../../lib/gallery/customer-presentation-projection.ts";

const ref = (authority, id, version = "1") => Object.freeze({ authority, id, version });
const identity = (id, version = "definition-v1", tenantId = "tenant-a") => Object.freeze({ tenantId, id, version });
const evaluatedAt = "2026-11-29T10:00:00.000Z";

const context = Object.freeze({
  tenantId: "tenant-a",
  authorization: Object.freeze({ subjectId: "catalog-reader-a", permissions: Object.freeze(["custom-shop.operate"]) }),
  evaluatedAt,
});

const artworkIdentity = Object.freeze({
  designId: "design-a",
  nationalEditionId: "edition-us",
  productionMasterId: "master-a",
  productionMasterVersion: "master-a-v3",
  assetId: "asset-a",
});

const artworkLineage = Object.freeze({
  tenantId: "tenant-a",
  identity: artworkIdentity,
  masterVersion: 3,
});

const product = () => defineProduct({
  identity: identity("product-a"),
  lifecycle: "ACTIVE",
  variantIds: ["variant-a"],
  nationalEditionIds: ["edition-us"],
  collectionIds: ["collection-a"],
  providerMappings: [],
});

const productHierarchy = () => {
  const canonicalProduct = product();
  const variant = defineProductVariant({
    identity: identity("variant-a"),
    productId: canonicalProduct.identity.id,
    surfaceIds: ["surface-front"],
    providerMappings: [],
  }, canonicalProduct);
  const surface = definePrintableSurface({
    identity: identity("surface-front"),
    productId: canonicalProduct.identity.id,
    variantId: variant.identity.id,
  }, canonicalProduct, variant);
  const nationalEdition = defineNationalEdition({
    identity: identity("edition-us"),
    productId: canonicalProduct.identity.id,
    editionCode: "US",
  }, canonicalProduct);
  return Object.freeze({ product: canonicalProduct, variant, surface, nationalEdition });
};

const compatibilityKey = (overrides = {}) => Object.freeze({
  tenantId: "tenant-a",
  artworkMaster: ref("NRDC-MOD-0016", "master-a", "master-a-v3"),
  exactAsset: ref("NRDC-MOD-0016", "asset-a", "asset-v5"),
  product: ref("NRDC-MOD-0045", "product-a", "definition-v1"),
  variant: ref("NRDC-MOD-0045", "variant-a", "definition-v1"),
  surface: ref("NRDC-MOD-0045", "surface-front", "definition-v1"),
  nationalEdition: ref("NRDC-MOD-0045", "edition-us", "definition-v1"),
  manufacturingCapability: ref("provider-capability", "dtg-cotton", "4"),
  policy: ref("qualification-policy", "print-v1", "6"),
  qualificationVersion: "qualification-v9",
  ...overrides,
});

const qualificationEvidence = (overrides = {}) => Object.freeze({
  evidence: ref("qualification-evidence", "evidence-a", "2"),
  state: "CURRENT",
  observedAt: "2026-11-28T10:00:00.000Z",
  freshUntil: "2026-12-28T10:00:00.000Z",
  source: "AUTHORITATIVE",
  alphaPreflight: ref("alpha-preflight", "alpha-a", "1"),
  providerCapability: ref("provider-capability", "dtg-cotton", "4"),
  governedLifecycle: ref("evidence-lifecycle", "lifecycle-a", "1"),
  ...overrides,
});

const compatibilityDecision = (overrides = {}) => defineCompatibilityDecision({
  decisionId: "decision-a",
  operationId: "operation-a",
  version: "decision-v1",
  key: compatibilityKey(),
  state: "COMPATIBLE",
  evidence: [qualificationEvidence()],
  dependencyProvenance: [
    ref("NRDC-MOD-0016", "asset-a", "asset-v5"),
    ref("NRDC-MOD-0045", "product-a", "definition-v1"),
  ],
  decidedAt: "2026-11-28T10:01:00.000Z",
  ...overrides,
});

const artworkFirstQuery = Object.freeze({ lineage: artworkLineage });
const productFirstQuery = Object.freeze({
  product: identity("product-a"),
  variant: identity("variant-a"),
  surface: identity("surface-front"),
  nationalEdition: identity("edition-us"),
});

const nonCommercialBoundary = Object.freeze({
  commercialAvailabilityAuthorized: false,
  pricingApproved: false,
  inventoryAuthorized: false,
  checkoutAuthorized: false,
  productionAuthorized: false,
});

const dispositionFixtures = Object.freeze([
  Object.freeze({ disposition: "AUTHORITATIVE_ALLOW", matches: Object.freeze([Object.freeze({
    product: product(),
    artwork: artworkLineage,
    compatibility: Object.freeze({ compatible: true, reason: "CURRENT_COMPATIBLE" }),
    authorityProvenance: Object.freeze([ref("NRDC-MOD-0045", "product-a", "definition-v1")]),
  })]), authorityBoundary: nonCommercialBoundary }),
  ...["AUTHORITATIVE_DENIAL", "CANONICAL_ABSENCE", "INFRASTRUCTURE_UNAVAILABLE"].map((disposition) => Object.freeze({
    disposition,
    matches: Object.freeze([]),
    reason: `synthetic-fixture:${disposition.toLowerCase()}`,
    authorityProvenance: Object.freeze([]),
    authorityBoundary: nonCommercialBoundary,
  })),
]);

const presentationInput = () => ({
  tenantId: "tenant-a",
  identity: artworkIdentity,
  lineage: artworkLineage,
  rights: {
    contractVersion: "NRDC-RIGHTS-1",
    tenantId: "tenant-a",
    identity: artworkIdentity,
    purpose: "CUSTOMER_PRESENTATION",
    usageDecision: "ALLOW",
    restrictionCodes: [],
    requiredConsentPurposes: ["CUSTOM_SHOP_GALLERY"],
    consent: [{ purpose: "CUSTOM_SHOP_GALLERY", status: "GRANTED", decidedAt: "2026-11-28T10:00:00.000Z", policyVersion: "policy-v1" }],
    provenance: { evidenceReference: "rights-evidence", authorityReference: "human-rights-authority", recordedAt: "2026-11-28T10:00:00.000Z" },
    decisionReasons: [],
    decisionAuthorityReference: "human-rights-authority",
    decisionVersion: 1,
  },
  qualificationRequired: false,
  eligibility: { tenantId: "tenant-a", purpose: "CUSTOMER_PRESENTATION", identity: artworkIdentity, status: "ELIGIBLE", eligible: true },
  publication: { tenantId: "tenant-a", masterId: "master-a", masterVersion: 3, assetId: "asset-a", state: "PUBLISHED" },
  presentation: {
    tenantId: "tenant-a",
    presentationId: "presentation-a",
    mediaId: "media-a",
    masterId: "master-a",
    masterVersion: 3,
    assetId: "asset-a",
    state: "READY",
    version: 1,
    title: "Customer-safe synthetic fixture",
    accessibilityKind: "INFORMATIVE",
    altText: "A synthetic product artwork fixture.",
    role: "PRIMARY",
    displayOrder: 1,
    locale: "en-CA",
    createdAt: "2026-11-28T10:00:00.000Z",
    updatedAt: "2026-11-28T10:00:00.000Z",
  },
});

const deferredBehavioralAcceptanceScenarios = Object.freeze([
  "production Gallery eligibility reader supplies durable authority evidence",
  "production Gallery publication reader supplies durable authority evidence",
  "production customer-presentation reader supplies exact durable lineage",
  "newer authoritative allowance supersedes an older static fallback entry",
  "authoritative denial suppresses static fallback",
  "negative stale withdrawn conflicting and insufficient authority suppress static fallback",
  "canonical absence permits only the separately approved static fallback path",
  "infrastructure unavailability fails closed and cannot be recast as canonical absence",
].map((scenario) => Object.freeze({ scenario, status: "DEFERRED_ADAPTER" })));

const authorityRef = (authority, id, version = "1") => ref(authority, id, version);
const productAuthorityProvenance = Object.freeze([authorityRef("NRDC-MOD-0045", "product-a", "definition-v1")]);
const relationshipAuthorityProvenance = Object.freeze([
  ...productAuthorityProvenance,
  authorityRef("NRDC-MOD-0045", "variant-a", "definition-v1"),
  authorityRef("NRDC-MOD-0045", "surface-front", "definition-v1"),
  authorityRef("NRDC-MOD-0045", "edition-us", "definition-v1"),
]);
const candidateReadAuthorityProvenance = Object.freeze([authorityRef("catalog-candidate-read", "candidate-read-a", "1")]);
const candidateAuthorityProvenance = Object.freeze([authorityRef("catalog-association", "association-a", "1")]);
const qualificationAuthorityProvenance = Object.freeze([authorityRef("NRDC-MOD-0046", "decision-a", "decision-v1")]);
const eligibilityAuthorityProvenance = Object.freeze([authorityRef("gallery-eligibility", "eligibility-a", "1")]);
const publicationAuthorityProvenance = Object.freeze([authorityRef("gallery-publication", "publication-a", "1")]);
const presentationAuthorityProvenance = Object.freeze([authorityRef("gallery-presentation", "presentation-a", "1")]);

const relationshipReadContract = () => {
  const hierarchy = productHierarchy();
  return Object.freeze({
    product: Object.freeze({
      definition: hierarchy.product,
      persistenceVersion: 1,
      recordedAt: "2026-11-28T10:00:00.000Z",
      authorityProvenance: productAuthorityProvenance,
    }),
    variant: Object.freeze({ definition: hierarchy.variant, persistenceVersion: 1, recordedAt: "2026-11-28T10:00:00.000Z" }),
    surface: Object.freeze({ definition: hierarchy.surface, persistenceVersion: 1, recordedAt: "2026-11-28T10:00:00.000Z" }),
    nationalEdition: Object.freeze({ definition: hierarchy.nationalEdition, persistenceVersion: 1, recordedAt: "2026-11-28T10:00:00.000Z" }),
  });
};

const candidate = (overrides = {}) => Object.freeze({
  product: productFirstQuery,
  artwork: artworkLineage,
  qualificationKey: compatibilityKey(),
  authorityProvenance: candidateAuthorityProvenance,
  ...overrides,
});

const allowCandidates = (value = candidate()) => Object.freeze({
  disposition: "AUTHORITATIVE_ALLOW",
  candidates: Object.freeze([value]),
  authorityProvenance: candidateReadAuthorityProvenance,
});

const authoritativePresentation = projectCustomerPresentation(presentationInput());
assert.equal(authoritativePresentation.ok, true);

function adapterFixture(overrides = {}) {
  const calls = [];
  const relationship = relationshipReadContract();
  const defaults = {
    discovery: Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      products: Object.freeze([Object.freeze({
        ...relationship.product,
        disposition: "AUTHORITATIVE_ALLOW",
      })]),
      authorityProvenance: productAuthorityProvenance,
    }),
    relationship: Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      value: relationship,
      authorityProvenance: relationshipAuthorityProvenance,
    }),
    qualification: Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      value: Object.freeze({
        decision: compatibilityDecision(),
        persistenceVersion: 1,
        recordedAt: "2026-11-28T10:01:00.000Z",
        authority: Object.freeze({ compatible: true, reason: "CURRENT_COMPATIBLE" }),
      }),
      reason: "CURRENT_COMPATIBLE",
      authorityProvenance: qualificationAuthorityProvenance,
    }),
    candidates: allowCandidates(),
    eligibility: Object.freeze({ disposition: "AUTHORITATIVE_ALLOW", authorityProvenance: eligibilityAuthorityProvenance }),
    publication: Object.freeze({ disposition: "AUTHORITATIVE_ALLOW", authorityProvenance: publicationAuthorityProvenance }),
    presentation: Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      presentation: authoritativePresentation.value,
      authorityProvenance: presentationAuthorityProvenance,
    }),
    ...overrides,
  };
  const adapter = new ProductTruthCatalog({
    productAuthority: {
      async discoverCurrentProducts(tenantId) {
        calls.push(["discoverCurrentProducts", tenantId]);
        return defaults.discovery;
      },
      async resolveProductRelationships(query) {
        calls.push(["resolveProductRelationships", query]);
        return defaults.relationship;
      },
      async discoverQualificationByExactKey(key, at) {
        calls.push(["discoverQualificationByExactKey", key, at]);
        return defaults.qualification;
      },
    },
    candidates: {
      async productsForArtwork(readContext, query, products) {
        calls.push(["productsForArtwork", readContext, query, products]);
        return defaults.candidates;
      },
      async artworkForProduct(readContext, query, exactRelationship) {
        calls.push(["artworkForProduct", readContext, query, exactRelationship]);
        return defaults.candidates;
      },
    },
    eligibility: {
      async readEligibility(readContext, value) {
        calls.push(["readEligibility", readContext, value]);
        return defaults.eligibility;
      },
    },
    publication: {
      async readPublication(readContext, value) {
        calls.push(["readPublication", readContext, value]);
        return defaults.publication;
      },
    },
    presentation: {
      async readPresentation(readContext, value) {
        calls.push(["readPresentation", readContext, value]);
        return defaults.presentation;
      },
    },
  });
  return Object.freeze({ adapter, calls });
}

const governedRelationship = (overrides = {}) => Object.freeze({
  product: Object.freeze({ identity: identity("product-a"), persistenceVersion: 3 }),
  variant: Object.freeze({ identity: identity("variant-a"), persistenceVersion: 5 }),
  surface: Object.freeze({ identity: identity("surface-front"), persistenceVersion: 7 }),
  nationalEdition: Object.freeze({ identity: identity("edition-us"), persistenceVersion: 2 }),
  ...overrides,
});

const governedBinding = Object.freeze({
  catalogProductId: "product-a",
  variantId: "variant-a",
  nationalEditionId: "edition-us",
  productionConfigurationId: "configuration-a",
  productionMethodId: "method-dtg-a",
  productionSurfaceId: "surface-front",
});

const governedMappingEvidence = (overrides = {}) => Object.freeze({
  evidence: ref("catalog-binding-evidence", "mapping-evidence-a", "2"),
  state: "CURRENT",
  source: "AUTHORITATIVE",
  observedAt: "2026-11-28T09:00:00.000Z",
  freshUntil: "2026-12-28T09:00:00.000Z",
  ...overrides,
});

const governedMapping = (overrides = {}) => Object.freeze({
  mappingId: "synthetic-mapping-a",
  tenantId: "tenant-a",
  mappingAuthority: ref("NRDC-MOD-0010", "product-editor-binding-a", "mapping-v1"),
  lifecycle: "ACTIVE",
  applicability: Object.freeze(["GALLERY_CUSTOMER_PRESENTATION"]),
  relationship: governedRelationship(),
  binding: governedBinding,
  evidence: Object.freeze([governedMappingEvidence()]),
  dependencyProvenance: Object.freeze([
    ref("NRDC-MOD-0045", "product-a", "definition-v1"),
    ref("NRDC-MOD-0045", "variant-a", "definition-v1"),
    ref("NRDC-MOD-0045", "surface-front", "definition-v1"),
    ref("NRDC-MOD-0045", "edition-us", "definition-v1"),
    ref("production-configuration-authority", "configuration-a", "3"),
    ref("production-method-authority", "method-dtg-a", "4"),
  ]),
  ...overrides,
});

const governedResolutionQuery = (overrides = {}) => Object.freeze({
  tenantId: "tenant-a",
  relationship: governedRelationship(),
  applicability: "GALLERY_CUSTOMER_PRESENTATION",
  evaluatedAt,
  ...overrides,
});

function governedResolverFixture(readResult = Object.freeze({
  status: "FOUND",
  mappings: Object.freeze([governedMapping()]),
})) {
  const calls = [];
  const resolver = new GovernedEditorProductBindingResolver({
    async readMappings(lookup) {
      calls.push(lookup);
      if (readResult instanceof Error) throw readResult;
      return readResult;
    },
  });
  return Object.freeze({ resolver, calls });
}

const galleryEvidence = (name) => Object.freeze({
  evidenceReference: `${name}-evidence`,
  authorityReference: `${name}-authority`,
  recordedAt: "2026-11-28T08:00:00.000Z",
});

const resolvedGalleryEvidence = (name) => ref(`${name}-authority`, `${name}-evidence`, "1");

const candidateEnumerationRelationship = () => Object.freeze({
  product: Object.freeze({ identity: identity("product-a"), persistenceVersion: 1 }),
  variant: Object.freeze({ identity: identity("variant-a"), persistenceVersion: 1 }),
  surface: Object.freeze({ identity: identity("surface-front"), persistenceVersion: 1 }),
  nationalEdition: Object.freeze({ identity: identity("edition-us"), persistenceVersion: 1 }),
});

const qualificationCandidate = (relationship = candidateEnumerationRelationship(), overrides = {}) => Object.freeze({
  disposition: "AUTHORITATIVE_ALLOW",
  reason: "CURRENT_COMPATIBLE",
  qualification: Object.freeze({
    decision: compatibilityDecision(),
    persistenceVersion: 1,
    recordedAt: "2026-11-28T10:01:00.000Z",
    authority: Object.freeze({ compatible: true, reason: "CURRENT_COMPATIBLE" }),
  }),
  artworkLineage: Object.freeze({
    tenantId: "tenant-a",
    artworkMaster: ref("NRDC-MOD-0016", "master-a", "master-a-v3"),
    artworkMasterPersistenceVersion: 3,
    exactAsset: ref("NRDC-MOD-0016", "asset-a", "asset-v5"),
  }),
  relationship,
  authorityProvenance: qualificationAuthorityProvenance,
  ...overrides,
});

const scopedQualificationCandidate = ({
  suffix,
  disposition = "AUTHORITATIVE_ALLOW",
  asset = "asset-a",
  relationship = candidateEnumerationRelationship(),
}) => {
  const qualificationVersion = `qualification-${suffix}`;
  const assetVersion = asset === "asset-a" ? "asset-v5" : `${asset}-v5`;
  const exactKey = compatibilityKey({
    exactAsset: ref("NRDC-MOD-0016", asset, assetVersion),
    qualificationVersion,
  });
  const denied = disposition === "AUTHORITATIVE_DENIAL";
  return qualificationCandidate(relationship, {
    disposition,
    reason: denied ? "NON_COMPATIBLE_DECISION" : "CURRENT_COMPATIBLE",
    qualification: Object.freeze({
      decision: compatibilityDecision({
        decisionId: `decision-${suffix}`,
        operationId: `operation-${suffix}`,
        version: `decision-${suffix}-v1`,
        key: exactKey,
        state: denied ? "INCOMPATIBLE" : "COMPATIBLE",
      }),
      persistenceVersion: 1,
      recordedAt: "2026-11-28T10:01:00.000Z",
      authority: Object.freeze({
        compatible: !denied,
        reason: denied ? "NON_COMPATIBLE_DECISION" : "CURRENT_COMPATIBLE",
      }),
    }),
    artworkLineage: Object.freeze({
      tenantId: "tenant-a",
      artworkMaster: ref("NRDC-MOD-0016", "master-a", "master-a-v3"),
      artworkMasterPersistenceVersion: 3,
      exactAsset: ref("NRDC-MOD-0016", asset, assetVersion),
    }),
    authorityProvenance: Object.freeze([ref("NRDC-MOD-0046", `decision-${suffix}`, `decision-${suffix}-v1`)]),
  });
};

const candidateEnumerationResult = (
  value = qualificationCandidate(),
  disposition = "AUTHORITATIVE_ALLOW",
) => Object.freeze({
  disposition,
  candidates: Object.freeze([value]),
  reason: disposition === "AUTHORITATIVE_ALLOW"
    ? "CURRENT_COMPATIBLE_CANDIDATE"
    : "NO_CURRENT_COMPATIBLE_CANDIDATE",
  authorityProvenance: qualificationAuthorityProvenance,
});

const galleryAssetLineage = Object.freeze({
  design: Object.freeze({ tenantId: "tenant-a", designId: "design-a", createdAt: "2026-11-28T08:00:00.000Z" }),
  master: Object.freeze({
    tenantId: "tenant-a",
    masterId: "master-a",
    designId: "design-a",
    nationalEditionId: "edition-us",
    currentVersion: 3,
    createdAt: "2026-11-28T08:00:00.000Z",
  }),
  version: Object.freeze({
    tenantId: "tenant-a",
    masterId: "master-a",
    version: 3,
    versionRef: "master-a-v3",
    lifecycle: "ACTIVE",
    provenance: galleryEvidence("master-lineage"),
    createdAt: "2026-11-28T08:00:00.000Z",
  }),
  asset: Object.freeze({
    tenantId: "tenant-a",
    identity: artworkIdentity,
    masterVersion: 3,
    role: "PRODUCTION_MASTER",
    checksum: "sha256:abc123",
    mimeType: "image/png",
    byteSize: 1024n,
    storageReference: "synthetic-storage-a",
    provenance: galleryEvidence("asset-lineage"),
    createdAt: "2026-11-28T08:00:00.000Z",
  }),
});

const galleryAssetLineageFor = (asset) => Object.freeze({
  ...galleryAssetLineage,
  asset: Object.freeze({
    ...galleryAssetLineage.asset,
    identity: Object.freeze({ ...artworkIdentity, assetId: asset }),
    provenance: galleryEvidence(`asset-lineage-${asset}`),
  }),
});

const evidenceProvenanceResolver = Object.freeze({
  resolveEvidence(value) {
    if (!value) return undefined;
    return ref(value.authorityReference, value.evidenceReference, "1");
  },
});

function candidateAuthorityAdapterFixture(overrides = {}) {
  const calls = [];
  const defaults = {
    artworkEnumeration: candidateEnumerationResult(),
    productEnumeration: candidateEnumerationResult(),
    artworkReferences: Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      artworkMaster: ref("NRDC-MOD-0016", "master-a", "master-a-v3"),
      exactAsset: ref("NRDC-MOD-0016", "asset-a", "asset-v5"),
      authorityProvenance: Object.freeze([ref("gallery-reference-authority", "asset-a", "5")]),
    }),
    galleryLineage: Object.freeze({ ok: true, value: galleryAssetLineage }),
    ...overrides,
  };
  const adapter = new ProductTruthCatalogCandidateAuthorityAdapter({
    enumeration: {
      async discoverQualificationCandidatesForArtwork(query, at) {
        calls.push(["artwork-enumeration", query, at]);
        if (defaults.artworkEnumeration instanceof Error) throw defaults.artworkEnumeration;
        return defaults.artworkEnumeration;
      },
      async discoverQualificationCandidatesForProduct(query, at) {
        calls.push(["product-enumeration", query, at]);
        if (defaults.productEnumeration instanceof Error) throw defaults.productEnumeration;
        return defaults.productEnumeration;
      },
    },
    artworkReferences: {
      async readReferences(readContext, query) {
        calls.push(["artwork-references", readContext, query]);
        return defaults.artworkReferences;
      },
    },
    gallery: {
      async getAssetLineage(access, asset) {
        calls.push(["gallery-lineage", access, asset]);
        if (defaults.galleryLineage instanceof Error) throw defaults.galleryLineage;
        if (typeof defaults.galleryLineage === "function") return defaults.galleryLineage(access, asset);
        return defaults.galleryLineage;
      },
    },
    provenance: evidenceProvenanceResolver,
  });
  return Object.freeze({ adapter, calls });
}

function governedGalleryDependencies(overrides = {}) {
  const calls = [];
  const relationship = governedRelationship();
  const enumeration = candidateEnumerationResult(qualificationCandidate(relationship));
  const mappingRead = overrides.mappingRead ?? Object.freeze({
    status: "FOUND",
    mappings: Object.freeze([governedMapping()]),
  });
  const bindingResolver = governedResolverFixture(mappingRead).resolver;
  return Object.freeze({
    calls,
    enumeration: {
      async discoverQualificationCandidatesForArtwork() {
        throw new Error("not used by governed Gallery adapters");
      },
      async discoverQualificationCandidatesForProduct(query, at) {
        calls.push(["product-enumeration", query, at]);
        if (overrides.enumerationError) throw overrides.enumerationError;
        return overrides.enumeration ?? enumeration;
      },
    },
    bindingResolver,
  });
}

test("synthetic Catalog discovery fixtures remain tenant-qualified in both directions", () => {
  assert.equal(context.tenantId, artworkFirstQuery.lineage.tenantId);
  assert.equal(context.tenantId, productFirstQuery.product.tenantId);
  assert.deepEqual(Object.keys(productFirstQuery), ["product", "variant", "surface", "nationalEdition"]);
  assert.equal(artworkFirstQuery.lineage.identity.assetId, "asset-a");
  assert.equal(artworkFirstQuery.lineage.masterVersion, 3);
});

test("existing Product Definition validators preserve exact tenant and hierarchy relationships", () => {
  const hierarchy = productHierarchy();
  assert.equal(sameCanonicalIdentity(hierarchy.product.identity, productFirstQuery.product), true);
  assert.equal(sameCanonicalIdentity(hierarchy.variant.identity, productFirstQuery.variant), true);
  assert.equal(sameCanonicalIdentity(hierarchy.surface.identity, productFirstQuery.surface), true);
  assert.equal(sameCanonicalIdentity(hierarchy.nationalEdition.identity, productFirstQuery.nationalEdition), true);
  assert.throws(() => defineProductVariant({
    identity: identity("variant-a", "definition-v1", "tenant-b"),
    productId: "product-a",
    surfaceIds: ["surface-front"],
    providerMappings: [],
  }, hierarchy.product), /tenant/);
});

test("existing compatibility authority rejects every changed exact Catalog discovery key", () => {
  const current = compatibilityDecision();
  assert.deepEqual(compatibilityAuthority(current, compatibilityKey(), evaluatedAt), { compatible: true, reason: "CURRENT_COMPATIBLE" });
  for (const requested of [
    compatibilityKey({ tenantId: "tenant-b" }),
    compatibilityKey({ product: ref("NRDC-MOD-0045", "product-a", "definition-v2") }),
    compatibilityKey({ variant: ref("NRDC-MOD-0045", "variant-a", "definition-v2") }),
    compatibilityKey({ surface: ref("NRDC-MOD-0045", "surface-front", "definition-v2") }),
    compatibilityKey({ nationalEdition: ref("NRDC-MOD-0045", "edition-us", "definition-v2") }),
    compatibilityKey({ exactAsset: ref("NRDC-MOD-0016", "asset-a", "asset-v6") }),
  ]) assert.deepEqual(compatibilityAuthority(current, requested, evaluatedAt), { compatible: false, reason: "EXACT_KEY_MISMATCH" });
});

test("negative stale withdrawn conflicting and insufficient compatibility evidence fail closed", () => {
  assert.deepEqual(compatibilityAuthority(undefined, compatibilityKey(), evaluatedAt), { compatible: false, reason: "MISSING_EVIDENCE" });
  for (const state of ["INCOMPATIBLE", "REQUIRES_REVIEW", "UNKNOWN", "STALE", "WITHDRAWN"]) {
    assert.deepEqual(compatibilityAuthority(compatibilityDecision({ state }), compatibilityKey(), evaluatedAt), { compatible: false, reason: "NON_COMPATIBLE_DECISION" });
  }
  for (const [state, reason] of [["STALE", "STALE_EVIDENCE"], ["WITHDRAWN", "WITHDRAWN_EVIDENCE"], ["CONFLICTING", "CONFLICTING_EVIDENCE"]]) {
    assert.deepEqual(compatibilityAuthority(compatibilityDecision({ evidence: [qualificationEvidence({ state })] }), compatibilityKey(), evaluatedAt), { compatible: false, reason });
  }
  assert.deepEqual(compatibilityAuthority(compatibilityDecision(), compatibilityKey(), "2027-01-01T10:00:00.000Z"), { compatible: false, reason: "STALE_EVIDENCE" });
});

test("synthetic qualification evidence is contained and establishes no compatibility authority", () => {
  const synthetic = compatibilityDecision({ evidence: [qualificationEvidence({ source: "SYNTHETIC_TEST" })] });
  assert.deepEqual(compatibilityAuthority(synthetic, compatibilityKey(), evaluatedAt), { compatible: false, reason: "SYNTHETIC_EVIDENCE" });
});

test("Gallery eligibility publication and presentation remain independent executable gates", () => {
  assert.equal(projectCustomerPresentation(presentationInput()).ok, true);
  assert.deepEqual(projectCustomerPresentation({ ...presentationInput(), eligibility: undefined }), { ok: false, code: "NOT_ELIGIBLE" });
  assert.deepEqual(projectCustomerPresentation({ ...presentationInput(), publication: undefined }), { ok: false, code: "NOT_PUBLISHED" });
  assert.deepEqual(projectCustomerPresentation({ ...presentationInput(), publication: { ...presentationInput().publication, state: "WITHDRAWN" } }), { ok: false, code: "NOT_PUBLISHED" });
  assert.deepEqual(projectCustomerPresentation({ ...presentationInput(), presentation: undefined }), { ok: false, code: "PRESENTATION_NOT_READY" });
  assert.deepEqual(projectCustomerPresentation({ ...presentationInput(), presentation: { ...presentationInput().presentation, state: "RETIRED" } }), { ok: false, code: "PRESENTATION_RETIRED" });
});

test("all discovery dispositions preserve an explicit non-commercial authority boundary", () => {
  assert.deepEqual(dispositionFixtures.map(({ disposition }) => disposition), [
    "AUTHORITATIVE_ALLOW",
    "AUTHORITATIVE_DENIAL",
    "CANONICAL_ABSENCE",
    "INFRASTRUCTURE_UNAVAILABLE",
  ]);
  for (const fixture of dispositionFixtures) assert.deepEqual(fixture.authorityBoundary, nonCommercialBoundary);
  assert.deepEqual(compatibilityConfersOnlyQualification({ compatible: true, reason: "CURRENT_COMPATIBLE" }), {
    compatible: true,
    publicationAuthorized: false,
    availabilityAuthorized: false,
    paymentAdmitted: false,
    productionApproved: false,
  });
});

test("existing synchronous Catalog contracts and consumers remain unchanged", () => {
  const products = fafoStorefrontCatalog.listPublishedProducts();
  const collections = fafoStorefrontCatalog.listCollections();
  assert.equal(products instanceof Promise, false);
  assert.equal(collections instanceof Promise, false);
  assert.ok(products.length > 0);
  assert.equal(fafoStorefrontCatalog.getPublishedProduct(products[0].slug), products[0]);
  assert.equal(fafoStorefrontCatalog.listPublishedProductsForStorefrontCollection("fafo-gear") instanceof Promise, false);
});

test("adapter precedence requirements remain explicitly deferred rather than mock-certified", () => {
  assert.equal(deferredBehavioralAcceptanceScenarios.length, 8);
  assert.equal(deferredBehavioralAcceptanceScenarios.every(({ status }) => status === "DEFERRED_ADAPTER"), true);
  assert.equal(deferredBehavioralAcceptanceScenarios.some(({ scenario }) => /authoritative denial suppresses static fallback/.test(scenario)), true);
  assert.equal(deferredBehavioralAcceptanceScenarios.some(({ scenario }) => /infrastructure unavailability fails closed/.test(scenario)), true);
  assert.equal(deferredBehavioralAcceptanceScenarios.some(({ scenario }) => /canonical absence permits only/.test(scenario)), true);
});

test("canonical adapter executes artwork-first discovery through every independent authority gate", async () => {
  const { adapter, calls } = adapterFixture();
  const result = await adapter.discoverProductsForArtwork(context, artworkFirstQuery);
  assert.equal(result.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(result.matches.length, 1);
  assert.deepEqual(result.matches[0].product.identity, productFirstQuery.product);
  assert.deepEqual(result.matches[0].artwork, artworkLineage);
  assert.deepEqual(result.matches[0].compatibility, { compatible: true, reason: "CURRENT_COMPATIBLE" });
  assert.equal(result.matches[0].customerPresentation.presentationId, "presentation-a");
  assert.deepEqual(result.authorityBoundary, nonCommercialBoundary);
  assert.deepEqual(calls.map(([name]) => name), [
    "discoverCurrentProducts",
    "productsForArtwork",
    "resolveProductRelationships",
    "discoverQualificationByExactKey",
    "readEligibility",
    "readPublication",
    "readPresentation",
  ]);
});

test("canonical adapter executes product-first discovery with exact durable relationship lineage", async () => {
  const { adapter, calls } = adapterFixture();
  const result = await adapter.discoverArtworkForProduct(context, productFirstQuery);
  assert.equal(result.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(result.matches.length, 1);
  assert.deepEqual(result.matches[0].authorityProvenance, [
    ...candidateReadAuthorityProvenance,
    ...candidateAuthorityProvenance,
    ...relationshipAuthorityProvenance,
    ...qualificationAuthorityProvenance,
    ...eligibilityAuthorityProvenance,
    ...publicationAuthorityProvenance,
    ...presentationAuthorityProvenance,
  ]);
  assert.deepEqual(calls.map(([name]) => name), [
    "resolveProductRelationships",
    "artworkForProduct",
    "discoverQualificationByExactKey",
    "readEligibility",
    "readPublication",
    "readPresentation",
  ]);
});

test("canonical adapter enforces context tenant equality before consulting any dependency", async () => {
  const artworkFixture = adapterFixture();
  const artworkResult = await artworkFixture.adapter.discoverProductsForArtwork(
    { ...context, tenantId: "tenant-b" },
    artworkFirstQuery,
  );
  assert.deepEqual(artworkResult, {
    disposition: "AUTHORITATIVE_DENIAL",
    matches: [],
    reason: "TENANT_MISMATCH",
    authorityProvenance: [],
    authorityBoundary: nonCommercialBoundary,
  });
  assert.deepEqual(artworkFixture.calls, []);

  const productFixture = adapterFixture();
  const productResult = await productFixture.adapter.discoverArtworkForProduct(context, {
    ...productFirstQuery,
    surface: identity("surface-front", "definition-v1", "tenant-b"),
  });
  assert.equal(productResult.disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(productResult.reason, "TENANT_MISMATCH");
  assert.deepEqual(productFixture.calls, []);
});

test("product authority denial absence and infrastructure failure remain distinct adapter outcomes", async () => {
  for (const [disposition, reason] of [
    ["AUTHORITATIVE_DENIAL", "PRODUCT_AUTHORITY_DENIED"],
    ["CANONICAL_ABSENCE", "PRODUCT_AUTHORITY_ABSENT"],
    ["INFRASTRUCTURE_UNAVAILABLE", "PRODUCT_AUTHORITY_UNAVAILABLE"],
  ]) {
    const relationship = disposition === "AUTHORITATIVE_DENIAL"
      ? Object.freeze({
          disposition,
          value: relationshipReadContract(),
          reason: "NON_ACTIVE_LIFECYCLE",
          authorityProvenance: relationshipAuthorityProvenance,
        })
      : Object.freeze({ disposition, reason: "fixture", authorityProvenance: Object.freeze([]) });
    const { adapter, calls } = adapterFixture({ relationship });
    const result = await adapter.discoverArtworkForProduct(context, productFirstQuery);
    assert.equal(result.disposition, disposition);
    assert.equal(result.reason, reason);
    assert.deepEqual(calls.map(([name]) => name), ["resolveProductRelationships"]);
  }
});

test("qualification denial absence and infrastructure failure remain distinct and stop Gallery reads", async () => {
  for (const [disposition, reason] of [
    ["AUTHORITATIVE_DENIAL", "QUALIFICATION_AUTHORITY_DENIED"],
    ["CANONICAL_ABSENCE", "QUALIFICATION_AUTHORITY_ABSENT"],
    ["INFRASTRUCTURE_UNAVAILABLE", "QUALIFICATION_AUTHORITY_UNAVAILABLE"],
  ]) {
    const qualification = disposition === "AUTHORITATIVE_DENIAL"
      ? Object.freeze({
          disposition,
          value: Object.freeze({
            decision: compatibilityDecision({ state: "WITHDRAWN" }),
            persistenceVersion: 2,
            recordedAt: "2026-11-28T10:02:00.000Z",
            authority: Object.freeze({ compatible: false, reason: "NON_COMPATIBLE_DECISION" }),
          }),
          reason: "NON_COMPATIBLE_DECISION",
          authorityProvenance: qualificationAuthorityProvenance,
        })
      : Object.freeze({ disposition, reason: "fixture", authorityProvenance: Object.freeze([]) });
    const { adapter, calls } = adapterFixture({ qualification });
    const result = await adapter.discoverArtworkForProduct(context, productFirstQuery);
    assert.equal(result.disposition, disposition);
    assert.equal(result.reason, reason);
    assert.equal(calls.some(([name]) => name === "readEligibility"), false);
  }
});

test("Gallery eligibility publication and presentation remain independent fail-closed adapter gates", async () => {
  const cases = [
    ["eligibility", "AUTHORITATIVE_DENIAL", "GALLERY_ELIGIBILITY_DENIED", "readPublication"],
    ["publication", "CANONICAL_ABSENCE", "GALLERY_PUBLICATION_ABSENT", "readPresentation"],
    ["presentation", "INFRASTRUCTURE_UNAVAILABLE", "CUSTOMER_PRESENTATION_UNAVAILABLE", undefined],
  ];
  for (const [gate, disposition, reason, prohibitedCall] of cases) {
    const { adapter, calls } = adapterFixture({
      [gate]: Object.freeze({ disposition, authorityProvenance: Object.freeze([authorityRef(`fixture-${gate}`, "negative", "1")]) }),
    });
    const result = await adapter.discoverArtworkForProduct(context, productFirstQuery);
    assert.equal(result.disposition, disposition);
    assert.equal(result.reason, reason);
    if (prohibitedCall) assert.equal(calls.some(([name]) => name === prohibitedCall), false);
    assert.deepEqual(result.authorityBoundary, nonCommercialBoundary);
  }
});

test("changed artwork or compatibility lineage cannot establish an adapter allowance", async () => {
  for (const [changedCandidate, reason, reachesGallery] of [
    [candidate({ artwork: { ...artworkLineage, masterVersion: 4 } }), "INSUFFICIENT_AUTHORITY_EVIDENCE", true],
    [candidate({ qualificationKey: compatibilityKey({ exactAsset: ref("NRDC-MOD-0016", "asset-b", "asset-v5") }) }), "EXACT_LINEAGE_MISMATCH", false],
    [candidate({ product: { ...productFirstQuery, surface: identity("surface-other") } }), "EXACT_LINEAGE_MISMATCH", false],
  ]) {
    const { adapter, calls } = adapterFixture({ candidates: allowCandidates(changedCandidate) });
    const result = await adapter.discoverArtworkForProduct(context, productFirstQuery);
    assert.equal(result.disposition, "AUTHORITATIVE_DENIAL");
    assert.equal(result.reason, reason);
    assert.equal(calls.some(([name]) => name === "readEligibility"), reachesGallery);
  }
});

test("invalidated or synthetic compatibility evidence is denied even on a malformed allow response", async () => {
  for (const qualification of [
    Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      value: Object.freeze({
        decision: compatibilityDecision(),
        persistenceVersion: 2,
        invalidationReason: "withdrawn-by-authority",
        recordedAt: "2026-11-28T10:02:00.000Z",
        authority: Object.freeze({ compatible: true, reason: "CURRENT_COMPATIBLE" }),
      }),
      reason: "CURRENT_COMPATIBLE",
      authorityProvenance: qualificationAuthorityProvenance,
    }),
    Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      value: Object.freeze({
        decision: compatibilityDecision({ evidence: [qualificationEvidence({ source: "SYNTHETIC_TEST" })] }),
        persistenceVersion: 2,
        recordedAt: "2026-11-28T10:02:00.000Z",
        authority: Object.freeze({ compatible: false, reason: "SYNTHETIC_EVIDENCE" }),
      }),
      reason: "SYNTHETIC_EVIDENCE",
      authorityProvenance: qualificationAuthorityProvenance,
    }),
  ]) {
    const { adapter, calls } = adapterFixture({ qualification });
    const result = await adapter.discoverArtworkForProduct(context, productFirstQuery);
    assert.equal(result.disposition, "AUTHORITATIVE_DENIAL");
    assert.equal(result.reason, "QUALIFICATION_AUTHORITY_DENIED");
    assert.equal(calls.some(([name]) => name === "readEligibility"), false);
  }
});

test("an allow-shaped dependency response without exact authority provenance fails closed", async () => {
  const { adapter } = adapterFixture({
    publication: Object.freeze({ disposition: "AUTHORITATIVE_ALLOW", authorityProvenance: Object.freeze([]) }),
  });
  const result = await adapter.discoverArtworkForProduct(context, productFirstQuery);
  assert.equal(result.disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(result.reason, "INSUFFICIENT_AUTHORITY_EVIDENCE");
  assert.deepEqual(result.authorityBoundary, nonCommercialBoundary);
});

test("governed EditorProductBinding resolution preserves explicit mapping authority and production identities", async () => {
  const { resolver, calls } = governedResolverFixture();
  const result = await resolver.resolve(governedResolutionQuery());
  assert.equal(result.disposition, "AUTHORITATIVE_ALLOW");
  assert.deepEqual(result.binding, governedBinding);
  assert.equal(result.mapping.mappingId, "synthetic-mapping-a");
  assert.deepEqual(result.authorityProvenance, [
    ref("NRDC-MOD-0010", "product-editor-binding-a", "mapping-v1"),
    ref("catalog-binding-evidence", "mapping-evidence-a", "2"),
    ref("NRDC-MOD-0045", "product-a", "definition-v1"),
    ref("NRDC-MOD-0045", "variant-a", "definition-v1"),
    ref("NRDC-MOD-0045", "surface-front", "definition-v1"),
    ref("NRDC-MOD-0045", "edition-us", "definition-v1"),
    ref("production-configuration-authority", "configuration-a", "3"),
    ref("production-method-authority", "method-dtg-a", "4"),
  ]);
  assert.deepEqual(calls, [{ tenantId: "tenant-a", productId: "product-a" }]);
});

test("governed binding resolution rejects cross-tenant relationships before reading mappings", async () => {
  const { resolver, calls } = governedResolverFixture();
  const result = await resolver.resolve(governedResolutionQuery({
    relationship: governedRelationship({
      variant: Object.freeze({ identity: identity("variant-a", "definition-v1", "tenant-b"), persistenceVersion: 5 }),
    }),
  }));
  assert.equal(result.disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(result.reason, "TENANT_MISMATCH");
  assert.deepEqual(calls, []);
});

test("governed binding resolution rejects product relationship identity mismatch", async () => {
  const mapping = governedMapping({
    relationship: governedRelationship({
      surface: Object.freeze({ identity: identity("surface-back"), persistenceVersion: 7 }),
    }),
  });
  const { resolver } = governedResolverFixture(Object.freeze({ status: "FOUND", mappings: Object.freeze([mapping]) }));
  const result = await resolver.resolve(governedResolutionQuery());
  assert.equal(result.disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(result.reason, "PRODUCT_RELATIONSHIP_MISMATCH");
});

test("governed binding resolution rejects definition and persistence version mismatch independently", async () => {
  const cases = [
    [governedRelationship({
      product: Object.freeze({ identity: identity("product-a", "definition-v2"), persistenceVersion: 3 }),
    }), "DEFINITION_VERSION_MISMATCH"],
    [governedRelationship({
      product: Object.freeze({ identity: identity("product-a"), persistenceVersion: 4 }),
    }), "PERSISTENCE_VERSION_MISMATCH"],
  ];
  for (const [relationship, reason] of cases) {
    const mapping = governedMapping({ relationship });
    const { resolver } = governedResolverFixture(Object.freeze({ status: "FOUND", mappings: Object.freeze([mapping]) }));
    const result = await resolver.resolve(governedResolutionQuery());
    assert.equal(result.disposition, "AUTHORITATIVE_DENIAL");
    assert.equal(result.reason, reason);
  }
});

test("missing governed mapping remains canonical absence rather than denial or permission", async () => {
  const { resolver } = governedResolverFixture(Object.freeze({ status: "NOT_FOUND", mappings: Object.freeze([]) }));
  const result = await resolver.resolve(governedResolutionQuery());
  assert.deepEqual(result, {
    disposition: "CANONICAL_ABSENCE",
    reason: "MAPPING_NOT_FOUND",
    authorityProvenance: [],
    authorityBoundary: {
      compatibilityAuthorized: false,
      galleryEligibilityAuthorized: false,
      publicationAuthorized: false,
      presentationAuthorized: false,
      commercialAvailabilityAuthorized: false,
      pricingApproved: false,
      inventoryAuthorized: false,
      checkoutAuthorized: false,
      productionAuthorized: false,
    },
  });
});

test("stale and withdrawn governed mappings remain authoritative denial", async () => {
  for (const [lifecycle, reason] of [["STALE", "MAPPING_STALE"], ["WITHDRAWN", "MAPPING_WITHDRAWN"]]) {
    const mapping = governedMapping({ lifecycle });
    const { resolver } = governedResolverFixture(Object.freeze({ status: "FOUND", mappings: Object.freeze([mapping]) }));
    const result = await resolver.resolve(governedResolutionQuery());
    assert.equal(result.disposition, "AUTHORITATIVE_DENIAL");
    assert.equal(result.reason, reason);
    assert.ok(result.authorityProvenance.length > 0);
  }
});

test("conflicting governed mapping evidence fails closed", async () => {
  const mapping = governedMapping({
    evidence: Object.freeze([governedMappingEvidence({ state: "CONFLICTING" })]),
  });
  const { resolver } = governedResolverFixture(Object.freeze({ status: "FOUND", mappings: Object.freeze([mapping]) }));
  const result = await resolver.resolve(governedResolutionQuery());
  assert.equal(result.disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(result.reason, "MAPPING_CONFLICTING");
});

test("synthetic mapping evidence is contained and cannot establish a binding", async () => {
  const mapping = governedMapping({
    evidence: Object.freeze([governedMappingEvidence({ source: "SYNTHETIC_TEST" })]),
  });
  const { resolver } = governedResolverFixture(Object.freeze({ status: "FOUND", mappings: Object.freeze([mapping]) }));
  const result = await resolver.resolve(governedResolutionQuery());
  assert.equal(result.disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(result.reason, "SYNTHETIC_MAPPING_EVIDENCE");
  assert.equal("binding" in result, false);
});

test("mapping infrastructure failure remains unavailable and cannot become absence", async () => {
  for (const readResult of [
    Object.freeze({ status: "UNAVAILABLE", mappings: Object.freeze([]) }),
    new Error("synthetic mapping reader outage"),
  ]) {
    const { resolver } = governedResolverFixture(readResult);
    const result = await resolver.resolve(governedResolutionQuery());
    assert.equal(result.disposition, "INFRASTRUCTURE_UNAVAILABLE");
    assert.equal(result.reason, "MAPPING_INFRASTRUCTURE_UNAVAILABLE");
  }
});

test("insufficient or inapplicable mapping evidence cannot establish a binding", async () => {
  for (const [mapping, reason] of [
    [governedMapping({ dependencyProvenance: Object.freeze([]) }), "INSUFFICIENT_MAPPING_EVIDENCE"],
    [governedMapping({ applicability: Object.freeze([]) }), "MAPPING_NOT_APPLICABLE"],
    [governedMapping({ binding: Object.freeze({ ...governedBinding, productionSurfaceId: "surface-back" }) }), "PRODUCT_RELATIONSHIP_MISMATCH"],
  ]) {
    const { resolver } = governedResolverFixture(Object.freeze({ status: "FOUND", mappings: Object.freeze([mapping]) }));
    const result = await resolver.resolve(governedResolutionQuery());
    assert.equal(result.disposition, "AUTHORITATIVE_DENIAL");
    assert.equal(result.reason, reason);
  }
});

test("successful governed binding resolution preserves every downstream authority boundary", async () => {
  const { resolver } = governedResolverFixture();
  const result = await resolver.resolve(governedResolutionQuery());
  assert.equal(result.disposition, "AUTHORITATIVE_ALLOW");
  assert.deepEqual(Object.values(result.authorityBoundary), Array(9).fill(false));
  for (const authority of [
    "compatibilityAuthorized",
    "galleryEligibilityAuthorized",
    "publicationAuthorized",
    "presentationAuthorized",
    "commercialAvailabilityAuthorized",
    "pricingApproved",
    "inventoryAuthorized",
    "checkoutAuthorized",
    "productionAuthorized",
  ]) assert.equal(result.authorityBoundary[authority], false);
});

test("candidate authority adapter performs exact artwork-first MOD-0046 enumeration", async () => {
  const { adapter, calls } = candidateAuthorityAdapterFixture();
  const relationship = relationshipReadContract();
  const result = await adapter.productsForArtwork(context, artworkFirstQuery, [Object.freeze({
    ...relationship.product,
    disposition: "AUTHORITATIVE_ALLOW",
  })]);
  assert.equal(result.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(result.candidates[0].qualificationKey, compatibilityKey());
  assert.deepEqual(result.candidates[0].product, productFirstQuery);
  assert.deepEqual(result.candidates[0].artwork, artworkLineage);
  assert.deepEqual(calls.map(([name]) => name), ["artwork-references", "artwork-enumeration"]);
  assert.deepEqual(calls[1][1], {
    tenantId: "tenant-a",
    artworkMaster: ref("NRDC-MOD-0016", "master-a", "master-a-v3"),
    artworkMasterPersistenceVersion: 3,
    exactAsset: ref("NRDC-MOD-0016", "asset-a", "asset-v5"),
  });
});

test("candidate authority adapter performs product-first enumeration with exact Gallery lineage", async () => {
  const { adapter, calls } = candidateAuthorityAdapterFixture();
  const result = await adapter.artworkForProduct(context, productFirstQuery, relationshipReadContract());
  assert.equal(result.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(result.candidates[0].artwork, artworkLineage);
  assert.deepEqual(result.candidates[0].authorityProvenance, [
    ...qualificationAuthorityProvenance,
    resolvedGalleryEvidence("asset-lineage"),
  ]);
  assert.deepEqual(calls.map(([name]) => name), ["product-enumeration", "gallery-lineage"]);
});

test("candidate authority adapter preserves negative and infrastructure dispositions", async () => {
  const deniedCandidate = qualificationCandidate(candidateEnumerationRelationship(), {
    disposition: "AUTHORITATIVE_DENIAL",
    reason: "NON_COMPATIBLE_DECISION",
  });
  const deniedFixture = candidateAuthorityAdapterFixture({
    productEnumeration: candidateEnumerationResult(deniedCandidate, "AUTHORITATIVE_DENIAL"),
  });
  const denied = await deniedFixture.adapter.artworkForProduct(context, productFirstQuery, relationshipReadContract());
  assert.equal(denied.disposition, "AUTHORITATIVE_DENIAL");
  assert.deepEqual(denied.authorityProvenance, qualificationAuthorityProvenance);

  const unavailableFixture = candidateAuthorityAdapterFixture({
    artworkEnumeration: Object.freeze({
      disposition: "INFRASTRUCTURE_UNAVAILABLE",
      candidates: Object.freeze([]),
      reason: "PERSISTENCE_UNAVAILABLE",
      authorityProvenance: Object.freeze([]),
    }),
  });
  const unavailable = await unavailableFixture.adapter.productsForArtwork(context, artworkFirstQuery, []);
  assert.equal(unavailable.disposition, "INFRASTRUCTURE_UNAVAILABLE");

  const thrownFixture = candidateAuthorityAdapterFixture({
    productEnumeration: new Error("synthetic candidate outage"),
  });
  assert.equal((await thrownFixture.adapter.artworkForProduct(
    context,
    productFirstQuery,
    relationshipReadContract(),
  )).disposition, "INFRASTRUCTURE_UNAVAILABLE");
});

test("artwork-first mixed candidates preserve independent allowances and denied provenance", async () => {
  const allowed = scopedQualificationCandidate({ suffix: "mixed-allow" });
  const denied = scopedQualificationCandidate({ suffix: "mixed-deny", disposition: "AUTHORITATIVE_DENIAL" });
  const fixture = candidateAuthorityAdapterFixture({
    artworkEnumeration: Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      candidates: Object.freeze([allowed, denied]),
      reason: "CURRENT_COMPATIBLE_CANDIDATE",
      authorityProvenance: Object.freeze([
        ...allowed.authorityProvenance,
        ...denied.authorityProvenance,
      ]),
    }),
  });
  const relationship = relationshipReadContract();
  const result = await fixture.adapter.productsForArtwork(context, artworkFirstQuery, [Object.freeze({
    ...relationship.product,
    disposition: "AUTHORITATIVE_ALLOW",
  })]);
  assert.equal(result.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].qualificationKey.qualificationVersion, "qualification-mixed-allow");
  assert.equal(result.authorityProvenance.some(({ id }) => id === "decision-mixed-deny"), true);
  assert.equal(result.candidates.some(({ qualificationKey }) =>
    qualificationKey.qualificationVersion === "qualification-mixed-deny"), false);
});

test("conflicting exact candidate authority is contained without suppressing an independent candidate", async () => {
  const conflictedAllow = scopedQualificationCandidate({ suffix: "conflicted" });
  const conflictedDeny = scopedQualificationCandidate({ suffix: "conflicted", disposition: "AUTHORITATIVE_DENIAL" });
  const independent = scopedQualificationCandidate({ suffix: "independent" });
  const fixture = candidateAuthorityAdapterFixture({
    artworkEnumeration: Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      candidates: Object.freeze([conflictedAllow, conflictedDeny, independent]),
      reason: "CURRENT_COMPATIBLE_CANDIDATE",
      authorityProvenance: Object.freeze([
        ...conflictedAllow.authorityProvenance,
        ...conflictedDeny.authorityProvenance,
        ...independent.authorityProvenance,
      ]),
    }),
  });
  const relationship = relationshipReadContract();
  const result = await fixture.adapter.productsForArtwork(context, artworkFirstQuery, [Object.freeze({
    ...relationship.product,
    disposition: "AUTHORITATIVE_ALLOW",
  })]);
  assert.equal(result.disposition, "AUTHORITATIVE_ALLOW");
  assert.deepEqual(result.candidates.map(({ qualificationKey }) => qualificationKey.qualificationVersion), [
    "qualification-independent",
  ]);
  assert.equal(result.authorityProvenance.some(({ id }) => id === "decision-conflicted"), true);
});

test("all denied candidates remain denial while source-confirmed empty results remain absence", async () => {
  const first = scopedQualificationCandidate({ suffix: "all-denied-a", disposition: "AUTHORITATIVE_DENIAL" });
  const second = scopedQualificationCandidate({ suffix: "all-denied-b", disposition: "AUTHORITATIVE_DENIAL" });
  const deniedFixture = candidateAuthorityAdapterFixture({
    artworkEnumeration: Object.freeze({
      disposition: "AUTHORITATIVE_DENIAL",
      candidates: Object.freeze([first, second]),
      reason: "NO_CURRENT_COMPATIBLE_CANDIDATE",
      authorityProvenance: Object.freeze([...first.authorityProvenance, ...second.authorityProvenance]),
    }),
  });
  assert.equal((await deniedFixture.adapter.productsForArtwork(context, artworkFirstQuery, [])).disposition,
    "AUTHORITATIVE_DENIAL");

  const absentFixture = candidateAuthorityAdapterFixture({
    artworkEnumeration: Object.freeze({
      disposition: "CANONICAL_ABSENCE",
      candidates: Object.freeze([]),
      reason: "QUALIFICATION_CANDIDATES_NOT_FOUND",
      authorityProvenance: Object.freeze([]),
    }),
  });
  assert.equal((await absentFixture.adapter.productsForArtwork(context, artworkFirstQuery, [])).disposition,
    "CANONICAL_ABSENCE");
});

test("product-first missing lineage is candidate-scoped while shared authorization remains set-wide", async () => {
  const missing = scopedQualificationCandidate({ suffix: "missing-lineage", asset: "asset-b" });
  const valid = scopedQualificationCandidate({ suffix: "valid-lineage" });
  const mixedRead = Object.freeze({
    disposition: "AUTHORITATIVE_ALLOW",
    candidates: Object.freeze([missing, valid]),
    reason: "CURRENT_COMPATIBLE_CANDIDATE",
    authorityProvenance: Object.freeze([...missing.authorityProvenance, ...valid.authorityProvenance]),
  });
  const scopedFixture = candidateAuthorityAdapterFixture({
    productEnumeration: mixedRead,
    galleryLineage: (_access, asset) => asset === "asset-b"
      ? Object.freeze({ ok: false, code: "NOT_FOUND" })
      : Object.freeze({ ok: true, value: galleryAssetLineageFor(asset) }),
  });
  const scoped = await scopedFixture.adapter.artworkForProduct(context, productFirstQuery, relationshipReadContract());
  assert.equal(scoped.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(scoped.candidates.length, 1);
  assert.equal(scoped.candidates[0].artwork.identity.assetId, "asset-a");
  assert.equal(scoped.authorityProvenance.some(({ id }) => id === "decision-missing-lineage"), true);

  const forbiddenFixture = candidateAuthorityAdapterFixture({
    productEnumeration: mixedRead,
    galleryLineage: (_access, asset) => asset === "asset-b"
      ? Object.freeze({ ok: false, code: "FORBIDDEN" })
      : Object.freeze({ ok: true, value: galleryAssetLineageFor(asset) }),
  });
  assert.equal((await forbiddenFixture.adapter.artworkForProduct(
    context,
    productFirstQuery,
    relationshipReadContract(),
  )).disposition, "AUTHORITATIVE_DENIAL");
});

test("shared tenant invalidation denies the entire mixed candidate set", async () => {
  const valid = scopedQualificationCandidate({ suffix: "shared-valid" });
  const crossTenant = scopedQualificationCandidate({ suffix: "shared-cross-tenant" });
  const invalid = Object.freeze({
    ...crossTenant,
    artworkLineage: Object.freeze({ ...crossTenant.artworkLineage, tenantId: "tenant-b" }),
  });
  const fixture = candidateAuthorityAdapterFixture({
    productEnumeration: Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      candidates: Object.freeze([valid, invalid]),
      reason: "CURRENT_COMPATIBLE_CANDIDATE",
      authorityProvenance: Object.freeze([...valid.authorityProvenance, ...invalid.authorityProvenance]),
    }),
  });
  const result = await fixture.adapter.artworkForProduct(context, productFirstQuery, relationshipReadContract());
  assert.equal(result.disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(fixture.calls.some(([name]) => name === "gallery-lineage"), false);
});

test("Gallery eligibility adapter allows only exact purpose-scoped eligible evidence", async () => {
  const dependencies = governedGalleryDependencies();
  const adapter = new ProductTruthCatalogGalleryEligibilityAuthorityAdapter({
    ...dependencies,
    eligibility: {
      async evaluateForPurpose(access, input) {
        dependencies.calls.push(["eligibility", access, input]);
        return Object.freeze({ ok: true, value: Object.freeze({
          identity: artworkIdentity,
          product: governedBinding,
          purpose: "CUSTOMER_PRESENTATION",
          decision: Object.freeze({ status: "ELIGIBLE", eligible: true }),
          evidence: Object.freeze({
            tenantId: "tenant-a",
            designId: "design-a",
            nationalEditionId: "edition-us",
            masterId: "master-a",
            masterVersion: 3,
            masterVersionRef: "master-a-v3",
            assetId: "asset-a",
            lineageEvidence: galleryEvidence("eligibility-lineage"),
            rightsEvidence: galleryEvidence("eligibility-rights"),
            qualificationEvidence: galleryEvidence("eligibility-qualification"),
            qualificationCoverageKey: "synthetic-coverage-key",
          }),
        }) });
      },
    },
    provenance: evidenceProvenanceResolver,
  });
  const result = await adapter.readEligibility(context, candidate());
  assert.equal(result.disposition, "AUTHORITATIVE_ALLOW");
  assert.ok(result.authorityProvenance.some(({ authority }) => authority === "eligibility-rights-authority"));
  assert.deepEqual(dependencies.calls.map(([name]) => name), ["product-enumeration", "eligibility"]);
});

test("Gallery eligibility adapter preserves denial and rejects cross-tenant lineage", async () => {
  let eligibilityCalls = 0;
  const dependencies = governedGalleryDependencies();
  const adapter = new ProductTruthCatalogGalleryEligibilityAuthorityAdapter({
    ...dependencies,
    eligibility: {
      async evaluateForPurpose() {
        eligibilityCalls += 1;
        return Object.freeze({ ok: true, value: Object.freeze({
          identity: artworkIdentity,
          product: governedBinding,
          purpose: "CUSTOMER_PRESENTATION",
          decision: Object.freeze({ status: "INELIGIBLE", eligible: false }),
          evidence: Object.freeze({
            tenantId: "tenant-a",
            masterId: "master-a",
            masterVersion: 3,
            masterVersionRef: "master-a-v3",
            assetId: "asset-a",
            lineageEvidence: galleryEvidence("eligibility-lineage"),
            rightsEvidence: galleryEvidence("eligibility-rights"),
            qualificationEvidence: galleryEvidence("eligibility-qualification"),
          }),
        }) });
      },
    },
    provenance: evidenceProvenanceResolver,
  });
  assert.equal((await adapter.readEligibility(context, candidate())).disposition, "AUTHORITATIVE_DENIAL");
  assert.equal((await adapter.readEligibility(context, candidate({
    artwork: Object.freeze({ ...artworkLineage, tenantId: "tenant-b" }),
  }))).disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(eligibilityCalls, 1);
});

test("publication adapter independently enforces exact published authority", async () => {
  const history = Object.freeze([Object.freeze({ provenance: galleryEvidence("publication") })]);
  const publishedView = Object.freeze({
    established: true,
    state: "PUBLISHED",
    authority: Object.freeze({
      tenantId: "tenant-a",
      masterId: "master-a",
      masterVersion: 3,
      assetId: "asset-a",
      state: "PUBLISHED",
    }),
    history,
  });
  const adapter = new ProductTruthCatalogGalleryPublicationAuthorityAdapter({
    publication: { async read() { return Object.freeze({ ok: true, value: publishedView }); } },
    provenance: evidenceProvenanceResolver,
  });
  const allowed = await adapter.readPublication(context, candidate());
  assert.equal(allowed.disposition, "AUTHORITATIVE_ALLOW");
  assert.ok(allowed.authorityProvenance.some(({ authority }) => authority === "publication-authority"));

  for (const state of ["NOT_PUBLISHED", "WITHDRAWN"]) {
    const deniedAdapter = new ProductTruthCatalogGalleryPublicationAuthorityAdapter({
      publication: { async read() { return Object.freeze({ ok: true, value: Object.freeze({
        ...publishedView,
        state,
        authority: Object.freeze({ ...publishedView.authority, state }),
      }) }); } },
      provenance: evidenceProvenanceResolver,
    });
    assert.equal((await deniedAdapter.readPublication(context, candidate())).disposition, "AUTHORITATIVE_DENIAL");
  }
});

test("publication adapter keeps absence infrastructure and malformed authority distinct", async () => {
  for (const [code, disposition] of [
    ["NOT_FOUND", "CANONICAL_ABSENCE"],
    ["PERSISTENCE_FAILURE", "INFRASTRUCTURE_UNAVAILABLE"],
    ["FORBIDDEN", "AUTHORITATIVE_DENIAL"],
  ]) {
    const adapter = new ProductTruthCatalogGalleryPublicationAuthorityAdapter({
      publication: { async read() { return Object.freeze({ ok: false, code }); } },
      provenance: evidenceProvenanceResolver,
    });
    assert.equal((await adapter.readPublication(context, candidate())).disposition, disposition);
  }
});

test("customer presentation adapter reuses orchestration with governed binding and exact lineage", async () => {
  const dependencies = governedGalleryDependencies();
  const adapter = new ProductTruthCatalogCustomerPresentationAuthorityAdapter({
    ...dependencies,
    presentation: {
      async project(input) {
        dependencies.calls.push(["presentation", input]);
        return authoritativePresentation;
      },
    },
    provenance: {
      async readPresentationProvenance() {
        return Object.freeze({
          disposition: "AUTHORITATIVE_ALLOW",
          authorityProvenance: presentationAuthorityProvenance,
        });
      },
    },
  });
  const result = await adapter.readPresentation(context, candidate());
  assert.equal(result.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(result.presentation.presentationId, "presentation-a");
  assert.ok(result.authorityProvenance.some(({ authority }) => authority === "gallery-presentation"));
  assert.deepEqual(dependencies.calls.map(([name]) => name), ["product-enumeration", "presentation"]);
  assert.deepEqual(dependencies.calls[1][1].product, governedBinding);
});

test("customer presentation adapter rejects lineage mismatch and missing provenance", async () => {
  for (const [projected, provenance] of [
    [Object.freeze({ ok: true, value: Object.freeze({
      ...authoritativePresentation.value,
      lineage: Object.freeze({ ...authoritativePresentation.value.lineage, assetId: "asset-b" }),
    }) }), Object.freeze({ disposition: "AUTHORITATIVE_ALLOW", authorityProvenance: presentationAuthorityProvenance })],
    [authoritativePresentation, Object.freeze({ disposition: "AUTHORITATIVE_ALLOW", authorityProvenance: Object.freeze([]) })],
  ]) {
    const dependencies = governedGalleryDependencies();
    const adapter = new ProductTruthCatalogCustomerPresentationAuthorityAdapter({
      ...dependencies,
      presentation: { async project() { return projected; } },
      provenance: { async readPresentationProvenance() { return provenance; } },
    });
    assert.equal((await adapter.readPresentation(context, candidate())).disposition, "AUTHORITATIVE_DENIAL");
  }
});

test("governed mapping denial blocks downstream Gallery adapters before predecessor calls", async () => {
  for (const mapping of [
    governedMapping({ lifecycle: "STALE" }),
    governedMapping({ lifecycle: "WITHDRAWN" }),
    governedMapping({ evidence: Object.freeze([governedMappingEvidence({ state: "CONFLICTING" })]) }),
  ]) {
    const dependencies = governedGalleryDependencies({
      mappingRead: Object.freeze({ status: "FOUND", mappings: Object.freeze([mapping]) }),
    });
    let calls = 0;
    const adapter = new ProductTruthCatalogGalleryEligibilityAuthorityAdapter({
      ...dependencies,
      eligibility: { async evaluateForPurpose() { calls += 1; throw new Error("must not run"); } },
      provenance: evidenceProvenanceResolver,
    });
    assert.equal((await adapter.readEligibility(context, candidate())).disposition, "AUTHORITATIVE_DENIAL");
    assert.equal(calls, 0);
  }
});

test("Gallery adapter infrastructure failures remain unavailable and never become absence", async () => {
  const publication = new ProductTruthCatalogGalleryPublicationAuthorityAdapter({
    publication: { async read() { throw new Error("synthetic publication outage"); } },
    provenance: evidenceProvenanceResolver,
  });
  assert.equal((await publication.readPublication(context, candidate())).disposition, "INFRASTRUCTURE_UNAVAILABLE");

  const dependencies = governedGalleryDependencies({
    enumeration: Object.freeze({
      disposition: "INFRASTRUCTURE_UNAVAILABLE",
      candidates: Object.freeze([]),
      reason: "PERSISTENCE_UNAVAILABLE",
      authorityProvenance: Object.freeze([]),
    }),
  });
  const presentation = new ProductTruthCatalogCustomerPresentationAuthorityAdapter({
    ...dependencies,
    presentation: { async project() { throw new Error("must not run"); } },
    provenance: { async readPresentationProvenance() { throw new Error("must not run"); } },
  });
  assert.equal((await presentation.readPresentation(context, candidate())).disposition, "INFRASTRUCTURE_UNAVAILABLE");
});

test("all Gallery adapter outputs remain free of downstream commercial authority", async () => {
  const dependencies = governedGalleryDependencies();
  const presentation = new ProductTruthCatalogCustomerPresentationAuthorityAdapter({
    ...dependencies,
    presentation: { async project() { return authoritativePresentation; } },
    provenance: { async readPresentationProvenance() { return Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      authorityProvenance: presentationAuthorityProvenance,
    }); } },
  });
  const serialized = JSON.stringify(await presentation.readPresentation(context, candidate()));
  for (const authority of ["price", "inventory", "checkout", "commercialAvailability", "productionAuthorized"]) {
    assert.equal(serialized.includes(authority), false);
  }
});
