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
import {
  f10CustomerPresentationEvidence,
  f10CustomerPresentationNegativeEvidence,
  f11SourceNativeProvenanceSources,
} from "../fixtures/f10-customer-presentation-evidence.mjs";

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

assert.equal(f10CustomerPresentationEvidence.lineage.asset.identity.assetId, artworkIdentity.assetId);
assert.equal(f10CustomerPresentationEvidence.publication.history[0].authorityId, "publication-a");
assert.deepEqual(Object.keys(f10CustomerPresentationNegativeEvidence), [
  "missing", "mismatched", "stale", "conflicting", "crossTenant",
]);

test("F11 fixtures keep source authority versions distinct from persistence and evidence references", () => {
  assert.equal(f10CustomerPresentationEvidence.lineage.version.version, 3);
  assert.equal(f10CustomerPresentationEvidence.lineage.asset.provenance.evidenceReference, "asset-lineage-evidence");
  assert.equal(f11SourceNativeProvenanceSources.master.versionRef, "master-a-v3");
  assert.equal(f11SourceNativeProvenanceSources.rights.decisionVersion, 1);
  assert.equal(f11SourceNativeProvenanceSources.assetBinding.bindingVersion, 2);
  assert.equal(f11SourceNativeProvenanceSources.qualificationAuthority.authorityVersion, 4);
  assert.equal(f11SourceNativeProvenanceSources.publication.resultingVersion, 1);
  assert.equal(f11SourceNativeProvenanceSources.presentation.resultingVersion, 1);
  assert.equal(Object.hasOwn(f11SourceNativeProvenanceSources.assetBinding, "assetVersion"), false);
  assert.equal(Object.hasOwn(f11SourceNativeProvenanceSources.qualificationAuthority, "qualificationPersistenceVersion"), false);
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
const authoritativeOrchestrationEvidence = Object.freeze({
  ...f10CustomerPresentationEvidence,
  rights: Object.freeze({ assessmentId: "rights-a", value: f10CustomerPresentationEvidence.rights }),
  qualification: Object.freeze({
    qualificationId: "qualification-a",
    coverageKey: f10CustomerPresentationEvidence.eligibility.evidence.qualificationCoverageKey,
    value: f10CustomerPresentationEvidence.qualification,
  }),
});
const authoritativePresentationWithEvidence = Object.freeze({
  ok: true,
  value: Object.freeze({
    presentation: authoritativePresentation.value,
    evidence: authoritativeOrchestrationEvidence,
  }),
});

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
    provenance: galleryEvidence(asset === "asset-a" ? "asset-lineage" : "asset-b-lineage"),
  }),
});

const assetAuthoritySnapshotFor = (value, overrides = {}) => {
  const bindingId = overrides.bindingId ?? `binding-${value.artworkLineage.exactAsset.id}`;
  const binding = Object.freeze({
    tenantId: value.artworkLineage.tenantId,
    bindingId,
    masterId: value.artworkLineage.artworkMaster.id,
    masterVersion: value.artworkLineage.artworkMasterPersistenceVersion,
    assetId: value.artworkLineage.exactAsset.id,
    state: "ACTIVE",
    version: 2,
    createdAt: "2026-11-28T08:00:00.000Z",
    updatedAt: "2026-11-28T08:02:00.000Z",
    ...overrides.binding,
  });
  return Object.freeze({
    binding,
    history: Object.freeze([Object.freeze({
      tenantId: binding.tenantId,
      bindingId: binding.bindingId,
      masterId: binding.masterId,
      masterVersion: binding.masterVersion,
      assetId: binding.assetId,
      eventId: `binding-event-${binding.assetId}`,
      operationId: `binding-operation-${binding.assetId}`,
      requestFingerprint: `binding-fingerprint-${binding.assetId}`,
      subjectId: "catalog-reader-a",
      action: "ESTABLISH",
      resultingState: binding.state,
      resultingVersion: binding.version,
      provenance: galleryEvidence("asset-binding"),
      createdAt: "2026-11-28T08:02:00.000Z",
      ...overrides.event,
    })]),
  });
};

const qualificationAuthorityFor = (value, overrides = {}) => Object.freeze({
  tenantId: value.artworkLineage.tenantId,
  authorityId: `qualification-authority-${value.qualification.decision.decisionId}`,
  version: 4,
  applicabilityScopeId: `scope-${value.qualification.decision.decisionId}`,
  qualificationId: value.qualification.decision.decisionId,
  qualificationPersistenceVersion: value.qualification.persistenceVersion,
  lifecycle: "ACTIVE",
  provenance: galleryEvidence("qualification-authority"),
  createdAt: "2026-11-28T10:02:00.000Z",
  ...overrides,
});

function candidatesFromRead(read) {
  return read && !(read instanceof Error) && Array.isArray(read.candidates) ? read.candidates : [];
}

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
    assetAuthorityBinding: undefined,
    qualificationAuthority: undefined,
    ...overrides,
  };
  const nativeCandidates = () => [
    ...candidatesFromRead(defaults.artworkEnumeration),
    ...candidatesFromRead(defaults.productEnumeration),
  ];
  const nativeCandidate = (key) => nativeCandidates().find((value) =>
    JSON.stringify(value.qualification.decision.key) === JSON.stringify(key));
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
    assetAuthorityBindings: {
      async readCurrent(access, assetId) {
        calls.push(["asset-authority-binding", access, assetId]);
        if (defaults.assetAuthorityBinding instanceof Error) throw defaults.assetAuthorityBinding;
        if (typeof defaults.assetAuthorityBinding === "function") {
          return defaults.assetAuthorityBinding(access, assetId);
        }
        if (defaults.assetAuthorityBinding) return defaults.assetAuthorityBinding;
        const value = nativeCandidates().find((item) => item.artworkLineage.exactAsset.id === assetId);
        return value
          ? Object.freeze({ ok: true, value: assetAuthoritySnapshotFor(value) })
          : Object.freeze({ ok: false, code: "NOT_FOUND" });
      },
    },
    qualificationAuthorities: {
      async readCurrent(access, lookup) {
        calls.push(["qualification-authority", access, lookup]);
        if (defaults.qualificationAuthority instanceof Error) throw defaults.qualificationAuthority;
        if (typeof defaults.qualificationAuthority === "function") {
          return defaults.qualificationAuthority(access, lookup);
        }
        if (defaults.qualificationAuthority) return defaults.qualificationAuthority;
        const value = nativeCandidate(lookup.key);
        return value
          ? Object.freeze({ ok: true, value: qualificationAuthorityFor(value) })
          : Object.freeze({ ok: false, code: "NOT_FOUND" });
      },
    },
  });
  return Object.freeze({ adapter, calls });
}

