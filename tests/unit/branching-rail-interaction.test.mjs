import { describe, expect, it } from "vitest";
import { createRailInteractionController } from "../../lib/navigation/branching-rail-interaction.ts";

function fixture() {
  return {
    id: "synthetic-environment",
    rootRailIds: ["primary", "secondary"],
    rails: [
      {
        id: "primary", label: "Primary", depth: "foreground",
        tiles: [
          { id: "browse", label: "Browse", action: { kind: "branch", railId: "collection" } },
          { id: "display", label: "Display", action: { kind: "display" } },
        ],
      },
      {
        id: "secondary", label: "Secondary", depth: "background",
        tiles: [
          { id: "info", label: "Information", action: { kind: "destination", href: "/information" } },
          { id: "alternate", label: "Alternate", action: { kind: "branch", railId: "other" } },
        ],
      },
      {
        id: "collection", label: "Collection", depth: "branch",
        tiles: [
          { id: "nested", label: "Nested", action: { kind: "branch", railId: "products" } },
          { id: "direct", label: "Direct", action: { kind: "showcase", productId: "product-a" } },
        ],
      },
      {
        id: "products", label: "Products", depth: "branch",
        tiles: [
          { id: "product", label: "Product", action: { kind: "showcase", productId: "product-b" } },
        ],
      },
      {
        id: "other", label: "Other", depth: "branch",
        tiles: [],
      },
    ],
  };
}

function setup() {
  const controller = createRailInteractionController(fixture());
  const initial = controller.initialState();
  const select = (state, railId, tileId, scrollOffset = 0) =>
    controller.transition(state, { kind: "select", railId, tileId, scrollOffset });
  const scroll = (state, railId, scrollOffset) =>
    controller.transition(state, { kind: "scroll", railId, scrollOffset });
  const back = (state) => controller.transition(state, { kind: "back" });
  const branch = () => select(initial, "primary", "browse", 120).state;
  const nested = () => select(branch(), "collection", "nested", 240).state;
  const showcase = () => select(nested(), "products", "product", 360).state;
  return { controller, initial, select, scroll, back, branch, nested, showcase };
}

describe("NRDC branching rail interaction and continuity", () => {
  it("starts in browsing mode", () => {
    expect(setup().initial).toEqual({
      mode: "browse", branchPath: [], positions: [], showcase: null,
    });
  });

  it("opens the first branch", () => {
    const s = setup();
    expect(s.branch().branchPath).toEqual(["collection"]);
    expect(s.branch().mode).toBe("branch");
  });

  it("opens a nested branch", () => {
    expect(setup().nested().branchPath).toEqual(["collection", "products"]);
  });

  it("opens the selected product showcase", () => {
    expect(setup().showcase().showcase).toEqual({
      railId: "products", tileId: "product", productId: "product-b",
    });
  });

  it("preserves the branch path during showcase", () => {
    expect(setup().showcase().branchPath).toEqual(["collection", "products"]);
  });

  it("preserves all rail positions", () => {
    expect(setup().showcase().positions).toEqual([
      { railId: "primary", selectedTileId: "browse", scrollOffset: 120 },
      { railId: "collection", selectedTileId: "nested", scrollOffset: 240 },
      { railId: "products", selectedTileId: "product", scrollOffset: 360 },
    ]);
  });

  it("closes the showcase without losing continuity", () => {
    const s = setup();
    const opened = s.showcase();
    const closed = s.back(opened);
    expect(closed.accepted).toBe(true);
    expect(closed.state).toEqual({ ...opened, mode: "branch", showcase: null });
  });

  it("reverses nested branches one level at a time", () => {
    const s = setup();
    const first = s.back(s.nested()).state;
    expect(first.branchPath).toEqual(["collection"]);
    expect(s.back(first).state.mode).toBe("browse");
  });

  it("retains positions when reopening a branch", () => {
    const s = setup();
    const closed = s.back(s.nested()).state;
    const reopened = s.select(closed, "collection", "nested", 240).state;
    expect(reopened.positions).toEqual(s.nested().positions);
  });

  it("switches root branches without losing prior positions", () => {
    const s = setup();
    const switched = s.select(s.nested(), "secondary", "alternate", 50).state;
    expect(switched.branchPath).toEqual(["other"]);
    expect(switched.positions).toContainEqual({
      railId: "primary", selectedTileId: "browse", scrollOffset: 120,
    });
  });

  it("rejects selection from hidden branches", () => {
    const s = setup();
    expect(s.select(s.initial, "products", "product").accepted).toBe(false);
  });

  it("rejects unknown rails", () => {
    const s = setup();
    expect(s.select(s.initial, "missing", "product").accepted).toBe(false);
  });

  it("rejects unknown tiles", () => {
    const s = setup();
    expect(s.select(s.initial, "primary", "missing").accepted).toBe(false);
  });

  it("blocks background selection and scrolling during showcase", () => {
    const s = setup();
    const opened = s.showcase();
    expect(s.select(opened, "secondary", "info").accepted).toBe(false);
    expect(s.scroll(opened, "primary", 500).accepted).toBe(false);
  });

  it("updates scrolling without losing selected tile", () => {
    const s = setup();
    const result = s.scroll(s.branch(), "primary", 800);
    expect(result.accepted).toBe(true);
    expect(result.state.positions).toContainEqual({
      railId: "primary", selectedTileId: "browse", scrollOffset: 800,
    });
  });

  it.each([-1, NaN, Infinity, -Infinity])("rejects invalid offset %s", (offset) => {
    const s = setup();
    expect(s.scroll(s.initial, "primary", offset).accepted).toBe(false);
    expect(s.select(s.initial, "primary", "browse", offset).accepted).toBe(false);
  });

  it("returns destination intent without opening a showcase", () => {
    const s = setup();
    const result = s.select(s.initial, "secondary", "info");
    expect(result.accepted).toBe(true);
    expect(result.destination).toBe("/information");
    expect(result.state.showcase).toBeNull();
  });

  it("supports display-only tiles without navigation", () => {
    const s = setup();
    const result = s.select(s.initial, "primary", "display");
    expect(result.accepted).toBe(true);
    expect(result.destination).toBeNull();
    expect(result.state.mode).toBe("browse");
  });

  it("rejects back at the initial browsing level", () => {
    const s = setup();
    expect(s.back(s.initial)).toEqual({
      accepted: false, state: s.initial, destination: null,
    });
  });

  it("resets the environment explicitly", () => {
    const s = setup();
    expect(s.controller.transition(s.showcase(), { kind: "reset" }).state)
      .toEqual(s.initial);
  });

  it("does not mutate previous interaction state", () => {
    const s = setup();
    const state = s.nested();
    const before = structuredClone(state);
    s.select(state, "products", "product", 360);
    expect(state).toEqual(before);
  });

  it("isolates the controller from subsequent definition changes", () => {
    const data = fixture();
    const controller = createRailInteractionController(data);
    data.rails[0].tiles[0].action.railId = "missing";
    const result = controller.transition(controller.initialState(), {
      kind: "select", railId: "primary", tileId: "browse", scrollOffset: 0,
    });
    expect(result.state.branchPath).toEqual(["collection"]);
  });

  it("rejects invalid environment definitions", () => {
    const data = fixture();
    data.rootRailIds = ["missing"];
    expect(() => createRailInteractionController(data)).toThrow();
  });
});
