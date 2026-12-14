"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { BranchingRail } from "./BranchingRail";

import {
  animateRailExpansion,
  readRailExpansionRect,
  type RailAnimationHandle,
} from "../../lib/navigation/branching-rail-animation";

import type {
  RailExpansionRect,
} from "../../lib/navigation/branching-rail-expansion";

import {
  createRailInteractionController,
  type RailInteractionEvent,
} from "../../lib/navigation/branching-rail-interaction";

import {
  resolveRailPresentation,
  type RailPresentationConfiguration,
} from "../../lib/navigation/branching-rail-presentation";

import type {
  BranchingRailDefinition,
  RailInteractionState,
  RailTileDefinition,
} from "../../lib/navigation/branching-rail";

type ShowcaseSelection = NonNullable<RailInteractionState["showcase"]>;

export interface BranchingRailEnvironmentProps {
  readonly definition: BranchingRailDefinition;
  readonly configuration: RailPresentationConfiguration;
  readonly renderTile: (
    tile: RailTileDefinition,
    selected: boolean,
  ) => ReactNode;
  readonly renderShowcase: (
    selection: ShowcaseSelection,
  ) => ReactNode;
  readonly onDestinationIntent: (href: string) => void;
}

export function BranchingRailEnvironment(
  props: BranchingRailEnvironmentProps,
) {
  return (
    <RailEnvironmentInstance
      key={props.definition.id}
      {...props}
    />
  );
}

