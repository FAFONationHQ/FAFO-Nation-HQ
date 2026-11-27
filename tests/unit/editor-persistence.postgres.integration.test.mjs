import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import { createEditorBuild } from "../../lib/domain/editor.ts";
import { PrismaEditorRepository } from "../../lib/editor/prisma-repository.ts";

const prisma = new PrismaClient();
const repository = new PrismaEditorRepository(prisma);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE
  ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = `editor-1b1-${process.pid}-${Date.now()}`;
const id = (name) => `${prefix}-${name}`;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const guestA = { kind: "GUEST", guestId: id("guest-a") };
const guestB = { kind: "GUEST", guestId: id("guest-b") };
const operator = { kind: "OPERATOR", operatorId: id("operator") };
const accessA = { tenantId: tenantA, actor: guestA };
const state = (suffix = "one") => ({
  product: {
    catalogProductId: id(`product-${suffix}`),
    variantId: id(`variant-${suffix}`),
    nationalEditionId: id("edition-ca"),
    productionConfigurationId: id(`configuration-${suffix}`),
    productionMethodId: id("method-dtg"),
    productionSurfaceId: id("surface-front"),
  },
  elements: [{
    kind: "ARTWORK",
    elementId: id(`element-${suffix}`),
    layerId: id(`layer-${suffix}`),
    order: 0,
    surfaceId: id("surface-front"),
    active: true,
    visible: true,
    position: { x: 0.2, y: 0.3, unit: "NORMALIZED" },
    dimensions: { width: 0.4, height: 0.5, unit: "NORMALIZED" },
    transform: {
      scaleX: 1,
      scaleY: 1,
      rotationDegrees: 0,
      orientation: "NORMAL",
      permitted: ["POSITION", "SCALE"],
    },
    source: {
      designId: id(`design-${suffix}`),
      nationalEditionId: id("edition-ca"),
      productionMasterId: id(`master-${suffix}`),
      productionMasterVersion: "v1",
      derivativeId: id(`derivative-${suffix}`),
      assetId: id(`asset-${suffix}`),
      providerQualificationReferenceId: id(`qualification-${suffix}`),
    },
  }],
});
const build = (name = "build") => createEditorBuild({
  buildId: id(name),
  tenantId: tenantA,
  owner: guestA,
  createdAt: "2026-09-07T08:00:00.000Z",
  state: state(),
});
const revisionInput = (suffix, createdAt) => ({
  operationId: id(`operation-${suffix}`),
  createdAt,
  createdBy: guestA,
  state: state(suffix),
});

beforeAll(async () => {
  const identity = await prisma.$queryRawUnsafe(
    "SELECT current_database() AS database, current_user AS user",
  );
  assert.equal(identity[0].database, expectedDatabase);
  assert.equal(identity[0].user, expectedDatabaseUser);
});

afterAll(async () => {
  await prisma.editorRevision.deleteMany({ where: { tenantId: { startsWith: prefix } } });
  await prisma.editorBuild.deleteMany({ where: { tenantId: { startsWith: prefix } } });
  await prisma.$disconnect();
});

test("canonical build persists and resumes exactly after a client restart", async () => {
  const original = build("restart");
  assert.deepEqual(await repository.create(accessA, original), { ok: true, value: original });

  const restartClient = new PrismaClient();
  try {
    const resumed = await new PrismaEditorRepository(restartClient).resume(accessA, original.buildId);
    assert.equal(resumed.ok, true);
    assert.deepEqual(resumed.value, original);
    assert.deepEqual(resumed.value.currentRevision.state.product, original.product);
    assert.equal(
      resumed.value.currentRevision.state.elements[0].source.productionMasterId,
      original.currentRevision.state.elements[0].source.productionMasterId,
    );
    assert.equal(
      resumed.value.currentRevision.state.elements[0].source.derivativeId,
      original.currentRevision.state.elements[0].source.derivativeId,
    );
  } finally {
    await restartClient.$disconnect();
  }
});

