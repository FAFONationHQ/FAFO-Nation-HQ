import {
  sameCompatibilityDecisionKey,
  type CompatibilityDecisionKey,
} from "../foundation/product-compatibility.ts";
import {
  type ProductDefinitionAuthorityRead,
  type ProductDiscoveryReadResult,
  type ProductQualificationReadResult,
  type ProductRelationshipReadContract,
  type ProductRelationshipReadQuery,
  type ProductRelationshipReadResult,
} from "../foundation/prisma-product-truth-repository.ts";
import { sameCanonicalIdentity } from "../foundation/product-truth.ts";
import type { VersionedFoundationReference } from "../foundation/stable-set.ts";
import { sameRightsIdentity } from "../domain/rights.ts";
import type {
  CustomerPresentationLineage,
  CustomerSafePresentation,
} from "../gallery/customer-presentation-projection.ts";
import type {
  ArtworkFirstCatalogQuery,
  CanonicalCatalogReader,
  CatalogAuthorityDisposition,
  CatalogDiscoveryResult,
  CatalogReadContext,
  ProductFirstCatalogQuery,
} from "./port.ts";

export type CatalogDiscoveryReason =
  | "TENANT_MISMATCH"
  | "PRODUCT_AUTHORITY_DENIED"
  | "PRODUCT_AUTHORITY_ABSENT"
  | "PRODUCT_AUTHORITY_UNAVAILABLE"
  | "CANDIDATE_AUTHORITY_DENIED"
  | "CANDIDATE_AUTHORITY_ABSENT"
  | "CANDIDATE_AUTHORITY_UNAVAILABLE"
  | "EXACT_LINEAGE_MISMATCH"
  | "QUALIFICATION_AUTHORITY_DENIED"
  | "QUALIFICATION_AUTHORITY_ABSENT"
  | "QUALIFICATION_AUTHORITY_UNAVAILABLE"
  | "GALLERY_ELIGIBILITY_DENIED"
  | "GALLERY_ELIGIBILITY_ABSENT"
  | "GALLERY_ELIGIBILITY_UNAVAILABLE"
  | "GALLERY_PUBLICATION_DENIED"
  | "GALLERY_PUBLICATION_ABSENT"
  | "GALLERY_PUBLICATION_UNAVAILABLE"
  | "CUSTOMER_PRESENTATION_DENIED"
  | "CUSTOMER_PRESENTATION_ABSENT"
  | "CUSTOMER_PRESENTATION_UNAVAILABLE"
  | "INSUFFICIENT_AUTHORITY_EVIDENCE"
  | "NO_AUTHORITATIVE_MATCHES";

export type CatalogDiscoveryCandidate = Readonly<{
  product: ProductFirstCatalogQuery;
  artwork: CustomerPresentationLineage;
  qualificationKey: CompatibilityDecisionKey;
  authorityProvenance: readonly VersionedFoundationReference[];
}>;

export type CatalogCandidateReadResult =
  | Readonly<{
      disposition: "AUTHORITATIVE_ALLOW";
      candidates: readonly [CatalogDiscoveryCandidate, ...CatalogDiscoveryCandidate[]];
      authorityProvenance: readonly VersionedFoundationReference[];
    }>
  | Readonly<{
      disposition: Exclude<CatalogAuthorityDisposition, "AUTHORITATIVE_ALLOW">;
      candidates: readonly [];
      authorityProvenance: readonly VersionedFoundationReference[];
    }>;

export interface CatalogCandidateAuthorityReader {
  productsForArtwork(
    context: CatalogReadContext,
    query: ArtworkFirstCatalogQuery,
    products: readonly ProductDefinitionAuthorityRead[],
  ): Promise<CatalogCandidateReadResult>;
  artworkForProduct(
    context: CatalogReadContext,
    query: ProductFirstCatalogQuery,
    relationship: ProductRelationshipReadContract,
  ): Promise<CatalogCandidateReadResult>;
}

export type CatalogGalleryAuthorityReadResult =
  | Readonly<{
      disposition: "AUTHORITATIVE_ALLOW";
      authorityProvenance: readonly VersionedFoundationReference[];
    }>
  | Readonly<{
      disposition: Exclude<CatalogAuthorityDisposition, "AUTHORITATIVE_ALLOW">;
      authorityProvenance: readonly VersionedFoundationReference[];
    }>;

