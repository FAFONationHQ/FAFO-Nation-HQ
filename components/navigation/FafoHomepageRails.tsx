"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BranchingRailEnvironment } from "./BranchingRailEnvironment";
import {
  createFafoHomepageRails,
  resolveHomepageDestination,
} from "../../lib/navigation/fafo-homepage-rails";
import {
  defaultRailResponsivePolicy,
  type RailPresentationConfiguration,
} from "../../lib/navigation/branching-rail-presentation";
import type {
  RailTileDefinition,
} from "../../lib/navigation/branching-rail";

const configuration: RailPresentationConfiguration = {
  appearance: {
    frameColor: "#D4AF37",
    illuminationColor: "#A52332",
    backgroundColor: "#101013",
    showcaseWidthPercent: 80,
  },
  responsive: defaultRailResponsivePolicy,
};

function renderTile(
  tile: RailTileDefinition,
  selected: boolean,
) {
  const destination = tile.action.kind === "destination"
    ? resolveHomepageDestination(tile.action.href)
    : null;

  return (
    <span
      className={[
        "relative flex flex-col items-center justify-center",
        "overflow-hidden rounded-sm border bg-neutral-950",
        "px-4 py-3 text-center text-neutral-100",
        "transition-colors motion-reduce:transition-none",
        tile.featured ? "h-44 w-56" : "h-36 w-48",
        selected
          ? "border-white"
          : "border-[#D4AF37]/70",
      ].join(" ")}
    >
      {tile.artwork && (
        <Image
          src={tile.artwork}
          alt=""
          width={180}
          height={120}
          className="max-h-28 w-auto object-contain"
        />
      )}

      <span className="text-sm font-semibold tracking-wide">
        {tile.label}
      </span>

      {!tile.featured && (
        <span className="mt-2 text-xs text-neutral-300">
          {destination
            ? destination.status === "LIVE"
              ? "Explore"
              : destination.status === "PREVIEW"
                ? "Preview"
                : "Information"
            : "Not yet available"}
        </span>
      )}
    </span>
  );
}

export function FafoHomepageRails() {
  const router = useRouter();
  const [definition] = useState(createFafoHomepageRails);

  return (
    <section
      aria-label="FAFO Nation interactive navigation"
      data-fafo-homepage-rails
      className="min-w-0 w-full"
    >
      <BranchingRailEnvironment
        definition={definition}
        configuration={configuration}
        renderTile={renderTile}
        renderShowcase={() => null}
        onDestinationIntent={(href) => {
          const destination = resolveHomepageDestination(href);

          if (destination) {
            router.push(destination.href);
          }
        }}
      />
    </section>
  );
}
