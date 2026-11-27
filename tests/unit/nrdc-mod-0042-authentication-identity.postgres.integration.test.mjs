import assert from "node:assert/strict";
import { afterAll, beforeAll, test } from "vitest";
import { PrismaClient } from "@prisma/client";

import {
  AuthenticationIdentityMemberNotEstablished,
  AuthenticationIdentityPersistenceConflict,
  PrismaAuthenticationIdentityRepository,
} from "../../lib/foundation/prisma-authentication-identity-repository.ts";
import { PrismaMemberRepository } from "../../lib/foundation/prisma-member-repository.ts";

const prisma = new PrismaClient();
const repository = new PrismaAuthenticationIdentityRepository(prisma);
const members = new PrismaMemberRepository(prisma);
const prefix = `mod0042-${process.pid}-${Date.now()}`;
const memberIds = [`${prefix}-member-a`, `${prefix}-member-b`];
const linkedKeys = ["primary", "secondary", "concurrent"];
const assertion = (providerSubject) => ({
  actorKind: "HUMAN",
  purpose: "CUSTOMER_AUTHENTICATION",
  provider: "synthetic.adapter",
  providerSubject,
  verifiedAt: "2026-09-14T12:00:00.000Z",
  verificationReference: `test-proof://${providerSubject}`,
});

beforeAll(async () => {
  const [identity] = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity.database, process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test");
  assert.equal(identity.user, process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test");
  assert.equal(await prisma.authenticationIdentity.count(), 0, "migration must create zero automatic mappings");
  for (const memberId of memberIds) {
    await members.provision({ memberId, actorKind: "HUMAN", email: `${memberId}@example.test`, status: "ACTIVE", provisioningReference: "test://mod-0042/member" });
  }
});

afterAll(async () => {
  await prisma.authenticationIdentity.deleteMany({ where: { memberId: { in: memberIds } } });
  await prisma.user.deleteMany({ where: { id: { in: memberIds } } });
  await prisma.$disconnect();
});

test("exact links and multiple mappings preserve provider-local identity for one canonical member", async () => {
  const first = await repository.link({ memberId: memberIds[0], assertion: assertion(linkedKeys[0]) });
  const second = await repository.link({ memberId: memberIds[0], assertion: assertion(linkedKeys[1]) });
  assert.equal(first.provider, "synthetic.adapter");
  assert.equal(first.providerSubject, "primary");
  assert.equal(second.memberId, memberIds[0]);
  assert.equal((await repository.listForMember(memberIds[0])).length, 2);
  assert.equal((await repository.resolve("synthetic.adapter", "primary")).memberId, memberIds[0]);
  assert.deepEqual(await repository.resolve("synthetic.adapter", "Primary"), { established: false, reason: "NOT_ESTABLISHED" });
});

test("composite uniqueness prevents duplicate links and reassignment to another member", async () => {
  await assert.rejects(repository.link({ memberId: memberIds[0], assertion: assertion("primary") }), AuthenticationIdentityPersistenceConflict);
  await assert.rejects(repository.link({ memberId: memberIds[1], assertion: assertion("primary") }), AuthenticationIdentityPersistenceConflict);
});

test("revocation retains evidence, fails resolution closed, and exposes no reactivation", async () => {
  const revoked = await repository.revoke({ provider: "synthetic.adapter", providerSubject: "primary", revokedAt: "2026-09-14T13:00:00.000Z", revocationReason: "synthetic compromise" });
  assert.equal(revoked.established, false);
  assert.equal(revoked.reason, "REVOKED");
  assert.equal(revoked.identity.revocationReason, "synthetic compromise");
  assert.equal((await repository.resolve("synthetic.adapter", "primary")).reason, "REVOKED");
  assert.equal((await repository.revoke({ provider: "synthetic.adapter", providerSubject: "primary", revokedAt: "2026-09-14T14:00:00.000Z", revocationReason: "cannot overwrite terminal evidence" })).identity.revokedAt, "2026-09-14T13:00:00.000Z");
});

test("member FK is required and restrictive while lifecycle constraints reject contradictory evidence", async () => {
  await assert.rejects(repository.link({ memberId: `${prefix}-missing`, assertion: assertion("missing-member") }), AuthenticationIdentityMemberNotEstablished);
  await assert.rejects(prisma.user.delete({ where: { id: memberIds[0] } }));
  await assert.rejects(prisma.authenticationIdentity.create({ data: {
    memberId: memberIds[1], provider: "synthetic.adapter", providerSubject: "contradictory", status: "ACTIVE",
    verifiedAt: new Date("2026-09-14T12:00:00.000Z"), verificationReference: "test-proof://contradictory",
    revokedAt: new Date("2026-09-14T13:00:00.000Z"), revocationReason: "not allowed",
  } }));
});

test("a concurrent duplicate attempt admits exactly one mapping", async () => {
  const attempts = await Promise.allSettled([
    repository.link({ memberId: memberIds[0], assertion: assertion(linkedKeys[2]) }),
    repository.link({ memberId: memberIds[1], assertion: assertion(linkedKeys[2]) }),
  ]);
  assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(attempts.filter(({ status }) => status === "rejected").length, 1);
  assert.equal(await prisma.authenticationIdentity.count({ where: { provider: "synthetic.adapter", providerSubject: linkedKeys[2] } }), 1);
});
