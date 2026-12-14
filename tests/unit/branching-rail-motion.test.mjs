import { describe, expect, it } from "vitest";

import {
  defaultRailMomentumPolicy,
  validateRailMomentumPolicy,
  measureRailVelocity,
  createRailMomentum,
  advanceRailMomentum,
} from "../../lib/navigation/branching-rail-motion";

const policy = defaultRailMomentumPolicy;

describe("Rail momentum policy", () => {
  it("accepts the default policy", () => {
    expect(() => validateRailMomentumPolicy(policy)).not.toThrow();
  });

  it("protects the default policy against mutation", () => {
    expect(Object.isFrozen(policy)).toBe(true);
  });

  it.each([
    ["maximumVelocityPxPerMs", 0],
    ["maximumVelocityPxPerMs", 11],
    ["minimumVelocityPxPerMs", 0],
    ["minimumVelocityPxPerMs", 3],
    ["decayPerMs", 0],
    ["decayPerMs", 2],
    ["maximumFrameMs", 0],
    ["maximumFrameMs", 101],
    ["maximumDurationMs", 10],
    ["maximumDurationMs", 3001],
    ["decayPerMs", NaN],
    ["maximumVelocityPxPerMs", Infinity],
  ])("rejects invalid policy %s = %s", (key, value) => {
    expect(() => validateRailMomentumPolicy({
      ...policy,
      [key]: value,
    })).toThrow(RangeError);
  });
});

describe("Rail velocity measurement", () => {
  it("measures forward movement", () => {
    expect(measureRailVelocity(100, 120, 20)).toBe(1);
  });

  it("measures reverse movement", () => {
    expect(measureRailVelocity(120, 100, 20)).toBe(-1);
  });

  it("caps excessive forward velocity", () => {
    expect(measureRailVelocity(0, 1000, 10))
      .toBe(policy.maximumVelocityPxPerMs);
  });

  it("caps excessive reverse velocity", () => {
    expect(measureRailVelocity(1000, 0, 10))
      .toBe(-policy.maximumVelocityPxPerMs);
  });

  it.each([0, -1, 151, 1000])(
    "rejects unusable sample duration %s",
    duration => {
      expect(measureRailVelocity(0, 100, duration)).toBe(0);
    },
  );

  it("rejects non-finite measurement inputs", () => {
    expect(() => measureRailVelocity(NaN, 100, 20))
      .toThrow(RangeError);
  });
});

describe("Rail momentum initialization", () => {
  it("starts valid forward momentum", () => {
    expect(createRailMomentum(100, 1, 1000, false))
      .toEqual({
        offset: 100,
        velocity: 1,
        elapsedMs: 0,
        active: true,
      });
  });

  it("starts valid reverse momentum", () => {
    expect(createRailMomentum(500, -1, 1000, false).active)
      .toBe(true);
  });

  it("disables momentum for reduced motion", () => {
    const state = createRailMomentum(100, 1, 1000, true);
    expect(state.active).toBe(false);
    expect(state.velocity).toBe(0);
  });

  it("disables momentum without scrollable space", () => {
    expect(createRailMomentum(0, 1, 0, false).active)
      .toBe(false);
  });

  it("rejects outward movement at the lower boundary", () => {
    expect(createRailMomentum(0, -1, 1000, false).active)
      .toBe(false);
  });

  it("rejects outward movement at the upper boundary", () => {
    expect(createRailMomentum(1000, 1, 1000, false).active)
      .toBe(false);
  });

  it("allows inward movement from either boundary", () => {
    expect(createRailMomentum(0, 1, 1000, false).active)
      .toBe(true);
    expect(createRailMomentum(1000, -1, 1000, false).active)
      .toBe(true);
  });

  it("rejects movement below the minimum velocity", () => {
    expect(createRailMomentum(100, 0.001, 1000, false).active)
      .toBe(false);
  });

  it("clamps initial position to valid boundaries", () => {
    expect(createRailMomentum(-50, 1, 1000, false).offset)
      .toBe(0);
    expect(createRailMomentum(1500, -1, 1000, false).offset)
      .toBe(1000);
  });

  it("rejects negative maximum offset", () => {
    expect(() => createRailMomentum(0, 1, -1, false))
      .toThrow(RangeError);
  });
});

