import {
  validateBranchingRail,
  createInitialRailState,
  type BranchingRailDefinition,
  type RailInteractionState,
  type RailPosition,
} from "./branching-rail";

export type RailInteractionEvent =
  | Readonly<{
      kind: "select";
      railId: string;
      tileId: string;
      scrollOffset: number;
    }>
  | Readonly<{
      kind: "scroll";
      railId: string;
      scrollOffset: number;
    }>
  | Readonly<{ kind: "back" }>
  | Readonly<{ kind: "reset" }>;

export interface RailTransition {
  readonly state: RailInteractionState;
  readonly destination: string | null;
  readonly accepted: boolean;
}

export function createRailInteractionController(
  suppliedDefinition: BranchingRailDefinition,
) {
  const definition = structuredClone(suppliedDefinition);
  const errors = validateBranchingRail(definition);

  if (errors.length > 0) {
    throw new Error(errors.join("; "));
  }

  const rails = new Map(
    definition.rails.map((rail) => [rail.id, rail]),
  );

  function updatePosition(
    state: RailInteractionState,
    position: RailPosition,
  ): readonly RailPosition[] {
    return [
      ...state.positions.filter(
        (item) => item.railId !== position.railId,
      ),
      position,
    ];
  }

  function transition(
    state: RailInteractionState,
    event: RailInteractionEvent,
  ): RailTransition {
    const reject = (): RailTransition => ({
      state,
      destination: null,
      accepted: false,
    });

    const accept = (
      next: RailInteractionState,
      destination: string | null = null,
    ): RailTransition => ({
      state: next,
      destination,
      accepted: true,
    });

    if (event.kind === "reset") {
      return accept(createInitialRailState());
    }

    if (event.kind === "back") {
      if (state.showcase) {
        return accept({
          ...state,
          showcase: null,
          mode: state.branchPath.length ? "branch" : "browse",
        });
      }

      if (!state.branchPath.length) return reject();

      const branchPath = state.branchPath.slice(0, -1);

      return accept({
        ...state,
        branchPath,
        mode: branchPath.length ? "branch" : "browse",
      });
    }

    if (state.showcase) return reject();

    const visibleRails = [
      ...definition.rootRailIds,
      ...state.branchPath,
    ];

    if (!visibleRails.includes(event.railId)) {
      return reject();
    }

    if (
      !Number.isFinite(event.scrollOffset) ||
      event.scrollOffset < 0
    ) {
      return reject();
    }

    const rail = rails.get(event.railId);
    if (!rail) return reject();

    const previous = state.positions.find(
      (item) => item.railId === event.railId,
    );

    if (event.kind === "scroll") {
      return accept({
        ...state,
        positions: updatePosition(state, {
          railId: event.railId,
          selectedTileId: previous?.selectedTileId ?? null,
          scrollOffset: event.scrollOffset,
        }),
      });
    }

    const tile = rail.tiles.find(
      (item) => item.id === event.tileId,
    );

    if (!tile) return reject();

    const positions = updatePosition(state, {
      railId: event.railId,
      selectedTileId: tile.id,
      scrollOffset: event.scrollOffset,
    });

    const action = tile.action;

    if (action.kind === "display") {
      return accept({ ...state, positions });
    }

    if (action.kind === "destination") {
      return accept({ ...state, positions }, action.href);
    }

    const parentIndex = state.branchPath.indexOf(rail.id);
    const parentPath = parentIndex < 0
      ? []
      : state.branchPath.slice(0, parentIndex + 1);

    if (action.kind === "branch") {
      const branchPath = [...parentPath, action.railId];

      return accept({
        mode: "branch",
        branchPath,
        positions,
        showcase: null,
      });
    }

    return accept({
      ...state,
      mode: "showcase",
      positions,
      showcase: {
        railId: rail.id,
        tileId: tile.id,
        productId: action.productId,
      },
    });
  }

  return Object.freeze({
    initialState: createInitialRailState,
    transition,
  });
}