import { describe, expect, it } from "vitest";
import {
  defaultRailResponsivePolicy,
  validateRailPresentation,
  resolveRailPresentation,
} from "../../lib/navigation/branching-rail-presentation.ts";

function fixture() {
  return {
    appearance: {
      frameColor: "#D4AF37",
      illuminationColor: "#A52332",
      backgroundColor: "#101013",
      showcaseWidthPercent: 80,
    },
    responsive: { ...defaultRailResponsivePolicy },
  };
}

describe("NRDC responsive rail presentation", () => {
  it("accepts valid presentation configuration", () => {
    expect(validateRailPresentation(fixture())).toEqual([]);
  });

  it("resolves desktop presentation", () => {
    expect(resolveRailPresentation(fixture(), 1920, false)).toEqual({
      compact: false,
      showcaseWidthPercent: 80,
      minimumTouchTargetPx: 44,
      transitionDurationMs: 320,
      dragThresholdPx: 8,
      reducedMotion: false,
    });
  });

  it.each([320, 375, 430, 600, 767])(
    "resolves compact presentation at %s pixels",
    (width) => {
      const result = resolveRailPresentation(fixture(), width, false);
      expect(result.compact).toBe(true);
      expect(result.showcaseWidthPercent).toBe(96);
      expect(result.minimumTouchTargetPx).toBeGreaterThanOrEqual(44);
    },
  );

  it("resolves the exact desktop breakpoint", () => {
    expect(resolveRailPresentation(fixture(), 768, false).compact).toBe(false);
  });

  it.each([375, 1920])(
    "honours reduced motion at %s pixels",
    (width) => {
      const result = resolveRailPresentation(fixture(), width, true);
      expect(result.transitionDurationMs).toBe(0);
      expect(result.reducedMotion).toBe(true);
    },
  );

  it("supports configurable presentation policies", () => {
    const config = fixture();
    config.responsive.compactBreakpointPx = 1024;
    config.responsive.compactShowcaseWidthPercent = 98;
    config.responsive.transitionDurationMs = 240;
    config.responsive.minimumTouchTargetPx = 48;
    config.responsive.dragThresholdPx = 12;

    expect(resolveRailPresentation(config, 900, false)).toEqual({
      compact: true,
      showcaseWidthPercent: 98,
      minimumTouchTargetPx: 48,
      transitionDurationMs: 240,
      dragThresholdPx: 12,
      reducedMotion: false,
    });
  });

  it.each(["frameColor", "illuminationColor", "backgroundColor"])(
    "rejects missing appearance value %s",
    (key) => {
      const config = fixture();
      config.appearance[key] = " ";
      expect(validateRailPresentation(config)).toContain(
        `Missing appearance value: ${key}`,
      );
    },
  );

  it.each([
    ["compactBreakpointPx", 319],
    ["compactBreakpointPx", 1601],
    ["compactShowcaseWidthPercent", 89],
    ["compactShowcaseWidthPercent", 101],
    ["minimumTouchTargetPx", 43],
    ["minimumTouchTargetPx", 97],
    ["transitionDurationMs", -1],
    ["transitionDurationMs", 1001],
    ["dragThresholdPx", 3],
    ["dragThresholdPx", 33],
    ["transitionDurationMs", NaN],
    ["dragThresholdPx", Infinity],
  ])("rejects invalid policy %s = %s", (key, value) => {
    const config = fixture();
    config.responsive[key] = value;
    expect(validateRailPresentation(config)).toContain(
      `Invalid presentation value: ${key}`,
    );
  });

  it.each([49, 101, NaN, Infinity])(
    "rejects invalid desktop showcase width %s",
    (value) => {
      const config = fixture();
      config.appearance.showcaseWidthPercent = value;
      expect(validateRailPresentation(config)).toContain(
        "Invalid presentation value: showcaseWidthPercent",
      );
    },
  );

  it.each([0, -1, NaN, Infinity, -Infinity])(
    "rejects invalid viewport width %s",
    (width) => {
      expect(() => resolveRailPresentation(fixture(), width, false))
        .toThrow("Invalid viewport width.");
    },
  );

  it("rejects invalid configuration during resolution", () => {
    const config = fixture();
    config.responsive.minimumTouchTargetPx = 20;
    expect(() => resolveRailPresentation(config, 1920, false)).toThrow();
  });

  it("does not mutate supplied configuration", () => {
    const config = fixture();
    const before = structuredClone(config);
    resolveRailPresentation(config, 375, true);
    expect(config).toEqual(before);
  });

  it("protects default responsive policy", () => {
    expect(Object.isFrozen(defaultRailResponsivePolicy)).toBe(true);
  });

  it("supports alternative brand identities", () => {
    const config = fixture();
    config.appearance.frameColor = "#C0C0C0";
    config.appearance.illuminationColor = "#0088FF";
    config.appearance.backgroundColor = "#000000";
    expect(validateRailPresentation(config)).toEqual([]);
    expect(resolveRailPresentation(config, 1920, false).showcaseWidthPercent)
      .toBe(80);
  });
});