test("expected-version saves append exact immutable history and stale writes are typed", async () => {
  const original = build("history");
  await repository.create(accessA, original);
  const saved = await repository.saveRevision(
    accessA,
    original.buildId,
    1,
    revisionInput("two", "2026-09-07T08:01:00.000Z"),
  );
  assert.equal(saved.ok, true);
  assert.equal(saved.value.version, 2);
  assert.equal(saved.value.currentRevision.sequence, 2);
  assert.equal(saved.value.currentRevision.parentRevisionId, original.currentRevision.revisionId);

  assert.deepEqual(
    await repository.saveRevision(
      accessA,
      original.buildId,
      1,
      revisionInput("stale", "2026-09-07T08:02:00.000Z"),
    ),
    {
      ok: false,
      code: "STALE_VERSION",
      buildId: original.buildId,
      expectedVersion: 1,
      actualVersion: 2,
    },
  );
  const history = await repository.listRevisions(accessA, original.buildId);
  assert.equal(history.ok, true);
  assert.equal(history.value.length, 2);
  assert.deepEqual(history.value[0], original.currentRevision);
  assert.deepEqual(
    await repository.getRevision(accessA, original.buildId, original.currentRevision.revisionId),
    { ok: true, value: original.currentRevision },
  );
});

test("two independent clients racing the same version produce one durable winner", async () => {
  const original = build("race");
  await repository.create(accessA, original);
  const secondClient = new PrismaClient();
  try {
    const secondRepository = new PrismaEditorRepository(secondClient);
    const results = await Promise.all([
      repository.saveRevision(
        accessA,
        original.buildId,
        1,
        revisionInput("race-left", "2026-09-07T08:03:00.000Z"),
      ),
      secondRepository.saveRevision(
        accessA,
        original.buildId,
        1,
        revisionInput("race-right", "2026-09-07T08:03:01.000Z"),
      ),
    ]);
    assert.equal(results.filter(({ ok }) => ok).length, 1);
    const loser = results.find(({ ok }) => !ok);
    assert.equal(loser.code, "STALE_VERSION");
    assert.equal(loser.expectedVersion, 1);
    assert.equal(loser.actualVersion, 2);
    const resumed = await secondRepository.resume(accessA, original.buildId);
    assert.equal(resumed.ok, true);
    assert.equal(resumed.value.version, 2);
    const history = await secondRepository.listRevisions(accessA, original.buildId);
    assert.equal(history.ok, true);
    assert.equal(history.value.length, 2);
  } finally {
    await secondClient.$disconnect();
  }
});

test("tenant, owner, and operator authorization boundaries fail closed", async () => {
  const original = build("access");
  await repository.create(accessA, original);
  assert.deepEqual(await repository.get(accessA, id("unknown-build")), {
    ok: false,
    code: "NOT_FOUND",
    buildId: id("unknown-build"),
  });
  assert.deepEqual(await repository.get({ tenantId: tenantB, actor: guestA }, original.buildId), {
    ok: false,
    code: "NOT_FOUND",
    buildId: original.buildId,
  });
  assert.deepEqual(await repository.get({ tenantId: tenantA, actor: guestB }, original.buildId), {
    ok: false,
    code: "FORBIDDEN",
    buildId: original.buildId,
  });
  assert.equal((await repository.get({ tenantId: tenantA, actor: operator }, original.buildId)).code, "FORBIDDEN");
  const operatorResult = await repository.get({
    tenantId: tenantA,
    actor: operator,
    authorization: { subjectId: operator.operatorId, permissions: ["custom-shop.operate"] },
  }, original.buildId);
  assert.equal(operatorResult.ok, true);
});

test("invalid writes roll back and the database rejects historical revision rewrites", async () => {
  const original = build("immutable");
  await repository.create(accessA, original);
  const invalid = await repository.saveRevision(accessA, original.buildId, 1, {
    ...revisionInput("invalid", "2026-09-07T08:04:00.000Z"),
    state: { ...state("invalid"), checkoutId: id("forbidden-checkout") },
  });
  assert.equal(invalid.code, "INVALID_STATE");
  assert.equal((await repository.resume(accessA, original.buildId)).value.version, 1);
  assert.equal((await repository.listRevisions(accessA, original.buildId)).value.length, 1);

  await assert.rejects(
    prisma.editorRevision.update({
      where: { tenantId_id: { tenantId: tenantA, id: original.currentRevision.revisionId } },
      data: { stateFingerprint: "rewritten" },
    }),
    /Editor revisions are immutable/,
  );
  assert.equal(
    (await prisma.editorRevision.findUniqueOrThrow({
      where: { tenantId_id: { tenantId: tenantA, id: original.currentRevision.revisionId } },
    })).stateFingerprint,
    original.currentRevision.stateFingerprint,
  );
});


