import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import { createPlatformModuleHealthDecisionEvent } from "../../lib/foundation/events.ts";
import { tenantScope } from "../../lib/foundation/scope.ts";
import {
  PrismaOpsHealthEpisodeRepository,
  PrismaPlatformEventRepository,
} from "../../lib/platform-prisma-runtime.ts";

const prisma = new PrismaClient();
const events = new PrismaPlatformEventRepository(prisma);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = `mod-0005-b-${process.pid}`;
const id = (name) => `${prefix}-${name}`;

const evidence = (name) => ({
  evidenceRef: id(`evidence-${name}`),
  observedAt: "2026-09-12T08:00:00.000Z",
  freshUntil: "2099-09-12T08:00:00.000Z",
  implementationRef: "foundation@1.0.0",
  requiredDependenciesHealthy: true,
  dependencyAssessmentRef: id(`dependencies-${name}`),
  dependenciesAssessedAt: "2026-09-12T08:00:01.000Z",
  decisionServiceRef: "service://module-health",
});

const decision = ({
  tenantId = id("tenant-a"),
  capabilityId = id("capability-a"),
  previousVersion,
  resultingState = "FAILED",
  minute,
}) => {
  const resultingVersion = previousVersion + 1;
  const changedAt = `2026-09-12T08:${String(minute).padStart(2, "0")}:00.000Z`;
  const previous = {
    moduleId: "payments",
    canonicalModuleId: "NRDC-MOD-0030",
    capabilityId,
    tenantId,
    state: previousVersion === 3 ? "DEGRADED" : "FAILED",
    operationalState: "ENABLED",
    initiatedBy: "SYSTEM",
    changedAt: `2026-09-12T08:${String(Math.max(0, minute - 1)).padStart(2, "0")}:00.000Z`,
    version: previousVersion,
  };
  const resulting = {
    ...previous,
    state: resultingState,
    changedAt,
    version: resultingVersion,
    ...(resultingState === "HEALTHY" ? {
      evidence: evidence(`${tenantId}-${capabilityId}-${resultingVersion}`),
      recoveryValidation: {
        outcome: "PASSED",
        validatedAt: changedAt,
        validatorRef: "service://module-health/requalification",
      },
    } : {}),
  };
  return createPlatformModuleHealthDecisionEvent({ previous, resulting });
};

const persist = async (event) => {
  await events.publish(event);
  return event;
};

beforeAll(async () => {
  const identity = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity[0].database, expectedDatabase);
  assert.equal(identity[0].user, expectedDatabaseUser);
});

afterAll(async () => {
  await prisma.platformHealthEventReceipt.deleteMany({ where: { tenantId: { startsWith: prefix } } });
  await prisma.platformHealthEpisode.deleteMany({ where: { tenantId: { startsWith: prefix } } });
  await prisma.platformOpsEvent.deleteMany({ where: { tenantId: { startsWith: prefix } } });
  await prisma.platformEvent.deleteMany({ where: { tenantId: { startsWith: prefix } } });
  await prisma.$disconnect();
});

