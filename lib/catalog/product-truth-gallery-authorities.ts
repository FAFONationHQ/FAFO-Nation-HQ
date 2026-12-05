import type { EditorProductBinding } from "../domain/editor.ts";
import { sameRightsIdentity } from "../domain/rights.ts";
import {
  compatibilityAuthority,
  sameCompatibilityDecisionKey,
  type CompatibilityDecisionKey,
} from "../foundation/product-compatibility.ts";
import type {
  ProductDefinitionAuthorityRead,
  ProductQualificationArtworkCandidateQuery,
  ProductQualificationAuthorityCandidate,
  ProductQualificationCandidateReadResult,
  ProductQualificationCandidateRelationship,
  ProductRelationshipReadContract,
  ProductRelationshipReadQuery,
} from "../foundation/prisma-product-truth-repository.ts";
import type {
  QualificationAuthorityReadRepository,
  QualificationAuthorityRecord,
} from "../foundation/prisma-qualification-authority-repository.ts";
import { defineTenantQualifiedIdentity, sameCanonicalIdentity } from "../foundation/product-truth.ts";
import {
  defineFoundationReference,
  exactFoundationId,
  type VersionedFoundationReference,
} from "../foundation/stable-set.ts";
import type {
  ProductBoundCustomerPresentationEvidence,
  ProductBoundCustomerPresentationOrchestrationService,
} from "../gallery/customer-presentation-orchestration.ts";
import type { GalleryEligibilityService } from "../gallery/eligibility-service.ts";
import type {
  GalleryAssetAuthorityBindingRepository,
  GalleryAssetAuthorityBindingSnapshot,
} from "../gallery/asset-authority-binding.ts";
import type { GalleryPublicationAuthorityService } from "../gallery/publication-authority.ts";
import type { GalleryAccess, GalleryRepository } from "../gallery/repository.ts";
import type {
  ArtworkFirstCatalogQuery,
  CatalogAuthorityDisposition,
  CatalogReadContext,
  ProductFirstCatalogQuery,
} from "./port.ts";
import type {
  CatalogCandidateAuthorityReader,
  CatalogCandidateReadResult,
  CatalogCustomerPresentationAuthorityReader,
  CatalogDiscoveryCandidate,
  CatalogGalleryAuthorityReadResult,
  CatalogGalleryEligibilityAuthorityReader,
  CatalogGalleryPublicationAuthorityReader,
  CatalogPresentationAuthorityReadResult,
} from "./product-truth-catalog.ts";

export type GovernedEditorProductBindingApplicability = "GALLERY_CUSTOMER_PRESENTATION";

export type GovernedEditorProductBindingMappingLifecycle =
  | "ACTIVE"
  | "STALE"
  | "WITHDRAWN"
  | "CONFLICTING";

export type GovernedEditorProductBindingEvidence = Readonly<{
  evidence: VersionedFoundationReference;
  state: "CURRENT" | "STALE" | "WITHDRAWN" | "CONFLICTING";
  source: "AUTHORITATIVE" | "SYNTHETIC_TEST";
  observedAt: string;
  freshUntil: string;
}>;

export type GovernedEditorProductBindingMapping = Readonly<{
  mappingId: string;
  tenantId: string;
  mappingAuthority: VersionedFoundationReference;
  lifecycle: GovernedEditorProductBindingMappingLifecycle;
  applicability: readonly GovernedEditorProductBindingApplicability[];
  relationship: ProductQualificationCandidateRelationship;
  binding: EditorProductBinding;
  evidence: readonly GovernedEditorProductBindingEvidence[];
  dependencyProvenance: readonly VersionedFoundationReference[];
}>;

export type GovernedEditorProductBindingMappingLookup = Readonly<{
  tenantId: string;
  productId: string;
}>;

export type GovernedEditorProductBindingMappingReadResult =
  | Readonly<{
      status: "FOUND";
      mappings: readonly [GovernedEditorProductBindingMapping, ...GovernedEditorProductBindingMapping[]];
    }>
  | Readonly<{ status: "NOT_FOUND"; mappings: readonly [] }>
  | Readonly<{ status: "UNAVAILABLE"; mappings: readonly [] }>;

export interface GovernedEditorProductBindingMappingReader {
  readMappings(
    lookup: GovernedEditorProductBindingMappingLookup,
  ): Promise<GovernedEditorProductBindingMappingReadResult>;
}

export type GovernedEditorProductBindingResolutionQuery = Readonly<{
  tenantId: string;
  relationship: ProductQualificationCandidateRelationship;
  applicability: GovernedEditorProductBindingApplicability;
  evaluatedAt: string;
}>;

export type GovernedEditorProductBindingResolutionReason =
  | "TENANT_MISMATCH"
  | "PRODUCT_RELATIONSHIP_MISMATCH"
  | "DEFINITION_VERSION_MISMATCH"
  | "PERSISTENCE_VERSION_MISMATCH"
  | "MAPPING_NOT_APPLICABLE"
  | "MAPPING_STALE"
  | "MAPPING_WITHDRAWN"
  | "MAPPING_CONFLICTING"
  | "SYNTHETIC_MAPPING_EVIDENCE"
  | "INSUFFICIENT_MAPPING_EVIDENCE"
  | "MAPPING_NOT_FOUND"
  | "MAPPING_INFRASTRUCTURE_UNAVAILABLE";

export type GovernedEditorProductBindingAuthorityBoundary = Readonly<{
  compatibilityAuthorized: false;
  galleryEligibilityAuthorized: false;
  publicationAuthorized: false;
  presentationAuthorized: false;
  commercialAvailabilityAuthorized: false;
  pricingApproved: false;
  inventoryAuthorized: false;
  checkoutAuthorized: false;
  productionAuthorized: false;
}>;

export type GovernedEditorProductBindingResolutionResult =
  | Readonly<{
      disposition: "AUTHORITATIVE_ALLOW";
      binding: EditorProductBinding;
      mapping: GovernedEditorProductBindingMapping;
      authorityProvenance: readonly VersionedFoundationReference[];
      authorityBoundary: GovernedEditorProductBindingAuthorityBoundary;
    }>
  | Readonly<{
      disposition: "AUTHORITATIVE_DENIAL" | "CANONICAL_ABSENCE" | "INFRASTRUCTURE_UNAVAILABLE";
      reason: GovernedEditorProductBindingResolutionReason;
      authorityProvenance: readonly VersionedFoundationReference[];
      authorityBoundary: GovernedEditorProductBindingAuthorityBoundary;
    }>;

const IDENTITY_ONLY_AUTHORITY_BOUNDARY: GovernedEditorProductBindingAuthorityBoundary = Object.freeze({
  compatibilityAuthorized: false,
  galleryEligibilityAuthorized: false,
  publicationAuthorized: false,
  presentationAuthorized: false,
  commercialAvailabilityAuthorized: false,
  pricingApproved: false,
  inventoryAuthorized: false,
  checkoutAuthorized: false,
  productionAuthorized: false,
});

const empty = Object.freeze([]) as readonly [];

function failure(
  disposition: "AUTHORITATIVE_DENIAL" | "CANONICAL_ABSENCE" | "INFRASTRUCTURE_UNAVAILABLE",
  reason: GovernedEditorProductBindingResolutionReason,
  authorityProvenance: readonly VersionedFoundationReference[] = empty,
): GovernedEditorProductBindingResolutionResult {
  return Object.freeze({
    disposition,
    reason,
    authorityProvenance: Object.freeze([...authorityProvenance]),
    authorityBoundary: IDENTITY_ONLY_AUTHORITY_BOUNDARY,
  });
}

