import {
  createEditorBuild,
  type CanonicalEditableState, type EditorOwner,
} from "../domain/editor.ts";
import type { EditorSaveInput } from "./repository.ts";
import { editorScopeKey, sameEditorOwner, type EditorSaveScope } from "./save-gateway.ts";

export type PendingSnapshot = Readonly<{
  state: CanonicalEditableState;
  stateFingerprint: string;
  createdAt: string;
}>;
export type PendingSaveOperation = Readonly<{
  expectedVersion: number;
  input: EditorSaveInput;
  stateFingerprint: string;
  attempts: number;
}>;
export type PendingFailure = Readonly<{
  kind: "RETRYABLE" | "CONFLICT" | "PERMANENT";
  code: "NOT_SUBMITTED" | "RESPONSE_UNCERTAIN" | "TRANSIENT_FAILURE"
    | "STALE_VERSION" | "IDEMPOTENCY_CONFLICT" | "FORBIDDEN" | "NOT_FOUND"
    | "INVALID_STATE" | "INVALID_ACKNOWLEDGEMENT";
  actualVersion?: number;
}>;

/** At most one unresolved request and one newer snapshot, never a revision queue. */
export type PendingDraft = Readonly<{
  formatVersion: 1;
  scope: EditorSaveScope;
  baseVersion: number;
  unresolved?: PendingSaveOperation;
  latest?: PendingSnapshot;
  failure?: PendingFailure;
}>;
export type PendingDraftSlot = Readonly<{ generation: number; draft?: PendingDraft }>;

/** Synchronous, atomic local replacement. A failed write must leave the old slot intact.
 * Adapters must enforce scope, validate records, and never silently evict pending work.
 * generation guards against stale coordinators clearing/replacing newer local work.
 */
export interface PendingDraftStore {
  read(scope: EditorSaveScope): PendingDraftSlot;
  compareAndSet(scope: EditorSaveScope, generation: number, draft: PendingDraft | undefined): number | null;
}

const keys = (value: object, allowed: readonly string[]): void => {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some((key) => !allowed.includes(key))) throw new Error("INVALID_PENDING_RECORD");
};
const owner = (value: EditorOwner): EditorOwner => {
  keys(value, value.kind === "GUEST" ? ["kind", "guestId"]
    : value.kind === "CUSTOMER" ? ["kind", "customerId"]
      : ["kind", "operatorId", "actingForCustomerId"]);
  if (!["GUEST", "CUSTOMER", "OPERATOR"].includes(value.kind)) throw new Error("INVALID_PENDING_RECORD");
  return Object.freeze({ ...value });
};
export const copyEditorScope = (scope: EditorSaveScope): EditorSaveScope => {
  keys(scope, ["tenantId", "buildId", "owner", "actor"]);
  return Object.freeze({ tenantId: scope.tenantId, buildId: scope.buildId,
    owner: owner(scope.owner), actor: owner(scope.actor) });
};

/** Reject extra fields rather than silently persisting tokens or execution state. */
export function pendingSnapshot(scope: EditorSaveScope, state: CanonicalEditableState, createdAt: string): PendingSnapshot {
  keys(state, ["product", "elements"]);
  keys(state.product, ["catalogProductId", "variantId", "nationalEditionId", "productionConfigurationId",
    "productionMethodId", "productionSurfaceId"]);
  for (const element of state.elements) {
    keys(element, ["kind", "elementId", "layerId", "order", "surfaceId", "active", "visible", "position",
      "dimensions", "transform", ...(element.kind === "ARTWORK" ? ["source"] : ["contentReferenceId", "contentVersion"])]);
    keys(element.position, ["x", "y", "unit"]);
    keys(element.dimensions, ["width", "height", "unit"]);
    keys(element.transform, ["scaleX", "scaleY", "rotationDegrees", "orientation", "permitted"]);
    if (element.kind === "ARTWORK") keys(element.source, ["designId", "nationalEditionId", "productionMasterId",
      "productionMasterVersion", "derivativeId", "assetId", "providerQualificationReferenceId"]);
  }
  // Reuse domain validation, cloning, immutability, and fingerprint authority.
  const validated = createEditorBuild({ buildId: scope.buildId, tenantId: scope.tenantId,
    owner: scope.actor, createdAt, state }).currentRevision;
  // Normalize optional undefined fields before fingerprinting a request that must
  // survive a JSON storage/transport round trip. Validation above rejects bad data.
  const revision = createEditorBuild({ buildId: scope.buildId, tenantId: scope.tenantId,
    owner: scope.actor, createdAt, state: JSON.parse(JSON.stringify(validated.state)) }).currentRevision;
  return Object.freeze({ state: revision.state, stateFingerprint: revision.stateFingerprint, createdAt });
}

/** Structural equality complements the existing non-cryptographic fingerprint. */
export function samePendingState(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const names = Object.keys(left).filter((key) => left[key] !== undefined);
  return names.length === Object.keys(right).filter((key) => right[key] !== undefined).length
    && names.every((key) => Object.hasOwn(right, key) && samePendingState(left[key], right[key]));
}

