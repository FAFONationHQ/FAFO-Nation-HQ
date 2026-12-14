export interface RailMomentumPolicy {
  readonly maximumVelocityPxPerMs: number;
  readonly minimumVelocityPxPerMs: number;
  readonly decayPerMs: number;
  readonly maximumFrameMs: number;
  readonly maximumDurationMs: number;
}

export interface RailMomentumState {
  readonly offset: number;
  readonly velocity: number;
  readonly elapsedMs: number;
  readonly active: boolean;
}

export const defaultRailMomentumPolicy: RailMomentumPolicy =
  Object.freeze({
    maximumVelocityPxPerMs: 2.5,
    minimumVelocityPxPerMs: 0.025,
    decayPerMs: 0.006,
    maximumFrameMs: 50,
    maximumDurationMs: 1200,
  });

function requireFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be finite.`);
  }
}

export function validateRailMomentumPolicy(
  policy: RailMomentumPolicy,
): void {
  for (const [name, value] of Object.entries(policy)) {
    requireFinite(value, name);
  }

  if (
    policy.maximumVelocityPxPerMs <= 0 ||
    policy.maximumVelocityPxPerMs > 10 ||
    policy.minimumVelocityPxPerMs <= 0 ||
    policy.minimumVelocityPxPerMs >= policy.maximumVelocityPxPerMs ||
    policy.decayPerMs <= 0 ||
    policy.decayPerMs > 1 ||
    policy.maximumFrameMs < 1 ||
    policy.maximumFrameMs > 100 ||
    policy.maximumDurationMs < policy.maximumFrameMs ||
    policy.maximumDurationMs > 3000
  ) {
    throw new RangeError("Invalid rail momentum policy.");
  }
}

function clamp(
  value: number,
  minimum: number,
  maximum: number,
): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function measureRailVelocity(
  previousOffset: number,
  currentOffset: number,
  elapsedMs: number,
  policy: RailMomentumPolicy = defaultRailMomentumPolicy,
): number {
  validateRailMomentumPolicy(policy);
  requireFinite(previousOffset, "previousOffset");
  requireFinite(currentOffset, "currentOffset");
  requireFinite(elapsedMs, "elapsedMs");

  if (elapsedMs <= 0 || elapsedMs > 150) return 0;

  return clamp(
    (currentOffset - previousOffset) / elapsedMs,
    -policy.maximumVelocityPxPerMs,
    policy.maximumVelocityPxPerMs,
  );
}

export function createRailMomentum(
  offset: number,
  velocity: number,
  maximumOffset: number,
  reducedMotion: boolean,
  policy: RailMomentumPolicy = defaultRailMomentumPolicy,
): RailMomentumState {
  validateRailMomentumPolicy(policy);
  requireFinite(offset, "offset");
  requireFinite(velocity, "velocity");
  requireFinite(maximumOffset, "maximumOffset");

  if (maximumOffset < 0) {
    throw new RangeError("maximumOffset cannot be negative.");
  }

  const position = clamp(offset, 0, maximumOffset);
  const speed = clamp(
    velocity,
    -policy.maximumVelocityPxPerMs,
    policy.maximumVelocityPxPerMs,
  );

  const active =
    !reducedMotion &&
    maximumOffset > 0 &&
    Math.abs(speed) >= policy.minimumVelocityPxPerMs &&
    !(position === 0 && speed < 0) &&
    !(position === maximumOffset && speed > 0);

  return {
    offset: position,
    velocity: active ? speed : 0,
    elapsedMs: 0,
    active,
  };
}

export function advanceRailMomentum(
  state: RailMomentumState,
  frameMs: number,
  maximumOffset: number,
  reducedMotion: boolean,
  policy: RailMomentumPolicy = defaultRailMomentumPolicy,
): RailMomentumState {
  validateRailMomentumPolicy(policy);
  requireFinite(state.offset, "offset");
  requireFinite(state.velocity, "velocity");
  requireFinite(state.elapsedMs, "elapsedMs");
  requireFinite(frameMs, "frameMs");
  requireFinite(maximumOffset, "maximumOffset");

  if (
    frameMs < 0 ||
    maximumOffset < 0 ||
    state.elapsedMs < 0
  ) {
    throw new RangeError("Invalid momentum state or frame.");
  }

  const position = clamp(state.offset, 0, maximumOffset);

  if (
    !state.active ||
    reducedMotion ||
    maximumOffset === 0 ||
    state.elapsedMs >= policy.maximumDurationMs ||
    frameMs > policy.maximumFrameMs
  ) {
    return {
      offset: position,
      velocity: 0,
      elapsedMs: state.elapsedMs,
      active: false,
    };
  }

  const duration = Math.min(
    frameMs,
    policy.maximumDurationMs - state.elapsedMs,
  );

  const speed = clamp(
    state.velocity,
    -policy.maximumVelocityPxPerMs,
    policy.maximumVelocityPxPerMs,
  );

  const decay = Math.exp(-policy.decayPerMs * duration);

  const displacement =
    speed * (1 - decay) / policy.decayPerMs;

  const nextOffset = clamp(
    position + displacement,
    0,
    maximumOffset,
  );

  const nextVelocity = speed * decay;
  const elapsedMs = state.elapsedMs + duration;

  const reachedBoundary =
    (nextOffset === 0 && speed < 0) ||
    (nextOffset === maximumOffset && speed > 0);

  const active =
    !reachedBoundary &&
    elapsedMs < policy.maximumDurationMs &&
    Math.abs(nextVelocity) >= policy.minimumVelocityPxPerMs;

  return {
    offset: nextOffset,
    velocity: active ? nextVelocity : 0,
    elapsedMs,
    active,
  };
}