function governedGalleryDependencies(overrides = {}) {
  const calls = [];
  const relationship = governedRelationship();
  const governedCandidate = qualificationCandidate(relationship);
  const enumeration = candidateEnumerationResult(governedCandidate);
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
    assetAuthorityBindings: {
      async readCurrent(access, assetId) {
        calls.push(["asset-authority-binding", access, assetId]);
        if (overrides.assetAuthorityBinding instanceof Error) throw overrides.assetAuthorityBinding;
        if (typeof overrides.assetAuthorityBinding === "function") {
          return overrides.assetAuthorityBinding(access, assetId);
        }
        return overrides.assetAuthorityBinding ?? Object.freeze({
          ok: true,
          value: assetAuthoritySnapshotFor(governedCandidate),
        });
      },
    },
    qualificationAuthorities: {
      async readCurrent(access, lookup) {
        calls.push(["qualification-authority", access, lookup]);
        if (overrides.qualificationAuthority instanceof Error) throw overrides.qualificationAuthority;
        if (typeof overrides.qualificationAuthority === "function") {
          return overrides.qualificationAuthority(access, lookup);
        }
        return overrides.qualificationAuthority ?? Object.freeze({
          ok: true,
          value: qualificationAuthorityFor(governedCandidate),
        });
      },
    },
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
  assert.deepEqual(calls.map(([name]) => name), [
    "artwork-references",
    "artwork-enumeration",
    "asset-authority-binding",
    "qualification-authority",
  ]);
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
    ref("gallery-asset-authority-binding", "binding-asset-a", "2"),
    ref("qualification-authority", "qualification-authority-decision-a", "4"),
  ]);
  assert.deepEqual(calls.map(([name]) => name), [
    "product-enumeration",
    "asset-authority-binding",
    "qualification-authority",
    "gallery-lineage",
  ]);
});

test("F11 product-first conversion uses the exact asset source and rejects missing fabricated conflicting stale and cross-tenant authority", async () => {
  const base = scopedQualificationCandidate({ suffix: "f11-asset" });
  const withAsset = (exactAsset, keyAsset = exactAsset, overrides = {}) => Object.freeze({
    ...base,
    artworkLineage: Object.freeze({ ...base.artworkLineage, exactAsset }),
    qualification: Object.freeze({
      ...base.qualification,
      decision: Object.freeze({
        ...base.qualification.decision,
        key: Object.freeze({ ...base.qualification.decision.key, exactAsset: keyAsset }),
      }),
    }),
    ...overrides,
  });
  const missing = withAsset(Object.freeze({ ...base.artworkLineage.exactAsset, version: "" }));
  const fabricated = withAsset(
    Object.freeze({ ...base.artworkLineage.exactAsset, version: "fabricated-v99" }),
    base.artworkLineage.exactAsset,
  );
  const stale = withAsset(base.artworkLineage.exactAsset, base.artworkLineage.exactAsset, {
    disposition: "AUTHORITATIVE_DENIAL",
  });
  const crossTenant = Object.freeze({ ...base, artworkLineage: Object.freeze({ ...base.artworkLineage, tenantId: "tenant-b" }) });
  const conflicting = Object.freeze({
    disposition: "AUTHORITATIVE_ALLOW",
    candidates: Object.freeze([base, Object.freeze({ ...base, disposition: "AUTHORITATIVE_DENIAL" })]),
    reason: "CURRENT_COMPATIBLE_CANDIDATE",
    authorityProvenance: base.authorityProvenance,
  });
  for (const productEnumeration of [
    candidateEnumerationResult(missing),
    candidateEnumerationResult(fabricated),
    candidateEnumerationResult(stale, "AUTHORITATIVE_DENIAL"),
    candidateEnumerationResult(crossTenant),
    conflicting,
  ]) {
    const fixture = candidateAuthorityAdapterFixture({ productEnumeration });
    assert.equal((await fixture.adapter.artworkForProduct(
      context,
      productFirstQuery,
      relationshipReadContract(),
    )).disposition, "AUTHORITATIVE_DENIAL");
  }
});

