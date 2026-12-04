import type { Money } from "../foundation/money";
import type { CompatibilityAuthorityResult } from "../foundation/product-compatibility";
import type { ProductDefinition, TenantQualifiedIdentity } from "../foundation/product-truth";
import type { VersionedFoundationReference } from "../foundation/stable-set";
import type { CustomerPresentationLineage, CustomerSafePresentation } from "../gallery/customer-presentation-projection";
import type { GalleryAccess } from "../gallery/repository";
import type { ProductAction } from "../store/product-actions";
import type { SearchDiscoveryPackage } from "./index";

export type CatalogImage = Readonly<{ src: string; alt: string }>;

export type CatalogAuthorityDisposition =
  | "AUTHORITATIVE_ALLOW"
  | "AUTHORITATIVE_DENIAL"
  | "CANONICAL_ABSENCE"
  | "INFRASTRUCTURE_UNAVAILABLE";

export type CatalogReadContext = GalleryAccess & Readonly<{
  evaluatedAt: string;
}>;

export type ArtworkFirstCatalogQuery = Readonly<{
  lineage: CustomerPresentationLineage;
}>;

export type ProductFirstCatalogQuery = Readonly<{
  product: TenantQualifiedIdentity;
  variant?: TenantQualifiedIdentity;
  surface?: TenantQualifiedIdentity;
  nationalEdition?: TenantQualifiedIdentity;
}>;

type CatalogNonCommercialAuthorityBoundary = Readonly<{
  commercialAvailabilityAuthorized: false;
  pricingApproved: false;
  inventoryAuthorized: false;
  checkoutAuthorized: false;
  productionAuthorized: false;
}>;

type CatalogDiscoveryMatch = Readonly<{
  product: ProductDefinition;
  artwork: CustomerPresentationLineage;
  compatibility: CompatibilityAuthorityResult;
  customerPresentation?: CustomerSafePresentation;
  authorityProvenance: readonly VersionedFoundationReference[];
}>;

export type CatalogDiscoveryResult =
  | Readonly<{
      disposition: "AUTHORITATIVE_ALLOW";
      matches: readonly [CatalogDiscoveryMatch, ...CatalogDiscoveryMatch[]];
      authorityBoundary: CatalogNonCommercialAuthorityBoundary;
    }>
  | Readonly<{
      disposition: Exclude<CatalogAuthorityDisposition, "AUTHORITATIVE_ALLOW">;
      matches: readonly [];
      reason: string;
      authorityProvenance: readonly VersionedFoundationReference[];
      authorityBoundary: CatalogNonCommercialAuthorityBoundary;
    }>;

export interface CanonicalCatalogReader {
  discoverProductsForArtwork(context: CatalogReadContext, query: ArtworkFirstCatalogQuery): Promise<CatalogDiscoveryResult>;
  discoverArtworkForProduct(context: CatalogReadContext, query: ProductFirstCatalogQuery): Promise<CatalogDiscoveryResult>;
}

// This is a source interface for a future Product schema emitter, not schema output.
export type ProductStructuredDataInput = Readonly<{
  name: string;
  description?: string;
  urlSlug: string;
  image: CatalogImage;
}>;

export type StorefrontProduct = Readonly<{
  slug: string;
  title: string;
  description?: string;
  searchDiscovery?: SearchDiscoveryPackage;
  structuredData: ProductStructuredDataInput;
  collectionSlug: string;
  price: Money;
  image: CatalogImage;
  actions: readonly ProductAction[];
}>; 

export type StorefrontCollection = Readonly<{
  slug: string;
  name: string;
  description: string;
  hasPublishedProducts: boolean;
}>;

export type StorefrontCollectionState = "ACTIVE" | "COMING_SOON";

export type StorefrontCollectionDestination = Readonly<{
  slug: string;
  name: string;
  description: string;
  state: StorefrontCollectionState;
  href?: `/${string}`;
  emptyState?: string;
}>;

export interface CatalogReader {
  listPublishedProducts(): readonly StorefrontProduct[];
  getPublishedProduct(slug: string): StorefrontProduct | undefined;
  listCollections(): readonly StorefrontCollection[];
  getCollection(slug: string): StorefrontCollection | undefined;
  listStorefrontCollections(): readonly StorefrontCollectionDestination[];
  getStorefrontCollection(slug: string): StorefrontCollectionDestination | undefined;
  listPublishedProductsForStorefrontCollection(slug: string): readonly StorefrontProduct[];
}