export type CatalogPresentationAuthorityReadResult =
  | Readonly<{
      disposition: "AUTHORITATIVE_ALLOW";
      presentation: CustomerSafePresentation;
      authorityProvenance: readonly VersionedFoundationReference[];
    }>
  | Readonly<{
      disposition: Exclude<CatalogAuthorityDisposition, "AUTHORITATIVE_ALLOW">;
      authorityProvenance: readonly VersionedFoundationReference[];
    }>;

export interface CatalogGalleryEligibilityAuthorityReader {
  readEligibility(
    context: CatalogReadContext,
    candidate: CatalogDiscoveryCandidate,
  ): Promise<CatalogGalleryAuthorityReadResult>;
}

export interface CatalogGalleryPublicationAuthorityReader {
  readPublication(
    context: CatalogReadContext,
    candidate: CatalogDiscoveryCandidate,
  ): Promise<CatalogGalleryAuthorityReadResult>;
}

export interface CatalogCustomerPresentationAuthorityReader {
  readPresentation(
    context: CatalogReadContext,
    candidate: CatalogDiscoveryCandidate,
  ): Promise<CatalogPresentationAuthorityReadResult>;
}

export interface CatalogProductAuthorityReader {
  discoverCurrentProducts(tenantId: string): Promise<ProductDiscoveryReadResult>;
  resolveProductRelationships(query: ProductRelationshipReadQuery): Promise<ProductRelationshipReadResult>;
  discoverQualificationByExactKey(
    key: CompatibilityDecisionKey,
    evaluatedAt: string,
  ): Promise<ProductQualificationReadResult>;
}

export type ProductTruthCatalogDependencies = Readonly<{
  productAuthority: CatalogProductAuthorityReader;
  candidates: CatalogCandidateAuthorityReader;
  eligibility: CatalogGalleryEligibilityAuthorityReader;
  publication: CatalogGalleryPublicationAuthorityReader;
  presentation: CatalogCustomerPresentationAuthorityReader;
}>;

type CatalogDiscoveryMatch = Extract<
  CatalogDiscoveryResult,
  Readonly<{ disposition: "AUTHORITATIVE_ALLOW" }>
>["matches"][number];

const NON_COMMERCIAL_AUTHORITY_BOUNDARY = Object.freeze({
  commercialAvailabilityAuthorized: false as const,
  pricingApproved: false as const,
  inventoryAuthorized: false as const,
  checkoutAuthorized: false as const,
  productionAuthorized: false as const,
});

const empty = Object.freeze([]) as readonly [];

function provenance(
  ...groups: readonly (readonly VersionedFoundationReference[])[]
): readonly VersionedFoundationReference[] {
  return Object.freeze(groups.flat());
}

function denied(
  disposition: Exclude<CatalogAuthorityDisposition, "AUTHORITATIVE_ALLOW">,
  reason: CatalogDiscoveryReason,
  authorityProvenance: readonly VersionedFoundationReference[] = empty,
): CatalogDiscoveryResult {
  return Object.freeze({
    disposition,
    matches: empty,
    reason,
    authorityProvenance: Object.freeze([...authorityProvenance]),
    authorityBoundary: NON_COMMERCIAL_AUTHORITY_BOUNDARY,
  });
}

function productReason(disposition: CatalogAuthorityDisposition): CatalogDiscoveryReason {
  if (disposition === "INFRASTRUCTURE_UNAVAILABLE") return "PRODUCT_AUTHORITY_UNAVAILABLE";
  if (disposition === "CANONICAL_ABSENCE") return "PRODUCT_AUTHORITY_ABSENT";
  return "PRODUCT_AUTHORITY_DENIED";
}

function candidateReason(disposition: CatalogAuthorityDisposition): CatalogDiscoveryReason {
  if (disposition === "INFRASTRUCTURE_UNAVAILABLE") return "CANDIDATE_AUTHORITY_UNAVAILABLE";
  if (disposition === "CANONICAL_ABSENCE") return "CANDIDATE_AUTHORITY_ABSENT";
  return "CANDIDATE_AUTHORITY_DENIED";
}

function qualificationReason(disposition: CatalogAuthorityDisposition): CatalogDiscoveryReason {
  if (disposition === "INFRASTRUCTURE_UNAVAILABLE") return "QUALIFICATION_AUTHORITY_UNAVAILABLE";
  if (disposition === "CANONICAL_ABSENCE") return "QUALIFICATION_AUTHORITY_ABSENT";
  return "QUALIFICATION_AUTHORITY_DENIED";
}