test("durable consumption opens, advances, rejects stale regression, restores, and replays after restart", async () => {
  const tenantId = id("tenant-a");
  const capabilityId = id("capability-main");
  const opening = await persist(decision({ tenantId, capabilityId, previousVersion: 4, minute: 5 }));
  await prisma.platformOpsEvent.create({
    data: {
      id: `ops:${opening.eventId}`,
      sourceEventId: opening.eventId,
      sourceModule: opening.sourceModule,
      scopeKey: `tenant:${tenantId}`,
      tenantId,
      severity: "RED_FLAG",
      eventType: opening.eventType,
      caseState: "OPEN",
      envelope: opening,
      createdAt: new Date(opening.occurredAt),
      updatedAt: new Date(opening.occurredAt),
    },
  });

  const repository = new PrismaOpsHealthEpisodeRepository(prisma);
  const opened = await repository.consumeHealthDecision(opening);
  assert.equal(opened.receipt.effect, "OPENED");
  assert.equal(opened.episode.state, "OPEN");
  assert.equal(opened.episode.openedByEventId, opening.eventId);
  assert.equal(opened.episode.caseLookup.sourceEventId, opening.eventId);

  const replay = await repository.consumeHealthDecision(opening);
  assert.deepEqual(replay, opened);
  assert.equal(await prisma.platformHealthEventReceipt.count({ where: { sourceEventId: opening.eventId } }), 1);

  const advancedEvent = await persist(decision({ tenantId, capabilityId, previousVersion: 5, minute: 6 }));
  const advanced = await repository.consumeHealthDecision(advancedEvent);
  assert.equal(advanced.receipt.effect, "ADVANCED");
  assert.equal(advanced.episode.episodeId, opened.episode.episodeId);
  assert.equal(advanced.episode.latestEvent.resultingCasVersion, 6);

  const staleEvent = await persist(decision({ tenantId, capabilityId, previousVersion: 3, minute: 4 }));
  const stale = await repository.consumeHealthDecision(staleEvent);
  assert.equal(stale.receipt.effect, "IGNORED_STALE");
  assert.equal(stale.episode.latestEvent.resultingCasVersion, 6);

  const restoredEvent = await persist(decision({
    tenantId,
    capabilityId,
    previousVersion: 6,
    resultingState: "HEALTHY",
    minute: 7,
  }));
  const restored = await repository.consumeHealthDecision(restoredEvent);
  assert.equal(restored.receipt.effect, "RESTORED");
  assert.equal(restored.episode.state, "RESTORED");
  assert.equal(restored.episode.latestEvent.eventId, restoredEvent.eventId);
  assert.equal(await repository.currentHealthEpisode({
    scope: tenantScope(tenantId), canonicalModuleId: "NRDC-MOD-0030", capabilityId,
  }), null);

  const restartedClient = new PrismaClient();
  const restarted = new PrismaOpsHealthEpisodeRepository(restartedClient);
  const reconstructed = await restarted.healthEpisodeByCase({
    sourceEventId: opening.eventId,
    sourceModule: opening.sourceModule,
    scope: tenantScope(tenantId),
  });
  assert.deepEqual(reconstructed, restored.episode);
  assert.deepEqual(await restarted.consumeHealthDecision(restoredEvent), restored);
  await restartedClient.$disconnect();

  const caseRow = await prisma.platformOpsEvent.findUnique({ where: { sourceEventId: opening.eventId } });
  assert.equal(caseRow.caseState, "OPEN", "automated restoration must not fabricate an operator transition");

  const laterFailure = await persist(decision({
    tenantId,
    capabilityId,
    previousVersion: 7,
    minute: 8,
  }));
  const reopened = await repository.consumeHealthDecision(laterFailure);
  assert.equal(reopened.receipt.effect, "OPENED");
  assert.equal(reopened.episode.state, "OPEN");
  assert.notEqual(reopened.episode.episodeId, restored.episode.episodeId);
  assert.equal(await prisma.platformHealthEpisode.count({
    where: { tenantId, canonicalModuleId: "NRDC-MOD-0030", capabilityId, state: "OPEN" },
  }), 1);
});

test("healthy evidence without an open episode persists a no-effect receipt", async () => {
  const event = await persist(decision({
    tenantId: id("tenant-no-open"),
    capabilityId: id("capability-no-open"),
    previousVersion: 8,
    resultingState: "HEALTHY",
    minute: 9,
  }));
  const result = await new PrismaOpsHealthEpisodeRepository(prisma).consumeHealthDecision(event);
  assert.equal(result.receipt.effect, "NO_OPEN_EPISODE");
  assert.equal(result.episode, null);
});

test("tenant and sibling capability episodes remain isolated", async () => {
  const repository = new PrismaOpsHealthEpisodeRepository(prisma);
  const eventsToConsume = [
    decision({ tenantId: id("tenant-isolated-a"), capabilityId: id("capability-x"), previousVersion: 1, minute: 11 }),
    decision({ tenantId: id("tenant-isolated-a"), capabilityId: id("capability-y"), previousVersion: 1, minute: 11 }),
    decision({ tenantId: id("tenant-isolated-b"), capabilityId: id("capability-x"), previousVersion: 1, minute: 11 }),
  ];
  for (const event of eventsToConsume) await persist(event);
  for (const event of eventsToConsume) assert.equal((await repository.consumeHealthDecision(event)).receipt.effect, "OPENED");
  assert.equal(await prisma.platformHealthEpisode.count({
    where: { state: "OPEN", tenantId: { startsWith: `${prefix}-tenant-isolated` } },
  }), 3);
});

