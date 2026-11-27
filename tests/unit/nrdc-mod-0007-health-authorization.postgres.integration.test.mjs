import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import {
  ControlPlaneAuthorizationError,
  defineControlPlaneAuthoritySubject,
} from "../../lib/foundation/control-plane-authorization.ts";
import { tenantScope } from "../../lib/foundation/scope.ts";
import { PrismaModuleHealthRepository } from "../../lib/platform-prisma-runtime.ts";

const prisma = new PrismaClient();
const health = new PrismaModuleHealthRepository(prisma);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = `mod-0007-s2-${process.pid}`;
const id = (name) => `${prefix}-${name}`;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");

const seed = async ({
  tenantId = tenantA,
  moduleId = "NRDC-MOD-0030",
  capabilityId = id("capability"),
  state = "FAILED",
  operationalState = "ENABLED",
} = {}) => prisma.platformModuleHealth.create({
  data: {
    id: `tenant:${tenantId}:${moduleId}:${capabilityId}`,
    scopeKey: `tenant:${tenantId}`,
    tenantId,
    moduleId,
    canonicalModuleId: moduleId,
    capabilityId,
    state,
    operationalState,
    reasonCode: "TEST_BASELINE",
    initiatedBy: "SYSTEM",
    changedAt: new Date("2026-09-12T09:00:00.000Z"),
    version: 1,
    createdAt: new Date("2026-09-12T09:00:00.000Z"),
    updatedAt: new Date("2026-09-12T09:00:00.000Z"),
  },
});

const authority = ({
  actorKind = "SERVICE",
  action = "quarantine",
  scope = "TENANT",
  tenantId = tenantA,
  canonicalModuleId = "NRDC-MOD-0030",
  capabilityId,
} = {}) => defineControlPlaneAuthoritySubject({
  subjectId: `${actorKind.toLowerCase()}:test-authority`,
  actorKind,
  grants: [{
    action,
    actorKind,
    scope,
    ...(scope === "TENANT" ? { tenantId } : {}),
    canonicalModuleId,
    capabilityId,
  }],
});

const quarantine = (row, initiatedBy = "SYSTEM") => ({
  moduleId: row.moduleId,
  canonicalModuleId: row.canonicalModuleId,
  capabilityId: row.capabilityId,
  tenantId: row.tenantId,
  state: "QUARANTINED",
  operationalState: row.operationalState,
  reasonCode: "AUTHORIZED_TEST",
  initiatedBy,
  changedAt: "2026-09-12T09:01:00.000Z",
  version: row.version,
});

beforeAll(async () => {
  const identity = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity[0].database, expectedDatabase);
  assert.equal(identity[0].user, expectedDatabaseUser);
});

afterAll(async () => {
  await prisma.platformHealthEventReceipt.deleteMany({ where: { capabilityId: { startsWith: prefix } } });
  await prisma.platformHealthEpisode.deleteMany({ where: { capabilityId: { startsWith: prefix } } });
  await prisma.platformEvent.deleteMany({ where: { id: { contains: prefix } } });
  await prisma.platformModuleHealth.deleteMany({ where: { capabilityId: { startsWith: prefix } } });
  await prisma.$disconnect();
});

test("authorized HUMAN and SERVICE exact quarantine transitions preserve atomic health events", async () => {
  for (const actorKind of ["HUMAN", "SERVICE"]) {
    const row = await seed({ capabilityId: id(`authorized-${actorKind.toLowerCase()}`) });
    const result = await health.transition(quarantine(
      row,
      actorKind === "HUMAN" ? "OPERATOR" : "SYSTEM",
    ), {
      authority: authority({ actorKind, capabilityId: row.capabilityId }),
    });
    assert.equal(result.state, "QUARANTINED");
    assert.equal(result.version, 2);
    assert.equal(await prisma.platformEvent.count({
      where: { id: `health:tenant:${tenantA}:NRDC-MOD-0030:${row.capabilityId}:2` },
    }), 1);
  }
});

