import {
  restoreEditorBuild, reviseEditorBuild, type CanonicalEditableState, type CanonicalEditorBuild,
} from "../domain/editor.ts";
import {
  copyEditorScope, copyPendingDraft, pendingSnapshot, samePendingState,
  type PendingDraft, type PendingDraftStore, type PendingFailure,
  type PendingSaveOperation, type PendingSnapshot,
} from "./pending-draft-store.ts";
import {
  sameEditorOwner, type EditorGatewayReadResult, type EditorGatewaySaveResult,
  type EditorSaveGateway, type EditorSaveScope,
} from "./save-gateway.ts";

export interface EditorSaveScheduler {
  now(): number;
  schedule(delayMs: number, callback: () => void): () => void;
}
export type AutosaveOptions = Readonly<{
  scope: EditorSaveScope;
  acknowledgedBuild: CanonicalEditorBuild;
  gateway: EditorSaveGateway;
  store: PendingDraftStore;
  scheduler: EditorSaveScheduler;
  newOperationId: () => string;
  debounceMs?: number;
  maxWaitMs?: number;
  maxAttempts?: number;
  retryDelaysMs?: readonly number[];
}>;
export type AutosaveStatus = "CLEAN" | "DIRTY" | "DEBOUNCING" | "SAVING" | "RECONCILING"
  | "RETRYABLE_FAILURE" | "DEGRADED" | "RETRY_EXHAUSTED" | "CONFLICT" | "PERMANENT_FAILURE";
export type AutosaveConflict = Readonly<{
  scope: EditorSaveScope;
  category: "STALE_VERSION" | "IDEMPOTENCY_CONFLICT";
  local: PendingSnapshot;
  operationId?: string;
  expectedVersion: number;
  actualVersion?: number;
  preservation: "STORED" | "MEMORY_ONLY";
  safeActions: readonly ["RETAIN_LOCAL_WORK", "LOAD_CURRENT_SERVER_BUILD", "BEGIN_EXPLICIT_RESOLUTION"];
}>;
export type AutosaveView = Readonly<{
  status: AutosaveStatus;
  serverAcknowledged: boolean;
  acknowledgedVersion: number;
  hasLocalWork: boolean;
  stopped: boolean;
  unresolved?: PendingSaveOperation;
  pending?: PendingSnapshot;
  failure?: PendingFailure;
  storageFailure?: "UNAVAILABLE" | "CONCURRENT_WRITER";
  preservation: "STORED" | "MEMORY_ONLY";
  conflict?: AutosaveConflict;
}>;

/** One coordinator serializes saves for one scoped editor. The store generation also
 * fences stale instances; callers must shut down an old instance before recreation.
 * No constructor/re-hydration path submits work without explicit reconnect.
 */
export class EditorAutosaveCoordinator {
  private readonly scope: EditorSaveScope;
  private base: CanonicalEditorBuild;
  private baseVersion: number;
  private unresolved?: PendingSaveOperation;
  private latest?: PendingSnapshot;
  private failure?: PendingFailure;
  private generation: number;
  private storageFailure?: "UNAVAILABLE" | "CONCURRENT_WRITER";
  private cancelTimer?: () => void;
  private timerKind?: "DEBOUNCE" | "RETRY";
  private dirtySince?: number;
  private active?: Promise<void>;
  private phase?: "SAVING" | "RECONCILING";
  private online = true;
  private needsReconnect = false;
  private stopped = false;
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  private readonly maxAttempts: number;
  private readonly retryDelays: readonly number[];

  constructor(private readonly options: AutosaveOptions) {
    this.scope = copyEditorScope(options.scope);
    this.base = restoreEditorBuild(options.acknowledgedBuild);
    if (!this.matchesScope(this.base)) throw new Error("EDITOR_SCOPE_MISMATCH");
    this.debounceMs = options.debounceMs ?? 300;
    this.maxWaitMs = options.maxWaitMs ?? 2000;
    this.maxAttempts = options.maxAttempts ?? 3;
    this.retryDelays = Object.freeze([...(options.retryDelaysMs ?? [500, 1500])]);
    if (![this.debounceMs, this.maxWaitMs, ...this.retryDelays].every((n) => Number.isFinite(n) && n >= 0)
      || this.maxWaitMs < this.debounceMs || this.retryDelays.length === 0
      || !Number.isSafeInteger(this.maxAttempts) || this.maxAttempts < 1) throw new Error("INVALID_AUTOSAVE_POLICY");
    const slot = options.store.read(this.scope);
    if (!Number.isSafeInteger(slot.generation) || slot.generation < 0) throw new Error("INVALID_PENDING_RECORD");
    this.generation = slot.generation;
    this.baseVersion = this.base.version;
    if (slot.draft) {
      const draft = copyPendingDraft(this.scope, slot.draft);
      this.baseVersion = draft.baseVersion;
      this.unresolved = draft.unresolved;
      this.latest = draft.latest;
      this.failure = draft.failure;
      this.needsReconnect = true;
    }
  }

