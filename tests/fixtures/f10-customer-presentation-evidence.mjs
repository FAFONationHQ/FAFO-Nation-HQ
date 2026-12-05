const freeze = (value) => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested);
    Object.freeze(value);
  }
  return value;
};

const recordedAt = "2026-11-28T10:00:00.000Z";

const access = {
  tenantId: "tenant-a",
  authorization: { subjectId: "operator-a", permissions: ["custom-shop.operate"] },
};

const identity = {
  designId: "design-a",
  nationalEditionId: "edition-us",
  productionMasterId: "master-a",
  productionMasterVersion: "master-a-v3",
  assetId: "asset-a",
};

const product = {
  catalogProductId: "product-a",
  nationalEditionId: "edition-us",
  productionConfigurationId: "configuration-a",
  productionMethodId: "method-dtg-a",
  productionSurfaceId: "surface-front",
};

const qualificationCoverageKey = [
  identity.designId,
  identity.nationalEditionId,
  identity.productionMasterId,
  identity.productionMasterVersion,
  "-",
  identity.assetId,
  product.catalogProductId,
  "-",
  product.nationalEditionId,
  product.productionConfigurationId,
  product.productionMethodId,
  product.productionSurfaceId,
].join("|");

const evidence = {
  evidenceReference: "asset-lineage-evidence",
  authorityReference: "asset-lineage-authority",
  recordedAt,
};

const lineage = {
  design: { tenantId: access.tenantId, designId: identity.designId, createdAt: recordedAt },
  master: {
    tenantId: access.tenantId,
    masterId: identity.productionMasterId,
    designId: identity.designId,
    nationalEditionId: identity.nationalEditionId,
    currentVersion: 3,
    createdAt: recordedAt,
  },
  version: {
    tenantId: access.tenantId,
    masterId: identity.productionMasterId,
    version: 3,
    versionRef: identity.productionMasterVersion,
    lifecycle: "ACTIVE",
    provenance: evidence,
    createdAt: recordedAt,
  },
  asset: {
    tenantId: access.tenantId,
    identity,
    masterVersion: 3,
    role: "PRESENTATION_ASSET",
    checksum: "sha256:abc123",
    mimeType: "image/png",
    byteSize: 1024n,
    storageReference: "synthetic-storage-a",
    provenance: evidence,
    createdAt: recordedAt,
  },
};

const rights = {
  contractVersion: "NRDC-RIGHTS-1",
  tenantId: access.tenantId,
  identity,
  purpose: "CUSTOMER_PRESENTATION",
  usageDecision: "ALLOW",
  restrictionCodes: [],
  requiredConsentPurposes: ["CUSTOM_SHOP_GALLERY"],
  consent: [{ purpose: "CUSTOM_SHOP_GALLERY", status: "GRANTED", decidedAt: recordedAt, policyVersion: "policy-v1" }],
  provenance: {
    evidenceReference: "rights-evidence",
    authorityReference: "human-rights-authority",
    recordedAt,
  },
  decisionReasons: [],
  decisionAuthorityReference: "human-rights-authority",
  decisionVersion: 1,
};

const qualification = {
  tenantId: access.tenantId,
  identity,
  product,
  status: "QUALIFIED",
  qualificationVersion: "qualification-v9",
  evidence: [{
    evidence: { authority: "qualification-evidence", id: "evidence-a", version: "2" },
    state: "CURRENT",
    observedAt: recordedAt,
    freshUntil: "2026-12-28T10:00:00.000Z",
    source: "AUTHORITATIVE",
    alphaPreflight: { authority: "alpha-preflight", id: "alpha-a", version: "1" },
    providerCapability: { authority: "provider-capability", id: "dtg-cotton", version: "4" },
    governedLifecycle: { authority: "evidence-lifecycle", id: "lifecycle-a", version: "1" },
  }],
  provenance: { evidenceReference: "qualification-evidence", authorityReference: "NRDC-MOD-0046", recordedAt },
};

const eligibility = {
  tenantId: access.tenantId,
  identity,
  product,
  purpose: "CUSTOMER_PRESENTATION",
  decision: { status: "ELIGIBLE", eligible: true, reasons: [] },
  evidence: {
    tenantId: access.tenantId,
    designId: identity.designId,
    nationalEditionId: identity.nationalEditionId,
    masterId: identity.productionMasterId,
    masterVersion: 3,
    masterVersionRef: identity.productionMasterVersion,
    assetId: identity.assetId,
    lineageEvidence: evidence,
    rightsEvidence: rights.provenance,
    qualificationEvidence: qualification.provenance,
    qualificationCoverageKey,
  },
};

