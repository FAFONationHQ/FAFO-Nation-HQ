import type { CSSProperties } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  STOREFRONT_HQ_DESTINATIONS,
  STOREFRONT_HQ_MOBILE_DESTINATIONS,
  type StorefrontHQDestination,
} from "../../../lib/navigation/storefront-hq";

function hotspotPlacement(destination: StorefrontHQDestination): CSSProperties | undefined {
  const coordinates = destination.desktopHotspot.coordinates;
  if (!coordinates) return undefined;

  return {
    left: `${coordinates.xPercent}%`,
    position: "absolute",
    top: `${coordinates.yPercent}%`,
    transform: "translate(-50%, -50%)",
    width: `${coordinates.widthPercent}%`,
    height: `${coordinates.heightPercent}%`,
  };
}

function DestinationControl({ destination, hotspot = false }: { destination: StorefrontHQDestination; hotspot?: boolean }) {
  const className = "inline-flex min-h-11 items-center justify-center border px-4 py-3 text-center text-[10px] font-black uppercase tracking-[0.16em] transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4";
  const hotspotClassName = "group absolute inset-0 items-center border border-transparent p-0 hover:border-[#D4AF37]/80 hover:bg-[#D4AF37]/10 hover:shadow-[0_0_20px_rgba(212,175,55,0.35)] focus-visible:border-[#D4AF37] focus-visible:bg-[#7f1d1d]/15 focus-visible:outline-[#D4AF37] focus-visible:outline-offset-2 focus-visible:shadow-[0_0_24px_rgba(220,38,38,0.45)]";

  if (destination.state === "ACTIVE") {
    return (
      <Link
        aria-label={destination.accessibilityLabel}
        className={hotspot ? hotspotClassName : `${className} border-[#D4AF37]/60 text-[#D4AF37] hover:border-[#D4AF37] hover:bg-[#D4AF37]/10 focus-visible:outline-[#D4AF37]`}
        href={destination.href}
      >
        {hotspot ? <span className="sr-only">{destination.label}</span> : destination.label}
      </Link>
    );
  }

  return (
    <span
      aria-label={destination.accessibilityLabel}
      className={hotspot ? "pointer-events-none absolute border border-transparent" : `${className} cursor-not-allowed border-white/10 text-white/35`}
      role="status"
    >
      {hotspot ? <span className="sr-only">{destination.label} — COMING SOON</span> : <>{destination.label} <span className="ml-2 text-[9px] tracking-[0.12em]">COMING SOON</span></>}
    </span>
  );
}

export function StorefrontHQNavigation() {
  return (
      <section aria-labelledby="storefront-hq-navigation-heading" className="border-y border-white/10 bg-white/[0.02] px-5 py-10 sm:px-10 lg:px-16">
        <div className="mx-auto max-w-7xl">
          <p className="text-xs font-black uppercase tracking-[0.28em] text-red-600">Storefront HQ</p>
          <h2 id="storefront-hq-navigation-heading" className="mt-3 text-2xl font-black uppercase text-[#D4AF37] sm:text-3xl">Choose your department</h2>
          <p className="mt-3 max-w-3xl text-sm leading-7 text-white/60">Enter the warehouse through its marked departments, then browse the currently published FAFO Nation gear.</p>

          <figure className="relative mt-7 overflow-hidden border border-white/15 bg-black">
            <Image
              alt="FAFO Nation Storefront HQ warehouse with marked gear departments"
              className="h-auto w-full"
              height={941}
              preload
              sizes="100vw"
              src="/images/storefront/storefront-hq-warehouse.png"
              unoptimized
              width={1672}
            />
            <nav aria-label="Storefront HQ warehouse departments" className="absolute inset-0 hidden lg:block">
            {STOREFRONT_HQ_DESTINATIONS.filter((destination) => "coordinates" in destination.desktopHotspot).map((destination) => (
              <div data-hotspot-id={destination.desktopHotspot.id} key={destination.id} style={hotspotPlacement(destination)}>
                <DestinationControl destination={destination} hotspot />
              </div>
            ))}
            </nav>
          </figure>

          <nav aria-label="Storefront HQ mobile departments" className="mt-7 grid gap-3 sm:grid-cols-2 lg:hidden">
            {STOREFRONT_HQ_MOBILE_DESTINATIONS.map((destination) => (
              <DestinationControl destination={destination} key={destination.id} />
            ))}
          </nav>
        </div>
      </section>
  );
}
