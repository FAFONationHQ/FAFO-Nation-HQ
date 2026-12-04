import assert from "node:assert/strict";
import { afterAll, beforeAll, test } from "vitest";
import { PrismaClient } from "@prisma/client";

import { MemberPersistenceConflict, PrismaMemberRepository } from "../../lib/foundation/prisma-member-repository.ts";
import { memberAuthority } from "../../lib/domain/member.ts";

const prisma = new PrismaClient();
const repository = new PrismaMemberRepository(prisma);
const prefix = `member-mod-0036-${process.pid}-${Date.now()}`;
const ids = [`${prefix}-active`, `${prefix}-suspended`];

beforeAll(async () => {
  const [identity] = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity.database, process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test");
  assert.equal(identity.user, process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test");
  assert.equal(await prisma.user.count(), 0, "migration must bootstrap zero canonical Members");
});

afterAll(async () => {
  await prisma.tenantMembership.deleteMany({ where: { memberId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

test("provision and exact read preserve memberId, provenance, and non-authoritative profile data", async () => {
  const active = await repository.provision({ memberId: ids[0], actorKind: "HUMAN", email: `${ids[0]}@example.test`, status: "ACTIVE", provisioningReference: "test://qualified-human/1" });
  const suspended = await repository.provision({ memberId: ids[1], actorKind: "HUMAN", email: `${ids[1]}@example.test`, status: "SUSPENDED", provisioningReference: "test://explicit-hold/2", suspensionEffectiveAt: "2026-09-14T12:00:00.000Z", suspensionReason: "controlled test hold" });
  assert.equal(active.id, ids[0]);
  assert.equal(suspended.id, ids[1]);
  assert.equal((await repository.read(ids[0])).provisioningReference, "test://qualified-human/1");
  assert.deepEqual(memberAuthority(active), { satisfied: true, memberId: ids[0] });
  assert.deepEqual(memberAuthority(suspended), { satisfied: false, reason: "SUSPENDED" });
  await assert.rejects(repository.provision({ memberId: ids[0], actorKind: "HUMAN", email: "duplicate@example.test", status: "ACTIVE", provisioningReference: "test://duplicate" }), MemberPersistenceConflict);
  await assert.rejects(repository.read(` ${ids[0]}`));
});

test("status transitions preserve identity and reactivation clears suspension evidence", async () => {
  const held = await repository.changeStatus({ memberId: ids[0], status: "SUSPENDED", suspensionEffectiveAt: "2026-09-14T13:00:00.000Z", suspensionReason: "qualification expired" });
  assert.deepEqual(memberAuthority(held), { satisfied: false, reason: "SUSPENDED" });
  const active = await repository.changeStatus({ memberId: ids[0], status: "ACTIVE" });
  assert.deepEqual(memberAuthority(active), { satisfied: true, memberId: ids[0] });
  assert.equal(active.suspensionEffectiveAt, undefined);
  assert.equal(active.suspensionReason, undefined);
  assert.equal(await repository.changeStatus({ memberId: `${prefix}-missing`, status: "ACTIVE" }), null);
});

test("role, contact fields, and Member ACTIVE create zero downstream authority", async () => {
  await prisma.user.update({ where: { id: ids[0] }, data: { role: "OWNER_OPERATOR", callsign: "authority-looking" } });
  const row = await prisma.user.findUniqueOrThrow({ where: { id: ids[0] } });
  const decision = memberAuthority({ ...row, permissions: ["system.administer"], tenantId: "tenant-a", membership: true, galleryAccess: true });
  assert.deepEqual(decision, { satisfied: true, memberId: ids[0] });
  assert.equal("permissions" in decision, false);
  assert.equal(await prisma.tenantMembership.count({ where: { memberId: { in: ids } } }), 0, "Member persistence must not create TenantMembership rows");
  const forbiddenTables = await prisma.$queryRawUnsafe("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND lower(table_name) = 'tenantroleassignment'");
  assert.deepEqual(forbiddenTables, []);
  assert.deepEqual(Object.getOwnPropertyNames(PrismaMemberRepository.prototype).sort(), ["changeStatus", "constructor", "provision", "read"]);
});
