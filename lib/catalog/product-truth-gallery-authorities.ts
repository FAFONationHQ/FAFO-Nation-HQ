import type { EditorProductBinding } from "../domain/editor.ts";
import type { AssetEvidenceReference } from "../domain/editor-assets.ts";
import { sameRightsIdentity } from "../domain/rights.ts";
import { sameCompatibilityDecisionKey, type CompatibilityDecisionKey } from "../foundation/product-compatibility.ts";
import type {
  ProductDefinitionAuthorityRead,
  ProductQualificationArtworkCandidateQuery,
  ProductQualificationAuthorityCandidate,
  ProductQualificationCandidateReadResult,
  ProductQualificationCandidateRelationship,
  ProductRelationshipReadContract,
  ProductRelationshipReadQuery,
} from "../foundation/prisma-product-truth-repository.ts";
import { defineTenantQualifiedIdentity, sameCanonicalIdentity } from "../foundation/product-truth.ts";
import {
  defineFoundationReference,
  exactFoundationId,
  type VersionedFoundationReference,
} from "../foundation/stable-set.ts";
import type { ProductBoundCustomerPresentationOrchestrationService } from "../gallery/customer-presentation-orchestration.ts";
import type { CustomerSafePresentation } from "../gallery/customer-presentation-projection.ts";
import type { GalleryEligibilityService } from "../gallery/eligibility-service.ts";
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

export interface CatalogGalleryEvidenceProvenanceResolver {
  resolveEvidence(reference: AssetEvidenceReference): VersionedFoundationReference | undefined;
}