function galleryReason(
  authority: "ELIGIBILITY" | "PUBLICATION" | "PRESENTATION",
  disposition: CatalogAuthorityDisposition,
): CatalogDiscoveryReason {
  const suffix = disposition === "INFRASTRUCTURE_UNAVAILABLE"
    ? "UNAVAILABLE"
    : disposition === "CANONICAL_ABSENCE" ? "ABSENT" : "DENIED";
  if (authority === "ELIGIBILITY") return `GALLERY_ELIGIBILITY_${suffix}`;
  if (authority === "PUBLICATION") return `GALLERY_PUBLICATION_${suffix}`;
  return `CUSTOMER_PRESENTATION_${suffix}`;
}

function sameArtworkLineage(left: CustomerPresentationLineage, right: CustomerPresentationLineage): boolean {
  return left.tenantId === right.tenantId
    && left.masterVersion === right.masterVersion
    && sameRightsIdentity(left.identity, right.identity);
}

function queryTenantsMatch(context: CatalogReadContext, query: ProductFirstCatalogQuery): boolean {
  return [query.product, query.variant, query.surface, query.nationalEdition]
    .filter((identity) => identity !== undefined)
    .every((identity) => identity.tenantId === context.tenantId);
}

function candidateMatchesRelationship(
  candidate: CatalogDiscoveryCandidate,
  relationship: ProductRelationshipReadContract,
): boolean {
  const query = candidate.product;
  if (!sameCanonicalIdentity(query.product, relationship.product.definition.identity)) return false;
  if (!!query.variant !== !!relationship.variant || (query.variant && relationship.variant
    && !sameCanonicalIdentity(query.variant, relationship.variant.definition.identity))) return false;
  if (!!query.surface !== !!relationship.surface || (query.surface && relationship.surface
    && !sameCanonicalIdentity(query.surface, relationship.surface.definition.identity))) return false;
  return !!query.nationalEdition === !!relationship.nationalEdition && (!query.nationalEdition
    || !!relationship.nationalEdition
    && sameCanonicalIdentity(query.nationalEdition, relationship.nationalEdition.definition.identity));
}

function candidateHasExactQualificationLineage(candidate: CatalogDiscoveryCandidate): boolean {
  const { product, artwork, qualificationKey: key } = candidate;
  if (!product.variant || !product.surface) return false;
  return key.tenantId === artwork.tenantId
    && key.artworkMaster.id === artwork.identity.productionMasterId
    && key.artworkMaster.version === artwork.identity.productionMasterVersion
    && key.exactAsset.id === artwork.identity.assetId
    && key.product.authority === "NRDC-MOD-0045"
    && key.variant.authority === "NRDC-MOD-0045"
    && key.surface.authority === "NRDC-MOD-0045"
    && key.product.id === product.product.id
    && key.product.version === product.product.version
    && key.variant.id === product.variant.id
    && key.variant.version === product.variant.version
    && key.surface.id === product.surface.id
    && key.surface.version === product.surface.version
    && (!!key.nationalEdition === !!product.nationalEdition)
    && (!key.nationalEdition || !!product.nationalEdition
      && key.nationalEdition.authority === "NRDC-MOD-0045"
      && key.nationalEdition.id === product.nationalEdition.id
      && key.nationalEdition.version === product.nationalEdition.version);
}

function evidenceIsSufficient(...groups: readonly (readonly VersionedFoundationReference[])[]): boolean {
  return groups.every((group) => group.length > 0);
}

export class ProductTruthCatalog implements CanonicalCatalogReader {
  constructor(private readonly dependencies: ProductTruthCatalogDependencies) {}

