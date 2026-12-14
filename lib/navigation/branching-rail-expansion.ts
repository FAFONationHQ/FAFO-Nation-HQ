export interface RailExpansionRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface RailExpansionTransform {
  readonly translateX: number;
  readonly translateY: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

export interface RailExpansionPlan {
  readonly origin: RailExpansionRect;
  readonly destination: RailExpansionRect;
  readonly openingTransform: RailExpansionTransform;
  readonly closingTransform: RailExpansionTransform;
  readonly durationMs: number;
  readonly animated: boolean;
}

function validateRect(
  rect: RailExpansionRect,
  name: string,
): void {
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    throw new RangeError(`Invalid ${name} rectangle.`);
  }
}

export function isRailExpansionOriginVisible(
  origin: RailExpansionRect,
  viewportWidth: number,
  viewportHeight: number,
): boolean {
  validateRect(origin, "origin");

  if (
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    throw new RangeError("Invalid expansion viewport.");
  }

  return (
    origin.x < viewportWidth &&
    origin.y < viewportHeight &&
    origin.x + origin.width > 0 &&
    origin.y + origin.height > 0
  );
}

export function calculateRailExpansionTransform(
  rendered: RailExpansionRect,
  target: RailExpansionRect,
): RailExpansionTransform {
  validateRect(rendered, "rendered");
  validateRect(target, "target");

  const transform = {
    translateX: target.x - rendered.x,
    translateY: target.y - rendered.y,
    scaleX: target.width / rendered.width,
    scaleY: target.height / rendered.height,
  };

  if (
    !Number.isFinite(transform.translateX) ||
    !Number.isFinite(transform.translateY) ||
    !Number.isFinite(transform.scaleX) ||
    !Number.isFinite(transform.scaleY) ||
    transform.scaleX <= 0 ||
    transform.scaleY <= 0
  ) {
    throw new RangeError("Invalid expansion transform.");
  }

  return transform;
}

export function createRailExpansionPlan(
  origin: RailExpansionRect,
  destination: RailExpansionRect,
  durationMs: number,
  reducedMotion: boolean,
  originVisible: boolean,
): RailExpansionPlan {
  validateRect(origin, "origin");
  validateRect(destination, "destination");

  if (
    !Number.isFinite(durationMs) ||
    durationMs < 0 ||
    durationMs > 1000
  ) {
    throw new RangeError("Invalid expansion duration.");
  }

  const animated =
    !reducedMotion &&
    originVisible &&
    durationMs > 0;

  const identity: RailExpansionTransform = {
    translateX: 0,
    translateY: 0,
    scaleX: 1,
    scaleY: 1,
  };

  const openingTransform = animated
    ? calculateRailExpansionTransform(destination, origin)
    : { ...identity };

  const closingTransform = animated
    ? calculateRailExpansionTransform(destination, origin)
    : { ...identity };

  return {
    origin: { ...origin },
    destination: { ...destination },
    openingTransform,
    closingTransform,
    durationMs: animated ? durationMs : 0,
    animated,
  };
}

export function formatRailExpansionTransform(
  transform: RailExpansionTransform,
): string {
  if (
    !Number.isFinite(transform.translateX) ||
    !Number.isFinite(transform.translateY) ||
    !Number.isFinite(transform.scaleX) ||
    !Number.isFinite(transform.scaleY) ||
    transform.scaleX <= 0 ||
    transform.scaleY <= 0
  ) {
    throw new RangeError("Invalid expansion transform.");
  }

  return (
    `translate(${transform.translateX}px, ` +
    `${transform.translateY}px) ` +
    `scale(${transform.scaleX}, ${transform.scaleY})`
  );
}
