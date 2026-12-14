"use client";

import { useState } from "react";
import { BranchingRailEnvironment } from "../../components/navigation/BranchingRailEnvironment";
import { defaultRailResponsivePolicy } from "../../lib/navigation/branching-rail-presentation";
import type { BranchingRailDefinition } from "../../lib/navigation/branching-rail";

const definition: BranchingRailDefinition = {
  id: "eng09-synthetic-lab",
  rootRailIds: ["primary", "secondary"],
  rails: [
    {
      id: "primary",
      label: "Primary rail",
      depth: "foreground",
      tiles: [
        {
          id: "collections",
          label: "Browse collections",
          action: { kind: "branch", railId: "collections-rail" },
        },
        ...Array.from({ length: 10 }, (_, index) => ({
          id: `primary-${index}`,
          label: `Primary tile ${index + 1}`,
          action: { kind: "display" as const },
        })),
      ],
    },
    {
      id: "secondary",
      label: "Secondary rail",
      depth: "background",
      tiles: [
        {
          id: "alternate",
          label: "Alternate branch",
          action: { kind: "branch", railId: "alternate-rail" },
        },
        {
          id: "destination",
          label: "Destination intent",
          action: { kind: "destination", href: "/synthetic-destination" },
        },
        ...Array.from({ length: 8 }, (_, index) => ({
          id: `secondary-${index}`,
          label: `Secondary tile ${index + 1}`,
          action: { kind: "display" as const },
        })),
      ],
    },
    {
      id: "collections-rail",
      label: "Collections rail",
      depth: "branch",
      tiles: [
        {
          id: "products",
          label: "Browse products",
          action: { kind: "branch", railId: "products-rail" },
        },
      ],
    },
    {
      id: "products-rail",
      label: "Products rail",
      depth: "branch",
      tiles: Array.from({ length: 10 }, (_, index) => ({
        id: `product-${index}`,
        label: `Synthetic product ${index + 1}`,
        action: {
          kind: "showcase" as const,
          productId: `synthetic-product-${index}`,
        },
      })),
    },
    {
      id: "alternate-rail",
      label: "Alternate rail",
      depth: "branch",
      tiles: [
        {
          id: "alternate-display",
          label: "Alternate display",
          action: { kind: "display" },
        },
      ],
    },
  ],
};

const configuration = {
  appearance: {
    frameColor: "#D4AF37",
    illuminationColor: "#A52332",
    backgroundColor: "#101013",
    showcaseWidthPercent: 80,
  },
  responsive: defaultRailResponsivePolicy,
};

export function RailLab() {
  const [destination, setDestination] = useState("");

  return (
    <main className="min-h-screen bg-neutral-950 p-4 text-white">
      <h1>ENG-09 Synthetic Rail Laboratory</h1>
      <p>Development-only interaction fixture. No commercial authority.</p>

      <output aria-label="Recorded destination intent">
        {destination || "No destination selected"}
      </output>

      <BranchingRailEnvironment
        definition={definition}
        configuration={configuration}
        onDestinationIntent={setDestination}
        renderTile={(tile, selected) => (
          <span
            className="flex h-32 w-48 items-center justify-center rounded border p-4"
            style={{
              borderColor: selected ? "#FFFFFF" : "#D4AF37",
              backgroundColor: selected ? "#701923" : "#202024",
            }}
          >
            {tile.label}
          </span>
        )}
        renderShowcase={(selection) => (
          <div className="min-h-64 border border-neutral-500 p-6">
            <h2>Synthetic product showcase</h2>
            <p>{selection.productId}</p>
            <p>Interaction testing only.</p>
          </div>
        )}
      />
    </main>
  );
}