const saveInput = (name) => revisionInput(name, "2026-09-07T08:05:00.000Z");
const revisionRows = (buildId) => prisma.editorRevision.findMany({
  where: { tenantId: tenantA, buildId }, orderBy: { sequence: "asc" },
});

test("durable save replays lost responses and restarts, even after newer saves", async () => {
  const original = build("replay");
  await repository.create(accessA, original);
  const input = { ...saveInput("replay"), nextState: "REVIEW_REQUIRED" };
  let first;
  // Commit succeeds, but transport fails before the caller receives the result.
  await assert.rejects(async () => {
    first = await repository.saveRevision(accessA, original.buildId, 1, input);
    throw new Error("response lost after commit");
  }, /response lost after commit/);
  assert.equal(first.ok, true);
  assert.equal(first.replayed, false);
  const rows = await revisionRows(original.buildId);
  assert.equal(rows[0].saveOperationId, null);
  assert.equal(rows[1].saveOperationId, input.operationId);
  assert.match(rows[1].saveRequestFingerprint, /^[0-9a-f]{64}$/);
  assert.notEqual(rows[1].saveOperationId, rows[1].id);
  assert.notEqual(rows[1].saveOperationId, rows[1].saveRequestFingerprint);

  // The caller loses the response after the real commit, then retries unchanged.
  await assert.rejects(async () => {
    const committed = await repository.saveRevision(accessA, original.buildId, 1, input);
    assert.equal(committed.ok, true);
    throw new Error("response lost");
  }, /response lost/);
  const exact = await repository.saveRevision(accessA, original.buildId, 1, input);
  assert.deepEqual(exact, { ...first, replayed: true });
  assert.deepEqual((await repository.resume(accessA, original.buildId)).value, first.value);

  const newer = await repository.saveRevision(accessA, original.buildId, 2, saveInput("newer"));
  assert.equal(newer.ok, true);
  const fresh = new PrismaClient();
  try {
    const restarted = new PrismaEditorRepository(fresh);
    assert.deepEqual(await restarted.saveRevision(accessA, original.buildId, 1, input), {
      ...first, replayed: true,
    });
    assert.deepEqual((await restarted.resume(accessA, original.buildId)).value, newer.value);
  } finally { await fresh.$disconnect(); }
  assert.equal((await revisionRows(original.buildId)).length, 3);
  assert.deepEqual((await repository.getRevision(accessA, original.buildId, first.value.currentRevision.revisionId)).value,
    first.value.currentRevision);
});

test("operation reuse rejects changed content, version, actor, timestamp, and lifecycle", async () => {
  const original = build("conflict");
  await repository.create(accessA, original);
  const input = saveInput("conflict");
  const saved = await repository.saveRevision(accessA, original.buildId, 1, input);
  assert.equal(saved.ok, true);
  for (const [expectedVersion, changed] of [
    [1, { ...input, state: state("changed") }],
    [2, input],
    [1, { ...input, nextState: "REVIEW_REQUIRED" }],
    [1, { ...input, createdAt: "2026-09-07T08:06:00.000Z" }],
  ]) {
    assert.equal((await repository.saveRevision(accessA, original.buildId, expectedVersion, changed)).code,
      "IDEMPOTENCY_CONFLICT");
  }
  const operatorAccess = { tenantId: tenantA, actor: operator,
    authorization: { subjectId: operator.operatorId, permissions: ["custom-shop.operate"] } };
  assert.equal((await repository.saveRevision(operatorAccess, original.buildId, 1,
    { ...input, createdBy: operator })).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await revisionRows(original.buildId)).length, 2);
  assert.deepEqual((await repository.resume(accessA, original.buildId)).value, saved.value);
});

// Both transactions must reach CAS before either is allowed to execute it.
const raceRepositories = (clients) => {
  let arrived = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return clients.map((client) => new PrismaEditorRepository(client.$extends({
    query: { editorBuild: { async updateMany({ args, query }) {
      if (++arrived === 2) release();
      await gate;
      return query(args);
    } } },
  })));
};