test("F11 source-native F08/F09 authority rejects absent conflicting inactive insufficient tenant lineage and synthetic claims", async () => {
  const base = qualificationCandidate();
  const synthetic = qualificationCandidate(candidateEnumerationRelationship(), {
    qualification: Object.freeze({
      ...base.qualification,
      decision: compatibilityDecision({
        evidence: Object.freeze([qualificationEvidence({ source: "SYNTHETIC_TEST" })]),
      }),
      authority: Object.freeze({ compatible: true, reason: "CURRENT_COMPATIBLE" }),
    }),
  });
  const cases = [
    { assetAuthorityBinding: Object.freeze({ ok: false, code: "NOT_FOUND" }) },
    { assetAuthorityBinding: Object.freeze({
      ok: true,
      value: assetAuthoritySnapshotFor(base, { event: { resultingVersion: 99 } }),
    }) },
    { qualificationAuthority: Object.freeze({
      ok: true,
      value: qualificationAuthorityFor(base, { lifecycle: "INVALIDATED" }),
    }) },
    { qualificationAuthority: Object.freeze({
      ok: true,
      value: qualificationAuthorityFor(base, { qualificationPersistenceVersion: 99 }),
    }) },
    { assetAuthorityBinding: Object.freeze({
      ok: true,
      value: assetAuthoritySnapshotFor(base, { binding: { tenantId: "tenant-b" } }),
    }) },
    { assetAuthorityBinding: Object.freeze({
      ok: true,
      value: assetAuthoritySnapshotFor(base, { binding: { masterId: "wrong-master" } }),
    }) },
    { productEnumeration: candidateEnumerationResult(synthetic) },
  ];
  for (const overrides of cases) {
    const fixture = candidateAuthorityAdapterFixture(overrides);
    const result = await fixture.adapter.artworkForProduct(
      context,
      productFirstQuery,
      relationshipReadContract(),
    );
    assert.equal(result.disposition, "AUTHORITATIVE_DENIAL");
  }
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
            rightsAssessmentId: "rights-a",
            qualificationId: "qualification-a",
            masterAuthority: Object.freeze({ tenantId: "tenant-a", masterId: "master-a", versionRef: "master-a-v3" }),
            rightsAuthority: Object.freeze({ tenantId: "tenant-a", assessmentId: "rights-a", decisionAuthorityReference: "rights-authority-a", decisionVersion: 7 }),
            qualificationAuthority: Object.freeze({ tenantId: "tenant-a", qualificationId: "qualification-a", qualificationVersion: "qualification-v9" }),
          }),
        }) });
      },
    },
  });
  const result = await adapter.readEligibility(context, candidate());
  assert.equal(result.disposition, "AUTHORITATIVE_ALLOW");
  for (const expected of [
    ref("gallery-asset-authority-binding", "binding-asset-a", "2"),
    ref("qualification-authority", "qualification-authority-decision-a", "4"),
    ref("NRDC-MOD-0016", "master-a", "master-a-v3"),
    ref("rights-authority-a", "rights-a", "7"),
  ]) {
    assert.ok(result.authorityProvenance.some((value) => JSON.stringify(value) === JSON.stringify(expected)));
  }
  assert.deepEqual(dependencies.calls.map(([name]) => name), [
    "product-enumeration",
    "asset-authority-binding",
    "qualification-authority",
    "eligibility",
  ]);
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
            qualificationCoverageKey: "synthetic-coverage-key",
            rightsAssessmentId: "rights-a",
            qualificationId: "qualification-a",
            masterAuthority: Object.freeze({ tenantId: "tenant-a", masterId: "master-a", versionRef: "master-a-v3" }),
            rightsAuthority: Object.freeze({ tenantId: "tenant-a", assessmentId: "rights-a", decisionAuthorityReference: "rights-authority-a", decisionVersion: 7 }),
            qualificationAuthority: Object.freeze({ tenantId: "tenant-a", qualificationId: "qualification-a", qualificationVersion: "qualification-v9" }),
          }),
        }) });
      },
    },
  });
  assert.equal((await adapter.readEligibility(context, candidate())).disposition, "AUTHORITATIVE_DENIAL");
  assert.equal((await adapter.readEligibility(context, candidate({
    artwork: Object.freeze({ ...artworkLineage, tenantId: "tenant-b" }),
  }))).disposition, "AUTHORITATIVE_DENIAL");
  assert.equal(eligibilityCalls, 1);
});

test("F11 Gallery eligibility conversion requires native owning records and rejects missing fabricated stale conflicting and cross-tenant authority", async () => {
  const baseEvidence = Object.freeze({
    tenantId: "tenant-a",
    masterId: "master-a",
    masterVersion: 3,
    masterVersionRef: "master-a-v3",
    assetId: "asset-a",
    lineageEvidence: Object.freeze({ ...galleryEvidence("eligibility-lineage"), version: "fabricated-v99" }),
    rightsEvidence: galleryEvidence("eligibility-rights"),
    qualificationEvidence: galleryEvidence("eligibility-qualification"),
    qualificationCoverageKey: "synthetic-coverage-key",
    rightsAssessmentId: "rights-a",
    qualificationId: "qualification-a",
    masterAuthority: Object.freeze({ tenantId: "tenant-a", masterId: "master-a", versionRef: "master-a-v3" }),
    rightsAuthority: Object.freeze({ tenantId: "tenant-a", assessmentId: "rights-a", decisionAuthorityReference: "rights-authority-a", decisionVersion: 7 }),
    qualificationAuthority: Object.freeze({ tenantId: "tenant-a", qualificationId: "qualification-a", qualificationVersion: "qualification-v9" }),
  });
  const cases = [
    Object.freeze({ ...baseEvidence, qualificationAuthority: Object.freeze({ ...baseEvidence.qualificationAuthority, qualificationVersion: undefined }) }),
    Object.freeze({ ...baseEvidence, rightsAuthority: Object.freeze({ ...baseEvidence.rightsAuthority, decisionVersion: 0 }) }),
    Object.freeze({ ...baseEvidence, masterAuthority: Object.freeze({ ...baseEvidence.masterAuthority, tenantId: "tenant-b" }) }),
    Object.freeze({ ...baseEvidence, masterAuthority: Object.freeze({ ...baseEvidence.masterAuthority, masterId: "wrong-master" }) }),
    Object.freeze({ ...baseEvidence, masterAuthority: Object.freeze({ ...baseEvidence.masterAuthority, versionRef: "wrong-version" }) }),
    Object.freeze({ ...baseEvidence, rightsAuthority: Object.freeze({ ...baseEvidence.rightsAuthority, assessmentId: "wrong-rights" }) }),
    Object.freeze({ ...baseEvidence, qualificationAuthority: Object.freeze({ ...baseEvidence.qualificationAuthority, qualificationId: "wrong-qualification" }) }),
    Object.freeze({ ...baseEvidence, rightsAuthority: Object.freeze({ ...baseEvidence.rightsAuthority, decisionAuthorityReference: " " }) }),
    Object.freeze({ ...baseEvidence, qualificationAuthority: Object.freeze({ ...baseEvidence.qualificationAuthority, qualificationVersion: " " }) }),
  ];
  for (const evidenceValue of cases) {
    const dependencies = governedGalleryDependencies();
    const adapter = new ProductTruthCatalogGalleryEligibilityAuthorityAdapter({
      ...dependencies,
      eligibility: { async evaluateForPurpose() { return Object.freeze({ ok: true, value: Object.freeze({
        identity: artworkIdentity,
        product: governedBinding,
        purpose: "CUSTOMER_PRESENTATION",
        decision: Object.freeze({ status: "ELIGIBLE", eligible: true }),
        evidence: evidenceValue,
      }) }); } },
    });
    assert.equal((await adapter.readEligibility(context, candidate())).disposition, "AUTHORITATIVE_DENIAL");
  }
  for (const mapping of [governedMapping({ lifecycle: "STALE" }), governedMapping({ lifecycle: "CONFLICTING" })]) {
    const dependencies = governedGalleryDependencies({ mappingRead: Object.freeze({ status: "FOUND", mappings: Object.freeze([mapping]) }) });
    const adapter = new ProductTruthCatalogGalleryEligibilityAuthorityAdapter({
      ...dependencies,
      eligibility: { async evaluateForPurpose() { throw new Error("must not run"); } },
    });
    assert.equal((await adapter.readEligibility(context, candidate())).disposition, "AUTHORITATIVE_DENIAL");
  }
});