  async discoverProductsForArtwork(
    context: CatalogReadContext,
    query: ArtworkFirstCatalogQuery,
  ): Promise<CatalogDiscoveryResult> {
    if (context.tenantId !== query.lineage.tenantId) return denied("AUTHORITATIVE_DENIAL", "TENANT_MISMATCH");
    const discovery = await this.dependencies.productAuthority.discoverCurrentProducts(context.tenantId);
    if (discovery.disposition !== "AUTHORITATIVE_ALLOW") {
      return denied(discovery.disposition, productReason(discovery.disposition), discovery.authorityProvenance);
    }
    const activeProducts = discovery.products.filter(({ disposition }) => disposition === "AUTHORITATIVE_ALLOW");
    if (activeProducts.length === 0) {
      return denied("AUTHORITATIVE_DENIAL", "PRODUCT_AUTHORITY_DENIED", discovery.authorityProvenance);
    }
    const candidates = await this.dependencies.candidates.productsForArtwork(context, query, activeProducts);
    return this.resolveCandidates(context, candidates, query.lineage, activeProducts);
  }

  async discoverArtworkForProduct(
    context: CatalogReadContext,
    query: ProductFirstCatalogQuery,
  ): Promise<CatalogDiscoveryResult> {
    if (!queryTenantsMatch(context, query)) return denied("AUTHORITATIVE_DENIAL", "TENANT_MISMATCH");
    const relationship = await this.dependencies.productAuthority.resolveProductRelationships(query);
    if (relationship.disposition !== "AUTHORITATIVE_ALLOW") {
      return denied(relationship.disposition, productReason(relationship.disposition), relationship.authorityProvenance);
    }
    const candidates = await this.dependencies.candidates.artworkForProduct(context, query, relationship.value);
    return this.resolveCandidates(
      context,
      candidates,
      undefined,
      undefined,
      relationship.value,
      relationship.authorityProvenance,
    );
  }