function positiveVersion(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function relationshipTenantIsExact(
  tenantId: string,
  relationship: ProductQualificationCandidateRelationship,
): boolean {
  return [
    relationship.product.identity,
    relationship.variant.identity,
    relationship.surface.identity,
    relationship.nationalEdition?.identity,
  ].filter((identity) => identity !== undefined).every((identity) => identity.tenantId === tenantId);
}

function relationshipVersionsAreValid(relationship: ProductQualificationCandidateRelationship): boolean {
  return [
    relationship.product.persistenceVersion,
    relationship.variant.persistenceVersion,
    relationship.surface.persistenceVersion,
    relationship.nationalEdition?.persistenceVersion,
  ].filter((version) => version !== undefined).every(positiveVersion);
}

function normalizedRelationship(
  relationship: ProductQualificationCandidateRelationship,
): ProductQualificationCandidateRelationship | undefined {
  try {
    if (!relationshipVersionsAreValid(relationship)) return undefined;
    return Object.freeze({
      product: Object.freeze({
        identity: defineTenantQualifiedIdentity(relationship.product.identity),
        persistenceVersion: relationship.product.persistenceVersion,
      }),
      variant: Object.freeze({
        identity: defineTenantQualifiedIdentity(relationship.variant.identity),
        persistenceVersion: relationship.variant.persistenceVersion,
      }),
      surface: Object.freeze({
        identity: defineTenantQualifiedIdentity(relationship.surface.identity),
        persistenceVersion: relationship.surface.persistenceVersion,
      }),
      ...(relationship.nationalEdition
        ? { nationalEdition: Object.freeze({
            identity: defineTenantQualifiedIdentity(relationship.nationalEdition.identity),
            persistenceVersion: relationship.nationalEdition.persistenceVersion,
          }) }
        : {}),
    });
  } catch {
    return undefined;
  }
}

function relationshipIdsMatch(
  expected: ProductQualificationCandidateRelationship,
  actual: ProductQualificationCandidateRelationship,
): boolean {
  return expected.product.identity.id === actual.product.identity.id
    && expected.variant.identity.id === actual.variant.identity.id
    && expected.surface.identity.id === actual.surface.identity.id
    && expected.nationalEdition?.identity.id === actual.nationalEdition?.identity.id;
}

function definitionVersionsMatch(
  expected: ProductQualificationCandidateRelationship,
  actual: ProductQualificationCandidateRelationship,
): boolean {
  return sameCanonicalIdentity(expected.product.identity, actual.product.identity)
    && sameCanonicalIdentity(expected.variant.identity, actual.variant.identity)
    && sameCanonicalIdentity(expected.surface.identity, actual.surface.identity)
    && (expected.nationalEdition === undefined
      ? actual.nationalEdition === undefined
      : actual.nationalEdition !== undefined
        && sameCanonicalIdentity(expected.nationalEdition.identity, actual.nationalEdition.identity));
}

function persistenceVersionsMatch(
  expected: ProductQualificationCandidateRelationship,
  actual: ProductQualificationCandidateRelationship,
): boolean {
  return expected.product.persistenceVersion === actual.product.persistenceVersion
    && expected.variant.persistenceVersion === actual.variant.persistenceVersion
    && expected.surface.persistenceVersion === actual.surface.persistenceVersion
    && expected.nationalEdition?.persistenceVersion === actual.nationalEdition?.persistenceVersion;
}

function bindingMatchesRelationship(
  binding: EditorProductBinding,
  relationship: ProductQualificationCandidateRelationship,
): boolean {
  return binding.catalogProductId === relationship.product.identity.id
    && binding.variantId === relationship.variant.identity.id
    && binding.productionSurfaceId === relationship.surface.identity.id
    && binding.nationalEditionId === relationship.nationalEdition?.identity.id;
}

function exactTimestamp(value: string): boolean {
  return typeof value === "string" && value.length > 0 && Number.isFinite(Date.parse(value));
}

function normalizedMapping(
  mapping: GovernedEditorProductBindingMapping,
): GovernedEditorProductBindingMapping | undefined {
  try {
    if (!("ACTIVE STALE WITHDRAWN CONFLICTING".split(" ") as readonly string[]).includes(mapping.lifecycle)
      || mapping.applicability.some((value) => value !== "GALLERY_CUSTOMER_PRESENTATION")) return undefined;
    const mappingId = exactFoundationId(mapping.mappingId, "mappingId");
    const tenantId = exactFoundationId(mapping.tenantId, "tenantId");
    const mappingAuthority = defineFoundationReference(mapping.mappingAuthority);
    const binding = Object.freeze({
      catalogProductId: exactFoundationId(mapping.binding.catalogProductId, "catalogProductId"),
      ...(mapping.binding.variantId
        ? { variantId: exactFoundationId(mapping.binding.variantId, "variantId") }
        : {}),
      ...(mapping.binding.nationalEditionId
        ? { nationalEditionId: exactFoundationId(mapping.binding.nationalEditionId, "nationalEditionId") }
        : {}),
      productionConfigurationId: exactFoundationId(
        mapping.binding.productionConfigurationId,
        "productionConfigurationId",
      ),
      productionMethodId: exactFoundationId(mapping.binding.productionMethodId, "productionMethodId"),
      ...(mapping.binding.productionSurfaceId
        ? { productionSurfaceId: exactFoundationId(mapping.binding.productionSurfaceId, "productionSurfaceId") }
        : {}),
    });
    const relationship = normalizedRelationship(mapping.relationship);
    if (!relationship) return undefined;
    const evidence = mapping.evidence.map((item) => {
      if (!exactTimestamp(item.observedAt) || !exactTimestamp(item.freshUntil)
        || Date.parse(item.freshUntil) < Date.parse(item.observedAt)
        || !("CURRENT STALE WITHDRAWN CONFLICTING".split(" ") as readonly string[]).includes(item.state)
        || (item.source !== "AUTHORITATIVE" && item.source !== "SYNTHETIC_TEST")) {
        throw new Error("Invalid mapping evidence.");
      }
      return Object.freeze({
        evidence: defineFoundationReference(item.evidence),
        state: item.state,
        source: item.source,
        observedAt: item.observedAt,
        freshUntil: item.freshUntil,
      });
    });
    const dependencyProvenance = mapping.dependencyProvenance.map(defineFoundationReference);
    return Object.freeze({
      mappingId,
      tenantId,
      mappingAuthority,
      lifecycle: mapping.lifecycle,
      applicability: Object.freeze([...mapping.applicability]),
      relationship,
      binding,
      evidence: Object.freeze(evidence),
      dependencyProvenance: Object.freeze(dependencyProvenance),
    });
  } catch {
    return undefined;
  }
}

function mappingProvenance(
  mapping: GovernedEditorProductBindingMapping,
): readonly VersionedFoundationReference[] {
  return Object.freeze([
    mapping.mappingAuthority,
    ...mapping.evidence.map(({ evidence }) => evidence),
    ...mapping.dependencyProvenance,
  ]);
}

function dependencyProvenanceCoversMapping(mapping: GovernedEditorProductBindingMapping): boolean {
  const dependencies = mapping.dependencyProvenance;
  const canonicalIdentities = [
    mapping.relationship.product.identity,
    mapping.relationship.variant.identity,
    mapping.relationship.surface.identity,
    mapping.relationship.nationalEdition?.identity,
  ].filter((identity) => identity !== undefined);
  return canonicalIdentities.every(({ id, version }) => dependencies.some((reference) =>
    reference.authority === "NRDC-MOD-0045" && reference.id === id && reference.version === version))
    && dependencies.some(({ id }) => id === mapping.binding.productionConfigurationId)
    && dependencies.some(({ id }) => id === mapping.binding.productionMethodId);
}

function mappingEvidenceFailure(
  mapping: GovernedEditorProductBindingMapping,
  evaluatedAt: number,
): GovernedEditorProductBindingResolutionReason | undefined {
  if (mapping.lifecycle === "STALE") return "MAPPING_STALE";
  if (mapping.lifecycle === "WITHDRAWN") return "MAPPING_WITHDRAWN";
  if (mapping.lifecycle === "CONFLICTING") return "MAPPING_CONFLICTING";
  if (mapping.lifecycle !== "ACTIVE" || mapping.evidence.length === 0
    || mapping.dependencyProvenance.length === 0
    || !dependencyProvenanceCoversMapping(mapping)) return "INSUFFICIENT_MAPPING_EVIDENCE";
  if (mapping.evidence.some(({ source }) => source === "SYNTHETIC_TEST")) {
    return "SYNTHETIC_MAPPING_EVIDENCE";
  }
  if (mapping.evidence.some(({ state }) => state === "WITHDRAWN")) return "MAPPING_WITHDRAWN";
  if (mapping.evidence.some(({ state }) => state === "CONFLICTING")) return "MAPPING_CONFLICTING";
  if (mapping.evidence.some(({ observedAt }) => Date.parse(observedAt) > evaluatedAt)) return "INSUFFICIENT_MAPPING_EVIDENCE";
  if (mapping.evidence.some(({ state, freshUntil }) =>
    state === "STALE" || Date.parse(freshUntil) < evaluatedAt)) return "MAPPING_STALE";
  return undefined;
}

export class GovernedEditorProductBindingResolver {
  constructor(private readonly reader: GovernedEditorProductBindingMappingReader) {}

  async resolve(
    query: GovernedEditorProductBindingResolutionQuery,
  ): Promise<GovernedEditorProductBindingResolutionResult> {
    if (!query || !query.relationship || !exactTimestamp(query.evaluatedAt)) {
      return failure("AUTHORITATIVE_DENIAL", "INSUFFICIENT_MAPPING_EVIDENCE");
    }
    const tenantId = query.tenantId;
    if (!relationshipTenantIsExact(tenantId, query.relationship)) {
      return failure("AUTHORITATIVE_DENIAL", "TENANT_MISMATCH");
    }
    if (!relationshipVersionsAreValid(query.relationship)) {
      return failure("AUTHORITATIVE_DENIAL", "PERSISTENCE_VERSION_MISMATCH");
    }
    const expectedRelationship = normalizedRelationship(query.relationship);
    if (!expectedRelationship) {
      return failure("AUTHORITATIVE_DENIAL", "INSUFFICIENT_MAPPING_EVIDENCE");
    }

    let read: GovernedEditorProductBindingMappingReadResult;
    try {
      read = await this.reader.readMappings({
        tenantId,
        productId: expectedRelationship.product.identity.id,
      });
    } catch {
      return failure("INFRASTRUCTURE_UNAVAILABLE", "MAPPING_INFRASTRUCTURE_UNAVAILABLE");
    }
    if (read.status === "UNAVAILABLE") {
      return failure("INFRASTRUCTURE_UNAVAILABLE", "MAPPING_INFRASTRUCTURE_UNAVAILABLE");
    }
    if (read.status === "NOT_FOUND") return failure("CANONICAL_ABSENCE", "MAPPING_NOT_FOUND");
    if (read.mappings.length === 0) {
      return failure("AUTHORITATIVE_DENIAL", "INSUFFICIENT_MAPPING_EVIDENCE");
    }

    const normalized = read.mappings.map(normalizedMapping);
    if (normalized.some((mapping) => mapping === undefined)) {
      return failure("AUTHORITATIVE_DENIAL", "INSUFFICIENT_MAPPING_EVIDENCE");
    }
    const mappings = normalized as GovernedEditorProductBindingMapping[];
    if (mappings.some((mapping) => mapping.tenantId !== tenantId
      || !relationshipTenantIsExact(mapping.tenantId, mapping.relationship))) {
      return failure("AUTHORITATIVE_DENIAL", "TENANT_MISMATCH");
    }

    const identityMatches = mappings.filter((mapping) => relationshipIdsMatch(expectedRelationship, mapping.relationship));
    if (identityMatches.length === 0) {
      return failure("AUTHORITATIVE_DENIAL", "PRODUCT_RELATIONSHIP_MISMATCH");
    }
    const definitionMatches = identityMatches.filter((mapping) =>
      definitionVersionsMatch(expectedRelationship, mapping.relationship));
    if (definitionMatches.length === 0) {
      return failure("AUTHORITATIVE_DENIAL", "DEFINITION_VERSION_MISMATCH");
    }
    const persistenceMatches = definitionMatches.filter((mapping) =>
      persistenceVersionsMatch(expectedRelationship, mapping.relationship));
    if (persistenceMatches.length === 0) {
      return failure("AUTHORITATIVE_DENIAL", "PERSISTENCE_VERSION_MISMATCH");
    }
    if (persistenceMatches.length !== 1) {
      return failure(
        "AUTHORITATIVE_DENIAL",
        "MAPPING_CONFLICTING",
        persistenceMatches.flatMap(mappingProvenance),
      );
    }

    const mapping = persistenceMatches[0];
    const authorityProvenance = mappingProvenance(mapping);
    if (!mapping.applicability.includes(query.applicability)) {
      return failure("AUTHORITATIVE_DENIAL", "MAPPING_NOT_APPLICABLE", authorityProvenance);
    }
    if (!bindingMatchesRelationship(mapping.binding, expectedRelationship)) {
      return failure("AUTHORITATIVE_DENIAL", "PRODUCT_RELATIONSHIP_MISMATCH", authorityProvenance);
    }
    const evidenceFailure = mappingEvidenceFailure(mapping, Date.parse(query.evaluatedAt));
    if (evidenceFailure) return failure("AUTHORITATIVE_DENIAL", evidenceFailure, authorityProvenance);

    return Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      binding: mapping.binding,
      mapping,
      authorityProvenance,
      authorityBoundary: IDENTITY_ONLY_AUTHORITY_BOUNDARY,
    });
  }
}

