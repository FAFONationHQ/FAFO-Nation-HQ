import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "vitest";
import { PrismaClient } from "@prisma/client";
import {
  PrismaCatalogMappingAuthorityRepository,
} from "../../lib/foundation/prisma-catalog-mapping-authority-repository.ts";

async function verifyIdentity(client) {
  const [identity] = await client.$queryRawUnsafe(
    "SELECT current_database() AS db, current_user AS usr, inet_server_port() AS port"
  );
  assert.equal(identity.db, "f09_l10r_regression_20261203");
  assert.equal(identity.usr, "pkg1b_test");
  assert.equal(Number(identity.port), 55445);
}

test("protected PostgreSQL mapping reader accepts both durable mapping kinds", async () => {
  const client = new PrismaClient();
  const tenantId = `mapping-reader-${randomUUID()}`;
  const foreignTenantId = `mapping-reader-${randomUUID()}`;
  const scopeKey = "live-reader-scope";
  const scope = { syntheticFixture: true };
  const rollback = new Error("Intentional fixture rollback");

  try {
    await verifyIdentity(client);

    const baseline = [
      await client.tenant.count(),
      await client.catalogMappingAuthority.count(),
      await client.catalogMappingAuthorityEvent.count(),
    ];

    const repository =
      new PrismaCatalogMappingAuthorityRepository(client);

    const kinds = [
      "EDITOR_PRODUCT_BINDING",
      "STATIC_PRESENTATION",
    ];

    for (const kind of kinds) {
      assert.deepEqual(
        await repository.readScope(tenantId, kind, scopeKey, scope),
        { status: "NOT_FOUND", records: [] },
      );
    }

    let accepted = 0;

    try {
      await client.$transaction(async (tx) => {
        await verifyIdentity(tx);
        const time = new Date();

        await tx.tenant.create({
          data: {
            id: tenantId,
            status: "ACTIVE",
            provisioningReference: "mapping-reader-test",
            createdAt: time,
            updatedAt: time,
          },
        });

        const transactionalReader =
          new PrismaCatalogMappingAuthorityRepository({
            async $transaction(callback, options) {
              assert.equal(options.isolationLevel, "RepeatableRead");
              return callback(tx);
            },
          });

        for (const kind of kinds) {
          // Restore the certified deferred enforcement mode
          // before beginning each aggregate/event pair.
          await tx.$executeRawUnsafe(
            "SET CONSTRAINTS ALL DEFERRED"
          );

          const id = `mapping-${kind.toLowerCase()}`;

          await tx.catalogMappingAuthority.create({
            data: {
              tenantId,
              id,
              kind,
              scopeKey,
              scope,
              state: "ACTIVE",
              version: 0,
              createdAt: time,
              updatedAt: time,
            },
          });

          await tx.catalogMappingAuthorityEvent.create({
            data: {
              tenantId,
              id: `event-${kind.toLowerCase()}`,
              mappingId: id,
              kind,
              operationId: `operation-${kind.toLowerCase()}`,
              requestFingerprint: "a".repeat(64),
              subjectId: "synthetic-reader-subject",
              action: "ESTABLISH",
              resultingState: "ACTIVE",
              resultingVersion: 0,
              mappingPayload: {
                syntheticFixture: true,
              },
              approvalEvidence: {
                syntheticFixture: true,
                reference: "test-approval",
              },
              dependencyProvenance: [{
                syntheticFixture: true,
                reference: "test-dependency",
              }],
              provenance: {
                evidenceReference: "reader-test-evidence",
                authorityReference: "reader-test-authority",
                recordedAt: time.toISOString(),
              },
              createdAt: time,
            },
          });

          // Require all deferred checks to pass before reading.
          await tx.$executeRawUnsafe(
            "SET CONSTRAINTS ALL IMMEDIATE"
          );

          const result =
            await transactionalReader.readScope(
              tenantId, kind, scopeKey, scope
            );

          assert.equal(result.status, "FOUND");
          assert.equal(result.records.length, 1);
          assert.equal(result.records[0].mapping.id, id);
          assert.equal(result.records[0].mapping.version, 0);
          assert.equal(result.records[0].mapping.kind, kind);
          assert.equal(result.records[0].governingEvent.action, "ESTABLISH");
          assert.equal(result.records[0].governingEvent.mappingId, id);

          assert.deepEqual(
            await transactionalReader.readScope(
              foreignTenantId, kind, scopeKey, scope
            ),
            { status: "NOT_FOUND", records: [] },
          );

          assert.deepEqual(
            await transactionalReader.readScope(
              tenantId, kind, scopeKey,
              { syntheticFixture: false }
            ),
            { status: "INVALID", records: [] },
          );

          assert.deepEqual(
            await transactionalReader.readScope(
              tenantId, kind, "missing-scope", scope
            ),
            { status: "NOT_FOUND", records: [] },
          );

          accepted += 1;
          console.log(`${kind}: live snapshot and isolation PASS`);
        }

        throw rollback;

      }, {
        isolationLevel: "RepeatableRead",
        timeout: 30000,
      });

      assert.fail("Fixture transaction unexpectedly committed");
    } catch (error) {
      if (error !== rollback) throw error;
    }

    assert.equal(accepted, 2);

    assert.equal(
      await client.tenant.count({ where: { id: tenantId } }),
      0,
    );

    assert.equal(
      await client.catalogMappingAuthority.count({ where: { tenantId } }),
      0,
    );

    assert.equal(
      await client.catalogMappingAuthorityEvent.count({ where: { tenantId } }),
      0,
    );

    assert.deepEqual([
      await client.tenant.count(),
      await client.catalogMappingAuthority.count(),
      await client.catalogMappingAuthorityEvent.count(),
    ], baseline);

    console.log("Fixture rollback and baseline preservation PASS");

  } finally {
    await client.$disconnect();
  }
}, 45000);