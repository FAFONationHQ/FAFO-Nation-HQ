import assert from "node:assert/strict";
import { test } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createEditorBuild } from "../../lib/domain/editor.ts";
import { PrismaEditorRepository } from "../../lib/editor/prisma-repository.ts";
import { RepositoryEditorSaveGateway } from "../../lib/editor/save-gateway.ts";
import { EditorAutosaveCoordinator } from "../../lib/editor/autosave-coordinator.ts";
import { InMemoryPendingDraftStore } from "../../lib/editor/pending-draft-store.ts";

// Explicit opt-in. Never contacts a database during ordinary deterministic tests.
test.skipIf(process.env.EDITOR_AUTOSAVE_POSTGRES !== "1")(
  "coordinator/gateway replays a lost real commit after recreation before saving newer work",
  async () => {
    let prisma = new PrismaClient();
    let verified = false;
    const tenantId = "editor-1b2b-" + process.pid + "-" + Date.now();
    const actor = { kind: "GUEST", guestId: "guest-a" };
    const scope = { tenantId, buildId: "autosave-build", owner: actor, actor };
    const access = { tenantId, actor };
    const time = Date.now();
    const state = (suffix) => ({ product: { catalogProductId: "product-" + suffix,
      productionConfigurationId: "configuration-a", productionMethodId: "dtg" }, elements: [] });
    const identity = async () => {
      const rows = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
      assert.equal(rows[0].database, "fafo_foundation_commerce_v1d_test");
      assert.equal(rows[0].user, "fafo_v1d_test");
    };
    const requests = [];
    let resolutions = 0;
    const gateway = (repository, loseResponse) => {
      const adapter = new RepositoryEditorSaveGateway(repository, async () => { resolutions++; return access; });
      return {
        current: (resource) => adapter.current(resource),
        async save(resource, version, input) {
          requests.push({ version, input });
          const result = await adapter.save(resource, version, input);
          return loseResponse && result.ok ? { ok: false, code: "RESPONSE_UNCERTAIN" } : result;
        },
      };
    };
    try {
      await identity();
      verified = true;
      const repository = new PrismaEditorRepository(prisma);
      const original = createEditorBuild({ tenantId, buildId: scope.buildId, owner: actor,
        createdAt: new Date(time).toISOString(), state: state("initial") });
      assert.equal((await repository.create(access, original)).ok, true);
      const store = new InMemoryPendingDraftStore();
      let operation = 0;
      const options = { scope, acknowledgedBuild: original, store,
        scheduler: { now: () => time + 1000, schedule: () => () => {} },
        newOperationId: () => "operation-" + ++operation };
      const first = new EditorAutosaveCoordinator({ ...options, gateway: gateway(repository, true) });
      assert.equal(first.edit(state("A")), true);
      await first.flush();
      assert.equal(first.view().failure.code, "RESPONSE_UNCERTAIN");
      assert.equal(first.view().acknowledgedVersion, 1);
      assert.equal((await repository.resume(access, scope.buildId)).value.version, 2);
      assert.equal(first.edit(state("B")), true);
      assert.equal(first.shutdown().locallyPreserved, true);
      await prisma.$disconnect();

      verified = false;
      prisma = new PrismaClient();
      await identity();
      verified = true;
      const restartedRepository = new PrismaEditorRepository(prisma);
      const current = await restartedRepository.resume(access, scope.buildId);
      assert.equal(current.ok, true);
      const restarted = new EditorAutosaveCoordinator({ ...options, acknowledgedBuild: current.value,
        gateway: gateway(restartedRepository, false) });
      await restarted.reconnect();
      assert.deepEqual(requests[1], requests[0]);
      assert.equal(restarted.view().acknowledgedVersion, 2);
      assert.equal(restarted.view().serverAcknowledged, false);
      assert.deepEqual(restarted.view().pending.state, state("B"));
      assert.equal(await prisma.editorRevision.count({ where: { tenantId, buildId: scope.buildId } }), 2);
      await restarted.flush();
      assert.equal(requests[2].version, 2);
      assert.notEqual(requests[2].input.operationId, requests[0].input.operationId);
      assert.equal(restarted.view().acknowledgedVersion, 3);
      assert.equal(restarted.view().serverAcknowledged, true);
      assert.equal(store.read(scope).draft, undefined);
      assert.deepEqual((await restartedRepository.resume(access, scope.buildId)).value.currentRevision.state, state("B"));
      assert.equal(await prisma.editorRevision.count({ where: { tenantId, buildId: scope.buildId } }), 3);
      assert.equal(resolutions, 3, "each save/replay resolves current authorization");
      restarted.shutdown();
    } finally {
      if (verified) {
        await prisma.editorRevision.deleteMany({ where: { tenantId } });
        await prisma.editorBuild.deleteMany({ where: { tenantId } });
      }
      await prisma.$disconnect();
    }
  },
);