function RailEnvironmentInstance({
  definition,
  configuration,
  renderTile,
  renderShowcase,
  onDestinationIntent,
}: BranchingRailEnvironmentProps) {
  const [snapshot] = useState(() => structuredClone(definition));

  const controller = useMemo(
    () => createRailInteractionController(snapshot),
    [snapshot],
  );

  const [state, setState] = useState(controller.initialState);
  const currentState = useRef(state);
  const environmentRef = useRef<HTMLDivElement>(null);
  const showcaseRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const originElementRef = useRef<HTMLElement | null>(null);
  const originRectRef = useRef<RailExpansionRect | null>(null);
  const openingPolicyRef = useRef({
    durationMs: 0,
    reducedMotion: true,
  });
  const animationRef = useRef<RailAnimationHandle | null>(null);
  const closingRef = useRef(false);
  const returnScrollRef = useRef<{ x: number; y: number } | null>(null);

  const [viewport, setViewport] = useState({
    width: 375,
    reducedMotion: true,
  });

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");

    function synchronize(): void {
      setViewport({
        width: Math.max(1, window.innerWidth),
        reducedMotion: media.matches,
      });
    }

    synchronize();
    window.addEventListener("resize", synchronize);
    media.addEventListener("change", synchronize);

    return () => {
      window.removeEventListener("resize", synchronize);
      media.removeEventListener("change", synchronize);
    };
  }, []);

  const presentation = useMemo(
    () => resolveRailPresentation(
      configuration,
      viewport.width,
      viewport.reducedMotion,
    ),
    [configuration, viewport],
  );

  function readVisibleOrigin(
    element: HTMLElement | null,
  ): RailExpansionRect | null {
    const rect = readRailExpansionRect(element);

    if (!element || !rect) return null;

    const track = element.closest(".overflow-x-auto");

    if (!track) return null;

    const bounds = track.getBoundingClientRect();

    const left = Math.max(rect.x, bounds.left, 0);
    const top = Math.max(rect.y, bounds.top, 0);
    const right = Math.min(
      rect.x + rect.width,
      bounds.right,
      window.innerWidth,
    );
    const bottom = Math.min(
      rect.y + rect.height,
      bounds.bottom,
      window.innerHeight,
    );

    if (right <= left || bottom <= top) return null;

    return {
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    };
  }

  function closeShowcase(): void {
    if (closingRef.current || !currentState.current.showcase) return;

    closingRef.current = true;

    animationRef.current?.cancel();
    animationRef.current = null;

    const element = showcaseRef.current;

    if (returnScrollRef.current) {
      window.scrollTo({
        left: returnScrollRef.current.x,
        top: returnScrollRef.current.y,
        behavior: "instant",
      });
    }

    const origin = readVisibleOrigin(originElementRef.current);

    if (!element || !origin || presentation.reducedMotion) {
      closingRef.current = false;
      dispatch({ kind: "back" });
      return;
    }

    const handle = animateRailExpansion({
      element,
      origin,
      direction: "close",
      durationMs: presentation.transitionDurationMs,
      reducedMotion: presentation.reducedMotion,
    });

    animationRef.current = handle;

    void handle.finished.then(() => {
      if (animationRef.current !== handle) return;

      animationRef.current = null;
      closingRef.current = false;
      dispatch({ kind: "back" });
    });
  }

  function dispatch(event: RailInteractionEvent): void {
    const result = controller.transition(currentState.current, event);

    if (!result.accepted) return;

    if (!currentState.current.showcase && result.state.showcase) {
      const selection = result.state.showcase;

      const railElement = Array.from(
        environmentRef.current?.querySelectorAll<HTMLElement>(
          "[data-rail-id]",
        ) ?? [],
      ).find(element => element.dataset.railId === selection.railId);

      const tileElement = Array.from(
        railElement?.querySelectorAll<HTMLElement>(
          "[data-rail-tile]",
        ) ?? [],
      ).find(element => element.dataset.railTile === selection.tileId);

      openingPolicyRef.current = {
        durationMs: presentation.transitionDurationMs,
        reducedMotion: presentation.reducedMotion,
      };

      originElementRef.current = tileElement ?? null;
      originRectRef.current = readVisibleOrigin(
        originElementRef.current,
      );

      returnScrollRef.current = {
        x: window.scrollX,
        y: window.scrollY,
      };

      const active = document.activeElement;
      returnFocusRef.current =
        active instanceof HTMLElement &&
        environmentRef.current?.contains(active)
          ? active
          : null;
    }

    currentState.current = result.state;
    setState(result.state);

    if (result.destination !== null) {
      onDestinationIntent(result.destination);
    }
  }

  const visibleIds = [
    ...snapshot.rootRailIds,
    ...state.branchPath,
  ];

  const visibleRails = visibleIds.flatMap((id) => {
    const rail = snapshot.rails.find((item) => item.id === id);
    return rail ? [rail] : [];
  });

  const showcaseOpen = state.showcase !== null;

  useLayoutEffect(() => {
    if (showcaseOpen) {
      const element = showcaseRef.current;

      closeButtonRef.current?.focus({ preventScroll: true });

      if (element) {
        const handle = animateRailExpansion({
          element,
          origin: originRectRef.current,
          direction: "open",
          durationMs: openingPolicyRef.current.durationMs,
          reducedMotion: openingPolicyRef.current.reducedMotion,
        });

        animationRef.current = handle;

        void handle.finished.then(() => {
          if (animationRef.current !== handle) return;

          animationRef.current = null;

          element.scrollIntoView({
            block: "nearest",
            behavior: "instant",
          });
        });
      }

      return () => {
        animationRef.current?.cancel();
        animationRef.current = null;
        closingRef.current = false;
      };
    }

    const previous = returnFocusRef.current;
    returnFocusRef.current = null;

    if (returnScrollRef.current) {
      window.scrollTo({
        left: returnScrollRef.current.x,
        top: returnScrollRef.current.y,
        behavior: "instant",
      });
    }

    if (previous?.isConnected) {
      previous.focus({ preventScroll: true });
    }

    originElementRef.current = null;
    originRectRef.current = null;
    returnScrollRef.current = null;
  }, [showcaseOpen]);

  return (
    <div
      ref={environmentRef}
      data-rail-environment={snapshot.id}
      data-rail-mode={state.mode}
      data-rail-reduced-motion={presentation.reducedMotion}
    >
      <div
        inert={showcaseOpen}
        className="flex min-w-0 flex-col gap-4"
      >
        {state.branchPath.length > 0 && (
          <button
            type="button"
            style={{
              minHeight: presentation.minimumTouchTargetPx,
            }}
            onClick={() => dispatch({ kind: "back" })}
          >
            Back
          </button>
        )}

        {visibleRails.map((rail) => (
          <BranchingRail
            key={rail.id}
            rail={rail}
            position={state.positions.find(
              (position) => position.railId === rail.id,
            )}
            presentation={presentation}
            disabled={showcaseOpen}
            renderTile={renderTile}
            onSelect={(railId, tileId, scrollOffset) => {
              dispatch({
                kind: "select",
                railId,
                tileId,
                scrollOffset,
              });
            }}
            onScrollPosition={(railId, scrollOffset) => {
              dispatch({
                kind: "scroll",
                railId,
                scrollOffset,
              });
            }}
          />
        ))}
      </div>

      {state.showcase && (
        <section
          ref={showcaseRef}
          role="region"
          aria-label="Product showcase"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.defaultPrevented) {
              event.preventDefault();
              event.stopPropagation();
              closeShowcase();
            }
          }}
          data-rail-showcase={state.showcase.productId}
          style={{
            width: `${presentation.showcaseWidthPercent}vw`,
            maxWidth: "100%",
            marginInline: "auto",
          }}
        >
          <button
            type="button"
            style={{
              minHeight: presentation.minimumTouchTargetPx,
            }}
            onClick={closeShowcase}
            ref={closeButtonRef}
          >
            Close showcase
          </button>

          {renderShowcase(state.showcase)}
        </section>
      )}
    </div>
  );
}
