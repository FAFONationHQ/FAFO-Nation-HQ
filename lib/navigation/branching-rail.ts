export type RailDepth = "foreground" | "background" | "branch";

export type RailTileAction =
  | Readonly<{ kind: "destination"; href: string }>
  | Readonly<{ kind: "branch"; railId: string }>
  | Readonly<{ kind: "showcase"; productId: string }>
  | Readonly<{ kind: "display" }>;

export interface RailTileDefinition {
  readonly id: string;
  readonly label: string;
  readonly artwork?: string;
  readonly featured?: boolean;
  readonly action: RailTileAction;
}

export interface RailDefinition {
  readonly id: string;
  readonly label: string;
  readonly depth: RailDepth;
  readonly tiles: readonly RailTileDefinition[];
}

export interface BranchingRailDefinition {
  readonly id: string;
  readonly rootRailIds: readonly string[];
  readonly rails: readonly RailDefinition[];
}

export interface RailPresentation {
  readonly frameColor: string;
  readonly illuminationColor: string;
  readonly backgroundColor: string;
  readonly showcaseWidthPercent: number;
}

export type RailInteractionMode = "browse" | "branch" | "showcase";

export interface RailPosition {
  readonly railId: string;
  readonly selectedTileId: string | null;
  readonly scrollOffset: number;
}

export interface RailInteractionState {
  readonly mode: RailInteractionMode;
  readonly branchPath: readonly string[];
  readonly positions: readonly RailPosition[];
  readonly showcase: Readonly<{
    railId: string;
    tileId: string;
    productId: string;
  }> | null;
}

export function createInitialRailState(): RailInteractionState {
  return {
    mode: "browse",
    branchPath: [],
    positions: [],
    showcase: null,
  };
}

export function validateBranchingRail(
  definition: BranchingRailDefinition,
): readonly string[] {
  const errors: string[] = [];
  const rails = new Map<string, RailDefinition>();
  const tileIds = new Set<string>();

  if (!definition.id.trim()) {
    errors.push("Missing environment identifier.");
  }

  if (definition.rootRailIds.length === 0) {
    errors.push("At least one root rail is required.");
  }

  for (const rail of definition.rails) {
    if (!rail.id.trim() || rails.has(rail.id)) {
      errors.push(`Invalid or duplicate rail: ${rail.id}`);
    }
    rails.set(rail.id, rail);

    if (!rail.label.trim()) {
      errors.push(`Missing rail label: ${rail.id}`);
    }

    for (const tile of rail.tiles) {
      if (!tile.id.trim() || tileIds.has(tile.id)) {
        errors.push(`Invalid or duplicate tile: ${tile.id}`);
      }
      tileIds.add(tile.id);

      if (!tile.label.trim()) {
        errors.push(`Missing tile label: ${tile.id}`);
      }

      if (
        tile.action.kind === "destination" &&
        (!/^\/(?!\/)/.test(tile.action.href) ||
          /[\\\s\u0000-\u001f\u007f]/.test(tile.action.href))
      ) {
        errors.push(`Invalid internal destination: ${tile.id}`);
      }

      if (
        tile.action.kind === "showcase" &&
        !tile.action.productId.trim()
      ) {
        errors.push(`Missing product reference: ${tile.id}`);
      }
    }
  }

  const roots = new Set(definition.rootRailIds);

  if (roots.size !== definition.rootRailIds.length) {
    errors.push("Duplicate root rail reference.");
  }

  for (const id of roots) {
    const rail = rails.get(id);
    if (!rail || rail.depth === "branch") {
      errors.push(`Invalid root rail: ${id}`);
    }
  }

  for (const rail of definition.rails) {
    for (const tile of rail.tiles) {
      if (tile.action.kind === "branch") {
        const target = rails.get(tile.action.railId);
        if (!target || target.depth !== "branch") {
          errors.push(`Invalid branch target: ${tile.id}`);
        }
      }
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();

  function visit(id: string): void {
    if (visiting.has(id)) {
      errors.push(`Circular branch detected: ${id}`);
      return;
    }

    if (visited.has(id)) return;

    const rail = rails.get(id);
    if (!rail) return;

    visiting.add(id);

    for (const tile of rail.tiles) {
      if (tile.action.kind === "branch") {
        visit(tile.action.railId);
      }
    }

    visiting.delete(id);
    visited.add(id);
  }

  for (const id of roots) visit(id);

  for (const id of rails.keys()) {
    if (!visited.has(id)) {
      errors.push(`Unreachable rail: ${id}`);
    }
  }

  return errors;
}