const publication = {
  established: true,
  state: "PUBLISHED",
  authority: {
    tenantId: access.tenantId,
    authorityId: "publication-a",
    masterId: identity.productionMasterId,
    masterVersion: 3,
    assetId: identity.assetId,
    state: "PUBLISHED",
    version: 1,
  },
  history: [{
    tenantId: access.tenantId,
    eventId: "publication-event-a",
    authorityId: "publication-a",
    masterId: identity.productionMasterId,
    masterVersion: 3,
    assetId: identity.assetId,
    operationId: "publication-operation-a",
    requestFingerprint: "fingerprint-a",
    subjectId: access.authorization.subjectId,
    action: "PUBLISH",
    resultingState: "PUBLISHED",
    resultingVersion: 1,
    provenance: { evidenceReference: "publication-evidence", authorityReference: "publication-authority", recordedAt },
    createdAt: recordedAt,
  }],
};

const presentation = {
  presentation: {
    tenantId: access.tenantId,
    presentationId: "presentation-a",
    mediaId: "media-a",
    masterId: identity.productionMasterId,
    masterVersion: 3,
    assetId: identity.assetId,
    state: "READY",
    version: 1,
    title: "Customer-safe synthetic fixture",
    accessibilityKind: "INFORMATIVE",
    altText: "A synthetic product artwork fixture.",
    role: "PRIMARY",
    displayOrder: 1,
    locale: "en-CA",
    createdAt: recordedAt,
    updatedAt: recordedAt,
  },
  history: [{
    tenantId: access.tenantId,
    eventId: "presentation-event-a",
    presentationId: "presentation-a",
    masterId: identity.productionMasterId,
    masterVersion: 3,
    assetId: identity.assetId,
    operationId: "presentation-operation-a",
    requestFingerprint: "presentation-fingerprint-a",
    subjectId: access.authorization.subjectId,
    action: "MARK_READY",
    resultingState: "READY",
    resultingVersion: 1,
    metadataSnapshot: {
      title: "Customer-safe synthetic fixture",
      accessibilityKind: "INFORMATIVE",
      altText: "A synthetic product artwork fixture.",
      role: "PRIMARY",
      displayOrder: 1,
      locale: "en-CA",
    },
    provenance: { evidenceReference: "presentation-evidence", authorityReference: "gallery-presentation", recordedAt },
    createdAt: recordedAt,
  }],
};

const mismatched = { ...lineage, asset: { ...lineage.asset, identity: { ...identity, assetId: "asset-b" } } };
const stale = { ...qualification, evidence: [{ ...qualification.evidence[0], state: "STALE" }] };
const conflicting = {
  ...publication,
  history: [...publication.history, { ...publication.history[0], eventId: "publication-event-b", action: "WITHDRAW", resultingState: "WITHDRAWN" }],
};
const crossTenant = { ...lineage, asset: { ...lineage.asset, tenantId: "tenant-b" } };

export const f10CustomerPresentationEvidence = freeze({
  access,
  identity,
  product,
  evidence,
  lineage,
  rights,
  qualification,
  eligibility,
  publication,
  presentation,
});

export const f10CustomerPresentationNegativeEvidence = freeze({
  missing: { publication: undefined, presentation: undefined },
  mismatched: { lineage: mismatched },
  stale: { qualification: stale },
  conflicting: { publication: conflicting },
  crossTenant: { lineage: crossTenant },
});

export const f11SourceNativeProvenanceSources = freeze({
  master: {
    kind: "MASTER_VERSION",
    tenantId: lineage.version.tenantId,
    masterId: lineage.version.masterId,
    versionRef: lineage.version.versionRef,
  },
  rights: {
    kind: "RIGHTS_DECISION",
    tenantId: rights.tenantId,
    assessmentId: "rights-a",
    decisionAuthorityReference: rights.decisionAuthorityReference,
    decisionVersion: rights.decisionVersion,
  },
  assetBinding: {
    kind: "ASSET_AUTHORITY_BINDING",
    tenantId: access.tenantId,
    bindingId: "asset-binding-a",
    bindingVersion: 2,
  },
  qualificationAuthority: {
    kind: "QUALIFICATION_AUTHORITY",
    tenantId: access.tenantId,
    authorityId: "qualification-authority-a",
    authorityVersion: 4,
  },
  publication: {
    kind: "PUBLICATION_EVENT",
    tenantId: publication.history[0].tenantId,
    authorityId: publication.history[0].authorityId,
    eventId: publication.history[0].eventId,
    resultingVersion: publication.history[0].resultingVersion,
  },
  presentation: {
    kind: "PRESENTATION_EVENT",
    tenantId: presentation.history[0].tenantId,
    presentationId: presentation.history[0].presentationId,
    eventId: presentation.history[0].eventId,
    resultingVersion: presentation.history[0].resultingVersion,
  },
});
