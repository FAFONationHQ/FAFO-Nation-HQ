import type { Money } from "../foundation/money";
import type { ProductAction } from "../store/product-actions";
import type { SearchDiscoveryPackage } from "./index";

export type CatalogImage = Readonly<{ src: string; alt: string }>;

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
