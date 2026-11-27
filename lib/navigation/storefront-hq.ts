export type StorefrontHQDestinationState = "ACTIVE" | "COMING_SOON";

export type StorefrontHQHotspotCoordinates = Readonly<{
  xPercent: number;
  yPercent: number;
  widthPercent: number;
  heightPercent: number;
}>;

type StorefrontHQDestinationBase = Readonly<{
  id: string;
  label: string;
  accessibilityLabel: string;
  state: StorefrontHQDestinationState;
  desktopHotspot: Readonly<{
    id: string;
    coordinates?: StorefrontHQHotspotCoordinates;
  }>;
  mobileOrder: number;
}>;

export type ActiveStorefrontHQDestination = StorefrontHQDestinationBase & Readonly<{
  state: "ACTIVE";
  href: `/${string}`;
}>;

export type ComingSoonStorefrontHQDestination = StorefrontHQDestinationBase & Readonly<{
  state: "COMING_SOON";
  href?: never;
}>;

export type StorefrontHQDestination =
  | ActiveStorefrontHQDestination
  | ComingSoonStorefrontHQDestination;

export const STOREFRONT_HQ_DESTINATIONS = [
  {
    id: "fafo-gear",
    label: "FAFO Gear",
    accessibilityLabel: "Browse FAFO Gear",
    state: "ACTIVE",
    href: "/store/collections/fafo-gear",
    desktopHotspot: { id: "fafo-gear", coordinates: { xPercent: 87.2, yPercent: 23.4, widthPercent: 10.6, heightPercent: 4.2 } },
    mobileOrder: 1,
  },
  {
    id: "fafo-collections",
    label: "FAFO Collections",
    accessibilityLabel: "Browse FAFO Collections",
    state: "ACTIVE",
    href: "/store/collections",
    desktopHotspot: { id: "fafo-collections", coordinates: { xPercent: 87.2, yPercent: 28.3, widthPercent: 10.6, heightPercent: 4.2 } },
    mobileOrder: 2,
  },
  {
    id: "custom-shop",
    label: "Custom Shop",
    accessibilityLabel: "Visit the Custom Shop",
    state: "ACTIVE",
    href: "/custom-shop",
    desktopHotspot: { id: "custom-shop", coordinates: { xPercent: 87.2, yPercent: 33.1, widthPercent: 10.6, heightPercent: 4.2 } },
    mobileOrder: 3,
  },
  {
    id: "fafo-cares",
    label: "FAFO Cares",
    accessibilityLabel: "Browse FAFO Cares",
    state: "ACTIVE",
    href: "/store/fafo-cares",
    desktopHotspot: { id: "fafo-cares", coordinates: { xPercent: 87.2, yPercent: 37.8, widthPercent: 10.6, heightPercent: 4.2 } },
    mobileOrder: 4,
  },
  {
    id: "no-refunds",
    label: "No Refunds Collection",
    accessibilityLabel: "Browse the No Refunds Collection",
    state: "ACTIVE",
    href: "/store/collections/no-refunds",
    desktopHotspot: { id: "no-refunds", coordinates: { xPercent: 87.2, yPercent: 42.5, widthPercent: 10.6, heightPercent: 4.2 } },
    mobileOrder: 5,
  },
  {
    id: "fafo-trades",
    label: "FAFO Trades",
    accessibilityLabel: "FAFO Trades — COMING SOON",
    state: "COMING_SOON",
    desktopHotspot: { id: "fafo-trades", coordinates: { xPercent: 87.2, yPercent: 47.7, widthPercent: 10.6, heightPercent: 4.2 } },
    mobileOrder: 6,
  },
  {
    id: "new-arrivals",
    label: "New Arrivals",
    accessibilityLabel: "Browse New Arrivals",
    state: "ACTIVE",
    href: "/store/collections/new-arrivals",
    desktopHotspot: { id: "new-arrivals" },
    mobileOrder: 7,
  },
  {
    id: "miscellaneous",
    label: "Miscellaneous",
    accessibilityLabel: "Browse Miscellaneous FAFO merchandise",
    state: "ACTIVE",
    href: "/store/collections/miscellaneous",
    desktopHotspot: { id: "miscellaneous" },
    mobileOrder: 8,
  },
  {
    id: "challenge-coins",
    label: "Challenge Coins",
    accessibilityLabel: "Challenge Coins — COMING SOON",
    state: "COMING_SOON",
    desktopHotspot: { id: "challenge-coins" },
    mobileOrder: 9,
  },
  {
    id: "morale-patches",
    label: "Morale Patches",
    accessibilityLabel: "Morale Patches — COMING SOON",
    state: "COMING_SOON",
    desktopHotspot: { id: "morale-patches" },
    mobileOrder: 10,
  },
  {
    id: "fafo-canine-gear",
    label: "FAFO Canine Gear",
    accessibilityLabel: "FAFO Canine Gear — COMING SOON",
    state: "COMING_SOON",
    desktopHotspot: { id: "fafo-canine-gear" },
    mobileOrder: 11,
  },
] as const satisfies readonly StorefrontHQDestination[];

export const STOREFRONT_HQ_MOBILE_DESTINATIONS = [...STOREFRONT_HQ_DESTINATIONS].sort(
  (left, right) => left.mobileOrder - right.mobileOrder,
);
