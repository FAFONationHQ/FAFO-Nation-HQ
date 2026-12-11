import assert from "node:assert/strict";
import { afterAll, beforeAll, test } from "vitest";
import { PrismaClient } from "@prisma/client";

import { PrismaTenantRepository, TenantPersistenceConflict } from "../../lib/foundation/prisma-tenant-repository.ts";
import { tenantAuthority } from "../../lib/foundation/tenant.ts";

const prisma = new PrismaClient();
const repository = new PrismaTenantRepository(prisma);
const prefix = `tenant-mod-0041-${process.pid}-${Date.now()}`;
const ids = [`${prefix}-fafo-shape`, `${prefix}-neutral-consumer`];

beforeAll(async () => {
  const [identity] = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity.database, process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test");
  assert.equal(identity.user, process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test");
  assert.equal(await prisma.tenant.count(), 0, "migration must bootstrap zero Tenant rows");
});

afterAll(async () => {
  await prisma.tenantMembership.deleteMany({ where: { tenantId: { in: ids } } });
  await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

test("exact normalized IDs persist identically for FAFO-shaped and neutral tenants", async () => {
  const first = await repository.provision({ tenantId: `  ${ids[0]}  `, status: "ACTIVE", provisioningReference: "test://explicit-provision/1" });
  const second = await repository.provision({ tenantId: ids[1], status: "ACTIVE", provisioningReference: "test://explicit-provision/2" });
  assert.equal(first.id, ids[0]);
  assert.equal(second.id, ids[1]);
  assert.deepEqual(tenantAuthority(first), { satisfied: true, tenantId: ids[0] });
  await assert.rejects(repository.provision({ tenantId: ids[0], status: "ACTIVE", provisioningReference: "test://duplicate" }), TenantPersistenceConflict);
  await assert.rejects(repository.provision({ tenantId: "  ", status: "ACTIVE", provisioningReference: "test://empty" }));
});

test("suspension retains identity and fails closed", async () => {
  const suspended = await repository.changeStatus({ tenantId: ids[0], status: "SUSPENDED", suspensionEffectiveAt: "2026-09-13T12:00:00.000Z", suspensionReason: "controlled test hold" });
  assert.equal(suspended.id, ids[0]);
  assert.deepEqual(tenantAuthority(suspended), { satisfied: false, reason: "SUSPENDED" });
  assert.equal((await repository.read(ids[0])).provisioningReference, "test://explicit-provision/1");
  assert.equal(await repository.changeStatus({ tenantId: `${prefix}-missing`, status: "ACTIVE" }), null);
});

test("Tenant introduces no bootstrap, customer authority, or legacy foreign keys", async () => {
  assert.equal(await prisma.tenantMembership.count({ where: { tenantId: { in: ids } } }), 0, "Tenant persistence must not create TenantMembership rows");
  const forbiddenTables = await prisma.$queryRawUnsafe("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND lower(table_name) = 'tenantroleassignment'");
  assert.deepEqual(forbiddenTables, []);
  const authenticationIdentity = await prisma.$queryRawUnsafe(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'AuthenticationIdentity'"
  );
  assert.deepEqual(authenticationIdentity, [{ table_name: "AuthenticationIdentity" }]);
  const authenticationMemberForeignKey = await prisma.$queryRawUnsafe(
    "SELECT 1 FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.constraint_schema = kcu.constraint_schema JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name AND tc.constraint_schema = ccu.constraint_schema WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public' AND tc.table_name = 'AuthenticationIdentity' AND kcu.column_name = 'memberId' AND ccu.table_schema = 'public' AND ccu.table_name = 'User' AND ccu.column_name = 'id'"
  );
  assert.equal(authenticationMemberForeignKey.length, 1, "authentication identity must reference canonical Member");
  const tenantForeignKeys = await prisma.$queryRawUnsafe("SELECT tc.table_name FROM information_schema.table_constraints tc JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.constraint_schema = tc.constraint_schema WHERE tc.constraint_type = 'FOREIGN KEY' AND ccu.table_schema = 'public' AND ccu.table_name = 'Tenant' ORDER BY tc.table_name");
  assert.deepEqual(tenantForeignKeys, [
    { table_name: "CatalogMappingAuthority" },
    { table_name: "CommunityMembershipCounter" },
    { table_name: "ProductArtworkQualification" },
    { table_name: "ProductCollection" },
    { table_name: "ProductCollectionMembership" },
    { table_name: "ProductDefinition" },
    { table_name: "ProductNationalEdition" },
    { table_name: "ProductSurface" },
    { table_name: "ProductVariant" },
    { table_name: "QualificationApplicabilityScope" },
    { table_name: "QualificationAuthority" },
    { table_name: "QualificationAuthorityEvent" },
    { table_name: "QualificationAuthorityOperation" },
    { table_name: "TenantMembership" },
  ], "only the exact authorized tenant-qualified authorities may reference canonical Tenant");
  const columns = await prisma.$queryRawUnsafe("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='Tenant' ORDER BY ordinal_position");
  assert.deepEqual(columns.map(({ column_name }) => column_name), ["id", "status", "provisioningReference", "suspensionEffectiveAt", "suspensionReason", "createdAt", "updatedAt"]);
});