  private matchesScope(build: CanonicalEditorBuild): boolean {
    return build.tenantId === this.scope.tenantId && build.buildId === this.scope.buildId
      && sameEditorOwner(build.owner, this.scope.owner);
  }
  private hasWork(): boolean { return !!(this.unresolved || this.latest); }
  private record(): PendingDraft | undefined {
    return this.hasWork() ? copyPendingDraft(this.scope, {
      formatVersion: 1, scope: this.scope, baseVersion: this.baseVersion,
      unresolved: this.unresolved, latest: this.latest, failure: this.failure,
    }) : undefined;
  }

  /** Call before navigation. Failure is explicit; retain this instance/in-memory work.
   * This reports local preservation only and never implies server acknowledgement.
   */
  preserve(): boolean {
    try {
      const next = this.options.store.compareAndSet(this.scope, this.generation, this.record());
      if (next === null) {
        this.storageFailure = "CONCURRENT_WRITER";
        this.cancelScheduled();
        return false;
      }
      this.generation = next;
      this.storageFailure = undefined;
      return true;
    } catch {
      this.storageFailure = "UNAVAILABLE";
      this.cancelScheduled();
      return false;
    }
  }

  /** Returns false without replacing the last valid canonical work on invalid input. */
  edit(state: CanonicalEditableState): boolean {
    if (this.stopped) return false;
    let snapshot: PendingSnapshot;
    try {
      const time = Math.max(this.options.scheduler.now(), Date.parse(this.base.updatedAt),
        this.unresolved ? Date.parse(this.unresolved.input.createdAt) : 0);
      snapshot = pendingSnapshot(this.scope, state, new Date(time).toISOString());
      // CanonicalEditorBuild still owns lifecycle and editable-content semantics.
      reviseEditorBuild(this.base, { createdAt: snapshot.createdAt, createdBy: this.scope.actor, state: snapshot.state });
    } catch { return false; }
    const reference = this.unresolved?.input.state ?? this.base.currentRevision.state;
    this.latest = samePendingState(snapshot.state, reference) && !this.failure ? undefined : snapshot;
    if (this.latest) this.dirtySince ??= this.options.scheduler.now();
    else this.dirtySince = undefined;
    this.preserve();
    // Later edits never reset an unresolved request or its retry schedule/budget.
    if (!this.unresolved) {
      this.cancelScheduled();
      this.scheduleNext();
    }
    return true;
  }

  private cancelScheduled(): void {
    this.cancelTimer?.();
    this.cancelTimer = undefined;
    this.timerKind = undefined;
  }
  private scheduleNext(): void {
    if (this.stopped || this.active || this.cancelTimer || !this.online || this.needsReconnect
      || this.storageFailure || !this.hasWork() || this.failure?.kind === "CONFLICT"
      || this.failure?.kind === "PERMANENT") return;
    let delay: number;
    if (this.unresolved) {
      if (this.unresolved.attempts >= this.maxAttempts) return;
      this.timerKind = "RETRY";
      delay = this.retryDelays[Math.min(Math.max(this.unresolved.attempts - 1, 0), this.retryDelays.length - 1)];
    } else {
      this.timerKind = "DEBOUNCE";
      this.dirtySince ??= this.options.scheduler.now();
      delay = Math.min(this.debounceMs, Math.max(0, this.maxWaitMs - (this.options.scheduler.now() - this.dirtySince)));
    }
    this.cancelTimer = this.options.scheduler.schedule(delay, () => {
      this.cancelTimer = undefined;
      this.timerKind = undefined;
      void this.flush();
    });
  }
  private blocked(): boolean {
    return this.stopped || !this.online || !!this.storageFailure || this.failure?.kind === "CONFLICT"
      || this.failure?.kind === "PERMANENT" || (this.unresolved?.attempts ?? 0) >= this.maxAttempts;
  }
  private run(work: () => Promise<void>): Promise<void> {
    this.active = Promise.resolve().then(work).finally(() => {
      this.active = undefined;
      this.phase = undefined;
      this.scheduleNext();
    });
    return this.active;
  }

