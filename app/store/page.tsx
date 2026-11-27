import type { Metadata } from "next";
import Header from "../Header";
import { fafoStorefrontCatalog } from "../../lib/catalog/fafo-storefront-catalog";
import { ProductCard } from "./_components/ProductCard";
import { StorefrontHQNavigation } from "./_components/StorefrontHQNavigation";

export const metadata: Metadata = {
  title: "FAFO Nation Remastered Catalog",
  description: "Current approved Remastered FAFO Nation gear and available product actions.",
};

export default function StorePage() {
  const products = fafoStorefrontCatalog.listPublishedProducts();
  const collections = fafoStorefrontCatalog
    .listCollections()
    .filter((collection) => collection.hasPublishedProducts);
  return (
    <main className="min-h-screen bg-black text-white">
      <Header />

      <StorefrontHQNavigation />

      <section aria-labelledby="published-catalog-heading" className="px-5 py-16 sm:px-10 sm:py-20 lg:px-16">
        <div className="mx-auto w-full max-w-7xl space-y-16">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.28em] text-red-600">Published gear</p>
            <h2 id="published-catalog-heading" className="mt-3 text-3xl font-black uppercase text-[#D4AF37] sm:text-4xl">Current catalog</h2>
            <p className="mt-4 max-w-3xl text-sm leading-7 text-white/60">Only currently published releases are shown. Select a collection or product to review its approved price and the actions available for that exact item.</p>
          </div>
          {collections.map((collection) => {
            const collectionProducts = products.filter((product) => product.collectionSlug === collection.slug);

            return (
              <section key={collection.slug} id={collection.slug} aria-labelledby={`${collection.slug}-heading`}>
                <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/15 pb-5">
                  <div>
                    <p className="text-xs font-black uppercase tracking-[0.24em] text-red-600">Current Release</p>
                    <h2 id={`${collection.slug}-heading`} className="mt-3 text-3xl font-black uppercase text-[#D4AF37] sm:text-4xl">
                      {collection.name}
                    </h2>
                    <p className="mt-3 max-w-2xl text-sm leading-6 text-white/55">{collection.description}</p>
                  </div>
                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-white/50">
                    {collectionProducts.length} approved {collectionProducts.length === 1 ? "listing" : "listings"}
                  </p>
                </div>
                <div className="mt-7 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {collectionProducts.map((product) => <ProductCard key={product.slug} product={product} />)}
                </div>
              </section>
            );
          })}
        </div>
      </section>
    </main>
  );
}