test("publication adapter independently enforces exact published authority", async () => {
  const history = Object.freeze([Object.freeze({
    tenantId: "tenant-a",
    eventId: "publication-event-a",
    authorityId: "publication-a",
    masterId: "master-a",
    masterVersion: 3,
    assetId: "asset-a",
    operationId: "publication-operation-a",
    requestFingerprint: "publication-fingerprint-a",
    subjectId: "operator-a",
    action: "PUBLISH",
    resultingState: "PUBLISHED",
    resultingVersion: 4,
    provenance: galleryEvidence("publication"),
    createdAt: evaluatedAt,
  })]);
  const publishedView = Object.freeze({
    established: true,
    state: "PUBLISHED",
    authority: Object.freeze({
      tenantId: "tenant-a",
      authorityId: "publication-a",
      masterId: "master-a",
      masterVersion: 3,
      assetId: "asset-a",
      state: "PUBLISHED",
      version: 4,
      createdAt: evaluatedAt,
      updatedAt: evaluatedAt,
    }),
    history,
  });
  const adapter = new ProductTruthCatalogGalleryPublicationAuthorityAdapter({
    publication: { async read() { return Object.freeze({ ok: true, value: publishedView }); } },
  });
  const allowed = await adapter.readPublication(context, candidate());
  assert.equal(allowed.disposition, "AUTHORITATIVE_ALLOW");
  assert.ok(allowed.authorityProvenance.some((value) =>
    JSON.stringify(value) === JSON.stringify(ref("publication-a", "publication-event-a", "4"))));

  for (const state of ["NOT_PUBLISHED", "WITHDRAWN"]) {
    const deniedAdapter = new ProductTruthCatalogGalleryPublicationAuthorityAdapter({
      publication: { async read() { return Object.freeze({ ok: true, value: Object.freeze({
        ...publishedView,
        state,
        authority: Object.freeze({ ...publishedView.authority, state }),
      }) }); } },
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
    });
    assert.equal((await adapter.readPublication(context, candidate())).disposition, disposition);
  }
});

test("F11 publication conversion uses its governing event and rejects missing fabricated conflicting stale and cross-tenant authority", async () => {
  const base = structuredClone(f10CustomerPresentationEvidence.publication);
  const cases = [
    { ...base, history: [{ ...base.history[0], eventId: "" }] },
    { ...base, history: [{ ...base.history[0], resultingVersion: 99, provenance: { ...base.history[0].provenance, version: "99" } }] },
    { ...base, history: [...base.history, { ...base.history[0], eventId: "conflict", resultingState: "WITHDRAWN" }] },
    { ...base, state: "WITHDRAWN", authority: { ...base.authority, state: "WITHDRAWN" } },
    { ...base, authority: { ...base.authority, tenantId: "tenant-b" }, history: [{ ...base.history[0], tenantId: "tenant-b" }] },
  ];
  for (const view of cases) {
    const adapter = new ProductTruthCatalogGalleryPublicationAuthorityAdapter({
      publication: { async read() { return Object.freeze({ ok: true, value: Object.freeze(view) }); } },
    });
    assert.equal((await adapter.readPublication(context, candidate())).disposition, "AUTHORITATIVE_DENIAL");
  }
});

test("F10 Catalog presentation adapter consumes atomic orchestration evidence with no secondary provenance read", async () => {
  const dependencies = governedGalleryDependencies();
  const adapter = new ProductTruthCatalogCustomerPresentationAuthorityAdapter({
    ...dependencies,
    presentation: {
      async projectWithEvidence(input) {
        dependencies.calls.push(["presentation", input]);
        return authoritativePresentationWithEvidence;
      },
    },
  });
  const result = await adapter.readPresentation(context, candidate());
  assert.equal(result.disposition, "AUTHORITATIVE_ALLOW");
  assert.equal(result.presentation.presentationId, "presentation-a");
  for (const authority of [
    ref("gallery-asset-authority-binding", "binding-asset-a", "2"),
    ref("qualification-authority", "qualification-authority-decision-a", "4"),
    ref("NRDC-MOD-0016", "master-a", "master-a-v3"),
    ref("human-rights-authority", "rights-a", "1"),
    ref("publication-a", "publication-event-a", "1"),
    ref("presentation-a", "presentation-event-a", "1"),
  ]) {
    assert.ok(result.authorityProvenance.some((value) => JSON.stringify(value) === JSON.stringify(authority)));
  }
  assert.deepEqual(dependencies.calls.map(([name]) => name), [
    "product-enumeration",
    "asset-authority-binding",
    "qualification-authority",
    "presentation",
  ]);
  assert.deepEqual(dependencies.calls[3][1].product, governedBinding);
  assert.doesNotMatch(ProductTruthCatalogCustomerPresentationAuthorityAdapter.toString(), /readPresentationProvenance/);
});

