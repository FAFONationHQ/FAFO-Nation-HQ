import type { RailPresentation } from "./branching-rail";

export interface RailResponsivePolicy {
  readonly compactBreakpointPx: number;
  readonly compactShowcaseWidthPercent: number;
  readonly minimumTouchTargetPx: number;
  readonly transitionDurationMs: number;
  readonly dragThresholdPx: number;
}

export interface RailPresentationConfiguration {
  readonly appearance: RailPresentation;
  readonly responsive: RailResponsivePolicy;
}

export interface ResolvedRailPresentation {
  readonly compact: boolean;
  readonly showcaseWidthPercent: number;
  readonly minimumTouchTargetPx: number;
  readonly transitionDurationMs: number;
  readonly dragThresholdPx: number;
  readonly reducedMotion: boolean;
}

export const defaultRailResponsivePolicy: RailResponsivePolicy =
  Object.freeze({
    compactBreakpointPx: 768,
    compactShowcaseWidthPercent: 96,
    minimumTouchTargetPx: 44,
    transitionDurationMs: 320,
    dragThresholdPx: 8,
  });

export function validateRailPresentation(
  configuration: RailPresentationConfiguration,
): readonly string[] {
  const errors: string[] = [];
  const { appearance, responsive } = configuration;

  for (const [name, value] of Object.entries({
    frameColor: appearance.frameColor,
    illuminationColor: appearance.illuminationColor,
    backgroundColor: appearance.backgroundColor,
  })) {
    if (!value.trim()) errors.push(`Missing appearance value: ${name}`);
  }

  function bounded(
    name: string,
    value: number,
    minimum: number,
    maximum: number,
  ): void {
    if (
      !Number.isFinite(value) ||
      value < minimum ||
      value > maximum
    ) {
      errors.push(`Invalid presentation value: ${name}`);
    }
  }

  bounded("showcaseWidthPercent", appearance.showcaseWidthPercent, 50, 100);
  bounded("compactBreakpointPx", responsive.compactBreakpointPx, 320, 1600);
  bounded("compactShowcaseWidthPercent", responsive.compactShowcaseWidthPercent, 90, 100);
  bounded("minimumTouchTargetPx", responsive.minimumTouchTargetPx, 44, 96);
  bounded("transitionDurationMs", responsive.transitionDurationMs, 0, 1000);
  bounded("dragThresholdPx", responsive.dragThresholdPx, 4, 32);

  return errors;
}

export function resolveRailPresentation(
  configuration: RailPresentationConfiguration,
  viewportWidthPx: number,
  prefersReducedMotion: boolean,
): ResolvedRailPresentation {
  const errors = validateRailPresentation(configuration);

  if (errors.length) {
    throw new Error(errors.join("; "));
  }

  if (!Number.isFinite(viewportWidthPx) || viewportWidthPx <= 0) {
    throw new Error("Invalid viewport width.");
  }

  const { appearance, responsive } = configuration;
  const compact = viewportWidthPx < responsive.compactBreakpointPx;

  return {
    compact,
    showcaseWidthPercent: compact
      ? responsive.compactShowcaseWidthPercent
      : appearance.showcaseWidthPercent,
    minimumTouchTargetPx: responsive.minimumTouchTargetPx,
    transitionDurationMs: prefersReducedMotion
      ? 0
      : responsive.transitionDurationMs,
    dragThresholdPx: responsive.dragThresholdPx,
    reducedMotion: prefersReducedMotion,
  };
}
