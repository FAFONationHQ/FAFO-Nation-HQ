import type { Metadata } from "next";
import Header from "../../Header";
import { ProductCard } from "../_components/ProductCard";
import { fafoStorefrontCatalog } from "../../../lib/catalog/fafo-storefront-catalog";

export const metadata: Metadata = { title: "FAFO Cares", description: "Published merchandise supporting current FAFO Cares campaigns." };

export default function CaresStorePage() {
  const collection = fafoStorefrontCatalog.getStorefrontCollection("fafo-cares");
  const products = fafoStorefrontCatalog.listPublishedProductsForStorefrontCollection("fafo-cares");
  if (!collection) return null;

  return <main className="min-h-screen bg-black text-white"><Header /><section className="mx-auto max-w-7xl px-5 py-16"><p className="text-xs font-black uppercase tracking-[.28em] text-red-500">FAFO Nation Store</p><h1 className="mt-4 text-5xl font-black uppercase">{collection.name}</h1><p className="mt-5 max-w-3xl text-white/60">{collection.description}</p><div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{products.map((product) => <ProductCard key={product.slug} product={product} />)}</div></section></main>;
}
