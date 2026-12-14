import { describe, expect, it } from "vitest";
import {
  createInitialRailState,
  validateBranchingRail,
} from "../../lib/navigation/branching-rail.ts";

function fixture() {
  return {
    id: "synthetic-environment",
    rootRailIds: ["primary", "secondary"],
    rails: [
      {
        id: "primary",
        label: "Primary",
        depth: "foreground",
        tiles: [
          {
            id: "browse",
            label: "Browse",
            action: { kind: "branch", railId: "collection" },
          },
        ],
      },
      {
        id: "secondary",
        label: "Secondary",
        depth: "background",
        tiles: [
          {
            id: "information",
            label: "Information",
            action: { kind: "destination", href: "/information" },
          },
        ],
      },
      {
        id: "collection",
        label: "Collection",
        depth: "branch",
        tiles: [
          {
            id: "product",
            label: "Product",
            action: { kind: "showcase", productId: "synthetic-product" },
          },
        ],
      },
    ],
  };
}

describe("NRDC reusable branching rail foundation", () => {
  it("accepts a valid dual-rail environment", () => {
    expect(validateBranchingRail(fixture())).toEqual([]);
  });

  it("creates an independent initial browsing state", () => {
    const first = createInitialRailState();
    const second = createInitialRailState();
    expect(first).toEqual({
      mode: "browse",
      branchPath: [],
      positions: [],
      showcase: null,
    });
    expect(first).not.toBe(second);
    expect(first.positions).not.toBe(second.positions);
  });

  it("rejects a missing environment identifier", () => {
    const data = fixture();
    data.id = "";
    expect(validateBranchingRail(data)).not.toEqual([]);
  });

  it("rejects missing roots", () => {
    const data = fixture();
    data.rootRailIds = [];
    expect(validateBranchingRail(data)).not.toEqual([]);
  });

  it("rejects duplicate root references", () => {
    const data = fixture();
    data.rootRailIds.push("primary");
    expect(validateBranchingRail(data)).not.toEqual([]);
  });

  it("rejects unknown root references", () => {
    const data = fixture();
    data.rootRailIds.push("missing");
    expect(validateBranchingRail(data)).not.toEqual([]);
  });

  it("rejects branch rails as roots", () => {
    const data = fixture();
    data.rootRailIds.push("collection");
    expect(validateBranchingRail(data)).not.toEqual([]);
  });

  it("rejects duplicate rail identifiers", () => {
    const data = fixture();
    data.rails.push(structuredClone(data.rails[0]));
    expect(validateBranchingRail(data)).not.toEqual([]);
  });

  it("rejects duplicate tile identifiers", () => {
    const data = fixture();
    data.rails[1].tiles[0].id = "browse";
    expect(validateBranchingRail(data)).not.toEqual([]);
  });

  it("rejects missing branch targets", () => {
    const data = fixture();
    data.rails[0].tiles[0].action.railId = "missing";
    expect(validateBranchingRail(data)).not.toEqual([]);
  });

  it("rejects branches targeting foreground rails", () => {
    const data = fixture();
    data.rails[0].tiles[0].action.railId = "primary";
    expect(validateBranchingRail(data)).not.toEqual([]);
  });

  it("rejects circular branches", () => {
    const data = fixture();
    data.rails[2].tiles[0].action = {
      kind: "branch",
      railId: "collection",
    };
    expect(validateBranchingRail(data)).toContain(
      "Circular branch detected: collection",
    );
  });

  it("rejects unreachable rails", () => {
    const data = fixture();
    data.rails.push({
      id: "orphan",
      label: "Orphan",
      depth: "branch",
      tiles: [],
    });
    expect(validateBranchingRail(data)).toContain(
      "Unreachable rail: orphan",
    );
  });

  it("rejects missing product references", () => {
    const data = fixture();
    data.rails[2].tiles[0].action.productId = "";
    expect(validateBranchingRail(data)).not.toEqual([]);
  });

  it.each([
    "https://example.com",
    "//example.com",
    "javascript:alert(1)",
    "/\\example.com",
    "/invalid path",
  ])("rejects unsafe destination syntax: %s", (href) => {
    const data = fixture();
    data.rails[1].tiles[0].action.href = href;
    expect(validateBranchingRail(data)).toContain(
      "Invalid internal destination: information",
    );
  });

  it("rejects missing rail labels", () => {
    const data = fixture();
    data.rails[0].label = "";
    expect(validateBranchingRail(data)).not.toEqual([]);
  });

  it("rejects missing tile labels", () => {
    const data = fixture();
    data.rails[0].tiles[0].label = "";
    expect(validateBranchingRail(data)).not.toEqual([]);
  });

  it("does not mutate the supplied definition", () => {
    const data = fixture();
    const before = structuredClone(data);
    validateBranchingRail(data);
    expect(data).toEqual(before);
  });
});