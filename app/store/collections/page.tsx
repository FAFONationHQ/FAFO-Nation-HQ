import Link from "next/link";
import Header from "../../Header";
import { fafoStorefrontCatalog } from "../../../lib/catalog/fafo-storefront-catalog";

export default function CollectionsPage() {
  const collections = fafoStorefrontCatalog.listStorefrontCollections();

  return <main className="min-h-screen bg-black text-white"><Header /><section className="mx-auto max-w-7xl px-5 py-16"><p className="text-xs font-black uppercase tracking-[.28em] text-red-500">FAFO Nation Store</p><h1 className="mt-4 text-5xl font-black uppercase">Collections</h1><div className="mt-10 grid gap-4 md:grid-cols-2">{collections.map((collection) => {
    const count = fafoStorefrontCatalog.listPublishedProductsForStorefrontCollection(collection.slug).length;
    const content = <><p className="text-xs font-black uppercase tracking-[.18em] text-[#D4AF37]">{collection.state === "COMING_SOON" ? "COMING SOON" : count ? `${count} approved listings` : "Active collection"}</p><h2 className="mt-3 text-2xl font-black uppercase">{collection.name}</h2><p className="mt-3 text-white/60">{collection.description}</p></>;
    return collection.state === "ACTIVE" && collection.href ? <Link key={collection.slug} href={collection.href} className="border border-white/15 p-6 transition hover:border-[#D4AF37]/60">{content}</Link> : <article key={collection.slug} className="border border-white/10 p-6 text-white/60">{content}</article>;
  })}</div></section></main>;
}
