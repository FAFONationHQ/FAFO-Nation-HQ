import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  animateRailExpansion,
  readRailExpansionRect,
} from "../../lib/navigation/branching-rail-animation";

const origin = {
  x: 400,
  y: 250,
  width: 200,
  height: 140,
};

const destination = {
  x: 100,
  y: 80,
  width: 1000,
  height: 700,
};

function fixture() {
  let resolve;
  let reject;

  const finished = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });

  const animation = {
    finished,
    cancel: vi.fn(() => reject(new Error("Cancelled"))),
  };

  const media = {
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };

  const browser = {
    innerWidth: 1280,
    innerHeight: 900,
    matchMedia: vi.fn(() => media),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };

  const element = {
    isConnected: true,
    getBoundingClientRect: vi.fn(() => destination),
    animate: vi.fn(() => animation),
  };

  vi.stubGlobal("window", browser);

  return {
    element,
    animation,
    media,
    browser,
    complete: resolve,
    request: {
      element,
      origin,
      direction: "open",
      durationMs: 320,
      reducedMotion: false,
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Rail animation geometry measurement", () => {
  it("reads connected element geometry", () => {
    const f = fixture();
    expect(readRailExpansionRect(f.element))
      .toEqual(destination);
  });

  it("returns independent geometry", () => {
    const f = fixture();
    expect(readRailExpansionRect(f.element))
      .not.toBe(destination);
  });

  it("rejects a missing element", () => {
    expect(readRailExpansionRect(null)).toBeNull();
  });

  it("rejects a disconnected element", () => {
    const f = fixture();
    f.element.isConnected = false;
    expect(readRailExpansionRect(f.element)).toBeNull();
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
  ])("rejects invalid measured geometry %s=%s", (key, value) => {
    const f = fixture();

    f.element.getBoundingClientRect.mockReturnValue({
      ...destination,
      [key]: value,
    });

    expect(readRailExpansionRect(f.element)).toBeNull();
  });
});

describe("Rail animation execution", () => {
  it("animates from the original tile to the showcase", async () => {
    const f = fixture();
    const handle = animateRailExpansion(f.request);

    const [frames, options] = f.element.animate.mock.calls[0];

    expect(frames).toEqual([
      {
        transform: "translate(300px, 170px) scale(0.2, 0.2)",
        transformOrigin: "top left",
      },
      {
        transform: "translate(0px, 0px) scale(1, 1)",
        transformOrigin: "top left",
      },
    ]);

    expect(options.duration).toBe(320);

    f.complete();
    expect(await handle.finished).toBe("completed");
  });

  it("reverses the transition on close", async () => {
    const f = fixture();

    const handle = animateRailExpansion({
      ...f.request,
      direction: "close",
    });

    const [frames] = f.element.animate.mock.calls[0];

    expect(frames[0].transform)
      .toBe("translate(0px, 0px) scale(1, 1)");

    expect(frames[1].transform)
      .toBe("translate(300px, 170px) scale(0.2, 0.2)");

    f.complete();
    expect(await handle.finished).toBe("completed");
  });

  it("registers interruption listeners", async () => {
    const f = fixture();
    const handle = animateRailExpansion(f.request);

    expect(f.media.addEventListener)
      .toHaveBeenCalledWith("change", expect.any(Function));

    expect(f.browser.addEventListener)
      .toHaveBeenCalledWith("resize", expect.any(Function));

    f.complete();
    await handle.finished;
  });

  it("cleans up listeners after completion", async () => {
    const f = fixture();
    const handle = animateRailExpansion(f.request);

    const motionListener =
      f.media.addEventListener.mock.calls[0][1];

    const resizeListener =
      f.browser.addEventListener.mock.calls[0][1];

    f.complete();
    await handle.finished;

    expect(f.media.removeEventListener)
      .toHaveBeenCalledWith("change", motionListener);

    expect(f.browser.removeEventListener)
      .toHaveBeenCalledWith("resize", resizeListener);

    expect(f.animation.cancel).toHaveBeenCalledTimes(1);
  });

  it("supports explicit cancellation", async () => {
    const f = fixture();
    const handle = animateRailExpansion(f.request);

    handle.cancel();

    expect(await handle.finished).toBe("cancelled");

    expect(f.media.removeEventListener)
      .toHaveBeenCalledTimes(1);

    expect(f.browser.removeEventListener)
      .toHaveBeenCalledTimes(1);
  });

  it("cancels on viewport resize", async () => {
    const f = fixture();
    const handle = animateRailExpansion(f.request);

    const listener =
      f.browser.addEventListener.mock.calls[0][1];

    listener();

    expect(await handle.finished).toBe("cancelled");
  });

  it("cancels when reduced motion becomes active", async () => {
    const f = fixture();
    const handle = animateRailExpansion(f.request);

    const listener =
      f.media.addEventListener.mock.calls[0][1];

    f.media.matches = true;
    listener();

    expect(await handle.finished).toBe("cancelled");
  });

  it("continues when reduced motion remains inactive", async () => {
    const f = fixture();
    const handle = animateRailExpansion(f.request);

    const listener =
      f.media.addEventListener.mock.calls[0][1];

    listener();

    expect(f.animation.cancel).not.toHaveBeenCalled();

    f.complete();
    expect(await handle.finished).toBe("completed");
  });

  it("ignores cancellation after settlement", async () => {
    const f = fixture();
    const handle = animateRailExpansion(f.request);

    f.complete();
    await handle.finished;

    handle.cancel();
    handle.cancel();

    expect(f.animation.cancel).toHaveBeenCalledTimes(1);
  });
});

describe("Rail animation safe fallbacks", () => {
  it.each([
    ["missing origin", { origin: null }],
    ["reduced motion", { reducedMotion: true }],
    ["zero duration", { durationMs: 0 }],
    ["offscreen origin", {
      origin: { ...origin, x: 2000 },
    }],
  ])("uses immediate fallback for %s", async (_, override) => {
    const f = fixture();

    const handle = animateRailExpansion({
      ...f.request,
      ...override,
    });

    expect(await handle.finished).toBe("immediate");
    expect(f.element.animate).not.toHaveBeenCalled();
    expect(f.browser.addEventListener).not.toHaveBeenCalled();

    handle.cancel();
  });

  it("honours the live browser motion preference", async () => {
    const f = fixture();
    f.media.matches = true;

    const handle = animateRailExpansion(f.request);

    expect(await handle.finished).toBe("immediate");
    expect(f.element.animate).not.toHaveBeenCalled();
  });

  it("handles disconnected showcase elements", async () => {
    const f = fixture();
    f.element.isConnected = false;

    expect(await animateRailExpansion(f.request).finished)
      .toBe("immediate");
  });

  it("handles unavailable browser animation support", async () => {
    const f = fixture();
    f.element.animate = undefined;

    expect(await animateRailExpansion(f.request).finished)
      .toBe("immediate");
  });

  it("handles invalid destination geometry", async () => {
    const f = fixture();

    f.element.getBoundingClientRect.mockReturnValue({
      ...destination,
      height: 0,
    });

    expect(await animateRailExpansion(f.request).finished)
      .toBe("immediate");
  });

  it("handles browser animation creation failure", async () => {
    const f = fixture();

    f.element.animate.mockImplementation(() => {
      throw new Error("Animation unavailable");
    });

    expect(await animateRailExpansion(f.request).finished)
      .toBe("immediate");

    expect(f.media.addEventListener).not.toHaveBeenCalled();
    expect(f.browser.addEventListener).not.toHaveBeenCalled();
  });
});
