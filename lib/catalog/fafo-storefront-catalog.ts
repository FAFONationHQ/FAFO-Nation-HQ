import type { CatalogReader, StorefrontCollection, StorefrontCollectionDestination, StorefrontProduct } from "./port";
import { catalogCollections, publishedProducts } from "./index";
import { capabilityIsEnabled } from "../foundation/modules";
import { fafoFoundationModules } from "../foundation/fafo-composition";
import { buildCapabilityRoute } from "../store/build-capabilities";
import type { ProductAction } from "../store/product-actions";

function actionsFor(product: (typeof publishedProducts)[number]): readonly ProductAction[] {
  return product.capabilities.flatMap((capability): ProductAction[] => {
    if (capability.tier === "DEFAULT" && capabilityIsEnabled(fafoFoundationModules, "product.external-purchase")) {
      return [{ id: "external-purchase", label: "Continue to Printify ↗", description: "Select variants and complete purchase through the temporary Printify fallback.", status: "AVAILABLE", href: product.purchase.url, external: true }];
    }
    if (capability.tier === "PERSONALIZATION" && capabilityIsEnabled(fafoFoundationModules, "product.personalization") && capability.status === "REVIEW_REQUIRED") {
      return [{ id: "personalization", label: "Personalize this", description: "Make approved personal changes to this exact product.", status: "REVIEW_REQUIRED", notice: capability.notice }];
    }
    if (capability.tier === "CUSTOM_BUILD" && capabilityIsEnabled(fafoFoundationModules, "product.custom-build") && capability.available) {
      return [{ id: "custom-build", label: "Custom build this", description: "Use this exact product as the base for a deeper custom project.", status: "AVAILABLE", href: buildCapabilityRoute("custom-build", product.slug) }];
    }
    return [];
  });
}

const products: readonly StorefrontProduct[] = publishedProducts.map((product) => {
  const searchDiscovery = product.searchDiscovery;
  const title = searchDiscovery?.customerFacingTitle ?? product.title;
  const description = searchDiscovery?.customerFacingDescription ?? product.description;
  const image = { ...product.image, alt: searchDiscovery?.imageAltText ?? product.image.alt };

  return {
    slug: product.slug,
    title,
    description,
    searchDiscovery,
    structuredData: {
      name: title,
      description,
      urlSlug: searchDiscovery?.urlSlug ?? product.slug,
      image,
    },
    collectionSlug: product.collection,
    price: product.price,
    image,
    actions: actionsFor(product),
  };
});

const collections: readonly StorefrontCollection[] = catalogCollections.map((collection) => ({
  slug: collection.slug,
  name: collection.name,
  description: collection.description,
  hasPublishedProducts: products.some((product) => product.collectionSlug === collection.slug),
}));

const productSlugsFor = (predicate: (product: StorefrontProduct) => boolean) => products.filter(predicate).map((product) => product.slug);
const allPublishedProductSlugs = products.map((product) => product.slug);
const fafoCaresProductSlugs = productSlugsFor((product) => /fafo cares|beating cancer/i.test(product.title));
const noRefundsProductSlugs = productSlugsFor((product) => /no refunds/i.test(product.title));
const miscellaneousProductSlugs = productSlugsFor((product) => product.collectionSlug === "accessories" || product.collectionSlug === "drinkware");

const storefrontCollectionProductSlugs = new Map<string, readonly string[]>([
  ["fafo-gear", allPublishedProductSlugs],
  ["fafo-cares", fafoCaresProductSlugs],
  ["no-refunds", noRefundsProductSlugs],
  ["miscellaneous", miscellaneousProductSlugs],
  ["new-arrivals", []],
  ["apparel", productSlugsFor((product) => product.collectionSlug === "apparel")],
  ["drinkware", productSlugsFor((product) => product.collectionSlug === "drinkware")],
  ["accessories", productSlugsFor((product) => product.collectionSlug === "accessories")],
]);

const storefrontCollections: readonly StorefrontCollectionDestination[] = [
  { slug: "fafo-gear", name: "FAFO Gear", description: "Current published FAFO Nation merchandise across active product categories.", state: "ACTIVE", href: "/store/collections/fafo-gear" },
  { slug: "fafo-cares", name: "FAFO Cares", description: "Published merchandise supporting current FAFO Cares campaigns.", state: "ACTIVE", href: "/store/fafo-cares" },
  { slug: "no-refunds", name: "No Refunds Collection", description: "Published No Refunds on Consequences merchandise from the current catalog.", state: "ACTIVE", href: "/store/collections/no-refunds" },
  { slug: "miscellaneous", name: "Miscellaneous", description: "Published assorted FAFO merchandise, including drinkware and accessories.", state: "ACTIVE", href: "/store/collections/miscellaneous" },
  { slug: "new-arrivals", name: "New Arrivals", description: "A destination reserved for published releases once catalog release chronology is recorded.", state: "ACTIVE", href: "/store/collections/new-arrivals", emptyState: "New arrival ordering is not yet published. Current releases remain available through FAFO Gear." },
  { slug: "fafo-trades", name: "FAFO Trades", description: "The first FAFO Trades releases are being prepared for publication.", state: "COMING_SOON" },
  { slug: "fafo-k9-gear", name: "FAFO Canine Gear", description: "FAFO Canine Gear products are not yet publication-ready.", state: "COMING_SOON" },
  { slug: "headwear", name: "Headgear", description: "Headgear products are not yet publication-ready.", state: "COMING_SOON" },
  { slug: "reserved-custom-orders", name: "Reserved / Custom Orders", description: "Reserved and custom-order items are not public storefront listings.", state: "COMING_SOON" },
];

const legacyStorefrontCollections: readonly StorefrontCollectionDestination[] = collections
  .filter((collection) => collection.hasPublishedProducts)
  .map((collection) => ({ slug: collection.slug, name: collection.name, description: collection.description, state: "ACTIVE", href: `/store/collections/${collection.slug}` }));

const storefrontCollectionBySlug = new Map(
  [...storefrontCollections, ...legacyStorefrontCollections].map((collection) => [collection.slug, collection]),
);

function storefrontCollectionProducts(slug: string): readonly StorefrontProduct[] {
  const productSlugs = storefrontCollectionProductSlugs.get(slug);
  if (productSlugs) return productSlugs.flatMap((productSlug) => products.filter((product) => product.slug === productSlug));
  return [];
}

export const fafoStorefrontCatalog: CatalogReader = {
  listPublishedProducts: () => products,
  getPublishedProduct: (slug) => products.find((product) => product.slug === slug),
  listCollections: () => collections,
  getCollection: (slug) => collections.find((collection) => collection.slug === slug),
  listStorefrontCollections: () => storefrontCollections,
  getStorefrontCollection: (slug) => storefrontCollectionBySlug.get(slug),
  listPublishedProductsForStorefrontCollection: storefrontCollectionProducts,
};
