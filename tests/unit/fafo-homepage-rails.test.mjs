import { describe, expect, it } from "vitest";
import {
  createFafoHomepageRails,
  resolveHomepageDestination,
} from "../../lib/navigation/fafo-homepage-rails";
import {
  validateBranchingRail,
} from "../../lib/navigation/branching-rail";
import {
  INTENTIONALLY_BLOCKED_ROUTES,
  PRIVATE_COMMISSIONING_ROUTES,
  PUBLIC_ROUTES,
} from "../../lib/navigation/public-routes";
import {
  FEATURE_STATUS,
} from "../../lib/config/features";

function tiles() {
  return createFafoHomepageRails().rails.flatMap(
    rail => rail.tiles
  );
}

function tile(id) {
  const result = tiles().find(entry => entry.id === id);
  expect(result).toBeDefined();
  return result;
}

describe("FAFO homepage rail configuration", () => {
  it("passes reusable rail structural validation", () => {
    expect(() =>
      validateBranchingRail(createFafoHomepageRails())
    ).not.toThrow();
  });

  it("contains exactly two independent root rails", () => {
    const definition = createFafoHomepageRails();
    expect(definition.rootRailIds).toEqual([
      "foreground", "background",
    ]);
    expect(definition.rails).toHaveLength(2);
  });

  it("preserves foreground tile ordering", () => {
    expect(createFafoHomepageRails().rails[0].tiles.map(
      entry => entry.id
    )).toEqual([
      "merch-store",
      "custom-gear-shop",
      "heritage-crest",
      "fafo-radio",
      "velvet-witch",
      "global-operations",
    ]);
  });

  it("preserves background tile ordering", () => {
    expect(createFafoHomepageRails().rails[1].tiles.map(
      entry => entry.id
    )).toEqual([
      "the-line",
      "fafo-cares",
      "fafo-world-map",
      "operations",
      "the-troops",
      "fafo-media",
    ]);
  });

  it("contains twelve unique tiles", () => {
    expect(tiles()).toHaveLength(12);
    expect(new Set(tiles().map(entry => entry.id)).size)
      .toBe(12);
  });

  it("preserves distinct rail depth", () => {
    expect(createFafoHomepageRails().rails.map(
      rail => rail.depth
    )).toEqual(["foreground", "background"]);
  });

  it("preserves the featured Heritage Crest", () => {
    expect(tile("heritage-crest")).toMatchObject({
      featured: true,
      artwork: "/assets/logos/FAFO%20Heritage%20Crest.png",
      action: { kind: "display" },
    });
  });

  it("does not invent additional featured tiles", () => {
    expect(tiles().filter(entry => entry.featured))
      .toHaveLength(1);
  });

  it.each([
    ["merch-store", "/store"],
    ["custom-gear-shop", "/custom-shop"],
    ["velvet-witch", "/media/featured-artist"],
    ["fafo-world-map", "/fafo-world"],
    ["fafo-media", "/media"],
  ])("preserves established destination %s", (id, href) => {
    expect(tile(id).action).toEqual({
      kind: "destination",
      href,
    });
  });

  it.each([
    "fafo-radio",
    "global-operations",
    "the-line",
    "fafo-cares",
    "operations",
    "the-troops",
  ])("keeps unresolved or restricted tile %s display-only", id => {
    expect(tile(id).action).toEqual({ kind: "display" });
  });

  it("contains exactly five navigable destinations", () => {
    expect(tiles().filter(
      entry => entry.action.kind === "destination"
    )).toHaveLength(5);
  });

  it("does not introduce synthetic product showcases", () => {
    expect(tiles().some(
      entry => entry.action.kind === "showcase"
    )).toBe(false);
  });

  it("returns independent configuration instances", () => {
    const first = createFafoHomepageRails();
    const second = createFafoHomepageRails();

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.rails).not.toBe(second.rails);
    expect(first.rails[0].tiles)
      .not.toBe(second.rails[0].tiles);
  });

  it("resolves every configured destination through public authority", () => {
    for (const entry of tiles()) {
      if (entry.action.kind !== "destination") continue;

      expect(PUBLIC_ROUTES.some(
        route => route.path === entry.action.href
      )).toBe(true);

      expect(resolveHomepageDestination(entry.action.href))
        .not.toBeNull();
    }
  });
});

describe("FAFO homepage destination authority", () => {
  it.each(INTENTIONALLY_BLOCKED_ROUTES)(
    "rejects intentionally blocked route %s",
    href => {
      expect(resolveHomepageDestination(href)).toBeNull();
    }
  );

  it.each(PRIVATE_COMMISSIONING_ROUTES)(
    "rejects private commissioning route %s",
    href => {
      expect(resolveHomepageDestination(href)).toBeNull();
    }
  );

  it.each([
    "/fafo-radio",
    "/global-operations",
    "/the-line",
    "/operations",
    "/the-troops",
    "/nonexistent",
    "/eng09-rail-lab",
    "//example.com",
    "https://example.com",
    "/store?preview=true",
    "/store#catalog",
    "",
  ])("rejects unregistered destination %s", href => {
    expect(resolveHomepageDestination(href)).toBeNull();
  });

  it("preserves blocked FAFO Cares authority", () => {
    expect(FEATURE_STATUS.fafoCares).toBe("BLOCKED");
    expect(resolveHomepageDestination("/fafo-cares"))
      .toBeNull();
  });

  it("preserves commerce preview status", () => {
    expect(resolveHomepageDestination("/store")).toEqual({
      href: "/store",
      status: "PREVIEW",
    });
  });

  it("preserves Velvet Witch media preview status", () => {
    expect(resolveHomepageDestination(
      "/media/featured-artist"
    )).toEqual({
      href: "/media/featured-artist",
      status: "PREVIEW",
    });
  });

  it("preserves media preview status", () => {
    expect(resolveHomepageDestination("/media")).toEqual({
      href: "/media",
      status: "PREVIEW",
    });
  });

  it("preserves live World Map authority", () => {
    expect(resolveHomepageDestination("/fafo-world"))
      .toEqual({
        href: "/fafo-world",
        status: "LIVE",
      });
  });

  it("preserves planned Custom Shop informational status", () => {
    expect(resolveHomepageDestination("/custom-shop"))
      .toEqual({
        href: "/custom-shop",
        status: "PLANNED",
      });
  });

  it.each([
    "/custom-shop/start",
    "/custom-shop/listings",
    "/custom-shop/gallery",
    "/custom-shop/how-it-works",
    "/custom-shop/status",
    "/join",
  ])("does not activate planned destination %s", href => {
    expect(resolveHomepageDestination(href)).toBeNull();
  });

  it("does not mutate feature authority", () => {
    const before = JSON.stringify(FEATURE_STATUS);

    createFafoHomepageRails();

    for (const route of PUBLIC_ROUTES) {
      resolveHomepageDestination(route.path);
    }

    expect(JSON.stringify(FEATURE_STATUS)).toBe(before);
  });
});