test("customer presentation adapter rejects lineage mismatch and missing provenance", async () => {
  for (const projected of [
    Object.freeze({ ok: true, value: Object.freeze({
      ...authoritativePresentationWithEvidence.value,
      presentation: Object.freeze({
        ...authoritativePresentation.value,
        lineage: Object.freeze({ ...authoritativePresentation.value.lineage, assetId: "asset-b" }),
      }),
    }) }),
    Object.freeze({ ok: true, value: Object.freeze({
      ...authoritativePresentationWithEvidence.value,
      evidence: Object.freeze({
        ...authoritativeOrchestrationEvidence,
        presentation: Object.freeze({ ...authoritativeOrchestrationEvidence.presentation, history: Object.freeze([]) }),
      }),
    }) }),
  ]) {
    const dependencies = governedGalleryDependencies();
    const adapter = new ProductTruthCatalogCustomerPresentationAuthorityAdapter({
      ...dependencies,
      presentation: { async projectWithEvidence() { return projected; } },
    });
    assert.equal((await adapter.readPresentation(context, candidate())).disposition, "AUTHORITATIVE_DENIAL");
  }
});

test("F11 customer-presentation conversion uses atomic owning records and rejects missing fabricated conflicting stale and cross-tenant authority", async () => {
  const base = authoritativeOrchestrationEvidence;
  const cases = [
    Object.freeze({ ...base, qualification: Object.freeze({ ...base.qualification, value: Object.freeze({ ...base.qualification.value, qualificationVersion: undefined }) }) }),
    Object.freeze({ ...base, qualification: Object.freeze({ ...base.qualification, value: Object.freeze({ ...base.qualification.value, qualificationVersion: undefined, provenance: Object.freeze({ ...base.qualification.value.provenance, version: "fabricated-v99" }) }) }) }),
    Object.freeze({ ...base, publication: Object.freeze({ ...base.publication, history: Object.freeze([...base.publication.history, Object.freeze({ ...base.publication.history[0], eventId: "conflict", resultingState: "WITHDRAWN" })]) }) }),
    Object.freeze({ ...base, qualification: Object.freeze({ ...base.qualification, value: Object.freeze({ ...base.qualification.value, status: "SUPERSEDED" }) }) }),
    Object.freeze({ ...base, presentation: Object.freeze({ ...base.presentation, history: Object.freeze([Object.freeze({ ...base.presentation.history[0], tenantId: "tenant-b" })]) }) }),
  ];
  for (const evidenceValue of cases) {
    const dependencies = governedGalleryDependencies();
    const adapter = new ProductTruthCatalogCustomerPresentationAuthorityAdapter({
      ...dependencies,
      presentation: { async projectWithEvidence() { return Object.freeze({
        ok: true,
        value: Object.freeze({ presentation: authoritativePresentation.value, evidence: evidenceValue }),
      }); } },
    });
    assert.equal((await adapter.readPresentation(context, candidate())).disposition, "AUTHORITATIVE_DENIAL");
  }
});

test("governed mapping failures block both downstream Gallery adapters before predecessor calls", async () => {
  const cases = [
    [{ status: "NOT_FOUND", mappings: [] }, "CANONICAL_ABSENCE"],
    [{ status: "UNAVAILABLE", mappings: [] }, "INFRASTRUCTURE_UNAVAILABLE"],
    [{
      status: "FOUND",
      mappings: [
        governedMapping(),
        governedMapping(),
      ],
    }, "AUTHORITATIVE_DENIAL"],
    [{
      status: "FOUND",
      mappings: [governedMapping({
        evidence: Object.freeze([governedMappingEvidence({
          observedAt: new Date(Date.parse(context.evaluatedAt) + 86400000).toISOString(),
          freshUntil: new Date(Date.parse(context.evaluatedAt) + 172800000).toISOString(),
        })]),
      })],
    }, "AUTHORITATIVE_DENIAL"],
    ...[
      governedMapping({ lifecycle: "STALE" }),
      governedMapping({ lifecycle: "WITHDRAWN" }),
      governedMapping({ evidence: Object.freeze([governedMappingEvidence({ state: "CONFLICTING" })]) }),
      governedMapping({ evidence: Object.freeze([governedMappingEvidence({ source: "SYNTHETIC_TEST" })]) }),
      governedMapping({ dependencyProvenance: Object.freeze([]) }),
      governedMapping({ applicability: Object.freeze([]) }),
    ].map((mapping) => [
      { status: "FOUND", mappings: [mapping] },
      "AUTHORITATIVE_DENIAL",
    ]),
  ];

  for (const [mappingRead, expected] of cases) {
    const dependencies = governedGalleryDependencies({ mappingRead });
    let eligibilityCalls = 0;
    let presentationCalls = 0;

    const eligibility = new ProductTruthCatalogGalleryEligibilityAuthorityAdapter({
      ...dependencies,
      eligibility: {
        async evaluateForPurpose() {
          eligibilityCalls += 1;
          throw new Error("must not run");
        },
      },
    });

    const presentation = new ProductTruthCatalogCustomerPresentationAuthorityAdapter({
      ...dependencies,
      presentation: {
        async projectWithEvidence() {
          presentationCalls += 1;
          throw new Error("must not run");
        },
      },
    });

    assert.equal((await eligibility.readEligibility(context, candidate())).disposition, expected);
    assert.equal((await presentation.readPresentation(context, candidate())).disposition, expected);
    assert.equal(eligibilityCalls, 0);
    assert.equal(presentationCalls, 0);
  }
});

test("Gallery adapter infrastructure failures remain unavailable and never become absence", async () => {
  const publication = new ProductTruthCatalogGalleryPublicationAuthorityAdapter({
    publication: { async read() { throw new Error("synthetic publication outage"); } },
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
    presentation: { async projectWithEvidence() { throw new Error("must not run"); } },
  });
  assert.equal((await presentation.readPresentation(context, candidate())).disposition, "INFRASTRUCTURE_UNAVAILABLE");
});

