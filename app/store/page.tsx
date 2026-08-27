import type { Metadata } from "next";
import Header from "../Header";
import { InteractiveLink } from "../components/InteractiveLink";
import { fafoStorefrontCatalog } from "../../lib/catalog/fafo-storefront-catalog";
import { ProductCard } from "./_components/ProductCard";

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

      <section className="relative overflow-hidden border-b border-white/10 px-5 py-20 sm:px-10 sm:py-24 lg:px-16 lg:py-32">
        <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 h-[560px] w-[920px] max-w-full -translate-x-1/2 bg-[radial-gradient(circle,rgba(212,175,55,0.14)_0%,rgba(127,29,29,0.09)_38%,rgba(0,0,0,0)_70%)]" />
        <div className="relative z-10 mx-auto w-full max-w-7xl">
          <p className="text-xs font-black uppercase tracking-[0.32em] text-red-600">Mission Gear</p>
          <h1 className="mt-5 text-5xl font-black uppercase leading-[0.9] tracking-[-0.05em] sm:text-7xl lg:text-9xl">
            Remastered <span className="block text-[#D4AF37]">Catalog</span>
          </h1>
          <div className="mt-8 h-px w-24 bg-red-600" />
          <p className="mt-8 max-w-3xl text-base font-medium leading-8 text-white/65 sm:text-lg sm:leading-9">
            Only currently published releases are shown. Select a product to review its approved price and the actions available for that exact item.
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            {collections.map((collection) => (
              <InteractiveLink key={collection.slug} href={`#${collection.slug}`} variant="fafo" tone="secondary">
                {collection.name}
              </InteractiveLink>
            ))}
          </div>
        </div>
      </section>

      <section className="px-5 py-16 sm:px-10 sm:py-20 lg:px-16">
        <div className="mx-auto w-full max-w-7xl space-y-16">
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
