import { describe, expect, it } from "vitest";

import {
  isRailExpansionOriginVisible,
  calculateRailExpansionTransform,
  createRailExpansionPlan,
  formatRailExpansionTransform,
} from "../../lib/navigation/branching-rail-expansion";

const origin = Object.freeze({
  x: 400,
  y: 250,
  width: 200,
  height: 140,
});

const destination = Object.freeze({
  x: 100,
  y: 80,
  width: 1000,
  height: 700,
});

const identity = {
  translateX: 0,
  translateY: 0,
  scaleX: 1,
  scaleY: 1,
};

describe("Rail expansion origin visibility", () => {
  it("recognizes a fully visible origin", () => {
    expect(isRailExpansionOriginVisible(origin, 1280, 900))
      .toBe(true);
  });

  it.each([
    { x: -100, y: 250 },
    { x: 1200, y: 250 },
    { x: 400, y: -50 },
    { x: 400, y: 850 },
  ])("recognizes a partially visible origin %j", position => {
    expect(isRailExpansionOriginVisible(
      { ...origin, ...position }, 1280, 900,
    )).toBe(true);
  });

  it.each([
    { x: -200, y: 250 },
    { x: 1280, y: 250 },
    { x: 400, y: -140 },
    { x: 400, y: 900 },
  ])("rejects an entirely offscreen origin %j", position => {
    expect(isRailExpansionOriginVisible(
      { ...origin, ...position }, 1280, 900,
    )).toBe(false);
  });

  it.each([
    [0, 900],
    [1280, 0],
    [-1, 900],
    [1280, -1],
    [NaN, 900],
    [1280, Infinity],
  ])("rejects invalid viewport %s x %s", (width, height) => {
    expect(() => isRailExpansionOriginVisible(
      origin, width, height,
    )).toThrow(RangeError);
  });
});

describe("Rail expansion geometry", () => {
  it("calculates the original tile transform", () => {
    expect(calculateRailExpansionTransform(destination, origin))
      .toEqual({
        translateX: 300,
        translateY: 170,
        scaleX: 0.2,
        scaleY: 0.2,
      });
  });

  it("calculates identity for identical rectangles", () => {
    expect(calculateRailExpansionTransform(origin, origin))
      .toEqual(identity);
  });

  it("supports negative translations", () => {
    const target = { ...origin, x: 20, y: 10 };
    const transform = calculateRailExpansionTransform(
      destination, target,
    );

    expect(transform.translateX).toBe(-80);
    expect(transform.translateY).toBe(-70);
  });

  it("supports unequal horizontal and vertical scaling", () => {
    const target = { ...origin, height: 350 };
    const transform = calculateRailExpansionTransform(
      destination, target,
    );

    expect(transform.scaleX).toBeCloseTo(0.2);
    expect(transform.scaleY).toBeCloseTo(0.5);
  });

  it("supports expansion ratios greater than one", () => {
    const transform = calculateRailExpansionTransform(
      origin, destination,
    );

    expect(transform.scaleX).toBe(5);
    expect(transform.scaleY).toBe(5);
  });

  it("reconstructs the target rectangle accurately", () => {
    const transform = calculateRailExpansionTransform(
      destination, origin,
    );

    expect(destination.x + transform.translateX).toBe(origin.x);
    expect(destination.y + transform.translateY).toBe(origin.y);
    expect(destination.width * transform.scaleX)
      .toBeCloseTo(origin.width);
    expect(destination.height * transform.scaleY)
      .toBeCloseTo(origin.height);
  });

  it.each([
    ["width", 0],
    ["height", 0],
    ["width", -1],
    ["height", -1],
    ["x", NaN],
    ["y", Infinity],
    ["width", Infinity],
    ["height", NaN],
  ])("rejects invalid rectangle %s = %s", (key, value) => {
    const invalid = { ...origin, [key]: value };

    expect(() => calculateRailExpansionTransform(
      invalid, destination,
    )).toThrow(RangeError);

    expect(() => calculateRailExpansionTransform(
      destination, invalid,
    )).toThrow(RangeError);
  });

  it("rejects non-finite calculated scale", () => {
    expect(() => calculateRailExpansionTransform(
      { ...origin, width: Number.MIN_VALUE },
      destination,
    )).toThrow(RangeError);
  });
});