test("all Gallery adapter outputs remain free of downstream commercial authority", async () => {
  const dependencies = governedGalleryDependencies();
  const presentation = new ProductTruthCatalogCustomerPresentationAuthorityAdapter({
    ...dependencies,
    presentation: { async projectWithEvidence() { return authoritativePresentationWithEvidence; } },
  });
  const serialized = JSON.stringify(await presentation.readPresentation(context, candidate()));
  for (const authority of ["price", "inventory", "checkout", "commercialAvailability", "productionAuthorized"]) {
    assert.equal(serialized.includes(authority), false);
  }
});


test("production runtime rejects cross-tenant discovery before persistence", async () => {
  const { composeCatalogProductionRuntime } = await import(
    "../../lib/foundation/catalog-production-runtime.ts"
  );
  const { PrismaClient } = await import("@prisma/client");
  const client = new PrismaClient();

  try {
    const runtime = composeCatalogProductionRuntime(client);
    const foreignContext = { ...context, tenantId: "tenant-b" };

    const artwork = await runtime.discoverProductsForArtwork(
      foreignContext, artworkFirstQuery,
    );
    const product = await runtime.discoverArtworkForProduct(
      foreignContext, productFirstQuery,
    );

    for (const result of [artwork, product]) {
      assert.equal(result.disposition, "AUTHORITATIVE_DENIAL");
      assert.deepEqual(result.matches, []);
      assert.deepEqual(result.authorityBoundary, nonCommercialBoundary);
    }
  } finally {
    await client.$disconnect();
  }
});

test("production mapping reader explicitly reports unavailable authority", async () => {
  const { unavailableCommercialMappingReader } = await import(
    "../../lib/foundation/catalog-runtime-readers.ts"
  );

  assert.deepEqual(await unavailableCommercialMappingReader.readMappings({
    tenantId: context.tenantId,
    productId: productFirstQuery.product.id,
  }), {
    status: "UNAVAILABLE",
    mappings: [],
  });
});

test("production artwork reader preserves source failure dispositions and tenant isolation", async () => {
  const { composeCatalogArtworkReferenceReader } = await import(
    "../../lib/foundation/catalog-runtime-readers.ts"
  );

  for (const disposition of [
    "CANONICAL_ABSENCE",
    "AUTHORITATIVE_DENIAL",
    "INFRASTRUCTURE_UNAVAILABLE",
  ]) {
    const calls = [];
    const reader = composeCatalogArtworkReferenceReader({
      async discoverArtworkAuthorityReferences(query) {
        calls.push(query);
        return {
          disposition,
          references: [],
          authorityProvenance: [],
        };
      },
    });

    const result = await reader.readReferences(context, artworkFirstQuery);
    assert.equal(result.disposition, disposition);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      tenantId: context.tenantId,
      artworkMasterId: artworkFirstQuery.lineage.identity.productionMasterId,
      artworkMasterReferenceVersion: artworkFirstQuery.lineage.identity.productionMasterVersion,
      artworkMasterPersistenceVersion: artworkFirstQuery.lineage.masterVersion,
      exactAssetId: artworkFirstQuery.lineage.identity.assetId,
    });

    const denied = await reader.readReferences(
      { ...context, tenantId: "tenant-b" }, artworkFirstQuery,
    );
    assert.equal(denied.disposition, "AUTHORITATIVE_DENIAL");
    assert.equal(calls.length, 1);
  }
});


test("governed fallback preserves canonical precedence", async () => {
  const { resolveGovernedStaticFallback } = await import(
    "../../lib/catalog/governed-static-fallback.ts"
  );

  for (const canonical of dispositionFixtures) {
    if (canonical.disposition === "CANONICAL_ABSENCE") continue;

    let calls = 0;

    const result = await resolveGovernedStaticFallback(canonical, [
      context,
      { direction: "ARTWORK_FIRST", query: artworkFirstQuery },
      { async readMappings() { calls++; return []; } },
      { getPublishedProduct() { throw new Error("Unexpected lookup"); } },
      { async verifyApproval() { throw new Error("Unexpected approval"); } },
    ]);

    assert.equal(calls, 0);
    assert.equal(result.source, "CANONICAL");
    assert.equal(result.canonical, canonical);
    assert.equal(Object.hasOwn(result, "presentation"), false);
    assert.deepEqual(result.canonical.authorityBoundary, nonCommercialBoundary);
  }
});

test("governed fallback suppresses negative and insufficient authority", async () => {
  const { resolveGovernedStaticFallback } = await import(
    "../../lib/catalog/governed-static-fallback.ts"
  );

  const denied = dispositionFixtures.find(
    ({ disposition }) => disposition === "AUTHORITATIVE_DENIAL",
  );

  for (const reason of [
    "NEGATIVE", "STALE", "WITHDRAWN",
    "CONFLICTING", "INSUFFICIENT_AUTHORITY_EVIDENCE",
  ]) {
    const canonical = Object.freeze({ ...denied, reason });
    let calls = 0;

    const result = await resolveGovernedStaticFallback(canonical, [
      context,
      { direction: "ARTWORK_FIRST", query: artworkFirstQuery },
      { async readMappings() { calls++; return []; } },
      { getPublishedProduct() { throw new Error("Unexpected lookup"); } },
      { async verifyApproval() { throw new Error("Unexpected approval"); } },
    ]);

    assert.equal(calls, 0);
    assert.equal(result.source, "CANONICAL");
    assert.equal(result.canonical, canonical);
  }
});

test("governed fallback rejects arbitrary presentation callbacks", async () => {
  const { resolveGovernedStaticFallback } = await import(
    "../../lib/catalog/governed-static-fallback.ts"
  );

  const canonical = dispositionFixtures.find(
    ({ disposition }) => disposition === "CANONICAL_ABSENCE",
  );

  let calls = 0;

  const result = await resolveGovernedStaticFallback(canonical, async () => {
    calls++;
    return { title: "Unauthorized presentation" };
  });

  assert.equal(calls, 0);
  assert.equal(result.source, "CANONICAL");
  assert.equal(result.canonical, canonical);
  assert.equal(Object.hasOwn(result, "presentation"), false);
  assert.deepEqual(result.canonical.matches, []);
  assert.deepEqual(result.canonical.authorityBoundary, nonCommercialBoundary);
});