export interface CatalogQualificationCandidateEnumerationReader {
  discoverQualificationCandidatesForArtwork(
    query: ProductQualificationArtworkCandidateQuery,
    evaluatedAt: string,
  ): Promise<ProductQualificationCandidateReadResult>;
  discoverQualificationCandidatesForProduct(
    query: ProductRelationshipReadQuery,
    evaluatedAt: string,
  ): Promise<ProductQualificationCandidateReadResult>;
}

export type CatalogArtworkAuthorityReferenceReadResult =
  | Readonly<{
      disposition: "AUTHORITATIVE_ALLOW";
      artworkMaster: VersionedFoundationReference;
      exactAsset: VersionedFoundationReference;
      authorityProvenance: readonly VersionedFoundationReference[];
    }>
  | Readonly<{
      disposition: Exclude<CatalogAuthorityDisposition, "AUTHORITATIVE_ALLOW">;
      authorityProvenance: readonly VersionedFoundationReference[];
    }>;

export interface CatalogArtworkAuthorityReferenceReader {
  readReferences(
    context: CatalogReadContext,
    query: ArtworkFirstCatalogQuery,
  ): Promise<CatalogArtworkAuthorityReferenceReadResult>;
}

export type CatalogSourceNativeProvenanceSource =
  | Readonly<{ kind: "MASTER_VERSION"; tenantId: string; masterId: string; versionRef: string }>
  | Readonly<{
      kind: "RIGHTS_DECISION";
      tenantId: string;
      assessmentId: string;
      decisionAuthorityReference: string;
      decisionVersion: number;
    }>
  | Readonly<{
      kind: "ASSET_AUTHORITY_BINDING";
      tenantId: string;
      bindingId: string;
      bindingVersion: number;
    }>
  | Readonly<{
      kind: "QUALIFICATION_AUTHORITY";
      tenantId: string;
      authorityId: string;
      authorityVersion: number;
    }>
  | Readonly<{
      kind: "PUBLICATION_EVENT";
      tenantId: string;
      authorityId: string;
      eventId: string;
      resultingVersion: number;
    }>
  | Readonly<{
      kind: "PRESENTATION_EVENT";
      tenantId: string;
      presentationId: string;
      eventId: string;
      resultingVersion: number;
    }>;