for (const mode of ["same", "different", "conflicting"]) {
  test(mode + " operation CAS race resolves durably with two independent clients", async () => {
    const original = build("operation-race-" + mode);
    await repository.create(accessA, original);
    const second = new PrismaClient();
    try {
      const [left, right] = raceRepositories([prisma, second]);
      const input = saveInput("race-" + mode);
      const rightInput = mode === "same" ? input
        : mode === "different" ? saveInput("race-other")
        : { ...input, state: state("race-conflicting-other") };
      const results = await Promise.all([
        left.saveRevision(accessA, original.buildId, 1, input),
        right.saveRevision(accessA, original.buildId, 1, rightInput),
      ]);
      const wins = results.filter((result) => result.ok);
      assert.equal(wins.length, mode === "same" ? 2 : 1);
      if (mode === "same") {
        assert.deepEqual(wins[0].value, wins[1].value);
        assert.deepEqual(wins.map((result) => result.replayed).sort(), [false, true]);
      } else {
        assert.equal(results.find((result) => !result.ok).code,
          mode === "different" ? "STALE_VERSION" : "IDEMPOTENCY_CONFLICT");
      }
      const rows = await revisionRows(original.buildId);
      assert.equal(rows.length, 2);
      assert.equal(rows.filter((row) => row.saveOperationId !== null).length, 1);
      assert.deepEqual((await repository.resume(accessA, original.buildId)).value, wins[0].value);
    } finally { await second.$disconnect(); }
  });
}

for (const point of ["before-revision", "after-revision"]) {
  test("real transaction rollback " + point + " leaves no split durable state", async () => {
    const original = build("rollback-" + point);
    await repository.create(accessA, original);
    const input = saveInput("rollback-" + point);
    const failing = new PrismaEditorRepository(prisma.$extends({
      query: { editorRevision: { async create({ args, query }) {
        if (point === "after-revision") await query(args);
        throw new Error("injected transaction failure");
      } } },
    }));
    await assert.rejects(failing.saveRevision(accessA, original.buildId, 1, input),
      /injected transaction failure/);
    assert.deepEqual((await repository.resume(accessA, original.buildId)).value, original);
    assert.equal((await revisionRows(original.buildId)).length, 1);
    assert.equal(await prisma.editorRevision.count({ where: {
      tenantId: tenantA, buildId: original.buildId, saveOperationId: input.operationId,
    } }), 0);
    const retry = await repository.saveRevision(accessA, original.buildId, 1, input);
    assert.equal(retry.ok, true);
    assert.equal(retry.replayed, false);
  });
}

test("replay enforces tenant, guest/customer ownership, and current operator permission", async () => {
  const customer = { kind: "CUSTOMER", customerId: id("customer") };
  for (const owner of [guestA, customer]) {
    const original = createEditorBuild({ ...build("replay-access-" + owner.kind),
      owner, state: state() });
    const access = { tenantId: tenantA, actor: owner };
    await repository.create(access, original);
    const input = { ...saveInput("access-" + owner.kind), createdBy: owner };
    const first = await repository.saveRevision(access, original.buildId, 1, input);
    assert.equal(first.ok, true);
    assert.equal((await repository.saveRevision({ tenantId: tenantB, actor: owner }, original.buildId, 1, input)).code,
      "NOT_FOUND");
    assert.equal((await repository.saveRevision({ tenantId: tenantA, actor: guestB }, original.buildId, 1, input)).code,
      "FORBIDDEN");
    assert.equal((await repository.saveRevision(access, original.buildId, 1, input)).replayed, true);

    // Change the durable owner between commit and retry; the old owner loses access.
    await prisma.editorBuild.update({ where: { tenantId_id: { tenantId: tenantA, id: original.buildId } },
      data: { ownerKind: "GUEST", ownerRef: guestB.guestId } });
    assert.equal((await repository.saveRevision(access, original.buildId, 1, input)).code, "FORBIDDEN");
  }
  const original = build("operator-replay");
  await repository.create(accessA, original);
  const input = { ...saveInput("operator-replay"), createdBy: operator };
  const access = { tenantId: tenantA, actor: operator,
    authorization: { subjectId: operator.operatorId, permissions: ["custom-shop.operate"] } };
  const first = await repository.saveRevision(access, original.buildId, 1, input);
  assert.equal(first.ok, true);
  assert.deepEqual(await repository.saveRevision(access, original.buildId, 1, input), { ...first, replayed: true });
  for (const authorization of [undefined, { subjectId: operator.operatorId, permissions: [] },
    { subjectId: "other-operator", permissions: ["custom-shop.operate"] }]) {
    assert.equal((await repository.saveRevision({ ...access, authorization }, original.buildId, 1, input)).code,
      "FORBIDDEN");
  }
});