describe("Rail momentum advancement", () => {
  it("moves forward while reducing velocity", () => {
    const initial = createRailMomentum(100, 1, 1000, false);
    const next = advanceRailMomentum(initial, 16, 1000, false);

    expect(next.offset).toBeGreaterThan(initial.offset);
    expect(next.velocity).toBeLessThan(initial.velocity);
    expect(next.velocity).toBeGreaterThan(0);
    expect(next.elapsedMs).toBe(16);
  });

  it("moves backward while reducing speed", () => {
    const initial = createRailMomentum(500, -1, 1000, false);
    const next = advanceRailMomentum(initial, 16, 1000, false);

    expect(next.offset).toBeLessThan(initial.offset);
    expect(Math.abs(next.velocity)).toBeLessThan(1);
    expect(next.velocity).toBeLessThan(0);
  });

  it("stops at the upper boundary without overshooting", () => {
    const initial = createRailMomentum(995, 2, 1000, false);
    const next = advanceRailMomentum(initial, 16, 1000, false);

    expect(next.offset).toBe(1000);
    expect(next.active).toBe(false);
    expect(next.velocity).toBe(0);
  });

  it("stops at the lower boundary without overshooting", () => {
    const initial = createRailMomentum(5, -2, 1000, false);
    const next = advanceRailMomentum(initial, 16, 1000, false);

    expect(next.offset).toBe(0);
    expect(next.active).toBe(false);
    expect(next.velocity).toBe(0);
  });

  it("cancels immediately when reduced motion is enabled", () => {
    const initial = createRailMomentum(100, 1, 1000, false);
    const next = advanceRailMomentum(initial, 16, 1000, true);

    expect(next.offset).toBe(100);
    expect(next.active).toBe(false);
    expect(next.velocity).toBe(0);
  });

  it("cancels delayed animation frames", () => {
    const initial = createRailMomentum(100, 1, 1000, false);
    const next = advanceRailMomentum(initial, 500, 1000, false);

    expect(next.offset).toBe(100);
    expect(next.active).toBe(false);
  });

  it("stops when the scrollable area disappears", () => {
    const initial = createRailMomentum(100, 1, 1000, false);
    const next = advanceRailMomentum(initial, 16, 0, false);

    expect(next.offset).toBe(0);
    expect(next.active).toBe(false);
  });

  it("does not restart an inactive state", () => {
    const initial = createRailMomentum(100, 0, 1000, false);
    expect(advanceRailMomentum(initial, 16, 1000, false))
      .toEqual(initial);
  });

  it("eventually stops through deceleration", () => {
    let state = createRailMomentum(100, 1, 10000, false);

    for (let frame = 0; frame < 200 && state.active; frame++) {
      state = advanceRailMomentum(state, 16, 10000, false);
    }

    expect(state.active).toBe(false);
    expect(state.velocity).toBe(0);
    expect(state.elapsedMs)
      .toBeLessThanOrEqual(policy.maximumDurationMs);
    expect(state.offset).toBeGreaterThan(100);
  });

  it("enforces the configured maximum duration", () => {
    const custom = {
      ...policy,
      maximumDurationMs: 100,
      decayPerMs: 0.001,
    };

    let state = createRailMomentum(100, 1, 10000, false, custom);

    for (let frame = 0; frame < 10 && state.active; frame++) {
      state = advanceRailMomentum(
        state, 16, 10000, false, custom,
      );
    }

    expect(state.elapsedMs).toBe(100);
    expect(state.active).toBe(false);
  });

  it("produces consistent displacement across frame sizes", () => {
    const initial = createRailMomentum(100, 1, 10000, false);

    const single = advanceRailMomentum(initial, 32, 10000, false);
    const first = advanceRailMomentum(initial, 16, 10000, false);
    const second = advanceRailMomentum(first, 16, 10000, false);

    expect(second.offset).toBeCloseTo(single.offset, 8);
    expect(second.velocity).toBeCloseTo(single.velocity, 8);
  });

  it("preserves the original state without mutation", () => {
    const initial = Object.freeze(
      createRailMomentum(100, 1, 1000, false),
    );

    const next = advanceRailMomentum(initial, 16, 1000, false);

    expect(next).not.toBe(initial);
    expect(initial.offset).toBe(100);
    expect(initial.velocity).toBe(1);
    expect(initial.elapsedMs).toBe(0);
  });

  it("rejects negative frame duration", () => {
    const initial = createRailMomentum(100, 1, 1000, false);

    expect(() => advanceRailMomentum(initial, -1, 1000, false))
      .toThrow(RangeError);
  });

  it("rejects non-finite frame duration", () => {
    const initial = createRailMomentum(100, 1, 1000, false);

    expect(() => advanceRailMomentum(initial, NaN, 1000, false))
      .toThrow(RangeError);
  });

  it("rejects invalid scroll boundaries", () => {
    const initial = createRailMomentum(100, 1, 1000, false);

    expect(() => advanceRailMomentum(initial, 16, -1, false))
      .toThrow(RangeError);
  });
});