export function catalogSourceNativeProvenance(
  source: CatalogSourceNativeProvenanceSource,
  tenantId: string,
): VersionedFoundationReference | undefined {
  try {
    if (source.tenantId !== tenantId) return undefined;
    if (source.kind === "MASTER_VERSION") {
      return source.masterId && source.versionRef
        ? defineFoundationReference({ authority: "NRDC-MOD-0016", id: source.masterId, version: source.versionRef })
        : undefined;
    }
    if (source.kind === "RIGHTS_DECISION") {
      return source.assessmentId && source.decisionAuthorityReference
        && Number.isSafeInteger(source.decisionVersion) && source.decisionVersion > 0
        ? defineFoundationReference({ authority: source.decisionAuthorityReference, id: source.assessmentId, version: String(source.decisionVersion) })
        : undefined;
    }
    if (source.kind === "ASSET_AUTHORITY_BINDING") {
      return source.bindingId
        && Number.isSafeInteger(source.bindingVersion) && source.bindingVersion >= 0
        ? defineFoundationReference({
          authority: "gallery-asset-authority-binding",
          id: source.bindingId,
          version: String(source.bindingVersion),
        })
        : undefined;
    }
    if (source.kind === "QUALIFICATION_AUTHORITY") {
      return source.authorityId
        && Number.isSafeInteger(source.authorityVersion) && source.authorityVersion >= 0
        ? defineFoundationReference({
          authority: "qualification-authority",
          id: source.authorityId,
          version: String(source.authorityVersion),
        })
        : undefined;
    }
    if (source.kind === "PUBLICATION_EVENT") {
      return source.authorityId && source.eventId
        && Number.isSafeInteger(source.resultingVersion) && source.resultingVersion > 0
        ? defineFoundationReference({ authority: source.authorityId, id: source.eventId, version: String(source.resultingVersion) })
        : undefined;
    }
    if (source.kind !== "PRESENTATION_EVENT") return undefined;
    return source.presentationId && source.eventId
      && Number.isSafeInteger(source.resultingVersion) && source.resultingVersion > 0
      ? defineFoundationReference({ authority: source.presentationId, id: source.eventId, version: String(source.resultingVersion) })
      : undefined;
  } catch {
    return undefined;
  }
}

const noCandidateProvenance = Object.freeze([]) as readonly [];

function candidateFailure(
  disposition: Exclude<CatalogAuthorityDisposition, "AUTHORITATIVE_ALLOW">,
  authorityProvenance: readonly VersionedFoundationReference[] = noCandidateProvenance,
): CatalogCandidateReadResult {
  return Object.freeze({
    disposition,
    candidates: noCandidateProvenance,
    authorityProvenance: Object.freeze([...authorityProvenance]),
  });
}

function galleryFailure(
  disposition: Exclude<CatalogAuthorityDisposition, "AUTHORITATIVE_ALLOW">,
  authorityProvenance: readonly VersionedFoundationReference[] = noCandidateProvenance,
): CatalogGalleryAuthorityReadResult {
  return Object.freeze({ disposition, authorityProvenance: Object.freeze([...authorityProvenance]) });
}

function presentationFailure(
  disposition: Exclude<CatalogAuthorityDisposition, "AUTHORITATIVE_ALLOW">,
  authorityProvenance: readonly VersionedFoundationReference[] = noCandidateProvenance,
): CatalogPresentationAuthorityReadResult {
  return Object.freeze({ disposition, authorityProvenance: Object.freeze([...authorityProvenance]) });
}

function galleryFailureDisposition(code: string): Exclude<CatalogAuthorityDisposition, "AUTHORITATIVE_ALLOW"> {
  if (code === "NOT_FOUND") return "CANONICAL_ABSENCE";
  if (code === "DATABASE_FAILURE" || code === "PERSISTENCE_FAILURE") return "INFRASTRUCTURE_UNAVAILABLE";
  return "AUTHORITATIVE_DENIAL";
}

function relationshipMatchesCandidate(
  relationship: ProductQualificationCandidateRelationship,
  candidate: ProductFirstCatalogQuery,
): boolean {
  return sameCanonicalIdentity(relationship.product.identity, candidate.product)
    && !!candidate.variant
    && sameCanonicalIdentity(relationship.variant.identity, candidate.variant)
    && !!candidate.surface
    && sameCanonicalIdentity(relationship.surface.identity, candidate.surface)
    && (candidate.nationalEdition === undefined
      ? relationship.nationalEdition === undefined
      : relationship.nationalEdition !== undefined
        && sameCanonicalIdentity(relationship.nationalEdition.identity, candidate.nationalEdition));
}

function relationshipMatchesReadContract(
  relationship: ProductQualificationCandidateRelationship,
  read: ProductRelationshipReadContract,
): boolean {
  return sameCanonicalIdentity(relationship.product.identity, read.product.definition.identity)
    && relationship.product.persistenceVersion === read.product.persistenceVersion
    && !!read.variant
    && sameCanonicalIdentity(relationship.variant.identity, read.variant.definition.identity)
    && relationship.variant.persistenceVersion === read.variant.persistenceVersion
    && !!read.surface
    && sameCanonicalIdentity(relationship.surface.identity, read.surface.definition.identity)
    && relationship.surface.persistenceVersion === read.surface.persistenceVersion
    && (relationship.nationalEdition === undefined
      ? read.nationalEdition === undefined
      : read.nationalEdition !== undefined
        && sameCanonicalIdentity(relationship.nationalEdition.identity, read.nationalEdition.definition.identity)
        && relationship.nationalEdition.persistenceVersion === read.nationalEdition.persistenceVersion);
}

function candidateProductQuery(
  relationship: ProductQualificationCandidateRelationship,
): ProductFirstCatalogQuery {
  return Object.freeze({
    product: relationship.product.identity,
    variant: relationship.variant.identity,
    surface: relationship.surface.identity,
    ...(relationship.nationalEdition ? { nationalEdition: relationship.nationalEdition.identity } : {}),
  });
}

function candidateFromEnumeration(
  relationship: ProductQualificationCandidateRelationship,
  artwork: CatalogDiscoveryCandidate["artwork"],
  qualificationKey: CompatibilityDecisionKey,
  authorityProvenance: readonly VersionedFoundationReference[],
): CatalogDiscoveryCandidate {
  return Object.freeze({
    product: candidateProductQuery(relationship),
    artwork,
    qualificationKey,
    authorityProvenance: Object.freeze([...authorityProvenance]),
  });
}

function candidateScopeKey(candidate: ProductQualificationAuthorityCandidate): string {
  const { relationship } = candidate;
  return JSON.stringify({
    key: candidate.qualification.decision.key,
    persistence: {
      product: relationship.product.persistenceVersion,
      variant: relationship.variant.persistenceVersion,
      surface: relationship.surface.persistenceVersion,
      nationalEdition: relationship.nationalEdition?.persistenceVersion ?? null,
    },
  });
}

function independentlyAllowedCandidates(
  candidates: readonly ProductQualificationAuthorityCandidate[],
): readonly ProductQualificationAuthorityCandidate[] {
  const groups = new Map<string, ProductQualificationAuthorityCandidate[]>();
  for (const candidate of candidates) {
    const key = candidateScopeKey(candidate);
    groups.set(key, [...(groups.get(key) ?? []), candidate]);
  }
  return Object.freeze([...groups.values()].flatMap((group) =>
    group.length === 1 && group[0].disposition === "AUTHORITATIVE_ALLOW" ? group : []));
}

function candidateSetProvenance(
  read: Exclude<ProductQualificationCandidateReadResult, Readonly<{
    disposition: "CANONICAL_ABSENCE" | "INFRASTRUCTURE_UNAVAILABLE";
  }>>,
): readonly VersionedFoundationReference[] {
  return Object.freeze([
    ...read.authorityProvenance,
    ...read.candidates.flatMap(({ authorityProvenance }) => authorityProvenance),
  ]);
}

function sourceNativeProvenance(
  sources: readonly (CatalogSourceNativeProvenanceSource | undefined)[],
  tenantId: string,
): readonly VersionedFoundationReference[] | undefined {
  if (sources.some((source) => source === undefined)) return undefined;
  try {
    const translated = sources.map((source) => catalogSourceNativeProvenance(source!, tenantId));
    return translated.some((reference) => reference === undefined)
      ? undefined
      : Object.freeze(translated as VersionedFoundationReference[]);
  } catch {
    return undefined;
  }
}

