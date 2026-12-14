import {
  createRailExpansionPlan,
  formatRailExpansionTransform,
  isRailExpansionOriginVisible,
  type RailExpansionRect,
} from "./branching-rail-expansion";

export type RailAnimationDirection = "open" | "close";

export type RailAnimationOutcome =
  | "completed"
  | "cancelled"
  | "immediate";

export interface RailAnimationRequest {
  readonly element: HTMLElement;
  readonly origin: RailExpansionRect | null;
  readonly direction: RailAnimationDirection;
  readonly durationMs: number;
  readonly reducedMotion: boolean;
}

export interface RailAnimationHandle {
  readonly finished: Promise<RailAnimationOutcome>;
  readonly cancel: () => void;
}

function immediate(): RailAnimationHandle {
  return {
    finished: Promise.resolve("immediate"),
    cancel: () => undefined,
  };
}

export function readRailExpansionRect(
  element: HTMLElement | null,
): RailExpansionRect | null {
  if (!element?.isConnected) return null;

  const rect = element.getBoundingClientRect();

  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return null;
  }

  return {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  };
}

export function animateRailExpansion(
  request: RailAnimationRequest,
): RailAnimationHandle {
  const {
    element,
    origin,
    direction,
    durationMs,
    reducedMotion,
  } = request;

  if (
    !origin ||
    reducedMotion ||
    durationMs === 0 ||
    !element.isConnected ||
    typeof element.animate !== "function"
  ) {
    return immediate();
  }

  const destination = readRailExpansionRect(element);

  if (!destination) return immediate();

  const media = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  );

  const plan = createRailExpansionPlan(
    origin,
    destination,
    durationMs,
    reducedMotion || media.matches,
    isRailExpansionOriginVisible(
      origin,
      window.innerWidth,
      window.innerHeight,
    ),
  );

  if (!plan.animated) return immediate();

  const collapsed = formatRailExpansionTransform(
    direction === "open"
      ? plan.openingTransform
      : plan.closingTransform,
  );

  const expanded = "translate(0px, 0px) scale(1, 1)";

  const transforms = direction === "open"
    ? [collapsed, expanded]
    : [expanded, collapsed];

  let animation: Animation;

  try {
    animation = element.animate(
      transforms.map(transform => ({
        transform,
        transformOrigin: "top left",
      })),
      {
        duration: plan.durationMs,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "both",
      },
    );
  } catch {
    return immediate();
  }

  let settled = false;

  function cancel(): void {
    if (!settled) animation.cancel();
  }

  function handleMotionChange(): void {
    if (media.matches) cancel();
  }

  media.addEventListener("change", handleMotionChange);
  window.addEventListener("resize", cancel);

  const finished = animation.finished.then(
    (): RailAnimationOutcome => "completed",
    (): RailAnimationOutcome => "cancelled",
  ).finally(() => {
    settled = true;
    media.removeEventListener("change", handleMotionChange);
    window.removeEventListener("resize", cancel);
    animation.cancel();
  });

  return { finished, cancel };
}