  private async resolveCandidates(
    context: CatalogReadContext,
    candidateRead: CatalogCandidateReadResult,
    requiredArtwork?: CustomerPresentationLineage,
    currentProducts?: readonly ProductDefinitionAuthorityRead[],
    requiredRelationship?: ProductRelationshipReadContract,
    requiredRelationshipProvenance?: readonly VersionedFoundationReference[],
  ): Promise<CatalogDiscoveryResult> {
    if (candidateRead.disposition !== "AUTHORITATIVE_ALLOW") {
      return denied(candidateRead.disposition, candidateReason(candidateRead.disposition), candidateRead.authorityProvenance);
    }
    if (!evidenceIsSufficient(candidateRead.authorityProvenance)) {
      return denied("AUTHORITATIVE_DENIAL", "INSUFFICIENT_AUTHORITY_EVIDENCE");
    }

    const matches: CatalogDiscoveryMatch[] = [];
    const observedProvenance: VersionedFoundationReference[] = [...candidateRead.authorityProvenance];
    let lastFailure: CatalogDiscoveryResult | undefined;
    for (const candidate of candidateRead.candidates) {
      observedProvenance.push(...candidate.authorityProvenance);
      const candidateProvenance = provenance(candidateRead.authorityProvenance, candidate.authorityProvenance);
      const tenantValid = candidate.artwork.tenantId === context.tenantId
        && queryTenantsMatch(context, candidate.product)
        && candidate.qualificationKey.tenantId === context.tenantId;
      const artworkValid = !requiredArtwork || sameArtworkLineage(candidate.artwork, requiredArtwork);
      const currentProduct = currentProducts?.find(({ disposition, definition }) => disposition === "AUTHORITATIVE_ALLOW"
        && sameCanonicalIdentity(definition.identity, candidate.product.product));
      if (!tenantValid) {
        lastFailure = denied("AUTHORITATIVE_DENIAL", "TENANT_MISMATCH", candidateProvenance);
        continue;
      }
      if (!artworkValid || (currentProducts && !currentProduct)) {
        lastFailure = denied("AUTHORITATIVE_DENIAL", "EXACT_LINEAGE_MISMATCH", candidateProvenance);
        continue;
      }

      const relationship: ProductRelationshipReadResult = requiredRelationship
        ? Object.freeze({
            disposition: "AUTHORITATIVE_ALLOW",
            value: requiredRelationship,
            authorityProvenance: requiredRelationshipProvenance ?? requiredRelationship.product.authorityProvenance,
          })
        : await this.dependencies.productAuthority.resolveProductRelationships(candidate.product);
      if (relationship.disposition !== "AUTHORITATIVE_ALLOW") {
        lastFailure = denied(
          relationship.disposition,
          productReason(relationship.disposition),
          provenance(candidateProvenance, relationship.authorityProvenance),
        );
        continue;
      }
      if (!candidateMatchesRelationship(candidate, relationship.value)
        || !candidateHasExactQualificationLineage(candidate)) {
        lastFailure = denied("AUTHORITATIVE_DENIAL", "EXACT_LINEAGE_MISMATCH", candidateProvenance);
        continue;
      }

      const qualification = await this.dependencies.productAuthority.discoverQualificationByExactKey(
        candidate.qualificationKey,
        context.evaluatedAt,
      );
      if (qualification.disposition !== "AUTHORITATIVE_ALLOW") {
        lastFailure = denied(
          qualification.disposition,
          qualificationReason(qualification.disposition),
          provenance(candidateProvenance, relationship.authorityProvenance, qualification.authorityProvenance),
        );
        continue;
      }
      if (!qualification.value.authority.compatible
        || qualification.value.invalidationReason !== undefined
        || !sameCompatibilityDecisionKey(qualification.value.decision.key, candidate.qualificationKey)) {
        lastFailure = denied("AUTHORITATIVE_DENIAL", "QUALIFICATION_AUTHORITY_DENIED", provenance(
          candidateProvenance,
          relationship.authorityProvenance,
          qualification.authorityProvenance,
        ));
        continue;
      }

      const eligibility = await this.dependencies.eligibility.readEligibility(context, candidate);
      if (eligibility.disposition !== "AUTHORITATIVE_ALLOW") {
        lastFailure = denied(eligibility.disposition, galleryReason("ELIGIBILITY", eligibility.disposition), provenance(
          candidateProvenance,
          relationship.authorityProvenance,
          qualification.authorityProvenance,
          eligibility.authorityProvenance,
        ));
        continue;
      }
      const publication = await this.dependencies.publication.readPublication(context, candidate);
      if (publication.disposition !== "AUTHORITATIVE_ALLOW") {
        lastFailure = denied(publication.disposition, galleryReason("PUBLICATION", publication.disposition), provenance(
          candidateProvenance,
          relationship.authorityProvenance,
          qualification.authorityProvenance,
          eligibility.authorityProvenance,
          publication.authorityProvenance,
        ));
        continue;
      }
      const presentation = await this.dependencies.presentation.readPresentation(context, candidate);
      if (presentation.disposition !== "AUTHORITATIVE_ALLOW") {
        lastFailure = denied(presentation.disposition, galleryReason("PRESENTATION", presentation.disposition), provenance(
          candidateProvenance,
          relationship.authorityProvenance,
          qualification.authorityProvenance,
          eligibility.authorityProvenance,
          publication.authorityProvenance,
          presentation.authorityProvenance,
        ));
        continue;
      }
      if (!evidenceIsSufficient(
        candidate.authorityProvenance,
        relationship.authorityProvenance,
        qualification.authorityProvenance,
        eligibility.authorityProvenance,
        publication.authorityProvenance,
        presentation.authorityProvenance,
      ) || presentation.presentation.lineage.masterId !== candidate.artwork.identity.productionMasterId
        || presentation.presentation.lineage.masterVersion !== candidate.artwork.masterVersion
        || presentation.presentation.lineage.masterVersionRef !== candidate.artwork.identity.productionMasterVersion
        || presentation.presentation.lineage.assetId !== candidate.artwork.identity.assetId) {
        lastFailure = denied("AUTHORITATIVE_DENIAL", "INSUFFICIENT_AUTHORITY_EVIDENCE", candidateProvenance);
        continue;
      }

      const matchProvenance = provenance(
        candidateRead.authorityProvenance,
        candidate.authorityProvenance,
        relationship.authorityProvenance,
        qualification.authorityProvenance,
        eligibility.authorityProvenance,
        publication.authorityProvenance,
        presentation.authorityProvenance,
      );
      matches.push(Object.freeze({
        product: relationship.value.product.definition,
        artwork: candidate.artwork,
        compatibility: qualification.value.authority,
        customerPresentation: presentation.presentation,
        authorityProvenance: matchProvenance,
      }));
    }

    if (matches.length === 0) return lastFailure ?? denied(
      "AUTHORITATIVE_DENIAL",
      "NO_AUTHORITATIVE_MATCHES",
      observedProvenance,
    );
    return Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      matches: Object.freeze(matches) as readonly [CatalogDiscoveryMatch, ...CatalogDiscoveryMatch[]],
      authorityBoundary: NON_COMMERCIAL_AUTHORITY_BOUNDARY,
    });
  }
}