test("every boundary denial leaves health, CAS, event, receipt, episode, and Ops state unchanged", async () => {
  const row = await seed({ capabilityId: id("denial-matrix") });
  const baseline = await prisma.platformModuleHealth.findUnique({ where: { id: row.id } });
  const exact = authority({ capabilityId: row.capabilityId });
  const cases = [
    [undefined, undefined, "MISSING_AUTHORITY"],
    [authority({ actorKind: "HUMAN", capabilityId: row.capabilityId }), undefined, "ACTOR_KIND_MISMATCH"],
    [authority({ action: "transition", capabilityId: row.capabilityId }), undefined, "ACTION_NOT_GRANTED"],
    [authority({ tenantId: tenantB, capabilityId: row.capabilityId }), undefined, "TENANT_MISMATCH"],
    [authority({ scope: "GLOBAL", capabilityId: row.capabilityId }), undefined, "SCOPE_MISMATCH"],
    [authority({ canonicalModuleId: "NRDC-MOD-0031", capabilityId: row.capabilityId }), undefined, "MODULE_MISMATCH"],
    [authority({ capabilityId: id("sibling-capability") }), undefined, "CAPABILITY_MISMATCH"],
    [exact, { available: false }, "POLICY_UNAVAILABLE"],
  ];
  for (const [candidate, policy, expected] of cases) {
    await assert.rejects(
      health.transition(quarantine(row), { authority: candidate, policy }),
      (error) => error instanceof ControlPlaneAuthorizationError && error.reason === expected,
    );
  }
  const genericAdmin = {
    subjectId: "service:generic-admin",
    actorKind: "SERVICE",
    roles: ["OWNER_OPERATOR"],
    permissions: ["system.administer"],
  };
  await assert.rejects(
    health.transition(quarantine(row), { authority: genericAdmin }),
    (error) => error instanceof ControlPlaneAuthorizationError
      && error.reason === "MISSING_AUTHORITY",
  );
  assert.deepEqual(await prisma.platformModuleHealth.findUnique({ where: { id: row.id } }), baseline);
  assert.equal(await prisma.platformEvent.count({ where: { id: { contains: row.capabilityId } } }), 0);
  assert.equal(await prisma.platformHealthEventReceipt.count({ where: { capabilityId: row.capabilityId } }), 0);
  assert.equal(await prisma.platformHealthEpisode.count({ where: { capabilityId: row.capabilityId } }), 0);
  assert.equal(await prisma.platformOpsEvent.count({ where: { tenantId: tenantA } }), 0);
});

test("exact authority cannot cross tenant, module, or capability", async () => {
  const capabilityId = id("exact-isolation");
  const row = await seed({ tenantId: tenantB, capabilityId });
  await assert.rejects(
    health.transition(quarantine(row), { authority: authority({ capabilityId }) }),
    (error) => error.reason === "TENANT_MISMATCH",
  );
  assert.equal((await prisma.platformModuleHealth.findUnique({ where: { id: row.id } })).version, 1);
});

test("missing current state fails without implicit row creation or authorization", async () => {
  const capabilityId = id("missing-state");
  const before = await prisma.platformModuleHealth.count({ where: { capabilityId } });
  await assert.rejects(
    health.transition({
      moduleId: "NRDC-MOD-0030",
      canonicalModuleId: "NRDC-MOD-0030",
      capabilityId,
      tenantId: tenantA,
      state: "QUARANTINED",
      operationalState: "ENABLED",
      initiatedBy: "SYSTEM",
      changedAt: "2026-09-12T09:02:00.000Z",
      version: 1,
    }, { authority: authority({ capabilityId }) }),
    /Module health state is unavailable/,
  );
  assert.equal(await health.currentIfPresent("NRDC-MOD-0030", tenantA, capabilityId), null);
  assert.equal(await prisma.platformModuleHealth.count({ where: { capabilityId } }), before);
});

test("one action grant cannot smuggle a compound operational and health mutation", async () => {
  const capabilityId = id("compound-mutation");
  const row = await seed({ capabilityId, operationalState: "DISABLED" });
  const enableOnly = authority({ action: "enable", capabilityId });
  await assert.rejects(
    health.transition({
      ...quarantine(row),
      operationalState: "ENABLED",
    }, { authority: enableOnly }),
    (error) => error instanceof ControlPlaneAuthorizationError
      && error.reason === "ACTION_NOT_GRANTED",
  );
  const unchanged = await prisma.platformModuleHealth.findUnique({ where: { id: row.id } });
  assert.equal(unchanged.version, 1);
  assert.equal(unchanged.state, "FAILED");
  assert.equal(unchanged.operationalState, "DISABLED");
});

test("authorized event-ledger collision rolls back the health mutation", async () => {
  const row = await seed({ capabilityId: id("atomic-collision") });
  const eventId = `health:tenant:${tenantA}:NRDC-MOD-0030:${row.capabilityId}:2`;
  await prisma.platformEvent.create({
    data: {
      id: eventId,
      scopeKey: `tenant:${tenantB}`,
      tenantId: tenantB,
      sourceModule: "NRDC-MOD-0003",
      eventType: "platform.module_health.decision",
      eventVersion: 1,
      occurredAt: new Date("2026-09-12T09:01:00.000Z"),
      correlationId: id("collision"),
      envelope: { collision: true },
      createdAt: new Date(),
    },
  });
  await assert.rejects(
    health.transition(quarantine(row), {
      authority: authority({ capabilityId: row.capabilityId }),
    }),
    /Platform Event identity collision/,
  );
  const unchanged = await prisma.platformModuleHealth.findUnique({ where: { id: row.id } });
  assert.equal(unchanged.version, 1);
  assert.equal(unchanged.state, "FAILED");
});
