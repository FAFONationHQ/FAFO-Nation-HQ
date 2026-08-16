import type { Metadata } from "next";
import Header from "../Header";
import { InteractiveLink } from "../components/InteractiveLink";
import {
  remasteredProducts,
  remasteredProductUrl,
  type RemasteredProduct,
} from "../../lib/catalog/remastered";

const collections: readonly RemasteredProduct["collection"][] = [
  "Apparel",
  "Accessories",
  "FAFO Cares",
];

export const metadata: Metadata = {
  title: "FAFO Nation Remastered Catalog",
  description: "Current Remastered FAFO Nation gear available through the live storefront.",
};

export default function StorePage() {
  return (
    <main className="min-h-screen bg-black text-white">
      <Header />

      <section className="relative overflow-hidden border-b border-white/10 px-5 py-20 sm:px-10 sm:py-24 lg:px-16 lg:py-32">
        <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 h-[560px] w-[920px] max-w-full -translate-x-1/2 bg-[radial-gradient(circle,rgba(212,175,55,0.14)_0%,rgba(127,29,29,0.09)_38%,rgba(0,0,0,0)_70%)]" />
        <div className="relative z-10 mx-auto w-full max-w-7xl">
          <p className="text-xs font-black uppercase tracking-[0.32em] text-red-600">Mission Gear</p>
          <h1 className="mt-5 text-5xl font-black uppercase leading-[0.9] tracking-[-0.05em] sm:text-7xl lg:text-9xl">Remastered <span className="block text-[#D4AF37]">Catalog</span></h1>
          <div className="mt-8 h-px w-24 bg-red-600" />
          <p className="mt-8 max-w-3xl text-base font-medium leading-8 text-white/65 sm:text-lg sm:leading-9">Only current Remastered releases are listed here. Select a product to choose its live variants, review current pricing, add it to your cart, and complete guest checkout through the active FAFO Nation Printify storefront.</p>
          <div className="mt-9 flex flex-wrap gap-3">
            {collections.map((collection) => (
              <InteractiveLink key={collection} href={`#${collection.toLowerCase().replaceAll(" ", "-")}`} variant="fafo" tone="secondary">{collection}</InteractiveLink>
            ))}
          </div>
        </div>
      </section>

      <section className="px-5 py-16 sm:px-10 sm:py-20 lg:px-16">
        <div className="mx-auto w-full max-w-7xl space-y-16">
          {collections.map((collection) => {
            const products = remasteredProducts.filter((product) => product.collection === collection);

            return (
              <section key={collection} id={collection.toLowerCase().replaceAll(" ", "-")} aria-labelledby={`${collection}-heading`}>
                <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/15 pb-5">
                  <div>
                    <p className="text-xs font-black uppercase tracking-[0.24em] text-red-600">Current Release</p>
                    <h2 id={`${collection}-heading`} className="mt-3 text-3xl font-black uppercase text-[#D4AF37] sm:text-4xl">{collection}</h2>
                  </div>
                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-white/45">{products.length} live products</p>
                </div>
                <div className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {products.map((product) => (
                    <article key={product.id} className="flex min-h-60 flex-col border border-white/15 bg-[#111214] p-6">
                      <p className="text-[10px] font-black uppercase tracking-[0.18em] text-red-500">Remastered Release</p>
                      <h3 className="mt-4 text-lg font-black uppercase leading-tight text-[#D4AF37]">{product.title}</h3>
                      <p className="mt-4 text-sm leading-6 text-white/55">Live pricing, imagery, availability, and selectable variants are managed at the product destination.</p>
                      <InteractiveLink href={remasteredProductUrl(product.id)} external variant="fafo" className="mt-auto pt-6">Choose options</InteractiveLink>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </section>
    </main>
  );
}