type CatalogNativeQualificationAuthorityDependencies = Readonly<{
  assetAuthorityBindings: Pick<GalleryAssetAuthorityBindingRepository, "readCurrent">;
  qualificationAuthorities: Pick<QualificationAuthorityReadRepository, "readCurrent">;
}>;

type CatalogNativeQualificationAuthorityResolution = Readonly<{
  disposition: "AUTHORITATIVE_ALLOW" | "AUTHORITATIVE_DENIAL" | "INFRASTRUCTURE_UNAVAILABLE";
  authorityProvenance: readonly VersionedFoundationReference[];
}>;

function bindingSnapshotIsExact(
  snapshot: GalleryAssetAuthorityBindingSnapshot,
  candidate: ProductQualificationAuthorityCandidate,
  tenantId: string,
): boolean {
  const { binding, history } = snapshot;
  const governingEvent = history.at(-1);
  return binding.tenantId === tenantId
    && binding.state === "ACTIVE"
    && binding.masterId === candidate.artworkLineage.artworkMaster.id
    && binding.masterVersion === candidate.artworkLineage.artworkMasterPersistenceVersion
    && binding.assetId === candidate.artworkLineage.exactAsset.id
    && governingEvent !== undefined
    && governingEvent.tenantId === binding.tenantId
    && governingEvent.bindingId === binding.bindingId
    && governingEvent.masterId === binding.masterId
    && governingEvent.masterVersion === binding.masterVersion
    && governingEvent.assetId === binding.assetId
    && governingEvent.resultingState === binding.state
    && governingEvent.resultingVersion === binding.version;
}

function qualificationAuthorityIsExact(
  authority: QualificationAuthorityRecord,
  candidate: ProductQualificationAuthorityCandidate,
  tenantId: string,
): boolean {
  return authority.tenantId === tenantId
    && authority.lifecycle === "ACTIVE"
    && authority.qualificationId === candidate.qualification.decision.decisionId
    && authority.qualificationPersistenceVersion === candidate.qualification.persistenceVersion;
}

async function resolveNativeQualificationAuthority(
  dependencies: CatalogNativeQualificationAuthorityDependencies,
  context: CatalogReadContext,
  candidate: ProductQualificationAuthorityCandidate,
): Promise<CatalogNativeQualificationAuthorityResolution> {
  const { artworkLineage, qualification, relationship } = candidate;
  const key = qualification.decision.key;
  let currentCompatibilityIsAllowed = false;
  let exactReferencesAreValid = false;
  try {
    currentCompatibilityIsAllowed = compatibilityAuthority(
      qualification.decision,
      key,
      context.evaluatedAt,
    ).compatible;
    defineFoundationReference(artworkLineage.artworkMaster);
    defineFoundationReference(artworkLineage.exactAsset);
    defineFoundationReference(key.artworkMaster);
    defineFoundationReference(key.exactAsset);
    exactReferencesAreValid = true;
  } catch {
    exactReferencesAreValid = false;
  }
  if (!currentCompatibilityIsAllowed
    || qualification.invalidationReason !== undefined
    || !qualification.authority.compatible
    || !exactReferencesAreValid
    || artworkLineage.tenantId !== context.tenantId
    || key.tenantId !== context.tenantId
    || key.artworkMaster.authority !== artworkLineage.artworkMaster.authority
    || key.artworkMaster.id !== artworkLineage.artworkMaster.id
    || key.artworkMaster.version !== artworkLineage.artworkMaster.version
    || key.exactAsset.authority !== artworkLineage.exactAsset.authority
    || key.exactAsset.id !== artworkLineage.exactAsset.id
    || key.exactAsset.version !== artworkLineage.exactAsset.version) {
    return Object.freeze({ disposition: "AUTHORITATIVE_DENIAL", authorityProvenance: noCandidateProvenance });
  }

  let bindingRead: Awaited<ReturnType<GalleryAssetAuthorityBindingRepository["readCurrent"]>>;
  try {
    bindingRead = await dependencies.assetAuthorityBindings.readCurrent(
      context as GalleryAccess,
      artworkLineage.exactAsset.id,
    );
  } catch {
    return Object.freeze({ disposition: "INFRASTRUCTURE_UNAVAILABLE", authorityProvenance: noCandidateProvenance });
  }
  if (!bindingRead.ok) {
    return Object.freeze({
      disposition: bindingRead.code === "PERSISTENCE_FAILURE"
        ? "INFRASTRUCTURE_UNAVAILABLE"
        : "AUTHORITATIVE_DENIAL",
      authorityProvenance: noCandidateProvenance,
    });
  }
  if (!bindingSnapshotIsExact(bindingRead.value, candidate, context.tenantId)) {
    return Object.freeze({ disposition: "AUTHORITATIVE_DENIAL", authorityProvenance: noCandidateProvenance });
  }

  let authorityRead: Awaited<ReturnType<QualificationAuthorityReadRepository["readCurrent"]>>;
  try {
    authorityRead = await dependencies.qualificationAuthorities.readCurrent(context as GalleryAccess, {
      assetAuthorityBindingId: bindingRead.value.binding.bindingId,
      key,
      bindings: Object.freeze({
        artworkMasterVersion: artworkLineage.artworkMasterPersistenceVersion,
        productVersion: relationship.product.persistenceVersion,
        variantVersion: relationship.variant.persistenceVersion,
        surfaceVersion: relationship.surface.persistenceVersion,
        ...(relationship.nationalEdition
          ? { nationalEditionVersion: relationship.nationalEdition.persistenceVersion }
          : {}),
      }),
    });
  } catch {
    return Object.freeze({ disposition: "INFRASTRUCTURE_UNAVAILABLE", authorityProvenance: noCandidateProvenance });
  }
  if (!authorityRead.ok) {
    return Object.freeze({
      disposition: authorityRead.code === "PERSISTENCE_FAILURE"
        ? "INFRASTRUCTURE_UNAVAILABLE"
        : "AUTHORITATIVE_DENIAL",
      authorityProvenance: noCandidateProvenance,
    });
  }
  if (!qualificationAuthorityIsExact(authorityRead.value, candidate, context.tenantId)) {
    return Object.freeze({ disposition: "AUTHORITATIVE_DENIAL", authorityProvenance: noCandidateProvenance });
  }
  const authorityProvenance = sourceNativeProvenance([
    Object.freeze({
      kind: "ASSET_AUTHORITY_BINDING",
      tenantId: bindingRead.value.binding.tenantId,
      bindingId: bindingRead.value.binding.bindingId,
      bindingVersion: bindingRead.value.binding.version,
    }),
    Object.freeze({
      kind: "QUALIFICATION_AUTHORITY",
      tenantId: authorityRead.value.tenantId,
      authorityId: authorityRead.value.authorityId,
      authorityVersion: authorityRead.value.version,
    }),
  ], context.tenantId);
  return authorityProvenance
    ? Object.freeze({ disposition: "AUTHORITATIVE_ALLOW", authorityProvenance })
    : Object.freeze({ disposition: "AUTHORITATIVE_DENIAL", authorityProvenance: noCandidateProvenance });
}

type CandidateRelationshipResolution =
  | Readonly<{
      disposition: "AUTHORITATIVE_ALLOW";
      relationship: ProductQualificationCandidateRelationship;
      authorityProvenance: readonly VersionedFoundationReference[];
    }>
  | Readonly<{
      disposition: Exclude<CatalogAuthorityDisposition, "AUTHORITATIVE_ALLOW">;
      authorityProvenance: readonly VersionedFoundationReference[];
    }>;