  /** Best-effort network flush; check view() for acknowledgement/preservation. */
  flush(): Promise<void> {
    if (this.active) return this.active;
    if (this.blocked() || this.needsReconnect || !this.hasWork()) return Promise.resolve();
    this.cancelScheduled();
    return this.run(() => this.send());
  }

  private applyFailure(result: Exclude<EditorGatewaySaveResult | EditorGatewayReadResult, { ok: true }>): void {
    if ("buildId" in result && result.buildId !== this.scope.buildId) {
      this.failure = Object.freeze({ kind: "PERMANENT", code: "INVALID_ACKNOWLEDGEMENT" });
      this.preserve();
      return;
    }
    const code = result.code;
    this.failure = Object.freeze({ code,
      kind: code === "STALE_VERSION" || code === "IDEMPOTENCY_CONFLICT" ? "CONFLICT"
        : ["NOT_SUBMITTED", "RESPONSE_UNCERTAIN", "TRANSIENT_FAILURE"].includes(code) ? "RETRYABLE" : "PERMANENT",
      ...("actualVersion" in result && result.actualVersion !== undefined ? { actualVersion: result.actualVersion } : {}),
    });
    this.preserve();
  }

  private async send(): Promise<void> {
    if (this.blocked() || !this.hasWork()) return;
    if (!this.unresolved && this.latest) {
      try {
        this.unresolved = copyPendingDraft(this.scope, {
          formatVersion: 1, scope: this.scope, baseVersion: this.baseVersion,
          unresolved: { expectedVersion: this.baseVersion, stateFingerprint: this.latest.stateFingerprint, attempts: 0,
            input: { operationId: this.options.newOperationId(), createdAt: this.latest.createdAt,
              createdBy: this.scope.actor, state: this.latest.state, nextState: "EDITING" } },
        }).unresolved;
        this.latest = undefined;
        this.dirtySince = undefined;
      } catch {
        this.applyFailure({ ok: false, code: "INVALID_STATE", buildId: this.scope.buildId });
        return;
      }
    }
    if (!this.unresolved) return;
    this.unresolved = Object.freeze({ ...this.unresolved, attempts: this.unresolved.attempts + 1 });
    const operation = this.unresolved;
    this.failure = undefined;
    // Preserve the EXACT request before handing it to a transport that may commit.
    if (!this.preserve()) return;
    this.phase = "SAVING";
    let result: EditorGatewaySaveResult;
    try { result = await this.options.gateway.save(this.scope, operation.expectedVersion, operation.input); }
    catch { result = { ok: false, code: "RESPONSE_UNCERTAIN" }; }
    if (this.stopped) return; // A later instance owns recovery; retain the persisted request.
    if (!result.ok) { this.applyFailure(result); return; }
    let acknowledged: CanonicalEditorBuild;
    try {
      acknowledged = restoreEditorBuild(result.value);
      if (!this.matchesScope(acknowledged) || acknowledged.version !== operation.expectedVersion + 1
        || acknowledged.state !== "EDITING"
        || acknowledged.currentRevision.stateFingerprint !== operation.stateFingerprint
        || !samePendingState(acknowledged.currentRevision.state, operation.input.state)
        || !sameEditorOwner(acknowledged.currentRevision.createdBy, operation.input.createdBy)
        || Date.parse(acknowledged.currentRevision.createdAt) !== Date.parse(operation.input.createdAt)) {
        throw new Error("INVALID_ACKNOWLEDGEMENT");
      }
    } catch {
      this.failure = Object.freeze({ kind: "PERMANENT", code: "INVALID_ACKNOWLEDGEMENT" });
      this.preserve();
      return;
    }
    this.base = acknowledged;
    this.baseVersion = acknowledged.version;
    this.unresolved = undefined;
    this.failure = undefined;
    if (this.latest && samePendingState(this.latest.state, acknowledged.currentRevision.state)) this.latest = undefined;
    if (!this.latest) this.dirtySince = undefined;
    this.preserve();
  }

  offline(): void {
    this.online = false;
    this.needsReconnect = this.hasWork();
    this.cancelScheduled();
    this.preserve();
  }

