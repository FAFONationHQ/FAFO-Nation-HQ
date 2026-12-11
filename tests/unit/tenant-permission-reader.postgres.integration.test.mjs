import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { test } from "vitest";

import {
  PrismaTenantPermissionAuthority,
} from "../../lib/foundation/prisma-tenant-permission-authority.ts";

import {
  validateTenantPermissionEvidence,
} from "../../lib/foundation/tenant-permission-evidence.ts";

test("committed durable permission reader acceptance", async () => {
  const url = process.env.DATABASE_URL;

  assert.equal(
    url,
    "postgresql://pkg1b_test@127.0.0.1:55445/f09_l10r_regression_20261203",
  );

  const schema = "permission_reader_" +
    randomUUID().replaceAll("-", "");

  const observer = new PrismaClient();

  const isolatedUrl = new URL(url);
  isolatedUrl.searchParams.set("schema", schema);

  const writer = new PrismaClient({
    datasourceUrl: isolatedUrl.toString(),
  });

  const readerClient = new PrismaClient({
    datasourceUrl: isolatedUrl.toString(),
  });

  let created = false;
  let baseline;

  const q = name => `"${schema}"."${name}"`;

  async function publicBaseline() {
    return await observer.$queryRawUnsafe(`
      SELECT
        (SELECT count(*)::int FROM public."User") AS members,
        (SELECT count(*)::int FROM public."Tenant") AS tenants,
        (SELECT count(*)::int FROM public."TenantMembership") AS memberships,
        (SELECT count(*)::int FROM public."TenantPermissionGrant") AS grants,
        (SELECT count(*)::int FROM public."TenantPermissionGrantEvent") AS events,
        (SELECT count(*)::int FROM public."_prisma_migrations") AS migrations
    `);
  }

  const policy = {
    authorityId: "synthetic-reader-acceptance",
    authorityVersion: 1,
    maximumEvidenceAgeMs: 30000,
  };

  const reader = new PrismaTenantPermissionAuthority(
    readerClient,
    policy,
  );

  function query(overrides = {}) {
    return {
      tenantId: "tenant-a",
      memberId: "member-a",
      membershipId: "membership-a",
      permission: "catalog.operate",
      evaluatedAt: new Date().toISOString(),
      ...overrides,
    };
  }

  async function expectStatus(label, expected, overrides = {}) {
    const result = await validateTenantPermissionEvidence(
      query(overrides),
      reader,
    );

    assert.equal(result.status, expected, label);
    console.log(`PASS: ${label}`);

    return result;
  }

  async function issue(id, operationId) {
    const issuedAt = new Date(Date.now() - 1000);

    await writer.$transaction(async tx => {
      await tx.$executeRawUnsafe(
        "SET LOCAL TIME ZONE 'America/Los_Angeles'"
      );

      await tx.$executeRawUnsafe(`
        INSERT INTO ${q("TenantPermissionGrant")} (
          "tenantId","id","memberId","membershipId",
          "permission","state","version","issuedAt",
          "issuanceReference"
        ) VALUES (
          'tenant-a',$1,'member-a','membership-a',
          'catalog.operate','ACTIVE',0,
          ($2::timestamptz AT TIME ZONE 'UTC')::timestamp(3),
          'issue-ref'
        )
      `, id, issuedAt);

      await tx.$executeRawUnsafe(`
        INSERT INTO ${q("TenantPermissionGrantEvent")} (
          "tenantId","grantId","version","action",
          "operationId","subjectId","evidenceReference",
          "authorityReference","recordedAt"
        ) VALUES (
          'tenant-a',$1,0,'ISSUE',$2,'synthetic-issuer',
          'issue-ref','synthetic-authority',
          ($3::timestamptz AT TIME ZONE 'UTC')::timestamp(3)
        )
      `, id, operationId, issuedAt);

      await tx.$executeRawUnsafe(
        "SET CONSTRAINTS ALL IMMEDIATE"
      );
    });

    return issuedAt.toISOString();
  }

  try {
    const [identity] = await observer.$queryRawUnsafe(`
      SELECT current_database() AS db,
             current_user AS usr,
             inet_server_port() AS port
    `);

    assert.equal(identity.db, "f09_l10r_regression_20261203");
    assert.equal(identity.usr, "pkg1b_test");
    assert.equal(Number(identity.port), 55445);

    console.log("Protected database identity PASS");

    baseline = await publicBaseline();

    assert.deepEqual(baseline, [{
      members: 0,
      tenants: 0,
      memberships: 0,
      grants: 0,
      events: 0,
      migrations: 44,
    }]);

    await observer.$executeRawUnsafe(
      `CREATE SCHEMA "${schema}"`
    );

    created = true;

    const fixture = `
      SET search_path TO "${schema}", pg_catalog;

      CREATE TABLE "User" (
        "id" TEXT PRIMARY KEY,
        "status" TEXT NOT NULL,
        "suspensionEffectiveAt" TIMESTAMP(3),
        "suspensionReason" TEXT
      );

      CREATE TABLE "Tenant" (
        "id" TEXT PRIMARY KEY,
        "status" TEXT NOT NULL,
        "suspensionEffectiveAt" TIMESTAMP(3),
        "suspensionReason" TEXT
      );

      CREATE TABLE "TenantMembership" (
        "id" TEXT PRIMARY KEY,
        "memberId" TEXT NOT NULL REFERENCES "User"("id"),
        "tenantId" TEXT NOT NULL REFERENCES "Tenant"("id"),
        "status" TEXT NOT NULL,
        "suspensionEffectiveAt" TIMESTAMP(3),
        "suspensionReason" TEXT,
        UNIQUE ("memberId","tenantId")
      );

      INSERT INTO "User" VALUES
        ('member-a','ACTIVE',NULL,NULL),
        ('member-b','ACTIVE',NULL,NULL);

      INSERT INTO "Tenant" VALUES
        ('tenant-a','ACTIVE',NULL,NULL),
        ('tenant-b','ACTIVE',NULL,NULL);

      INSERT INTO "TenantMembership" VALUES
        ('membership-a','member-a','tenant-a','ACTIVE',NULL,NULL),
        ('membership-b','member-a','tenant-b','ACTIVE',NULL,NULL),
        ('membership-c','member-b','tenant-a','ACTIVE',NULL,NULL);
    `;

    const migration = readFileSync(
      "prisma/migrations/20260913013000_tenant_permission_grant/migration.sql",
      "utf8",
    );

    const setup = spawnSync("psql", [
      "-X", "-w",
      "-h", "127.0.0.1",
      "-p", "55445",
      "-U", "pkg1b_test",
      "-d", "f09_l10r_regression_20261203",
      "-v", "ON_ERROR_STOP=1",
    ], {
      input: fixture + "\n" + migration,
      encoding: "utf8",
      timeout: 30000,
    });

    console.log(setup.stdout || "");
    console.log(setup.stderr || "");

    assert.equal(setup.status, 0, setup.error?.message);

    for (const client of [writer, readerClient]) {
      const [row] = await client.$queryRawUnsafe(`
        SELECT current_schema() AS schema,
               current_database() AS db,
               current_user AS usr,
               inet_server_port() AS port
      `);

      assert.equal(row.schema, schema);
      assert.equal(row.db, identity.db);
      assert.equal(row.usr, identity.usr);
      assert.equal(Number(row.port), 55445);
    }

    console.log("Independent isolated connections verified");

    // Verify explicit UTC conversion across distinct session timezones.
    const sample = new Date("2026-12-06T03:52:54.510Z");

    for (const timezone of [
      "America/Los_Angeles",
      "UTC",
      "Asia/Tokyo",
    ]) {
      await writer.$transaction(async tx => {
        await tx.$queryRaw`
          SELECT set_config('TimeZone', ${timezone}, true)
        `;

        const [row] = await tx.$queryRaw`
          SELECT
            (${sample}::timestamptz AT TIME ZONE 'UTC')::timestamp(3)
              AS instant
        `;

        assert.equal(
          row.instant.toISOString(),
          sample.toISOString(),
        );
      });

      console.log(`PASS: exact UTC conversion under ${timezone}`);
    }

    await expectStatus(
      "membership alone cannot confer permission",
      "DENIED",
    );

    const issuedAt = await issue("grant-a", "issue-a");

    const result = await expectStatus(
      "independent reader recognizes committed issuance",
      "EVIDENCE_VALID",
    );

    assert.equal(result.evidence.grantId, "grant-a");
    assert.equal(result.evidence.grantVersion, 0);
    assert.equal(result.evidence.effectiveAt, issuedAt);

    console.log("PASS: exact durable grant evidence and UTC issuance instant");

    await expectStatus(
      "cross-tenant authority denied",
      "DENIED",
      { tenantId: "tenant-b", membershipId: "membership-b" },
    );

    await expectStatus(
      "cross-member authority denied",
      "DENIED",
      { memberId: "member-b", membershipId: "membership-c" },
    );

    await expectStatus(
      "incorrect membership denied",
      "DENIED",
      { membershipId: "membership-b" },
    );

    await expectStatus(
      "ungranted permission denied",
      "DENIED",
      { permission: "permission.manage" },
    );

    for (const [table, id] of [
      ["User", "member-a"],
      ["Tenant", "tenant-a"],
      ["TenantMembership", "membership-a"],
    ]) {
      await writer.$executeRawUnsafe(`
        UPDATE ${q(table)}
        SET "status"='SUSPENDED',
            "suspensionEffectiveAt"=
              (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::timestamp(3),
            "suspensionReason"='synthetic-suspension'
        WHERE "id"=$1
      `, id);

      await expectStatus(
        `committed ${table} suspension denies permission`,
        "DENIED",
      );

      await writer.$executeRawUnsafe(`
        UPDATE ${q(table)}
        SET "status"='ACTIVE',
            "suspensionEffectiveAt"=NULL,
            "suspensionReason"=NULL
        WHERE "id"=$1
      `, id);
    }

    const revokedAt = new Date();

    await writer.$transaction(async tx => {
      await tx.$executeRawUnsafe(
        "SET LOCAL TIME ZONE 'Asia/Tokyo'"
      );

      await tx.$executeRawUnsafe(`
        UPDATE ${q("TenantPermissionGrant")}
        SET "state"='REVOKED',
            "version"=1,
            "revokedAt"=
              ($1::timestamptz AT TIME ZONE 'UTC')::timestamp(3),
            "revocationReference"='revoke-ref'
        WHERE "tenantId"='tenant-a' AND "id"='grant-a'
      `, revokedAt);

      await tx.$executeRawUnsafe(`
        INSERT INTO ${q("TenantPermissionGrantEvent")} (
          "tenantId","grantId","version","action",
          "operationId","subjectId","evidenceReference",
          "authorityReference","recordedAt"
        ) VALUES (
          'tenant-a','grant-a',1,'REVOKE','revoke-a',
          'synthetic-issuer','revoke-ref','synthetic-authority',
          ($1::timestamptz AT TIME ZONE 'UTC')::timestamp(3)
        )
      `, revokedAt);

      await tx.$executeRawUnsafe(
        "SET CONSTRAINTS ALL IMMEDIATE"
      );
    });

    await expectStatus(
      "fresh read immediately denies committed revocation",
      "DENIED",
    );

    const [grant] = await observer.$queryRawUnsafe(`
      SELECT "issuedAt","revokedAt","state","version"
      FROM ${q("TenantPermissionGrant")}
      WHERE "tenantId"='tenant-a' AND "id"='grant-a'
    `);

    assert.equal(grant.issuedAt.toISOString(), issuedAt);
    assert.equal(grant.revokedAt.toISOString(), revokedAt.toISOString());
    assert.equal(grant.state, "REVOKED");
    assert.equal(grant.version, 1);

    console.log("PASS: exact committed UTC grant timestamps");

    const events = await observer.$queryRawUnsafe(`
      SELECT "grantId","version","action","operationId","recordedAt"
      FROM ${q("TenantPermissionGrantEvent")}
      ORDER BY "version"
    `);

    assert.deepEqual(
      events.map(({ recordedAt, ...event }) => ({
        ...event,
        recordedAt: recordedAt.toISOString(),
      })),
      [
        {
          grantId: "grant-a",
          version: 0,
          action: "ISSUE",
          operationId: "issue-a",
          recordedAt: issuedAt,
        },
        {
          grantId: "grant-a",
          version: 1,
          action: "REVOKE",
          operationId: "revoke-a",
          recordedAt: revokedAt.toISOString(),
        },
      ],
    );

    console.log("PASS: immutable committed audit history and exact UTC timestamps");

  } finally {
    try {
      await Promise.all([
        writer.$disconnect(),
        readerClient.$disconnect(),
      ]);

      if (created) {
        await observer.$executeRawUnsafe(
          `DROP SCHEMA "${schema}" CASCADE`
        );

        const [row] = await observer.$queryRawUnsafe(
          "SELECT count(*)::int AS count FROM pg_namespace WHERE nspname=$1",
          schema,
        );

        assert.equal(row.count, 0);

        console.log("Isolated schema cleanup PASS");
      }

      if (baseline !== undefined) {
        assert.deepEqual(await publicBaseline(), baseline);
        console.log("Public authority baseline preserved");
      }
    } finally {
      await observer.$disconnect();
    }
  }
}, 60000);