export function copyPendingDraft(scope: EditorSaveScope, draft: PendingDraft): PendingDraft {
  keys(draft, ["formatVersion", "scope", "baseVersion", "unresolved", "latest", "failure"]);
  const safeScope = copyEditorScope(draft.scope);
  if (editorScopeKey(scope) !== editorScopeKey(safeScope) || draft.formatVersion !== 1
    || !Number.isSafeInteger(draft.baseVersion) || draft.baseVersion < 1) throw new Error("INVALID_PENDING_RECORD");
  const copySnapshot = (value: PendingSnapshot) => {
    keys(value, ["state", "stateFingerprint", "createdAt"]);
    const copy = pendingSnapshot(safeScope, value.state, value.createdAt);
    if (copy.stateFingerprint !== value.stateFingerprint) throw new Error("INVALID_PENDING_RECORD");
    return copy;
  };
  let unresolved: PendingSaveOperation | undefined;
  if (draft.unresolved) {
    const value = draft.unresolved;
    keys(value, ["expectedVersion", "input", "stateFingerprint", "attempts"]);
    keys(value.input, ["operationId", "createdAt", "createdBy", "state", "nextState"]);
    if (value.expectedVersion !== draft.baseVersion || !Number.isSafeInteger(value.attempts) || value.attempts < 0
      || typeof value.input.operationId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value.input.operationId)
      || (value.input.nextState !== undefined && value.input.nextState !== "EDITING")
      || !sameEditorOwner(owner(value.input.createdBy), safeScope.actor)) throw new Error("INVALID_PENDING_RECORD");
    const snapshot = pendingSnapshot(safeScope, value.input.state, value.input.createdAt);
    if (snapshot.stateFingerprint !== value.stateFingerprint) throw new Error("INVALID_PENDING_RECORD");
    unresolved = Object.freeze({ expectedVersion: value.expectedVersion, attempts: value.attempts,
      stateFingerprint: snapshot.stateFingerprint, input: Object.freeze({
        operationId: value.input.operationId, createdAt: snapshot.createdAt, createdBy: safeScope.actor,
        state: snapshot.state, ...(value.input.nextState === undefined ? {} : { nextState: value.input.nextState }),
      }) });
  }
  let failure: PendingFailure | undefined;
  if (draft.failure) {
    keys(draft.failure, ["kind", "code", "actualVersion"]);
    const categories = {
      NOT_SUBMITTED: "RETRYABLE", RESPONSE_UNCERTAIN: "RETRYABLE", TRANSIENT_FAILURE: "RETRYABLE",
      STALE_VERSION: "CONFLICT", IDEMPOTENCY_CONFLICT: "CONFLICT", FORBIDDEN: "PERMANENT",
      NOT_FOUND: "PERMANENT", INVALID_STATE: "PERMANENT", INVALID_ACKNOWLEDGEMENT: "PERMANENT",
    };
    if (categories[draft.failure.code] !== draft.failure.kind
      || (draft.failure.actualVersion !== undefined && (!Number.isSafeInteger(draft.failure.actualVersion)
        || draft.failure.actualVersion < 1))) throw new Error("INVALID_PENDING_RECORD");
    failure = Object.freeze({ ...draft.failure });
  }
  return Object.freeze({ formatVersion: 1, scope: safeScope, baseVersion: draft.baseVersion,
    unresolved, latest: draft.latest ? copySnapshot(draft.latest) : undefined, failure });
}

/** Deterministic reference adapter; retained across coordinator recreation, not process exit.
 * Persistent browser storage is deliberately left to a later adapter.
 */
export class InMemoryPendingDraftStore implements PendingDraftStore {
  private readonly slots = new Map<string, PendingDraftSlot>();
  constructor(private readonly maxScopes = 32, private readonly maxBytesPerScope = 1_000_000) {
    if (!Number.isSafeInteger(maxScopes) || maxScopes < 1 || !Number.isSafeInteger(maxBytesPerScope)
      || maxBytesPerScope < 1) throw new Error("INVALID_STORAGE_LIMIT");
  }
  read(scope: EditorSaveScope): PendingDraftSlot {
    const slot = this.slots.get(editorScopeKey(copyEditorScope(scope)));
    return slot ?? Object.freeze({ generation: 0 });
  }
  compareAndSet(scope: EditorSaveScope, generation: number, draft: PendingDraft | undefined): number | null {
    const key = editorScopeKey(copyEditorScope(scope));
    const current = this.slots.get(key);
    if ((current?.generation ?? 0) !== generation) return null;
    const copy = draft ? copyPendingDraft(scope, draft) : undefined;
    if ((!current && this.slots.size >= this.maxScopes)
      || (copy && new TextEncoder().encode(JSON.stringify(copy)).length > this.maxBytesPerScope)) {
      throw new Error("PENDING_STORAGE_FULL");
    }
    const next = generation + 1;
    this.slots.set(key, Object.freeze({ generation: next, draft: copy }));
    return next;
  }
}