test("governed fallback preserves absence when approved presentation is missing", async () => {
  const { resolveGovernedStaticFallback } = await import(
    "../../lib/catalog/governed-static-fallback.ts"
  );

  const canonical = dispositionFixtures.find(
    ({ disposition }) => disposition === "CANONICAL_ABSENCE",
  );

  const result = await resolveGovernedStaticFallback(canonical);

  assert.equal(result.source, "CANONICAL");
  assert.equal(result.canonical, canonical);
  assert.equal(Object.hasOwn(result, "presentation"), false);
});

test("governed fallback fails closed when presentation reader fails", async () => {
  const { resolveGovernedStaticFallback } = await import(
    "../../lib/catalog/governed-static-fallback.ts"
  );

  const canonical = dispositionFixtures.find(
    ({ disposition }) => disposition === "CANONICAL_ABSENCE",
  );

  let calls = 0;

  const result = await resolveGovernedStaticFallback(canonical, [
    { ...context, evaluatedAt: "2026-11-28T12:00:00.000Z" },
    { direction: "ARTWORK_FIRST", query: artworkFirstQuery },
    { async readMappings() {
      calls++;
      throw new Error("Synthetic reader failure");
    } },
    { getPublishedProduct() { throw new Error("Unexpected lookup"); } },
    { async verifyApproval() { return true; } },
  ]);

  assert.equal(calls, 1);
  assert.equal(result.source, "CANONICAL");
  assert.equal(result.canonical, canonical);
  assert.equal(Object.hasOwn(result, "presentation"), false);
});

test("static mapping requires exact approved presentation scope", async () => {
  const { readGovernedStaticPresentation } = await import(
    "../../lib/catalog/governed-static-mapping.ts"
  );

  const access = {
    ...context,
    evaluatedAt: "2026-11-28T12:00:00.000Z",
  };

  const approvalVerifier = { async verifyApproval() { return true; } };

  const scopes = [
    { direction: "ARTWORK_FIRST", query: artworkFirstQuery },
    { direction: "PRODUCT_FIRST", query: productFirstQuery },
  ];

  for (const scope of scopes) {
    const mapping = {
      tenantId: access.tenantId,
      scope,
      staticSlug: "test-only-product",
      mappingAuthority: ref("test-mapping", "mapping-a", "1"),
      approvalEvidence: ref("test-approval", "approval-a", "1"),
      lifecycle: "ACTIVE",
      source: "AUTHORITATIVE",
      observedAt: "2026-11-28T10:00:00.000Z",
      freshUntil: "2026-11-28T14:00:00.000Z",
      applicability: "STATIC_PRESENTATION_ONLY",
    };

    const staticProduct = {
      slug: mapping.staticSlug,
      title: "Test-only presentation",
      description: "Synthetic fixture",
      image: { src: "/test.png", alt: "Test" },
      price: { amount: 9999, currency: "USD" },
      actions: [{ id: "external-purchase" }],
    };

    let catalogCalls = 0;

    const catalog = {
      getPublishedProduct(slug) {
        catalogCalls++;
        assert.equal(slug, mapping.staticSlug);
        return staticProduct;
      },
    };

    const rejected = [
      [],
      [mapping, mapping],
      [{ ...mapping, tenantId: "tenant-b" }],
      [{ ...mapping, scope: scopes.find((item) => item !== scope) }],
      [{ ...mapping, lifecycle: "STALE" }],
      [{ ...mapping, lifecycle: "WITHDRAWN" }],
      [{ ...mapping, lifecycle: "CONFLICTING" }],
      [{ ...mapping, source: "SYNTHETIC_TEST" }],
      [{ ...mapping, applicability: "COMMERCIAL" }],
      [{ ...mapping, observedAt: "2026-11-28T13:00:00.000Z" }],
      [{ ...mapping, freshUntil: "2026-11-28T11:00:00.000Z" }],
      [{ ...mapping, freshUntil: "invalid" }],
      [{ ...mapping, staticSlug: "" }],
      [{ ...mapping, staticSlug: " test-only-product" }],
      [{ ...mapping, approvalEvidence: undefined }],
      [{ ...mapping, mappingAuthority: undefined }],
    ];

    for (const records of rejected) {
      const result = await readGovernedStaticPresentation(
        access, scope,
        { async readMappings() { return records; } },
        catalog, approvalVerifier,
      );

      assert.equal(result, undefined);
    }

    assert.equal(catalogCalls, 0);

    const reader = {
      async readMappings() { return [mapping]; },
    };

    const result = await readGovernedStaticPresentation(
      access, scope, reader, catalog, approvalVerifier,
    );

    assert.equal(catalogCalls, 1);
    assert.equal(result.slug, mapping.staticSlug);
    assert.equal(result.title, staticProduct.title);
    assert.deepEqual(result.mappingAuthority, mapping.mappingAuthority);
    assert.deepEqual(result.approvalEvidence, mapping.approvalEvidence);

    for (const prohibited of [
      "price", "actions", "availability", "inventory",
      "compatibility", "checkout", "production",
    ]) {
      assert.equal(Object.hasOwn(result, prohibited), false);
    }

    assert.equal(await readGovernedStaticPresentation(
      access, scope, reader,
      { getPublishedProduct() { return undefined; } }, approvalVerifier,
    ), undefined);

    assert.equal(await readGovernedStaticPresentation(
      access, scope, reader,
      { getPublishedProduct() {
        return { ...staticProduct, slug: "different-product" };
      } }, approvalVerifier,
    ), undefined);

    assert.equal(await readGovernedStaticPresentation(
      access, scope,
      { async readMappings() { throw new Error("Unavailable"); } },
      catalog, approvalVerifier,
    ), undefined);

    assert.equal(catalogCalls, 1);

    let approvalCalls = 0;
    let mappingCalls = 0;

    const trackedReader = {
      async readMappings() {
        mappingCalls++;
        return [mapping];
      },
    };

    assert.equal(await readGovernedStaticPresentation(
      access, scope, trackedReader, catalog,
    ), undefined);

    assert.equal(mappingCalls, 0);

    assert.equal(await readGovernedStaticPresentation(
      { ...access, tenantId: "foreign-tenant" },
      scope, trackedReader, catalog, approvalVerifier,
    ), undefined);

    assert.equal(mappingCalls, 0);

    assert.equal(await readGovernedStaticPresentation(
      access, scope, trackedReader, catalog,
      { async verifyApproval() {
        approvalCalls++;
        return false;
      } },
    ), undefined);

    assert.equal(approvalCalls, 1);

    assert.equal(await readGovernedStaticPresentation(
      access, scope, trackedReader, catalog,
      { async verifyApproval() {
        throw new Error("Approval authority unavailable");
      } },
    ), undefined);

    assert.equal(catalogCalls, 1);

    const offsetMapping = {
      ...mapping,
      observedAt: "2026-11-28T02:00:00-08:00",
      freshUntil: "2026-11-28T06:00:00-08:00",
    };

    const offsetResult = await readGovernedStaticPresentation(
      access, scope,
      { async readMappings() { return [offsetMapping]; } },
      catalog, approvalVerifier,
    );

    assert.equal(offsetResult.slug, mapping.staticSlug);
    assert.equal(catalogCalls, 2);

    for (const observedAt of [
      "2026-11-28T10:00:00-00:00",
      "2026-11-28T10:00:00+14:01",
      "2026-02-30T10:00:00Z",
    ]) {
      assert.equal(await readGovernedStaticPresentation(
        access, scope,
        { async readMappings() {
          return [{ ...mapping, observedAt }];
        } },
        catalog, approvalVerifier,
      ), undefined);
    }

    assert.equal(catalogCalls, 2);
  }
});