async function resolveCandidateRelationship(
  dependencies: CatalogNativeQualificationAuthorityDependencies & Readonly<{
    enumeration: CatalogQualificationCandidateEnumerationReader;
  }>,
  context: CatalogReadContext,
  candidate: CatalogDiscoveryCandidate,
): Promise<CandidateRelationshipResolution> {
  if (candidate.artwork.tenantId !== context.tenantId
    || candidate.product.product.tenantId !== context.tenantId
    || candidate.qualificationKey.tenantId !== context.tenantId) {
    return Object.freeze({ disposition: "AUTHORITATIVE_DENIAL", authorityProvenance: noCandidateProvenance });
  }
  let read: ProductQualificationCandidateReadResult;
  try {
    read = await dependencies.enumeration.discoverQualificationCandidatesForProduct(
      candidate.product,
      context.evaluatedAt,
    );
  } catch {
    return Object.freeze({ disposition: "INFRASTRUCTURE_UNAVAILABLE", authorityProvenance: noCandidateProvenance });
  }
  if (read.disposition === "CANONICAL_ABSENCE" || read.disposition === "INFRASTRUCTURE_UNAVAILABLE") {
    return Object.freeze({ disposition: read.disposition, authorityProvenance: read.authorityProvenance });
  }
  const exact = read.candidates.find(({ qualification, relationship }) =>
    sameCompatibilityDecisionKey(qualification.decision.key, candidate.qualificationKey)
    && relationshipMatchesCandidate(relationship, candidate.product));
  if (!exact) {
    return Object.freeze({ disposition: "AUTHORITATIVE_DENIAL", authorityProvenance: read.authorityProvenance });
  }
  if (exact.disposition !== "AUTHORITATIVE_ALLOW") {
    return Object.freeze({ disposition: "AUTHORITATIVE_DENIAL", authorityProvenance: exact.authorityProvenance });
  }
  const nativeAuthority = await resolveNativeQualificationAuthority(dependencies, context, exact);
  if (nativeAuthority.disposition !== "AUTHORITATIVE_ALLOW") {
    return Object.freeze({
      disposition: nativeAuthority.disposition,
      authorityProvenance: nativeAuthority.authorityProvenance,
    });
  }
  return Object.freeze({
    disposition: "AUTHORITATIVE_ALLOW",
    relationship: exact.relationship,
    authorityProvenance: Object.freeze([
      ...exact.authorityProvenance,
      ...nativeAuthority.authorityProvenance,
    ]),
  });
}

export type ProductTruthCatalogCandidateAuthorityAdapterDependencies =
  CatalogNativeQualificationAuthorityDependencies & Readonly<{
    enumeration: CatalogQualificationCandidateEnumerationReader;
    artworkReferences: CatalogArtworkAuthorityReferenceReader;
    gallery: Pick<GalleryRepository, "getAssetLineage">;
  }>;

export class ProductTruthCatalogCandidateAuthorityAdapter implements CatalogCandidateAuthorityReader {
  constructor(private readonly dependencies: ProductTruthCatalogCandidateAuthorityAdapterDependencies) {}

  async productsForArtwork(
    context: CatalogReadContext,
    query: ArtworkFirstCatalogQuery,
    products: readonly ProductDefinitionAuthorityRead[],
  ): Promise<CatalogCandidateReadResult> {
    if (query.lineage.tenantId !== context.tenantId) return candidateFailure("AUTHORITATIVE_DENIAL");
    let references: CatalogArtworkAuthorityReferenceReadResult;
    try {
      references = await this.dependencies.artworkReferences.readReferences(context, query);
    } catch {
      return candidateFailure("INFRASTRUCTURE_UNAVAILABLE");
    }
    if (references.disposition !== "AUTHORITATIVE_ALLOW") {
      return candidateFailure(references.disposition, references.authorityProvenance);
    }
    let read: ProductQualificationCandidateReadResult;
    try {
      read = await this.dependencies.enumeration.discoverQualificationCandidatesForArtwork({
        tenantId: context.tenantId,
        artworkMaster: references.artworkMaster,
        artworkMasterPersistenceVersion: query.lineage.masterVersion,
        exactAsset: references.exactAsset,
      }, context.evaluatedAt);
    } catch {
      return candidateFailure("INFRASTRUCTURE_UNAVAILABLE", references.authorityProvenance);
    }
    if (read.disposition !== "AUTHORITATIVE_ALLOW") {
      return candidateFailure(read.disposition, [
        ...references.authorityProvenance,
        ...read.authorityProvenance,
      ]);
    }
    const observedProvenance: VersionedFoundationReference[] = [
      ...references.authorityProvenance,
      ...candidateSetProvenance(read),
    ];
    if (read.candidates.some(({ artworkLineage, qualification }) =>
      artworkLineage.tenantId !== context.tenantId
      || qualification.decision.key.tenantId !== context.tenantId
      || artworkLineage.artworkMaster.id !== query.lineage.identity.productionMasterId
      || artworkLineage.artworkMaster.version !== query.lineage.identity.productionMasterVersion
      || artworkLineage.artworkMasterPersistenceVersion !== query.lineage.masterVersion
      || artworkLineage.exactAsset.id !== query.lineage.identity.assetId)) {
      return candidateFailure("AUTHORITATIVE_DENIAL", observedProvenance);
    }
    const allowedCandidates = independentlyAllowedCandidates(read.candidates);
    const candidates: CatalogDiscoveryCandidate[] = [];
    for (const enumerated of allowedCandidates) {
      const nativeAuthority = await resolveNativeQualificationAuthority(this.dependencies, context, enumerated);
      if (nativeAuthority.disposition === "INFRASTRUCTURE_UNAVAILABLE") {
        return candidateFailure("INFRASTRUCTURE_UNAVAILABLE", observedProvenance);
      }
      if (nativeAuthority.disposition !== "AUTHORITATIVE_ALLOW") continue;
      observedProvenance.push(...nativeAuthority.authorityProvenance);
      const product = products.find(({ disposition, definition, persistenceVersion }) =>
        disposition === "AUTHORITATIVE_ALLOW"
        && sameCanonicalIdentity(definition.identity, enumerated.relationship.product.identity)
        && persistenceVersion === enumerated.relationship.product.persistenceVersion);
      if (!product) continue;
      candidates.push(candidateFromEnumeration(
        enumerated.relationship,
        query.lineage,
        enumerated.qualification.decision.key,
        [
          ...references.authorityProvenance,
          ...enumerated.authorityProvenance,
          ...nativeAuthority.authorityProvenance,
        ],
      ));
    }
    if (candidates.length === 0) return candidateFailure("AUTHORITATIVE_DENIAL", observedProvenance);
    return Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      candidates: Object.freeze(candidates) as readonly [CatalogDiscoveryCandidate, ...CatalogDiscoveryCandidate[]],
      authorityProvenance: Object.freeze(observedProvenance),
    });
  }

  async artworkForProduct(
    context: CatalogReadContext,
    query: ProductFirstCatalogQuery,
    relationship: ProductRelationshipReadContract,
  ): Promise<CatalogCandidateReadResult> {
    if ([query.product, query.variant, query.surface, query.nationalEdition]
      .filter((identity) => identity !== undefined)
      .some((identity) => identity.tenantId !== context.tenantId)) return candidateFailure("AUTHORITATIVE_DENIAL");
    let read: ProductQualificationCandidateReadResult;
    try {
      read = await this.dependencies.enumeration.discoverQualificationCandidatesForProduct(
        query,
        context.evaluatedAt,
      );
    } catch {
      return candidateFailure("INFRASTRUCTURE_UNAVAILABLE");
    }
    if (read.disposition !== "AUTHORITATIVE_ALLOW") {
      return candidateFailure(read.disposition, read.authorityProvenance);
    }
    const observedProvenance: VersionedFoundationReference[] = [...candidateSetProvenance(read)];
    if (read.candidates.some(({ artworkLineage, qualification }) =>
      artworkLineage.tenantId !== context.tenantId
      || qualification.decision.key.tenantId !== context.tenantId)) {
      return candidateFailure("AUTHORITATIVE_DENIAL", observedProvenance);
    }
    const allowedCandidates = independentlyAllowedCandidates(read.candidates);
    const candidates: CatalogDiscoveryCandidate[] = [];
    for (const enumerated of allowedCandidates) {
      if (!relationshipMatchesReadContract(enumerated.relationship, relationship)) {
        continue;
      }
      if (enumerated.qualification.decision.key.exactAsset.authority
          !== enumerated.artworkLineage.exactAsset.authority
        || enumerated.qualification.decision.key.exactAsset.id
          !== enumerated.artworkLineage.exactAsset.id
        || enumerated.qualification.decision.key.exactAsset.version
          !== enumerated.artworkLineage.exactAsset.version) {
        continue;
      }
      const nativeAuthority = await resolveNativeQualificationAuthority(this.dependencies, context, enumerated);
      if (nativeAuthority.disposition === "INFRASTRUCTURE_UNAVAILABLE") {
        return candidateFailure("INFRASTRUCTURE_UNAVAILABLE", observedProvenance);
      }
      if (nativeAuthority.disposition !== "AUTHORITATIVE_ALLOW") continue;
      observedProvenance.push(...nativeAuthority.authorityProvenance);
      let lineage: Awaited<ReturnType<GalleryRepository["getAssetLineage"]>>;
      try {
        lineage = await this.dependencies.gallery.getAssetLineage(
          context as GalleryAccess,
          enumerated.artworkLineage.exactAsset.id,
        );
      } catch {
        return candidateFailure("INFRASTRUCTURE_UNAVAILABLE", observedProvenance);
      }
      if (!lineage.ok) {
        const disposition = galleryFailureDisposition(lineage.code);
        if (disposition === "INFRASTRUCTURE_UNAVAILABLE" || lineage.code === "FORBIDDEN") {
          return candidateFailure(disposition, observedProvenance);
        }
        continue;
      }
      const value = lineage.value;
      if (value.asset.tenantId !== context.tenantId
        || value.master.masterId !== enumerated.artworkLineage.artworkMaster.id
        || value.version.version !== enumerated.artworkLineage.artworkMasterPersistenceVersion
        || value.version.versionRef !== enumerated.artworkLineage.artworkMaster.version
        || value.asset.identity.assetId !== enumerated.artworkLineage.exactAsset.id) {
        continue;
      }
      const artwork = Object.freeze({
        tenantId: context.tenantId,
        identity: value.asset.identity as CatalogDiscoveryCandidate["artwork"]["identity"],
        masterVersion: value.version.version,
      });
      candidates.push(candidateFromEnumeration(
        enumerated.relationship,
        artwork,
        enumerated.qualification.decision.key,
        [...enumerated.authorityProvenance, ...nativeAuthority.authorityProvenance],
      ));
    }
    if (candidates.length === 0) return candidateFailure("AUTHORITATIVE_DENIAL", observedProvenance);
    return Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      candidates: Object.freeze(candidates) as readonly [CatalogDiscoveryCandidate, ...CatalogDiscoveryCandidate[]],
      authorityProvenance: Object.freeze(observedProvenance),
    });
  }
}