describe("Rail expansion transition planning", () => {
  it("creates an animated opening and closing plan", () => {
    const plan = createRailExpansionPlan(
      origin, destination, 320, false, true,
    );

    expect(plan.animated).toBe(true);
    expect(plan.durationMs).toBe(320);
    expect(plan.openingTransform).toEqual(
      calculateRailExpansionTransform(destination, origin),
    );
    expect(plan.closingTransform).toEqual(
      plan.openingTransform,
    );
  });

  it("preserves independent opening and closing transforms", () => {
    const plan = createRailExpansionPlan(
      origin, destination, 320, false, true,
    );

    expect(plan.openingTransform)
      .not.toBe(plan.closingTransform);
  });

  it("preserves geometry without mutating input rectangles", () => {
    const plan = createRailExpansionPlan(
      origin, destination, 320, false, true,
    );

    expect(plan.origin).toEqual(origin);
    expect(plan.destination).toEqual(destination);
    expect(plan.origin).not.toBe(origin);
    expect(plan.destination).not.toBe(destination);
  });

  it.each([
    [320, true, true],
    [320, false, false],
    [0, false, true],
    [320, true, false],
  ])(
    "uses immediate fallback for duration=%s reduced=%s visible=%s",
    (duration, reduced, visible) => {
      const plan = createRailExpansionPlan(
        origin, destination, duration, reduced, visible,
      );

      expect(plan.animated).toBe(false);
      expect(plan.durationMs).toBe(0);
      expect(plan.openingTransform).toEqual(identity);
      expect(plan.closingTransform).toEqual(identity);
    },
  );

  it("accepts the maximum supported duration", () => {
    expect(createRailExpansionPlan(
      origin, destination, 1000, false, true,
    ).durationMs).toBe(1000);
  });

  it.each([-1, 1001, NaN, Infinity])(
    "rejects invalid duration %s",
    duration => {
      expect(() => createRailExpansionPlan(
        origin, destination, duration, false, true,
      )).toThrow(RangeError);
    },
  );

  it("validates geometry even when animation is disabled", () => {
    expect(() => createRailExpansionPlan(
      { ...origin, width: 0 },
      destination,
      0,
      true,
      false,
    )).toThrow(RangeError);
  });

  it("supports compact mobile showcase geometry", () => {
    const mobileOrigin = {
      x: 20, y: 100, width: 160, height: 120,
    };

    const mobileDestination = {
      x: 8, y: 20, width: 359, height: 700,
    };

    const plan = createRailExpansionPlan(
      mobileOrigin, mobileDestination, 320, false, true,
    );

    expect(plan.animated).toBe(true);
    expect(plan.openingTransform.translateX).toBe(12);
    expect(plan.openingTransform.translateY).toBe(80);
    expect(plan.openingTransform.scaleX).toBeCloseTo(160 / 359);
    expect(plan.openingTransform.scaleY).toBeCloseTo(120 / 700);
  });
});

describe("Rail expansion CSS transform formatting", () => {
  it("formats translation and scale in the correct order", () => {
    expect(formatRailExpansionTransform({
      translateX: 300,
      translateY: 170,
      scaleX: 0.2,
      scaleY: 0.2,
    })).toBe("translate(300px, 170px) scale(0.2, 0.2)");
  });

  it("formats identity correctly", () => {
    expect(formatRailExpansionTransform(identity))
      .toBe("translate(0px, 0px) scale(1, 1)");
  });

  it("preserves negative and fractional values", () => {
    expect(formatRailExpansionTransform({
      translateX: -12.5,
      translateY: 8.25,
      scaleX: 0.5,
      scaleY: 0.75,
    })).toBe("translate(-12.5px, 8.25px) scale(0.5, 0.75)");
  });

  it.each([
    ["translateX", NaN],
    ["translateY", Infinity],
    ["scaleX", 0],
    ["scaleY", 0],
    ["scaleX", -1],
    ["scaleY", -1],
    ["scaleX", Infinity],
    ["scaleY", NaN],
  ])("rejects invalid transform %s = %s", (key, value) => {
    expect(() => formatRailExpansionTransform({
      ...identity,
      [key]: value,
    })).toThrow(RangeError);
  });
});