test("operation metadata is immutable and invalid operation requests do not write", async () => {
  const original = build("operation-immutable");
  await repository.create(accessA, original);
  const input = saveInput("operation-immutable");
  for (const operationId of [undefined, "", "bad operation", "x".repeat(129)]) {
    assert.equal((await repository.saveRevision(accessA, original.buildId, 1, { ...input, operationId })).code,
      "INVALID_STATE");
  }
  for (const expectedVersion of [0, -1, 1.5, NaN]) {
    assert.equal((await repository.saveRevision(accessA, original.buildId, expectedVersion, input)).code,
      "INVALID_STATE");
  }
  assert.equal((await revisionRows(original.buildId)).length, 1);
  const saved = await repository.saveRevision(accessA, original.buildId, 1, input);
  assert.equal(saved.ok, true);
  const where = { tenantId_id: { tenantId: tenantA, id: saved.value.currentRevision.revisionId } };
  for (const data of [{ saveOperationId: "rewritten" }, { saveRequestFingerprint: "rewritten" }]) {
    await assert.rejects(prisma.editorRevision.update({ where, data }), /Editor revisions are immutable/);
  }
  assert.deepEqual(await repository.saveRevision(accessA, original.buildId, 1, input), { ...saved, replayed: true });
});


test("operation scope is tenant/build qualified and the database enforces uniqueness", async () => {
  const input = saveInput("scoped-operation");
  const originals = [build("scope-a"), build("scope-b"),
    createEditorBuild({ ...build("scope-a"), tenantId: tenantB, state: state() })];
  for (const original of originals) {
    const access = { ...accessA, tenantId: original.tenantId };
    await repository.create(access, original);
    const saved = await repository.saveRevision(access, original.buildId, 1, input);
    assert.equal(saved.ok, true);
    assert.equal(saved.replayed, false);
    assert.deepEqual(await repository.saveRevision(access, original.buildId, 1, input),
      { ...saved, replayed: true });
  }
  const row = (await revisionRows(originals[0].buildId))[1];
  await assert.rejects(prisma.editorRevision.create({ data: {
    ...row, id: originals[0].buildId + ":revision:3", sequence: 3,
    parentRevisionId: row.id,
  } }), (error) => error.code === "P2002"
    && error.meta.target.includes("saveOperationId"));
  assert.equal((await revisionRows(originals[0].buildId)).length, 2);
});

for (const conflicting of [false, true]) {
  test("unique failure recovery after real rollback: " + (conflicting ? "conflict" : "replay"), async () => {
    const original = build("unique-recovery-" + conflicting);
    await repository.create(accessA, original);
    const input = saveInput("unique-recovery-" + conflicting);
    const failingClient = prisma.$extends({
      query: { editorRevision: { async create({ args, query }) {
        await query(args);
        // Force a genuine PostgreSQL unique violation, aborting this transaction.
        return query(args);
      } } },
    });
    let winner;
    const recoveringClient = new Proxy(failingClient, {
      get(target, key) {
        if (key === "$transaction") return async (callback) => {
          try { return await target.$transaction(callback); }
          catch (error) {
            assert.equal(error.code, "P2002");
            assert.equal((await revisionRows(original.buildId)).length, 1);
            // Arrange a committed winner before the repository's recovery lookup.
            winner = await repository.saveRevision(accessA, original.buildId, 1,
              conflicting ? { ...input, state: state("unique-other") } : input);
            throw error;
          }
        };
        return Reflect.get(target, key);
      },
    });
    const result = await new PrismaEditorRepository(recoveringClient)
      .saveRevision(accessA, original.buildId, 1, input);
    assert.equal(winner.ok, true);
    if (conflicting) assert.equal(result.code, "IDEMPOTENCY_CONFLICT");
    else assert.deepEqual(result, { ...winner, replayed: true });
    assert.equal((await revisionRows(original.buildId)).length, 2);
    assert.deepEqual((await repository.resume(accessA, original.buildId)).value, winner.value);
  });
}