type GovernedGalleryAdapterDependencies = CatalogNativeQualificationAuthorityDependencies & Readonly<{
  enumeration: CatalogQualificationCandidateEnumerationReader;
  bindingResolver: GovernedEditorProductBindingResolver;
}>;

async function resolveGovernedBinding(
  dependencies: GovernedGalleryAdapterDependencies,
  context: CatalogReadContext,
  candidate: CatalogDiscoveryCandidate,
): Promise<GovernedEditorProductBindingResolutionResult> {
  const relationship = await resolveCandidateRelationship(dependencies, context, candidate);
  if (relationship.disposition !== "AUTHORITATIVE_ALLOW") {
    return relationship.disposition === "CANONICAL_ABSENCE"
      ? failure("CANONICAL_ABSENCE", "MAPPING_NOT_FOUND", relationship.authorityProvenance)
      : relationship.disposition === "INFRASTRUCTURE_UNAVAILABLE"
        ? failure("INFRASTRUCTURE_UNAVAILABLE", "MAPPING_INFRASTRUCTURE_UNAVAILABLE", relationship.authorityProvenance)
        : failure("AUTHORITATIVE_DENIAL", "PRODUCT_RELATIONSHIP_MISMATCH", relationship.authorityProvenance);
  }
  const binding = await dependencies.bindingResolver.resolve({
    tenantId: context.tenantId,
    relationship: relationship.relationship,
    applicability: "GALLERY_CUSTOMER_PRESENTATION",
    evaluatedAt: context.evaluatedAt,
  });
  return Object.freeze({
    ...binding,
    authorityProvenance: Object.freeze([
      ...relationship.authorityProvenance,
      ...binding.authorityProvenance,
    ]),
  });
}

export type ProductTruthCatalogGalleryEligibilityAuthorityAdapterDependencies =
  GovernedGalleryAdapterDependencies & Readonly<{
    eligibility: Pick<GalleryEligibilityService, "evaluateForPurpose">;
  }>;

export class ProductTruthCatalogGalleryEligibilityAuthorityAdapter
implements CatalogGalleryEligibilityAuthorityReader {
  constructor(private readonly dependencies: ProductTruthCatalogGalleryEligibilityAuthorityAdapterDependencies) {}

  async readEligibility(
    context: CatalogReadContext,
    candidate: CatalogDiscoveryCandidate,
  ): Promise<CatalogGalleryAuthorityReadResult> {
    const binding = await resolveGovernedBinding(this.dependencies, context, candidate);
    if (binding.disposition !== "AUTHORITATIVE_ALLOW") {
      return galleryFailure(binding.disposition, binding.authorityProvenance);
    }
    let read: Awaited<ReturnType<GalleryEligibilityService["evaluateForPurpose"]>>;
    try {
      read = await this.dependencies.eligibility.evaluateForPurpose(context as GalleryAccess, {
        purpose: "CUSTOMER_PRESENTATION",
        identity: candidate.artwork.identity,
        product: binding.binding,
      });
    } catch {
      return galleryFailure("INFRASTRUCTURE_UNAVAILABLE", binding.authorityProvenance);
    }
    if (!read.ok) return galleryFailure(
      galleryFailureDisposition(read.code),
      binding.authorityProvenance,
    );
    const { value } = read;
    const exactLineage = value.purpose === "CUSTOMER_PRESENTATION"
      && value.evidence.tenantId === context.tenantId
      && value.evidence.masterId === candidate.artwork.identity.productionMasterId
      && value.evidence.masterVersion === candidate.artwork.masterVersion
      && value.evidence.masterVersionRef === candidate.artwork.identity.productionMasterVersion
      && value.evidence.assetId === candidate.artwork.identity.assetId
      && sameRightsIdentity(value.identity, candidate.artwork.identity)
      && value.evidence.masterAuthority?.masterId === value.evidence.masterId
      && value.evidence.masterAuthority?.versionRef === value.evidence.masterVersionRef
      && !!value.evidence.rightsAssessmentId
      && value.evidence.rightsAuthority?.assessmentId === value.evidence.rightsAssessmentId
      && !!value.evidence.qualificationId
      && value.evidence.qualificationAuthority?.qualificationId === value.evidence.qualificationId
      && typeof value.evidence.qualificationAuthority.qualificationVersion === "string"
      && value.evidence.qualificationAuthority.qualificationVersion.trim().length > 0;
    const evidence = sourceNativeProvenance([
      value.evidence.masterAuthority ? Object.freeze({
        kind: "MASTER_VERSION",
        ...value.evidence.masterAuthority,
      }) : undefined,
      value.evidence.rightsAuthority ? Object.freeze({
        kind: "RIGHTS_DECISION",
        ...value.evidence.rightsAuthority,
      }) : undefined,
    ], context.tenantId);
    if (!exactLineage || !value.decision.eligible || value.decision.status !== "ELIGIBLE" || !evidence) {
      return galleryFailure("AUTHORITATIVE_DENIAL", binding.authorityProvenance);
    }
    return Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      authorityProvenance: Object.freeze([
        ...candidate.authorityProvenance,
        ...binding.authorityProvenance,
        ...evidence,
      ]),
    });
  }
}

export type ProductTruthCatalogGalleryPublicationAuthorityAdapterDependencies = Readonly<{
  publication: Pick<GalleryPublicationAuthorityService, "read">;
}>;