  /** Explicit reconnect invokes a gateway that obtains current authorization.
   * Uncertain operations replay FIRST. Pending-only work checks the current version.
   * Conflicts/validation failures and exhausted budgets cannot be bypassed here.
   */
  reconnect(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.online = true;
    if (this.active) return this.active.then(() => this.reconnect());
    if (this.failure?.code === "FORBIDDEN") this.failure = undefined;
    if (this.blocked() || !this.hasWork()) return Promise.resolve();
    this.cancelScheduled();
    return this.run(async () => {
      if (!this.preserve()) return;
      if (this.unresolved) {
        this.needsReconnect = false;
        await this.send();
        return;
      }
      this.phase = "RECONCILING";
      let current: EditorGatewayReadResult;
      try { current = await this.options.gateway.current(this.scope); }
      catch { current = { ok: false, code: "TRANSIENT_FAILURE" }; }
      if (this.stopped) return;
      if (!current.ok) {
        this.needsReconnect = true; // No unbounded automatic read/reconnect loop.
        this.applyFailure(current);
        return;
      }
      let build: CanonicalEditorBuild;
      try {
        build = restoreEditorBuild(current.value);
        if (!this.matchesScope(build)) throw new Error("EDITOR_SCOPE_MISMATCH");
      } catch {
        this.failure = Object.freeze({ kind: "PERMANENT", code: "INVALID_ACKNOWLEDGEMENT" });
        this.preserve();
        return;
      }
      if (build.version !== this.baseVersion) {
        this.applyFailure({ ok: false, code: "STALE_VERSION", buildId: this.scope.buildId,
          expectedVersion: this.baseVersion, actualVersion: build.version });
        return;
      }
      this.base = build;
      this.needsReconnect = false;
      this.failure = undefined;
      await this.send();
    });
  }

  /** Cancels scheduling and fences late responses. No network durability promise. */
  shutdown(): Readonly<{ locallyPreserved: boolean; serverAcknowledged: boolean }> {
    this.cancelScheduled();
    const locallyPreserved = this.preserve();
    this.stopped = true;
    return Object.freeze({ locallyPreserved, serverAcknowledged: this.view().serverAcknowledged });
  }

  view(): AutosaveView {
    const hasLocalWork = this.hasWork();
    const preservation = this.storageFailure ? "MEMORY_ONLY" : "STORED";
    let status: AutosaveStatus;
    if (this.storageFailure) status = "PERMANENT_FAILURE";
    else if (this.failure?.kind === "CONFLICT") status = "CONFLICT";
    else if (this.failure?.kind === "PERMANENT") status = "PERMANENT_FAILURE";
    else if (this.phase) status = this.phase;
    else if (this.unresolved && this.unresolved.attempts >= this.maxAttempts) status = "RETRY_EXHAUSTED";
    else if (hasLocalWork && (!this.online || this.needsReconnect || this.stopped)) status = "DEGRADED";
    else if (this.failure?.kind === "RETRYABLE") status = "RETRYABLE_FAILURE";
    else if (this.timerKind === "DEBOUNCE") status = "DEBOUNCING";
    else status = hasLocalWork ? "DIRTY" : "CLEAN";
    const local = this.latest ?? (this.unresolved ? Object.freeze({ state: this.unresolved.input.state,
      stateFingerprint: this.unresolved.stateFingerprint, createdAt: this.unresolved.input.createdAt }) : undefined);
    const conflict = this.failure?.kind === "CONFLICT" && local ? Object.freeze({
      scope: this.scope, category: this.failure!.code as "STALE_VERSION" | "IDEMPOTENCY_CONFLICT", local,
      operationId: this.unresolved?.input.operationId, expectedVersion: this.unresolved?.expectedVersion ?? this.baseVersion,
      actualVersion: this.failure?.actualVersion, preservation,
      safeActions: ["RETAIN_LOCAL_WORK", "LOAD_CURRENT_SERVER_BUILD", "BEGIN_EXPLICIT_RESOLUTION"] as const,
    }) : undefined;
    return Object.freeze({ status, serverAcknowledged: status === "CLEAN" && !hasLocalWork,
      acknowledgedVersion: this.baseVersion, hasLocalWork, stopped: this.stopped,
      unresolved: this.unresolved, pending: this.latest, failure: this.failure,
      storageFailure: this.storageFailure, preservation, conflict });
  }
}
