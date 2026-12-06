export type MappingAuthorityKind =
  | "EDITOR_PRODUCT_BINDING"
  | "STATIC_PRESENTATION";

export type MappingAuthorityState =
  | "ACTIVE"
  | "INVALIDATED"
  | "SUPERSEDED"
  | "WITHDRAWN";

export type MappingAuthorityAction =
  | "ESTABLISH"
  | "INVALIDATE"
  | "REACTIVATE"
  | "SUPERSEDE"
  | "WITHDRAW";

export function mappingAuthorityNextState(
  current: MappingAuthorityState | undefined,
  action: MappingAuthorityAction,
): MappingAuthorityState | undefined {
  if (current === undefined) {
    return action === "ESTABLISH" ? "ACTIVE" : undefined;
  }

  if (current === "ACTIVE" && action === "INVALIDATE") {
    return "INVALIDATED";
  }

  if (current === "INVALIDATED" && action === "REACTIVATE") {
    return "ACTIVE";
  }

  if (current === "ACTIVE" || current === "INVALIDATED") {
    if (action === "SUPERSEDE") return "SUPERSEDED";
    if (action === "WITHDRAW") return "WITHDRAWN";
  }

  return undefined;
}

export function mappingAuthorityRequiresFreshApproval(
  action: MappingAuthorityAction,
): boolean {
  return action === "ESTABLISH"
    || action === "REACTIVATE"
    || action === "SUPERSEDE";
}