test("concurrent delivery leaves one active episode and one durable receipt per event", async () => {
  const tenantId = id("tenant-concurrent");
  const capabilityId = id("capability-concurrent");
  const first = await persist(decision({ tenantId, capabilityId, previousVersion: 4, minute: 14 }));
  const second = await persist(decision({ tenantId, capabilityId, previousVersion: 5, minute: 15 }));
  const clients = [new PrismaClient(), new PrismaClient()];
  const repositories = clients.map((client) => new PrismaOpsHealthEpisodeRepository(client));
  try {
    await Promise.all([
      repositories[0].consumeHealthDecision(first),
      repositories[1].consumeHealthDecision(second),
    ]);
  } finally {
    await Promise.all(clients.map((client) => client.$disconnect()));
  }
  assert.equal(await prisma.platformHealthEpisode.count({
    where: { tenantId, canonicalModuleId: "NRDC-MOD-0030", capabilityId, state: "OPEN" },
  }), 1);
  assert.equal(await prisma.platformHealthEventReceipt.count({ where: { tenantId, capabilityId } }), 2);
  const current = await new PrismaOpsHealthEpisodeRepository(prisma).currentHealthEpisode({
    scope: tenantScope(tenantId), canonicalModuleId: "NRDC-MOD-0030", capabilityId,
  });
  assert.equal(current.latestEvent.resultingCasVersion, 6);
});

test("database partial uniqueness rejects a second active episode for the exact identity", async () => {
  const tenantId = id("tenant-db-unique");
  const capabilityId = id("capability-db-unique");
  const base = {
    scopeKey: `tenant:${tenantId}`,
    tenantId,
    canonicalModuleId: "NRDC-MOD-0030",
    capabilityId,
    state: "OPEN",
    openedByEventId: id("opening-db"),
    latestEventId: id("latest-db"),
    latestCasVersion: 1,
    latestEventOccurredAt: new Date("2026-09-12T08:20:00.000Z"),
    openedAt: new Date("2026-09-12T08:20:00.000Z"),
    createdAt: new Date("2026-09-12T08:20:00.000Z"),
    updatedAt: new Date("2026-09-12T08:20:00.000Z"),
  };
  await prisma.platformHealthEpisode.create({ data: { id: id("episode-db-1"), ...base } });
  await assert.rejects(
    prisma.platformHealthEpisode.create({ data: { id: id("episode-db-2"), ...base } }),
    (error) => error?.code === "P2002",
  );
});

test("missing canonical MOD-0004 event fails atomically", async () => {
  const event = decision({
    tenantId: id("tenant-missing-event"),
    capabilityId: id("capability-missing-event"),
    previousVersion: 1,
    minute: 25,
  });
  await assert.rejects(
    new PrismaOpsHealthEpisodeRepository(prisma).consumeHealthDecision(event),
    /not durably established by MOD-0004/,
  );
  assert.equal(await prisma.platformHealthEventReceipt.count({ where: { sourceEventId: event.eventId } }), 0);
  assert.equal(await prisma.platformHealthEpisode.count({ where: { tenantId: event.scope.tenantId } }), 0);
});

test("HEALTHY without canonical qualification evidence cannot restore or open", async () => {
  const event = createPlatformModuleHealthDecisionEvent({
    previous: {
      moduleId: "payments",
      canonicalModuleId: "NRDC-MOD-0030",
      capabilityId: id("capability-unqualified-healthy"),
      tenantId: id("tenant-unqualified-healthy"),
      state: "FAILED",
      operationalState: "ENABLED",
      initiatedBy: "SYSTEM",
      changedAt: "2026-09-12T08:29:00.000Z",
      version: 1,
    },
    resulting: {
      moduleId: "payments",
      canonicalModuleId: "NRDC-MOD-0030",
      capabilityId: id("capability-unqualified-healthy"),
      tenantId: id("tenant-unqualified-healthy"),
      state: "HEALTHY",
      operationalState: "ENABLED",
      initiatedBy: "SYSTEM",
      changedAt: "2026-09-12T08:30:00.000Z",
      version: 2,
    },
  });
  await persist(event);
  await assert.rejects(
    new PrismaOpsHealthEpisodeRepository(prisma).consumeHealthDecision(event),
    /lacks canonical qualification evidence/,
  );
  assert.equal(await prisma.platformHealthEventReceipt.count({ where: { sourceEventId: event.eventId } }), 0);
  assert.equal(await prisma.platformHealthEpisode.count({ where: { tenantId: event.scope.tenantId } }), 0);
});