export interface CatalogCustomerPresentationAuthorityProvenanceReader {
  readPresentationProvenance(
    context: CatalogReadContext,
    candidate: CatalogDiscoveryCandidate,
    presentation: CustomerSafePresentation,
  ): Promise<CatalogGalleryAuthorityReadResult>;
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

function translatedEvidence(
  resolver: CatalogGalleryEvidenceProvenanceResolver,
  references: readonly (AssetEvidenceReference | undefined)[],
): readonly VersionedFoundationReference[] | undefined {
  if (references.some((reference) => reference === undefined)) return undefined;
  try {
    const translated = references.map((reference) => resolver.resolveEvidence(reference!));
    return translated.some((reference) => reference === undefined)
      ? undefined
      : Object.freeze(translated as VersionedFoundationReference[]);
  } catch {
    return undefined;
  }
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
  enumeration: CatalogQualificationCandidateEnumerationReader,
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
    read = await enumeration.discoverQualificationCandidatesForProduct(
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
  return Object.freeze({
    disposition: "AUTHORITATIVE_ALLOW",
    relationship: exact.relationship,
    authorityProvenance: exact.authorityProvenance,
  });
}

export type ProductTruthCatalogCandidateAuthorityAdapterDependencies = Readonly<{
  enumeration: CatalogQualificationCandidateEnumerationReader;
  artworkReferences: CatalogArtworkAuthorityReferenceReader;
  gallery: Pick<GalleryRepository, "getAssetLineage">;
  provenance: CatalogGalleryEvidenceProvenanceResolver;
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
    const baseProvenance = Object.freeze([
      ...references.authorityProvenance,
      ...candidateSetProvenance(read),
    ]);
    if (read.candidates.some(({ artworkLineage, qualification }) =>
      artworkLineage.tenantId !== context.tenantId
      || qualification.decision.key.tenantId !== context.tenantId
      || artworkLineage.artworkMaster.id !== query.lineage.identity.productionMasterId
      || artworkLineage.artworkMaster.version !== query.lineage.identity.productionMasterVersion
      || artworkLineage.artworkMasterPersistenceVersion !== query.lineage.masterVersion
      || artworkLineage.exactAsset.id !== query.lineage.identity.assetId)) {
      return candidateFailure("AUTHORITATIVE_DENIAL", baseProvenance);
    }
    const allowedCandidates = independentlyAllowedCandidates(read.candidates);
    const candidates: CatalogDiscoveryCandidate[] = [];
    for (const enumerated of allowedCandidates) {
      const product = products.find(({ disposition, definition, persistenceVersion }) =>
        disposition === "AUTHORITATIVE_ALLOW"
        && sameCanonicalIdentity(definition.identity, enumerated.relationship.product.identity)
        && persistenceVersion === enumerated.relationship.product.persistenceVersion);
      if (!product) continue;
      candidates.push(candidateFromEnumeration(
        enumerated.relationship,
        query.lineage,
        enumerated.qualification.decision.key,
        [...references.authorityProvenance, ...enumerated.authorityProvenance],
      ));
    }
    if (candidates.length === 0) return candidateFailure("AUTHORITATIVE_DENIAL", baseProvenance);
    return Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      candidates: Object.freeze(candidates) as readonly [CatalogDiscoveryCandidate, ...CatalogDiscoveryCandidate[]],
      authorityProvenance: baseProvenance,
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
      const lineageProvenance = translatedEvidence(this.dependencies.provenance, [value.asset.provenance]);
      if (!lineageProvenance) continue;
      observedProvenance.push(...lineageProvenance);
      const artwork = Object.freeze({
        tenantId: context.tenantId,
        identity: value.asset.identity as CatalogDiscoveryCandidate["artwork"]["identity"],
        masterVersion: value.version.version,
      });
      candidates.push(candidateFromEnumeration(
        enumerated.relationship,
        artwork,
        enumerated.qualification.decision.key,
        [...enumerated.authorityProvenance, ...lineageProvenance],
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

type GovernedGalleryAdapterDependencies = Readonly<{
  enumeration: CatalogQualificationCandidateEnumerationReader;
  bindingResolver: GovernedEditorProductBindingResolver;
}>;

async function resolveGovernedBinding(
  dependencies: GovernedGalleryAdapterDependencies,
  context: CatalogReadContext,
  candidate: CatalogDiscoveryCandidate,
): Promise<GovernedEditorProductBindingResolutionResult> {
  const relationship = await resolveCandidateRelationship(dependencies.enumeration, context, candidate);
  if (relationship.disposition !== "AUTHORITATIVE_ALLOW") {
    return relationship.disposition === "CANONICAL_ABSENCE"
      ? failure("CANONICAL_ABSENCE", "MAPPING_NOT_FOUND", relationship.authorityProvenance)
      : relationship.disposition === "INFRASTRUCTURE_UNAVAILABLE"
        ? failure("INFRASTRUCTURE_UNAVAILABLE", "MAPPING_INFRASTRUCTURE_UNAVAILABLE", relationship.authorityProvenance)
        : failure("AUTHORITATIVE_DENIAL", "PRODUCT_RELATIONSHIP_MISMATCH", relationship.authorityProvenance);
  }
  return dependencies.bindingResolver.resolve({
    tenantId: context.tenantId,
    relationship: relationship.relationship,
    applicability: "GALLERY_CUSTOMER_PRESENTATION",
    evaluatedAt: context.evaluatedAt,
  });
}

export type ProductTruthCatalogGalleryEligibilityAuthorityAdapterDependencies =
  GovernedGalleryAdapterDependencies & Readonly<{
    eligibility: Pick<GalleryEligibilityService, "evaluateForPurpose">;
    provenance: CatalogGalleryEvidenceProvenanceResolver;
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
      && sameRightsIdentity(value.identity, candidate.artwork.identity);
    const evidence = translatedEvidence(this.dependencies.provenance, [
      value.evidence.lineageEvidence,
      value.evidence.rightsEvidence,
      value.evidence.qualificationEvidence,
    ]);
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
  provenance: CatalogGalleryEvidenceProvenanceResolver;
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
    const evidence = translatedEvidence(
      this.dependencies.provenance,
      history.map(({ provenance }) => provenance),
    );
    if (!exactLineage || authority.state !== "PUBLISHED" || !evidence || evidence.length === 0) {
      return galleryFailure("AUTHORITATIVE_DENIAL", evidence ?? noCandidateProvenance);
    }
    return Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      authorityProvenance: Object.freeze([...candidate.authorityProvenance, ...evidence]),
    });
  }
}

export type ProductTruthCatalogCustomerPresentationAuthorityAdapterDependencies =
  GovernedGalleryAdapterDependencies & Readonly<{
    presentation: Pick<ProductBoundCustomerPresentationOrchestrationService, "project">;
    provenance: CatalogCustomerPresentationAuthorityProvenanceReader;
  }>;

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
    let projected: Awaited<ReturnType<ProductBoundCustomerPresentationOrchestrationService["project"]>>;
    try {
      projected = await this.dependencies.presentation.project({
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
    const exactLineage = projected.value.lineage.masterId === candidate.artwork.identity.productionMasterId
      && projected.value.lineage.masterVersion === candidate.artwork.masterVersion
      && projected.value.lineage.masterVersionRef === candidate.artwork.identity.productionMasterVersion
      && projected.value.lineage.assetId === candidate.artwork.identity.assetId;
    if (!exactLineage) return presentationFailure("AUTHORITATIVE_DENIAL", binding.authorityProvenance);
    let provenance: CatalogGalleryAuthorityReadResult;
    try {
      provenance = await this.dependencies.provenance.readPresentationProvenance(
        context,
        candidate,
        projected.value,
      );
    } catch {
      return presentationFailure("INFRASTRUCTURE_UNAVAILABLE", binding.authorityProvenance);
    }
    if (provenance.disposition !== "AUTHORITATIVE_ALLOW" || provenance.authorityProvenance.length === 0) {
      return presentationFailure(provenance.disposition === "AUTHORITATIVE_ALLOW"
        ? "AUTHORITATIVE_DENIAL"
        : provenance.disposition, [
        ...binding.authorityProvenance,
        ...provenance.authorityProvenance,
      ]);
    }
    return Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      presentation: projected.value,
      authorityProvenance: Object.freeze([
        ...candidate.authorityProvenance,
        ...binding.authorityProvenance,
        ...provenance.authorityProvenance,
      ]),
    });
  }
}
