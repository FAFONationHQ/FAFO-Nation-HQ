import assert from "node:assert/strict";
import { test } from "vitest";
import { createEditorBuild, editorStateFingerprint, reviseEditorBuild } from "../../lib/domain/editor.ts";
import { EditorAutosaveCoordinator } from "../../lib/editor/autosave-coordinator.ts";
import { InMemoryPendingDraftStore, pendingSnapshot, samePendingState } from "../../lib/editor/pending-draft-store.ts";
import { RepositoryEditorSaveGateway } from "../../lib/editor/save-gateway.ts";

const start = Date.parse("2026-09-07T10:00:00.000Z");
const actor = { kind: "GUEST", guestId: "guest-a" };
const scope = { tenantId: "tenant-a", buildId: "build-a", owner: actor, actor };
const state = (suffix = "initial") => ({
  product: { catalogProductId: "product-" + suffix, productionConfigurationId: "configuration-a",
    productionMethodId: "dtg", productionSurfaceId: "front" },
  elements: [{ kind: "ARTWORK", elementId: "element-a", layerId: "layer-a", order: 0,
    surfaceId: "front", active: true, visible: true,
    position: { x: 0.2, y: 0.3, unit: "NORMALIZED" },
    dimensions: { width: 0.4, height: 0.5, unit: "NORMALIZED" },
    transform: { scaleX: 1, scaleY: 1, rotationDegrees: 0, orientation: "NORMAL", permitted: ["POSITION", "SCALE"] },
    source: { designId: "design-a", productionMasterId: "master-a", productionMasterVersion: "v1" } }],
});
const initial = () => createEditorBuild({ ...scope, createdAt: new Date(start).toISOString(), state: state() });
const drain = async () => { for (let n = 0; n < 30; n++) await Promise.resolve(); };
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
class Scheduler {
  time = start;
  timers = new Map();
  sequence = 0;
  now = () => this.time;
  schedule = (delay, callback) => {
    const id = ++this.sequence;
    this.timers.set(id, { at: this.time + delay, callback });
    return () => this.timers.delete(id);
  };
  async advance(ms) {
    const end = this.time + ms;
    let iterations = 0;
    while (true) {
      const next = [...this.timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      assert.ok(++iterations < 100, "scheduling must remain bounded");
      this.time = next[1].at;
      this.timers.delete(next[0]);
      next[1].callback();
      await drain();
    }
    this.time = end;
    await drain();
  }
}
function harness(overrides = {}) {
  const server = { build: initial(), calls: [], reads: 0, operations: new Map(), behavior: undefined, readBehavior: undefined };
  const commit = ({ expectedVersion, input }) => {
    const previous = server.operations.get(input.operationId);
    if (previous) return samePendingState(previous.request, { expectedVersion, input })
      ? { ok: true, value: previous.value, replayed: true }
      : { ok: false, code: "IDEMPOTENCY_CONFLICT", buildId: scope.buildId, expectedVersion };
    if (server.build.version !== expectedVersion) return { ok: false, code: "STALE_VERSION", buildId: scope.buildId,
      expectedVersion, actualVersion: server.build.version };
    server.build = reviseEditorBuild(server.build, input);
    server.operations.set(input.operationId, { request: { expectedVersion, input }, value: server.build });
    return { ok: true, value: server.build, replayed: false };
  };
  const gateway = {
    async save(resource, expectedVersion, input) {
      const request = { scope: resource, expectedVersion, input };
      server.calls.push(request);
      return server.behavior ? server.behavior(request, commit) : commit(request);
    },
    async current() {
      server.reads++;
      return server.readBehavior ? server.readBehavior() : { ok: true, value: server.build };
    },
  };
  const scheduler = new Scheduler();
  const store = new InMemoryPendingDraftStore();
  let operationIds = 0;
  const options = { scope, acknowledgedBuild: server.build, gateway, scheduler, store,
    newOperationId: () => "operation-" + ++operationIds, debounceMs: 100, maxWaitMs: 250,
    maxAttempts: 3, retryDelaysMs: [20, 40], ...overrides };
  return { server, scheduler, store: options.store, options, commit,
    coordinator: new EditorAutosaveCoordinator(options), operationIds: () => operationIds };
}
const assertPending = (coordinator, suffix) => {
  const view = coordinator.view();
  assert.equal(view.serverAcknowledged, false);
  assert.equal(view.hasLocalWork, true);
  const snapshot = view.pending ?? { state: view.unresolved.input.state };
  assert.deepEqual(snapshot.state, state(suffix));
};

test("debounce acknowledges only confirmed success; unchanged state never saves", async () => {
  const h = harness();
  assert.equal(h.coordinator.view().status, "CLEAN");
  h.coordinator.edit(state());
  await h.scheduler.advance(1000);
  assert.equal(h.server.calls.length, 0);
  h.coordinator.edit(state("A"));
  assert.equal(h.coordinator.view().status, "DEBOUNCING");
  assertPending(h.coordinator, "A");
  assert.equal(h.store.read(scope).draft.latest.stateFingerprint, editorStateFingerprint(state("A")));
  await h.scheduler.advance(99);
  assert.equal(h.server.calls.length, 0);
  await h.scheduler.advance(1);
  assert.equal(h.server.calls.length, 1);
  assert.equal(h.coordinator.view().status, "CLEAN");
  assert.equal(h.coordinator.view().serverAcknowledged, true);
  assert.equal(h.coordinator.view().acknowledgedVersion, 2);
  assert.equal(h.store.read(scope).draft, undefined);
  h.coordinator.edit(state("A"));
  await h.scheduler.advance(1000);
  assert.equal(h.server.calls.length, 1);
});

test("rapid edits collapse to one latest snapshot and max wait prevents debounce starvation", async () => {
  const h = harness();
  for (const suffix of ["A", "B", "C", "D"]) {
    h.coordinator.edit(state(suffix));
    await h.scheduler.advance(60);
  }
  assert.equal(h.server.calls.length, 0);
  assert.deepEqual(h.store.read(scope).draft.latest.state, state("D"));
  await h.scheduler.advance(10);
  assert.equal(h.server.calls.length, 1);
  assert.deepEqual(h.server.calls[0].input.state, state("D"));
});

test("one in-flight immutable A plus latest B; acknowledgement advances B to a new operation/version", async () => {
  const h = harness();
  const response = deferred();
  h.server.behavior = () => response.promise;
  h.coordinator.edit(state("A"));
  await h.scheduler.advance(100);
  assert.equal(h.coordinator.view().status, "SAVING");
  assert.equal(h.coordinator.view().serverAcknowledged, false);
  const requestA = h.server.calls[0];
  for (let n = 0; n < 100; n++) h.coordinator.edit(state("edit-" + n));
  h.coordinator.edit(state("B"));
  void h.coordinator.flush();
  await h.scheduler.advance(1000);
  assert.equal(h.server.calls.length, 1);
  const record = h.store.read(scope).draft;
  assert.deepEqual(record.unresolved.input.state, state("A"));
  assert.deepEqual(record.latest.state, state("B"));
  assert.equal(record.unresolved.input.operationId, requestA.input.operationId);
  assert.throws(() => { requestA.input.state.elements[0].position.x = 0.9; }, TypeError);
  response.resolve(h.commit(requestA));
  h.server.behavior = undefined;
  await drain();
  assert.equal(h.coordinator.view().acknowledgedVersion, 2);
  assertPending(h.coordinator, "B");
  assert.equal(h.store.read(scope).draft.unresolved, undefined);
  assert.deepEqual(h.store.read(scope).draft.latest.state, state("B"));
  await h.scheduler.advance(0);
  assert.equal(h.server.calls.length, 2);
  assert.equal(h.server.calls[1].expectedVersion, 2);
  assert.notEqual(h.server.calls[1].input.operationId, requestA.input.operationId);
  assert.equal(h.coordinator.view().acknowledgedVersion, 3);
});

test("reverting during an uncertain save retains a pending reversal, not a false clean state", async () => {
  const h = harness();
  const response = deferred();
  h.server.behavior = () => response.promise;
  h.coordinator.edit(state("A"));
  await h.scheduler.advance(100);
  h.coordinator.edit(state());
  assertPending(h.coordinator, "initial");
  response.resolve(h.commit(h.server.calls[0]));
  h.server.behavior = undefined;
  await drain();
  await h.scheduler.advance(100);
  assert.equal(h.server.calls.length, 2);
  assert.deepEqual(h.server.build.currentRevision.state, state());
});

for (const code of ["NOT_SUBMITTED", "RESPONSE_UNCERTAIN", "TRANSIENT_FAILURE"]) {
  test(code + " preserves exact request and retries with the same operation ID", async () => {
    const h = harness();
    h.server.behavior = () => ({ ok: false, code });
    h.coordinator.edit(state("A"));
    await h.scheduler.advance(100);
    assert.equal(h.coordinator.view().failure.code, code);
    assert.equal(h.coordinator.view().status, "RETRYABLE_FAILURE");
    const first = h.server.calls[0];
    h.coordinator.edit(state("B"));
    h.server.behavior = undefined;
    await h.scheduler.advance(20);
    assert.deepEqual(h.server.calls[1], first);
    assert.equal(h.coordinator.view().acknowledgedVersion, 2);
    assertPending(h.coordinator, "B");
    await h.scheduler.advance(100);
    assert.equal(h.server.calls[2].expectedVersion, 2);
    assert.notEqual(h.server.calls[2].input.operationId, first.input.operationId);
  });
}

test("thrown transport error is uncertain; bounded attempts survive recreation and cannot loop", async () => {
  const h = harness();
  h.server.behavior = () => { throw new Error("unclassified transport error"); };
  h.coordinator.edit(state("A"));
  await h.scheduler.advance(1000);
  assert.equal(h.server.calls.length, 3);
  assert.equal(h.operationIds(), 1);
  assert.equal(h.scheduler.timers.size, 0);
  assert.equal(h.coordinator.view().status, "RETRY_EXHAUSTED");
  assertPending(h.coordinator, "A");
  h.coordinator.shutdown();
  const restarted = new EditorAutosaveCoordinator(h.options);
  assert.equal(restarted.view().status, "RETRY_EXHAUSTED");
  await restarted.reconnect();
  await h.scheduler.advance(10000);
  assert.equal(h.server.calls.length, 3);
  assert.equal(h.store.read(scope).draft.unresolved.attempts, 3);
});

for (const code of ["FORBIDDEN", "INVALID_STATE", "NOT_FOUND"]) {
  test(code + " preserves work and halts automatic attempts", async () => {
    const h = harness();
    h.server.behavior = () => ({ ok: false, code, buildId: scope.buildId });
    h.coordinator.edit(state("A"));
    await h.scheduler.advance(1000);
    assert.equal(h.server.calls.length, 1);
    assert.equal(h.coordinator.view().status, "PERMANENT_FAILURE");
    assertPending(h.coordinator, "A");
    await h.coordinator.flush();
    assert.equal(h.server.calls.length, 1);
    h.server.behavior = undefined;
    await h.coordinator.reconnect();
    assert.equal(h.server.calls.length, code === "FORBIDDEN" ? 2 : 1);
  });
}

test("restart reconnect replays committed A before B, without advancing twice", async () => {
  const h = harness();
  h.server.behavior = (request, commit) => {
    commit(request);
    return { ok: false, code: "RESPONSE_UNCERTAIN" };
  };
  h.coordinator.edit(state("A"));
  await h.scheduler.advance(100);
  h.coordinator.edit(state("B"));
  const originalRequest = h.server.calls[0];
  assert.equal(h.server.build.version, 2);
  assert.equal(h.coordinator.view().acknowledgedVersion, 1);
  assert.deepEqual(h.coordinator.shutdown(), { locallyPreserved: true, serverAcknowledged: false });
  h.server.behavior = undefined;
  const restarted = new EditorAutosaveCoordinator({ ...h.options, acknowledgedBuild: h.server.build });
  await h.scheduler.advance(1000);
  assert.equal(h.server.calls.length, 1, "rehydration never auto-submits");
  assertPending(restarted, "B");
  await restarted.reconnect();
  assert.deepEqual(h.server.calls[1], originalRequest);
  assert.equal(h.server.reads, 0, "retry unresolved operation before reconciliation reads");
  assert.equal(restarted.view().acknowledgedVersion, 2);
  assertPending(restarted, "B");
  assert.equal(h.store.read(scope).draft.latest.stateFingerprint, editorStateFingerprint(state("B")));
  await h.scheduler.advance(100);
  assert.equal(restarted.view().acknowledgedVersion, 3);
  assert.equal(h.server.operations.size, 2);
});

test("offline pending-only reconnect checks server advancement without rebasing or submitting", async () => {
  const h = harness();
  h.coordinator.edit(state("local"));
  h.coordinator.offline();
  await h.scheduler.advance(1000);
  assert.equal(h.server.calls.length, 0);
  h.server.build = reviseEditorBuild(h.server.build, { createdBy: actor,
    createdAt: new Date(start + 500).toISOString(), state: state("external") });
  await h.coordinator.reconnect();
  const conflict = h.coordinator.view().conflict;
  assert.equal(h.coordinator.view().status, "CONFLICT");
  assert.equal(conflict.expectedVersion, 1);
  assert.equal(conflict.actualVersion, 2);
  assert.deepEqual(conflict.local.state, state("local"));
  assert.equal(conflict.local.stateFingerprint, editorStateFingerprint(state("local")));
  assert.deepEqual(conflict.scope, scope);
  assert.equal(conflict.preservation, "STORED");
  assert.equal(h.server.calls.length, 0);
  assert.deepEqual(h.server.build.currentRevision.state, state("external"));
  await h.coordinator.reconnect();
  await h.coordinator.flush();
  await h.scheduler.advance(10000);
  assert.equal(h.server.calls.length, 0);
});

for (const code of ["STALE_VERSION", "IDEMPOTENCY_CONFLICT"]) {
  test(code + " retains unresolved identity and latest exact local work across restart", async () => {
    const h = harness();
    const response = deferred();
    h.server.behavior = () => response.promise;
    h.coordinator.edit(state("A"));
    await h.scheduler.advance(100);
    h.coordinator.edit(state("B"));
    response.resolve({ ok: false, code, buildId: scope.buildId, actualVersion: 7 });
    await drain();
    const before = h.coordinator.view();
    assert.equal(before.status, "CONFLICT");
    assert.equal(before.serverAcknowledged, false);
    assert.deepEqual(before.unresolved.input.state, state("A"));
    assert.deepEqual(before.conflict.local.state, state("B"));
    assert.equal(before.conflict.expectedVersion, 1);
    assert.equal(before.conflict.actualVersion, 7);
    assert.equal(before.conflict.operationId, h.server.calls[0].input.operationId);
    h.coordinator.shutdown();
    const restarted = new EditorAutosaveCoordinator(h.options);
    assert.deepEqual(restarted.view().conflict, before.conflict);
    await restarted.reconnect();
    await restarted.flush();
    await h.scheduler.advance(1000);
    assert.equal(h.server.calls.length, 1);
    assert.equal(h.operationIds(), 1);
  });
}

test("lost A response plus independent server advancement preserves B as stale, without overwrite", async () => {
  const h = harness();
  h.server.behavior = (request, commit) => { commit(request); return { ok: false, code: "RESPONSE_UNCERTAIN" }; };
  h.coordinator.edit(state("A"));
  await h.scheduler.advance(100);
  h.coordinator.edit(state("B"));
  h.coordinator.offline();
  h.server.build = reviseEditorBuild(h.server.build, { createdBy: actor,
    createdAt: new Date(start + 200).toISOString(), state: state("external") });
  h.server.behavior = undefined;
  await h.coordinator.reconnect();
  assert.equal(h.coordinator.view().acknowledgedVersion, 2);
  assertPending(h.coordinator, "B");
  await h.scheduler.advance(100);
  const conflict = h.coordinator.view().conflict;
  assert.equal(conflict.expectedVersion, 2);
  assert.equal(conflict.actualVersion, 3);
  assert.deepEqual(conflict.local.state, state("B"));
  assert.deepEqual(h.server.build.currentRevision.state, state("external"));
});

test("transient pending-only reconnect stays degraded and never schedules a read loop", async () => {
  const h = harness();
  h.coordinator.edit(state("A"));
  h.coordinator.offline();
  h.server.readBehavior = () => ({ ok: false, code: "TRANSIENT_FAILURE" });
  await h.coordinator.reconnect();
  assert.equal(h.coordinator.view().status, "DEGRADED");
  assertPending(h.coordinator, "A");
  await h.scheduler.advance(10000);
  assert.equal(h.server.reads, 1);
  assert.equal(h.server.calls.length, 0);
  h.server.readBehavior = undefined;
  await h.coordinator.reconnect();
  assert.equal(h.coordinator.view().serverAcknowledged, true);
});

test("shutdown fences late acknowledgement; new coordinator recovers the same request", async () => {
  const h = harness();
  const response = deferred();
  h.server.behavior = () => response.promise;
  h.coordinator.edit(state("A"));
  await h.scheduler.advance(100);
  h.coordinator.shutdown();
  const restarted = new EditorAutosaveCoordinator(h.options);
  response.resolve(h.commit(h.server.calls[0]));
  await drain();
  assert.equal(h.store.read(scope).draft.unresolved.input.operationId, "operation-1");
  assert.equal(h.coordinator.view().serverAcknowledged, false);
  h.server.behavior = undefined;
  await restarted.reconnect();
  assert.equal(restarted.view().serverAcknowledged, true);
  assert.equal(h.server.build.version, 2);
});

test("concurrent local writer cannot erase another instance's pending work", () => {
  const h = harness();
  const stale = new EditorAutosaveCoordinator(h.options);
  h.coordinator.edit(state("A"));
  stale.edit(state("B"));
  assert.equal(stale.view().storageFailure, "CONCURRENT_WRITER");
  assert.equal(stale.view().preservation, "MEMORY_ONLY");
  assertPending(stale, "B");
  assert.deepEqual(h.store.read(scope).draft.latest.state, state("A"));
  assert.equal(stale.shutdown().locallyPreserved, false);
});

test("storage failure preserves in-memory work, blocks submission, and is not saved", async () => {
  const underlying = new InMemoryPendingDraftStore();
  let fail = true;
  const store = { read: (resource) => underlying.read(resource), compareAndSet(...args) {
    if (fail) throw new Error("quota exhausted");
    return underlying.compareAndSet(...args);
  } };
  const h = harness({ store });
  h.coordinator.edit(state("A"));
  assertPending(h.coordinator, "A");
  assert.equal(h.coordinator.view().preservation, "MEMORY_ONLY");
  await h.coordinator.flush();
  assert.equal(h.server.calls.length, 0);
  fail = false;
  assert.equal(h.coordinator.preserve(), true);
  await h.coordinator.flush();
  assert.equal(h.coordinator.view().serverAcknowledged, true);
});

test("pending store is bounded, rejects prohibited fields, and isolates full resource scope", () => {
  const store = new InMemoryPendingDraftStore(1);
  const draft = { formatVersion: 1, scope, baseVersion: 1,
    latest: pendingSnapshot(scope, state("A"), new Date(start).toISOString()) };
  assert.equal(store.compareAndSet(scope, 0, draft), 1);
  for (const other of [{ ...scope, tenantId: "tenant-b" }, { ...scope, buildId: "build-b" },
    { ...scope, owner: { kind: "GUEST", guestId: "guest-b" } },
    { ...scope, actor: { kind: "GUEST", guestId: "guest-b" } }]) {
    assert.equal(store.read(other).draft, undefined);
    assert.throws(() => store.compareAndSet(other, 0, { ...draft, scope: other }), /PENDING_STORAGE_FULL/);
  }
  assert.throws(() => store.compareAndSet(scope, 1, { ...draft, authorizationToken: "secret" }), /INVALID_PENDING_RECORD/);
  assert.throws(() => store.compareAndSet(scope, 1, { ...draft, latest: { ...draft.latest,
    state: { ...state("A"), checkoutId: "checkout" } } }), /INVALID_PENDING_RECORD/);
  assert.throws(() => store.compareAndSet(scope, 1, { ...draft, latest: { ...draft.latest,
    state: { ...state("A"), product: { ...state("A").product, providerSecret: "secret" } } } }), /INVALID_PENDING_RECORD/);
  assert.throws(() => store.compareAndSet(scope, 1, { ...draft, scope: { ...scope, credentials: "secret" } }), /INVALID_PENDING_RECORD/);
  assert.equal(store.read(scope).generation, 1);
  assert.doesNotMatch(JSON.stringify(store.read(scope)), /secret|credentials|authorization|checkout|commerce/i);
  const tiny = new InMemoryPendingDraftStore(1, 10);
  assert.throws(() => tiny.compareAndSet(scope, 0, draft), /PENDING_STORAGE_FULL/);
  assert.equal(tiny.read(scope).draft, undefined);
});

test("rehydration rejects cross-scope or corrupted records without overwriting them", () => {
  const h = harness();
  h.coordinator.edit(state("A"));
  const slot = h.store.read(scope);
  let writes = 0;
  for (const draft of [{ ...slot.draft, scope: { ...scope, tenantId: "other" } },
    { ...slot.draft, latest: { ...slot.draft.latest, stateFingerprint: "corrupt" } }]) {
    assert.throws(() => new EditorAutosaveCoordinator({ ...h.options,
      store: { read: () => ({ ...slot, draft }), compareAndSet: () => { writes++; } } }), /INVALID_PENDING_RECORD/);
  }
  assert.equal(writes, 0);
});

test("malformed success cannot clear local work or claim acknowledgement", async () => {
  const h = harness();
  h.server.behavior = () => ({ ok: true, replayed: false, value: initial() });
  h.coordinator.edit(state("A"));
  await h.scheduler.advance(1000);
  assertPending(h.coordinator, "A");
  assert.equal(h.coordinator.view().failure.code, "INVALID_ACKNOWLEDGEMENT");
  assert.equal(h.coordinator.view().acknowledgedVersion, 1);
  assert.equal(h.server.calls.length, 1);
});

test("gateway obtains live access for each retry and rejects tenant/actor/owner mismatch", async () => {
  const base = initial();
  let access = { tenantId: scope.tenantId, actor };
  let resolutions = 0;
  let saves = 0;
  let resource = base;
  const input = { operationId: "stable-op", createdAt: new Date(start).toISOString(), createdBy: actor, state: state("A") };
  const result = reviseEditorBuild(base, input);
  const gateway = new RepositoryEditorSaveGateway({
    async get() { return { ok: true, value: resource }; },
    async saveRevision(received, buildId, version, request) {
      saves++;
      assert.equal(received, access);
      assert.equal(buildId, scope.buildId);
      assert.equal(version, 1);
      assert.equal(request, input);
      return { ok: true, value: result, replayed: saves > 1 };
    },
  }, async () => { resolutions++; return access; });
  assert.equal((await gateway.save(scope, 1, input)).ok, true);
  for (const revoked of [null, { tenantId: "other", actor },
    { tenantId: scope.tenantId, actor: { kind: "GUEST", guestId: "other" } }]) {
    access = revoked;
    assert.equal((await gateway.save(scope, 1, input)).code, "FORBIDDEN");
  }
  access = { tenantId: scope.tenantId, actor };
  resource = { ...base, owner: { kind: "GUEST", guestId: "other" } };
  assert.equal((await gateway.save(scope, 1, input)).code, "FORBIDDEN");
  resource = base;
  assert.equal((await gateway.save(scope, 1, input)).replayed, true);
  assert.equal(saves, 2);
  assert.equal(resolutions, 6);
});

test("serialized pending-store recreation keeps optional fields, fingerprint, and operation request stable", async () => {
  const underlying = new InMemoryPendingDraftStore();
  const wire = (value) => JSON.parse(JSON.stringify(value));
  const store = { read: (resource) => wire(underlying.read(resource)), compareAndSet(resource, generation, draft) {
    return underlying.compareAndSet(resource, generation, draft ? wire(draft) : undefined);
  } };
  const h = harness({ store });
  h.server.behavior = (request, commit) => { commit(request); return { ok: false, code: "RESPONSE_UNCERTAIN" }; };
  const content = state("A");
  content.product.variantId = undefined;
  content.elements[0].source.derivativeId = undefined;
  assert.equal(h.coordinator.edit(content), true);
  await h.scheduler.advance(100);
  const request = wire(h.server.calls[0]);
  assert.equal(h.coordinator.view().preservation, "STORED");
  h.coordinator.shutdown();
  h.server.behavior = undefined;
  const restarted = new EditorAutosaveCoordinator(h.options);
  await restarted.reconnect();
  assert.deepEqual(wire(h.server.calls[1]), request);
  assert.equal(restarted.view().serverAcknowledged, true);
  assert.equal(h.server.operations.size, 1);
});

test("recreated operator work requires current permission, then replays with original operation identity", async () => {
  const operator = { kind: "OPERATOR", operatorId: "operator-a" };
  const operatorScope = { ...scope, actor: operator };
  let permissions = ["custom-shop.operate"];
  let loseResponse = true;
  let h;
  const repository = {
    async get(access) {
      return access.authorization.permissions.includes("custom-shop.operate")
        ? { ok: true, value: h.server.build }
        : { ok: false, code: "FORBIDDEN", buildId: scope.buildId };
    },
    async saveRevision(access, buildId, expectedVersion, input) {
      assert.ok(access.authorization.permissions.includes("custom-shop.operate"));
      const request = { scope: operatorScope, expectedVersion, input };
      h.server.calls.push(request);
      return h.commit(request);
    },
  };
  const adapter = new RepositoryEditorSaveGateway(repository, async () => ({
    tenantId: scope.tenantId, actor: operator,
    authorization: { subjectId: operator.operatorId, permissions },
  }));
  h = harness({ scope: operatorScope, gateway: {
    current: (resource) => adapter.current(resource),
    async save(...args) {
      const result = await adapter.save(...args);
      return result.ok && loseResponse ? { ok: false, code: "RESPONSE_UNCERTAIN" } : result;
    },
  } });
  h.coordinator.edit(state("A"));
  await h.scheduler.advance(100);
  assert.equal(h.server.build.version, 2);
  h.coordinator.shutdown();
  permissions = [];
  loseResponse = false;
  const restarted = new EditorAutosaveCoordinator({ ...h.options, acknowledgedBuild: h.server.build });
  await restarted.reconnect();
  assert.equal(restarted.view().failure.code, "FORBIDDEN");
  assertPending(restarted, "A");
  assert.equal(h.server.calls.length, 1);
  assert.doesNotMatch(JSON.stringify(h.store.read(operatorScope)), /authorization|permissions|token/i);
  permissions = ["custom-shop.operate"];
  await restarted.reconnect();
  assert.equal(restarted.view().serverAcknowledged, true);
  assert.equal(restarted.view().acknowledgedVersion, 2);
  assert.deepEqual(h.server.calls[0], h.server.calls[1]);
});

test("conflict keeps preservation details when local storage fails", async () => {
  const underlying = new InMemoryPendingDraftStore();
  let fail = false;
  const h = harness({ store: { read: (resource) => underlying.read(resource), compareAndSet(...args) {
    if (fail) throw new Error("storage unavailable");
    return underlying.compareAndSet(...args);
  } } });
  h.server.behavior = () => {
    fail = true;
    return { ok: false, code: "STALE_VERSION", buildId: scope.buildId, actualVersion: 9 };
  };
  h.coordinator.edit(state("A"));
  await h.scheduler.advance(100);
  assert.equal(h.coordinator.view().conflict.preservation, "MEMORY_ONLY");
  assert.equal(h.coordinator.view().conflict.actualVersion, 9);
  assertPending(h.coordinator, "A");
});

test("foreign-resource failure details are never exposed as this resource's conflict", async () => {
  const h = harness();
  h.server.behavior = () => ({ ok: false, code: "STALE_VERSION", buildId: "foreign-build", actualVersion: 900 });
  h.coordinator.edit(state("A"));
  await h.scheduler.advance(100);
  assert.equal(h.coordinator.view().failure.code, "INVALID_ACKNOWLEDGEMENT");
  assert.equal(h.coordinator.view().conflict, undefined);
  assert.doesNotMatch(JSON.stringify(h.coordinator.view()), /foreign-build|900/);
  assertPending(h.coordinator, "A");
});

test("reconnect during an active save waits, then resolves uncertainty before newer work", async () => {
  const h = harness();
  const response = deferred();
  h.server.behavior = () => response.promise;
  h.coordinator.edit(state("A"));
  await h.scheduler.advance(100);
  h.coordinator.edit(state("B"));
  h.coordinator.offline();
  const reconnecting = h.coordinator.reconnect();
  assert.equal(h.server.calls.length, 1);
  h.commit(h.server.calls[0]);
  h.server.behavior = undefined;
  response.resolve({ ok: false, code: "RESPONSE_UNCERTAIN" });
  await reconnecting;
  assert.equal(h.server.calls.length, 2);
  assert.equal(h.coordinator.view().acknowledgedVersion, 2);
  assertPending(h.coordinator, "B");
  await h.scheduler.advance(100);
  assert.equal(h.server.calls.length, 3);
  assert.equal(h.coordinator.view().serverAcknowledged, true);
});