export class ProductTruthCatalogGalleryPublicationAuthorityAdapter
implements CatalogGalleryPublicationAuthorityReader {
  constructor(private readonly dependencies: ProductTruthCatalogGalleryPublicationAuthorityAdapterDependencies) {}

  async readPublication(
    context: CatalogReadContext,
    candidate: CatalogDiscoveryCandidate,
  ): Promise<CatalogGalleryAuthorityReadResult> {
    if (candidate.artwork.tenantId !== context.tenantId) return galleryFailure("AUTHORITATIVE_DENIAL");
    let read: Awaited<ReturnType<GalleryPublicationAuthorityService["read"]>>;
    try {
      read = await this.dependencies.publication.read(context as GalleryAccess, candidate.artwork.identity.assetId);
    } catch {
      return galleryFailure("INFRASTRUCTURE_UNAVAILABLE");
    }
    if (!read.ok) return galleryFailure(galleryFailureDisposition(read.code));
    if (!read.value.established) return galleryFailure("AUTHORITATIVE_DENIAL");
    const { authority, history } = read.value;
    const exactLineage = authority.tenantId === context.tenantId
      && authority.masterId === candidate.artwork.identity.productionMasterId
      && authority.masterVersion === candidate.artwork.masterVersion
      && authority.assetId === candidate.artwork.identity.assetId;
    const governingEvent = history.at(-1);
    const exactHistory = governingEvent
      && governingEvent.tenantId === authority.tenantId
      && governingEvent.authorityId === authority.authorityId
      && governingEvent.masterId === authority.masterId
      && governingEvent.masterVersion === authority.masterVersion
      && governingEvent.assetId === authority.assetId
      && governingEvent.resultingState === authority.state
      && governingEvent.resultingVersion === authority.version;
    const evidence = governingEvent && exactHistory
      ? catalogSourceNativeProvenance(Object.freeze({
        kind: "PUBLICATION_EVENT",
        tenantId: governingEvent.tenantId,
        authorityId: governingEvent.authorityId,
        eventId: governingEvent.eventId,
        resultingVersion: governingEvent.resultingVersion,
      }), context.tenantId)
      : undefined;
    if (!exactLineage || authority.state !== "PUBLISHED" || !evidence) {
      return galleryFailure("AUTHORITATIVE_DENIAL", evidence ? [evidence] : noCandidateProvenance);
    }
    return Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      authorityProvenance: Object.freeze([...candidate.authorityProvenance, evidence]),
    });
  }
}

export type ProductTruthCatalogCustomerPresentationAuthorityAdapterDependencies =
  GovernedGalleryAdapterDependencies & Readonly<{
    presentation: Pick<ProductBoundCustomerPresentationOrchestrationService, "projectWithEvidence">;
  }>;

function customerPresentationEvidenceSources(
  evidence: ProductBoundCustomerPresentationEvidence,
): readonly (CatalogSourceNativeProvenanceSource | undefined)[] {
  if (evidence.qualification.value.status !== "QUALIFIED"
    || typeof evidence.qualification.value.qualificationVersion !== "string"
    || evidence.qualification.value.qualificationVersion.trim().length === 0) {
    return Object.freeze([undefined]);
  }
  const publication = evidence.publication.history.at(-1);
  const presentation = evidence.presentation.history.at(-1);
  const publicationIsGoverning = publication
    && publication.tenantId === evidence.publication.authority.tenantId
    && publication.authorityId === evidence.publication.authority.authorityId
    && publication.masterId === evidence.publication.authority.masterId
    && publication.masterVersion === evidence.publication.authority.masterVersion
    && publication.assetId === evidence.publication.authority.assetId
    && publication.resultingState === evidence.publication.authority.state
    && publication.resultingVersion === evidence.publication.authority.version;
  const presentationIsGoverning = presentation
    && presentation.tenantId === evidence.presentation.presentation.tenantId
    && presentation.presentationId === evidence.presentation.presentation.presentationId
    && presentation.masterId === evidence.presentation.presentation.masterId
    && presentation.masterVersion === evidence.presentation.presentation.masterVersion
    && presentation.assetId === evidence.presentation.presentation.assetId
    && presentation.resultingState === evidence.presentation.presentation.state
    && presentation.resultingVersion === evidence.presentation.presentation.version;
  return Object.freeze([
    Object.freeze({
      kind: "MASTER_VERSION",
      tenantId: evidence.lineage.version.tenantId,
      masterId: evidence.lineage.version.masterId,
      versionRef: evidence.lineage.version.versionRef,
    }),
    evidence.rights.value.purpose === "CUSTOMER_PRESENTATION" ? Object.freeze({
      kind: "RIGHTS_DECISION",
      tenantId: evidence.rights.value.tenantId,
      assessmentId: evidence.rights.assessmentId,
      decisionAuthorityReference: evidence.rights.value.decisionAuthorityReference,
      decisionVersion: evidence.rights.value.decisionVersion,
    }) : undefined,
    publication && publicationIsGoverning ? Object.freeze({
      kind: "PUBLICATION_EVENT",
      tenantId: publication.tenantId,
      authorityId: publication.authorityId,
      eventId: publication.eventId,
      resultingVersion: publication.resultingVersion,
    }) : undefined,
    presentation && presentationIsGoverning ? Object.freeze({
      kind: "PRESENTATION_EVENT",
      tenantId: presentation.tenantId,
      presentationId: presentation.presentationId,
      eventId: presentation.eventId,
      resultingVersion: presentation.resultingVersion,
    }) : undefined,
  ]);
}

export class ProductTruthCatalogCustomerPresentationAuthorityAdapter
implements CatalogCustomerPresentationAuthorityReader {
  constructor(private readonly dependencies: ProductTruthCatalogCustomerPresentationAuthorityAdapterDependencies) {}

  async readPresentation(
    context: CatalogReadContext,
    candidate: CatalogDiscoveryCandidate,
  ): Promise<CatalogPresentationAuthorityReadResult> {
    const binding = await resolveGovernedBinding(this.dependencies, context, candidate);
    if (binding.disposition !== "AUTHORITATIVE_ALLOW") {
      return presentationFailure(binding.disposition, binding.authorityProvenance);
    }
    let projected: Awaited<ReturnType<ProductBoundCustomerPresentationOrchestrationService["projectWithEvidence"]>>;
    try {
      projected = await this.dependencies.presentation.projectWithEvidence({
        access: context as GalleryAccess,
        assetId: candidate.artwork.identity.assetId,
        product: binding.binding,
      });
    } catch {
      return presentationFailure("INFRASTRUCTURE_UNAVAILABLE", binding.authorityProvenance);
    }
    if (!projected.ok) return presentationFailure(
      galleryFailureDisposition(projected.code),
      binding.authorityProvenance,
    );
    const exactLineage = projected.value.presentation.lineage.masterId === candidate.artwork.identity.productionMasterId
      && projected.value.presentation.lineage.masterVersion === candidate.artwork.masterVersion
      && projected.value.presentation.lineage.masterVersionRef === candidate.artwork.identity.productionMasterVersion
      && projected.value.presentation.lineage.assetId === candidate.artwork.identity.assetId
      && projected.value.evidence.lineage.asset.tenantId === context.tenantId
      && sameRightsIdentity(projected.value.evidence.lineage.asset.identity, candidate.artwork.identity)
      && projected.value.evidence.lineage.version.version === candidate.artwork.masterVersion;
    if (!exactLineage) return presentationFailure("AUTHORITATIVE_DENIAL", binding.authorityProvenance);
    const provenance = sourceNativeProvenance(
      customerPresentationEvidenceSources(projected.value.evidence),
      context.tenantId,
    );
    if (!provenance || provenance.length === 0) {
      return presentationFailure("AUTHORITATIVE_DENIAL", binding.authorityProvenance);
    }
    return Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      presentation: projected.value.presentation,
      authorityProvenance: Object.freeze([
        ...candidate.authorityProvenance,
        ...binding.authorityProvenance,
        ...provenance,
      ]),
    });
  }
}
