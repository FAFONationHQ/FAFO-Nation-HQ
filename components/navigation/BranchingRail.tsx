"use client";

import {
  useLayoutEffect,
  useEffect,
  useRef,
  type ReactNode,
  type PointerEvent,
} from "react";

import type {
  RailDefinition,
  RailPosition,
  RailTileDefinition,
} from "../../lib/navigation/branching-rail";

import type {
  ResolvedRailPresentation,
} from "../../lib/navigation/branching-rail-presentation";

import {
  measureRailVelocity,
  createRailMomentum,
  advanceRailMomentum,
} from "../../lib/navigation/branching-rail-motion";

export interface BranchingRailProps {
  readonly rail: RailDefinition;
  readonly position?: RailPosition;
  readonly presentation: ResolvedRailPresentation;
  readonly disabled?: boolean;
  readonly onSelect: (
    railId: string,
    tileId: string,
    scrollOffset: number,
  ) => void;
  readonly onScrollPosition: (
    railId: string,
    scrollOffset: number,
  ) => void;
  readonly renderTile: (
    tile: RailTileDefinition,
    selected: boolean,
  ) => ReactNode;
}

export function BranchingRail({
  rail,
  position,
  presentation,
  disabled = false,
  onSelect,
  onScrollPosition,
  renderTile,
}: BranchingRailProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const initialOffset = useRef(position?.scrollOffset ?? 0);

  const drag = useRef<{
    pointerId: number;
    startX: number;
    startOffset: number;
    active: boolean;
    lastOffset: number;
    lastTime: number;
    velocity: number;
  } | null>(null);

  const suppressClick = useRef(false);
  const animationFrame = useRef<number | null>(null);

  function cancelMomentum(): void {
    if (animationFrame.current !== null) {
      cancelAnimationFrame(animationFrame.current);
      animationFrame.current = null;
    }

    if (viewport.current) {
      delete viewport.current.dataset.momentum;
    }
  }

  useEffect(() => {
    const element = viewport.current;

    return () => {
      if (animationFrame.current !== null) {
        cancelAnimationFrame(animationFrame.current);
        animationFrame.current = null;
      }

      if (element) {
        delete element.dataset.momentum;
      }
    };
  }, [disabled, presentation.reducedMotion]);

  function startMomentum(
    element: HTMLDivElement,
    velocity: number,
  ): void {
    cancelMomentum();

    if (disabled || presentation.reducedMotion) return;

    let motion = createRailMomentum(
      element.scrollLeft,
      velocity,
      Math.max(0, element.scrollWidth - element.clientWidth),
      presentation.reducedMotion,
    );

    if (!motion.active) return;

    let previousTime = performance.now();
    element.dataset.momentum = "true";

    function frame(now: number): void {
      animationFrame.current = null;

      if (
        !element.isConnected ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        delete element.dataset.momentum;
        return;
      }

      motion = advanceRailMomentum(
        motion,
        Math.max(0, now - previousTime),
        Math.max(0, element.scrollWidth - element.clientWidth),
        false,
      );

      previousTime = now;
      element.scrollLeft = motion.offset;

      if (motion.active) {
        animationFrame.current = requestAnimationFrame(frame);
      } else {
        delete element.dataset.momentum;
        onScrollPosition(
          rail.id,
          Math.max(0, element.scrollLeft),
        );
      }
    }

    animationFrame.current = requestAnimationFrame(frame);
  }

  function beginDrag(event: PointerEvent<HTMLDivElement>): void {
    if (
      disabled ||
      event.pointerType !== "mouse" ||
      event.button !== 0 ||
      !event.isPrimary
    ) {
      return;
    }

    cancelMomentum();
    suppressClick.current = false;

    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startOffset: event.currentTarget.scrollLeft,
      active: false,
      lastOffset: event.currentTarget.scrollLeft,
      lastTime: performance.now(),
      velocity: 0,
    };
  }

  function continueDrag(event: PointerEvent<HTMLDivElement>): void {
    const gesture = drag.current;

    if (!gesture || gesture.pointerId !== event.pointerId) return;

    if (disabled || (event.buttons & 1) === 0) {
      endDrag(event);
      return;
    }

    const delta = event.clientX - gesture.startX;

    if (!gesture.active) {
      if (Math.abs(delta) < presentation.dragThresholdPx) return;

      gesture.active = true;
      suppressClick.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.dataset.dragging = "true";
    }

    event.preventDefault();
    event.currentTarget.scrollLeft = gesture.startOffset - delta;

    const now = performance.now();
    const offset = event.currentTarget.scrollLeft;

    gesture.velocity = measureRailVelocity(
      gesture.lastOffset,
      offset,
      now - gesture.lastTime,
    );

    gesture.lastOffset = offset;
    gesture.lastTime = now;
  }

  function endDrag(event: PointerEvent<HTMLDivElement>): void {
    const gesture = drag.current;

    if (!gesture || gesture.pointerId !== event.pointerId) return;

    drag.current = null;
    delete event.currentTarget.dataset.dragging;

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (gesture.active && !disabled) {
      onScrollPosition(
        rail.id,
        Math.max(0, event.currentTarget.scrollLeft),
      );

      if (
        event.type === "pointerup" &&
        performance.now() - gesture.lastTime <= 100
      ) {
        startMomentum(
          event.currentTarget,
          gesture.velocity,
        );
      }
    }
  }

  useLayoutEffect(() => {
    const element = viewport.current;
    if (element) {
      element.scrollLeft = initialOffset.current;
    }
  }, []);

  function move(direction: -1 | 1): void {
    cancelMomentum();
    const element = viewport.current;
    if (!element || disabled) return;

    element.scrollBy({
      left: direction * Math.max(120, element.clientWidth * 0.65),
      behavior: presentation.reducedMotion ? "instant" : "smooth",
    });
  }

  const controlStyle = {
    minWidth: presentation.minimumTouchTargetPx,
    minHeight: presentation.minimumTouchTargetPx,
  };

  return (
    <section
      aria-label={rail.label}
      data-rail-id={rail.id}
      data-rail-depth={rail.depth}
      data-rail-compact={presentation.compact}
    >
      <div className="flex items-center justify-between gap-3">
        <h2>{rail.label}</h2>
        <div className="flex gap-2">
          <button
            type="button"
            aria-label={`Scroll ${rail.label} left`}
            disabled={disabled}
            style={controlStyle}
            onClick={() => move(-1)}
          >
            {"\u2039"}
          </button>
          <button
            type="button"
            aria-label={`Scroll ${rail.label} right`}
            disabled={disabled}
            style={controlStyle}
            onClick={() => move(1)}
          >
            {"\u203A"}
          </button>
        </div>
      </div>

      <div
        ref={viewport}
        className="flex min-w-0 gap-4 overflow-x-auto overscroll-x-contain select-none data-[dragging=true]:cursor-grabbing"
        onPointerDown={(event) => {
          cancelMomentum();
          beginDrag(event);
        }}
        onWheel={cancelMomentum}
        onKeyDown={cancelMomentum}
        onPointerMove={continueDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onPointerLeave={(event) => {
          if (!drag.current?.active) endDrag(event);
        }}
        onDragStart={(event) => event.preventDefault()}
        onClickCapture={(event) => {
          if (event.detail > 0 && suppressClick.current) {
            suppressClick.current = false;
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onScroll={(event) => {
          if (!disabled) {
            onScrollPosition(
              rail.id,
              Math.max(0, event.currentTarget.scrollLeft),
            );
          }
        }}
      >
        {rail.tiles.map((tile) => {
          const selected = position?.selectedTileId === tile.id;

          return (
            <div
              key={tile.id}
              className="shrink-0"
              data-rail-tile={tile.id}
              data-rail-selected={selected}
              data-rail-featured={tile.featured ?? false}
            >
              <button
                type="button"
                aria-label={tile.label}
                disabled={disabled}
                style={controlStyle}
                onClick={() => {
                  onSelect(
                    rail.id,
                    tile.id,
                    Math.max(0, viewport.current?.scrollLeft ?? 0),
                  );
                }}
              >
                {renderTile(tile, selected)}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
