import {
  PUBLIC_ROUTES,
  INTENTIONALLY_BLOCKED_ROUTES,
} from "./public-routes";
import { FEATURE_STATUS } from "../config/features";
import type {
  BranchingRailDefinition,
  RailTileDefinition,
} from "./branching-rail";

type Destination = Readonly<{
  id: string;
  label: string;
  href?: string;
  artwork?: string;
  featured?: boolean;
}>;

const foreground: readonly Destination[] = [
  { id: "merch-store", label: "Merch Store", href: "/store" },
  { id: "custom-gear-shop", label: "Custom Gear Shop", href: "/custom-shop" },
  {
    id: "heritage-crest",
    label: "Heritage Crest",
    artwork: "/assets/logos/FAFO%20Heritage%20Crest.png",
    featured: true,
  },
  { id: "fafo-radio", label: "FAFO Nation Radio" },
  { id: "velvet-witch", label: "Velvet Witch", href: "/media/featured-artist" },
  { id: "global-operations", label: "Global Operations" },
];

const background: readonly Destination[] = [
  { id: "the-line", label: "The Line" },
  { id: "fafo-cares", label: "FAFO Cares" },
  { id: "fafo-world-map", label: "FAFO World Map", href: "/fafo-world" },
  { id: "operations", label: "Operations" },
  { id: "the-troops", label: "The Troops" },
  { id: "fafo-media", label: "FAFO Nation Media", href: "/media" },
];

export function resolveHomepageDestination(href: string) {
  if (INTENTIONALLY_BLOCKED_ROUTES.some((path) => path === href)) {
    return null;
  }

  const route = PUBLIC_ROUTES.find((entry) => entry.path === href);

  if (!route) return null;

  const status = FEATURE_STATUS[route.feature];

  if (status === "BLOCKED") return null;

  if (status === "PLANNED" && href !== "/custom-shop") {
    return null;
  }

  return { href: route.path, status };
}

function createTile(destination: Destination): RailTileDefinition {
  const resolved = destination.href
    ? resolveHomepageDestination(destination.href)
    : null;

  return {
    id: destination.id,
    label: destination.label,
    ...(destination.artwork ? { artwork: destination.artwork } : {}),
    ...(destination.featured ? { featured: true } : {}),
    action: resolved
      ? { kind: "destination", href: resolved.href }
      : { kind: "display" },
  };
}

export function createFafoHomepageRails(): BranchingRailDefinition {
  return {
    id: "fafo-homepage",
    rootRailIds: ["foreground", "background"],
    rails: [
      {
        id: "foreground",
        label: "FAFO Nation primary navigation",
        depth: "foreground",
        tiles: foreground.map(createTile),
      },
      {
        id: "background",
        label: "FAFO Nation community navigation",
        depth: "background",
        tiles: background.map(createTile),
      },
    ],
  };
}
