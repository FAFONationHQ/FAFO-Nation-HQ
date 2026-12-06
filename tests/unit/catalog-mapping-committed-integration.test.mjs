import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { test } from "vitest";
import { PrismaClient } from "@prisma/client";
import {
  InternalCatalogMappingTransactionOwner,
} from "../../lib/foundation/catalog-mapping-transaction-owner.ts";

test("committed mapping integration in isolated PostgreSQL schema", async () => {
  const baseUrl =
    "postgresql://pkg1b_test@127.0.0.1:55445/f09_l10r_regression_20261203";

  const admin = new PrismaClient({
    datasources: { db: { url: baseUrl } },
  });

  const schema = `mapping_commit_${randomUUID().replaceAll("-", "")}`;
  let client;
  let observer;
  let created = false;
  let baseline;

  async function publicCounts() {
    const [row] = await admin.$queryRawUnsafe(`
      SELECT
        (SELECT count(*) FROM public."Tenant") AS tenants,
        (SELECT count(*) FROM public."CatalogMappingAuthority") AS mappings,
        (SELECT count(*) FROM public."CatalogMappingAuthorityEvent") AS events
    `);
    return row;
  }

  try {
    const [identity] = await admin.$queryRawUnsafe(
      "SELECT current_database() AS db, current_user AS usr, inet_server_port() AS port"
    );

    assert.equal(identity.db, "f09_l10r_regression_20261203");
    assert.equal(identity.usr, "pkg1b_test");
    assert.equal(Number(identity.port), 55445);

    baseline = await publicCounts();

    await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    created = true;

    const url = `${baseUrl}?schema=${schema}`;

    client = new PrismaClient({
      datasources: { db: { url } },
    });

    observer = new PrismaClient({
      datasources: { db: { url } },
    });

    for (const connection of [client, observer]) {
      const [location] = await connection.$queryRawUnsafe(
        "SELECT current_schema() AS schema"
      );
      assert.equal(location.schema, schema);
    }

    const migration = readFileSync(
      "prisma/migrations/20260913012000_catalog_mapping_authority/migration.sql",
      "utf8",
    );

    const functions = await admin.$queryRawUnsafe(`
      SELECT pg_get_functiondef(p.oid) AS definition
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname = 'gallery_authority_provenance_is_valid'
    `);

    assert.equal(functions.length, 1);

    const validator = functions[0].definition.replace(
      /CREATE OR REPLACE FUNCTION public\./,
      `CREATE OR REPLACE FUNCTION "${schema}".`,
    ).trimEnd();

    assert.notEqual(validator, functions[0].definition.trimEnd());

    // pg_get_functiondef does not guarantee a trailing semicolon.
    const terminatedValidator = validator.endsWith(";")
      ? validator
      : validator + ";";

    const setup = `
      BEGIN;
      SET LOCAL search_path TO "${schema}";

      CREATE TYPE "${schema}"."TenantStatus"
        AS ENUM ('ACTIVE', 'SUSPENDED');

      CREATE TABLE "${schema}"."Tenant" (
        "id" TEXT PRIMARY KEY,
        "status" "${schema}"."TenantStatus" NOT NULL,
        "provisioningReference" TEXT NOT NULL,
        "suspensionEffectiveAt" TIMESTAMP(3),
        "suspensionReason" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL,
        "updatedAt" TIMESTAMP(3) NOT NULL
      );

      ${terminatedValidator}

      ${migration}

      COMMIT;
    `;

    assert.equal(/\bpublic\s*\./i.test(setup), false);

    execFileSync("psql", [
      "-X", "-w",
      "-h", "127.0.0.1",
      "-p", "55445",
      "-U", "pkg1b_test",
      "-d", "f09_l10r_regression_20261203",
      "-v", "ON_ERROR_STOP=1",
    ], {
      input: setup,
      encoding: "utf8",
      timeout: 30000,
      stdio: ["pipe", "pipe", "pipe"],
    });

    console.log("Isolated SQL installation PASS");

    const tenantId = "committed-fixture-tenant";

    await client.tenant.create({
      data: {
        id: tenantId,
        status: "ACTIVE",
        provisioningReference: "committed-integration-fixture",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    let calls = 0;
    let decision;

    const authority = {
      async evaluate(query) {
        calls += 1;
        decision = {
          status: "APPROVED",
          authorityId: "synthetic-authority",
          authorityVersion: 1,
          approvalId: "synthetic-approval",
          approvalVersion: 1,
          approvedAt: new Date(Date.now() - 60000).toISOString(),
          freshUntil: new Date(Date.now() + 60000).toISOString(),
          binding: { ...query },
        };
        return decision;
      },
    };

    const owner = new InternalCatalogMappingTransactionOwner(
      client,
      authority,
    );

    const provenance = {
      evidenceReference: "synthetic-evidence",
      authorityReference: "synthetic-authority",
    };

    for (const kind of [
      "EDITOR_PRODUCT_BINDING",
      "STATIC_PRESENTATION",
    ]) {
      const operation = {
        tenantId,
        kind,
        scope: { productId: "fixture-product" },
        mappingId: `original-${kind}`,
        operationId: `establish-${kind}`,
        subjectId: "synthetic-subject",
        action: "ESTABLISH",
        expectedVersion: null,
        replacementId: null,
        mappingPayload: { syntheticFixture: true },
        dependencyProvenance: [{ reference: "fixture-dependency" }],
      };

      const before = calls;
      const established = await owner.execute(operation, provenance);

      assert.equal(established.status, "COMMITTED");
      assert.equal(established.receipt.status, "APPLIED");
      assert.equal(calls, before + 1);

      const stored =
        await observer.catalogMappingAuthorityEvent.findUnique({
          where: {
            tenantId_operationId: {
              tenantId,
              operationId: operation.operationId,
            },
          },
        });

      assert.ok(stored);
      assert.deepEqual(stored.approvalEvidence, decision);

      const replay = await owner.execute(operation, provenance);

      assert.equal(replay.status, "COMMITTED");
      assert.equal(replay.receipt.status, "REPLAYED");
      assert.equal(replay.receipt.eventId, established.receipt.eventId);

      const deniedOwner = new InternalCatalogMappingTransactionOwner(
        client,
        { async evaluate() { return { status: "DENIED" }; } },
      );

      const replacement = {
        ...operation,
        action: "SUPERSEDE",
        operationId: `supersede-${kind}`,
        expectedVersion: 0,
        replacementId: `replacement-${kind}`,
      };

      const denied = await deniedOwner.execute(replacement, provenance);

      assert.equal(denied.status, "APPROVAL_DENIED");

      const collision = {
        ...operation,
        scope: { productId: "collision-product" },
        mappingId: `collision-${kind}`,
        operationId: `collision-establish-${kind}`,
      };

      const collisionCreated = await owner.execute(collision, provenance);

      assert.equal(collisionCreated.status, "COMMITTED");

      const beforeFailure =
        await observer.catalogMappingAuthorityEvent.count({
          where: { tenantId, kind },
        });

      const failed = await owner.execute({
        ...replacement,
        operationId: `failed-replacement-${kind}`,
        replacementId: collision.mappingId,
      }, provenance);

      assert.equal(failed.status, "TRANSACTION_UNCONFIRMED");

      const preserved =
        await observer.catalogMappingAuthority.findUnique({
          where: {
            tenantId_id: {
              tenantId,
              id: operation.mappingId,
            },
          },
        });

      assert.equal(preserved.state, "ACTIVE");
      assert.equal(preserved.version, 0);

      assert.equal(
        await observer.catalogMappingAuthorityEvent.count({
          where: { tenantId, kind },
        }),
        beforeFailure,
      );

      const superseded = await owner.execute(replacement, provenance);

      assert.equal(superseded.status, "COMMITTED");
      assert.equal(superseded.receipt.resultingState, "SUPERSEDED");

      const events =
        await observer.catalogMappingAuthorityEvent.findMany({
          where: {
            tenantId,
            kind,
            OR: [
              { operationId: replacement.operationId },
              { mappingId: replacement.replacementId },
            ],
          },
        });

      assert.equal(events.length, 2);
      assert.equal(events[0].transactionMarker, events[1].transactionMarker);

      for (const event of events) {
        assert.deepEqual(event.approvalEvidence, decision);
      }

      console.log(`${kind}: committed evidence and replay PASS`);
      console.log(`${kind}: failed replacement rollback PASS`);
      console.log(`${kind}: committed atomic replacement PASS`);
    }
  } finally {
    try {
      if (observer) await observer.$disconnect();
      if (client) await client.$disconnect();

      if (created) {
        await admin.$executeRawUnsafe(
          `DROP SCHEMA "${schema}" CASCADE`,
        );

        const remaining = await admin.$queryRawUnsafe(
          "SELECT nspname FROM pg_namespace WHERE nspname = $1",
          schema,
        );

        assert.equal(remaining.length, 0);
        console.log("Isolated schema cleanup PASS");
      }

      if (baseline) {
        assert.deepEqual(await publicCounts(), baseline);
        console.log("Public data baseline preserved");
      }
    } finally {
      await admin.$disconnect();
    }
  }
}, 90000);