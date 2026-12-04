import assert from "node:assert/strict";
import { afterAll, beforeAll, test } from "vitest";
import { PrismaClient } from "@prisma/client";

import { PrismaMemberRepository } from "../../lib/foundation/prisma-member-repository.ts";
import { PrismaTenantRepository } from "../../lib/foundation/prisma-tenant-repository.ts";
import { PrismaTenantMembershipRepository, TenantMembershipPersistenceConflict, TenantMembershipPrerequisiteNotEstablished } from "../../lib/foundation/prisma-tenant-membership-repository.ts";

const prisma = new PrismaClient();
const members = new PrismaMemberRepository(prisma);
const tenants = new PrismaTenantRepository(prisma);
const repository = new PrismaTenantMembershipRepository(prisma);
const prefix = `mod0043-${process.pid}-${Date.now()}`;
const memberIds = [`${prefix}-member-a`, `${prefix}-member-b`];
const tenantIds = [`${prefix}-tenant-a`, `${prefix}-tenant-b`];
const provision = (memberId, tenantId, status = "ACTIVE") => ({ memberId, tenantId, status, provisioningReference: `test://mod-0043/${memberId}/${tenantId}`, ...(status === "SUSPENDED" ? { suspensionEffectiveAt: "2026-09-15T12:00:00.000Z", suspensionReason: "synthetic hold" } : {}) });

beforeAll(async () => {
  const [identity] = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity.database, process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test");
  assert.equal(identity.user, process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test");
  assert.equal(await prisma.tenantMembership.count(), 0, "migration must create zero automatic memberships");
  for (const memberId of memberIds) await members.provision({ memberId, actorKind: "HUMAN", email: `${memberId}@example.test`, status: "ACTIVE", provisioningReference: "test://mod-0043/member" });
  for (const tenantId of tenantIds) await tenants.provision({ tenantId, status: "ACTIVE", provisioningReference: "test://mod-0043/tenant" });
  assert.equal(await prisma.tenantMembership.count(), 0, "Member and Tenant existence must not create memberships");
});

afterAll(async () => {
  await prisma.tenantMembership.deleteMany({ where: { memberId: { in: memberIds } } });
  await prisma.user.deleteMany({ where: { id: { in: memberIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await prisma.$disconnect();
});

test("provisions exact ACTIVE and SUSPENDED memberships with compound and opaque reads", async () => {
  const active = await repository.provision(provision(memberIds[0], tenantIds[0]));
  const suspended = await repository.provision(provision(memberIds[0], tenantIds[1], "SUSPENDED"));
  assert.equal((await repository.read(memberIds[0], tenantIds[0])).id, active.id);
  assert.equal((await repository.readById(suspended.id)).suspensionReason, "synthetic hold");
  assert.equal(await repository.read(memberIds[1], tenantIds[1]), null);
});

test("pair uniqueness, distinct pairs, restrictive FKs, and lifecycle checks persist", async () => {
  await assert.rejects(repository.provision(provision(memberIds[0], tenantIds[0])), TenantMembershipPersistenceConflict);
  const distinct = await repository.provision(provision(memberIds[1], tenantIds[0]));
  assert.equal(distinct.memberId, memberIds[1]);
  await assert.rejects(repository.provision(provision(`${prefix}-missing-member`, tenantIds[0])), TenantMembershipPrerequisiteNotEstablished);
  await assert.rejects(repository.provision(provision(memberIds[0], `${prefix}-missing-tenant`)), TenantMembershipPrerequisiteNotEstablished);
  await assert.rejects(prisma.user.delete({ where: { id: memberIds[0] } }));
  await assert.rejects(prisma.tenant.delete({ where: { id: tenantIds[0] } }));
  await assert.rejects(prisma.tenantMembership.create({ data: { memberId: memberIds[1], tenantId: tenantIds[1], status: "ACTIVE", provisioningReference: "test://contradictory", suspensionEffectiveAt: new Date(), suspensionReason: "not allowed" } }));
});

test("lifecycle transition clears current suspension evidence and concurrent pair provision admits one", async () => {
  const active = await repository.read(memberIds[0], tenantIds[0]);
  const held = await repository.changeStatus({ membershipId: active.id, status: "SUSPENDED", suspensionEffectiveAt: "2026-09-15T13:00:00.000Z", suspensionReason: "hold" });
  assert.equal(held.status, "SUSPENDED");
  const restored = await repository.changeStatus({ membershipId: active.id, status: "ACTIVE" });
  assert.equal(restored.suspensionEffectiveAt, undefined);
  const attempts = await Promise.allSettled([repository.provision(provision(memberIds[1], tenantIds[1])), repository.provision(provision(memberIds[1], tenantIds[1]))]);
  assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(await prisma.tenantMembership.count({ where: { memberId: memberIds[1], tenantId: tenantIds[1] } }), 1);
});