test("integrated fallback preserves authority boundaries", async () => {
  const { resolveGovernedStaticFallback } = await import(
    "../../lib/catalog/governed-static-fallback.ts"
  );

  const access = {
    ...context,
    evaluatedAt: "2026-11-28T12:00:00.000Z",
  };

  for (const scope of [
    { direction: "ARTWORK_FIRST", query: artworkFirstQuery },
    { direction: "PRODUCT_FIRST", query: productFirstQuery },
  ]) {
    const mapping = {
      tenantId: access.tenantId,
      scope,
      staticSlug: "test-only-product",
      mappingAuthority: ref("test-mapping", "mapping-a", "1"),
      approvalEvidence: ref("test-approval", "approval-a", "1"),
      lifecycle: "ACTIVE",
      source: "AUTHORITATIVE",
      observedAt: "2026-11-28T10:00:00.000Z",
      freshUntil: "2026-11-28T14:00:00.000Z",
      applicability: "STATIC_PRESENTATION_ONLY",
    };

    for (const canonical of dispositionFixtures) {
      for (const approved of [false, true]) {
        let mappingCalls = 0;
        let approvalCalls = 0;
        let catalogCalls = 0;

        const result = await resolveGovernedStaticFallback(
          canonical,
          [
            access,
            scope,
            {
              async readMappings() {
                mappingCalls++;
                return [mapping];
              },
            },
            {
              getPublishedProduct(slug) {
                catalogCalls++;
                assert.equal(slug, mapping.staticSlug);
                return {
                  slug,
                  title: "Test-only presentation",
                  image: { src: "/test.png", alt: "Test" },
                  price: { amount: 9999, currency: "USD" },
                  actions: [{ id: "external-purchase" }],
                };
              },
            },
            {
              async verifyApproval() {
                approvalCalls++;
                return approved;
              },
            },
          ],
        );

        assert.equal(result.canonical, canonical);
        assert.deepEqual(
          result.canonical.authorityBoundary,
          nonCommercialBoundary,
        );

        if (canonical.disposition !== "CANONICAL_ABSENCE") {
          assert.equal(mappingCalls, 0);
          assert.equal(approvalCalls, 0);
          assert.equal(catalogCalls, 0);
          assert.equal(result.source, "CANONICAL");
          continue;
        }

        assert.equal(mappingCalls, 1);
        assert.equal(approvalCalls, 1);

        if (!approved) {
          assert.equal(catalogCalls, 0);
          assert.equal(result.source, "CANONICAL");
          continue;
        }

        assert.equal(catalogCalls, 1);
        assert.equal(result.source, "APPROVED_STATIC_PRESENTATION");
        assert.equal(result.presentation.slug, mapping.staticSlug);
        assert.equal(Object.hasOwn(result.presentation, "price"), false);
        assert.equal(Object.hasOwn(result.presentation, "actions"), false);
        assert.deepEqual(result.canonical.matches, []);
      }
    }
  }
});


test("production governed fallback preserves tenant denial", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const {
    composeCatalogProductionRuntime,
    composeGovernedCatalogProductionRuntime,
  } = await import("../../lib/foundation/catalog-production-runtime.ts");

  const client = new PrismaClient();

  try {
    const canonical = composeCatalogProductionRuntime(client);
    const governed = composeGovernedCatalogProductionRuntime(client);

    const foreignContext = {
      ...context,
      tenantId: "foreign-tenant",
    };

    for (const [method, query] of [
      ["discoverProductsForArtwork", artworkFirstQuery],
      ["discoverArtworkForProduct", productFirstQuery],
    ]) {
      const expected = await canonical[method](foreignContext, query);
      const result = await governed[method](foreignContext, query);

      assert.equal(expected.disposition, "AUTHORITATIVE_DENIAL");
      assert.equal(result.source, "CANONICAL");
      assert.deepEqual(result.canonical, expected);
      assert.deepEqual(result.canonical.matches, []);
      assert.deepEqual(
        result.canonical.authorityBoundary,
        nonCommercialBoundary,
      );
      assert.equal(Object.hasOwn(result, "presentation"), false);
    }
  } finally {
    await client.$disconnect();
  }
});
