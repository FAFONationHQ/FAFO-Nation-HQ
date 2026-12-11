import {
  lockAdministratorAuthority,
} from "../../lib/foundation/administrator-authority-lock.ts";

import {
  applyPermissionTransaction,
} from "../../lib/foundation/tenant-permission-transaction.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { test } from "vitest";





test("administrator durable authority locking acceptance", async () => {
  const url = process.env.DATABASE_URL;

  assert.equal(
    url,
    "postgresql://pkg1b_test@127.0.0.1:55445/f09_l10r_regression_20261203",
  );

  const schema = "administrator_lock_" +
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

  function operation(id, operationId, action = "ISSUE") {
    return {
      tenantId: "tenant-a",
      memberId: "member-a",
      membershipId: "membership-a",
      permission: "catalog.operate",
      grantId: id,
      operationId,
      action,
      expectedVersion: action === "ISSUE" ? null : 0,
    };
  }

  function provenance(reference, recordedAt) {
    return {
      subjectId: "synthetic-issuer",
      evidenceReference: reference,
      authorityReference: "synthetic-authority",
      recordedAt: recordedAt.toISOString(),
    };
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

    await observer.$executeRawUnsafe(`
      CREATE TABLE ${q("AuthenticationIdentity")} (
        "id" TEXT PRIMARY KEY,
        "memberId" TEXT NOT NULL,
        "provider" TEXT NOT NULL,
        "providerSubject" TEXT NOT NULL,
        "status" TEXT NOT NULL,
        "revokedAt" TIMESTAMP(3),
        "revocationReason" TEXT
      )
    `);

    await observer.$executeRawUnsafe(`
      INSERT INTO ${q("AuthenticationIdentity")}
      VALUES (
        'identity-a','member-a','synthetic',
        'subject-a','ACTIVE',NULL,NULL
      )
    `);

    const freshnessPolicy = {
      maximumAuthenticationAgeMs: 60000,
      maximumSessionVerificationAgeMs: 30000,
      maximumPermissionEvaluationAgeMs: 30000,
    };

    const adminOperation = {
      ...operation("admin-grant", "admin-issue"),
      permission: "permission.manage",
    };

    const issuedAt = new Date(Date.now() - 1000);

    function candidate() {
      const at = new Date().toISOString();
      const expiry = new Date(Date.now() + 20000).toISOString();

      return {
        tenantId: "tenant-a",
        memberId: "member-a",
        membershipId: "membership-a",
        identityId: "identity-a",
        permission: "permission.manage",
        evaluatedAt: at,
        session: {
          status: "VERIFIED",
          actorKind: "HUMAN",
          provider: "synthetic",
          providerSubject: "subject-a",
          authenticatedAt: at,
          verifiedAt: at,
          freshUntil: expiry,
          binding: {
            credentialFingerprint: "synthetic-fingerprint",
            evaluatedAt: at,
          },
        },
        grant: {
          status: "GRANTED",
          grantId: "admin-grant",
          grantVersion: 0,
          effectiveAt: issuedAt.toISOString(),
          freshUntil: expiry,
          binding: {
            tenantId: "tenant-a",
            memberId: "member-a",
            membershipId: "membership-a",
            permission: "permission.manage",
            evaluatedAt: at,
          },
        },
      };
    }

    async function check(expected, evidence = candidate()) {
      const result = await writer.$transaction(
        tx => lockAdministratorAuthority(
          tx, evidence, "tenant-a", freshnessPolicy,
        ),
        { isolationLevel: "Serializable" },
      );

      assert.equal(result.status, expected);
    }

    await check("DENIED");

    console.log("PASS: membership and identity alone cannot authorize");

    await writer.$transaction(
      tx => applyPermissionTransaction(
        tx,
        adminOperation,
        provenance("admin-issue-ref", issuedAt),
      ),
      { isolationLevel: "Serializable" },
    );

    for (const timezone of [
      "America/Los_Angeles",
      "UTC",
      "Asia/Tokyo",
    ]) {
      await writer.$transaction(async tx => {
        await tx.$queryRaw`
          SELECT set_config('TimeZone', ${timezone}, true)
        `;

        const result = await lockAdministratorAuthority(
          tx, candidate(), "tenant-a", freshnessPolicy,
        );

        assert.equal(
          result.status,
          "DURABLE_AUTHORITY_LOCKED",
        );
      }, { isolationLevel: "Serializable" });

      console.log(`PASS: exact authority under ${timezone}`);
    }

    const wrongIdentity = candidate();
    wrongIdentity.identityId = "other-identity";
    await check("DENIED", wrongIdentity);

    const wrongSubject = candidate();
    wrongSubject.session.providerSubject = "other-subject";
    await check("DENIED", wrongSubject);

    console.log("PASS: incorrect identity and subject denied");

    const mutations = [
      ["AuthenticationIdentity", "identity-a",
        `"status"='REVOKED',
         "revokedAt"=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
         "revocationReason"='synthetic-revocation'`,
        `"status"='ACTIVE',
         "revokedAt"=NULL,
         "revocationReason"=NULL`],

      ...[
        ["User", "member-a"],
        ["Tenant", "tenant-a"],
        ["TenantMembership", "membership-a"],
      ].map(([table, id]) => [
        table,
        id,
        `"status"='SUSPENDED',
         "suspensionEffectiveAt"=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
         "suspensionReason"='synthetic-suspension'`,
        `"status"='ACTIVE',
         "suspensionEffectiveAt"=NULL,
         "suspensionReason"=NULL`,
      ]),
    ];

    async function proveContention(table, mutate) {
      let competing;
      let competingError;
      let competingPid;

      await writer.$transaction(async tx => {
        const [holder] = await tx.$queryRaw`
          SELECT pg_backend_pid() AS pid
        `;

        const locked = await lockAdministratorAuthority(
          tx, candidate(), "tenant-a", freshnessPolicy,
        );

        assert.equal(
          locked.status,
          "DURABLE_AUTHORITY_LOCKED",
        );

        competing = readerClient.$transaction(async other => {
          const [row] = await other.$queryRaw`
            SELECT pg_backend_pid() AS pid
          `;

          competingPid = row.pid;

          await other.$executeRawUnsafe(
            "SET LOCAL lock_timeout = '8s'"
          );

          await mutate(other);
        }, { timeout: 12000 }).catch(error => {
          competingError = error;
        });

        const deadline = Date.now() + 4000;
        let blocked = false;

        while (Date.now() < deadline) {
          if (competingError) throw competingError;

          if (competingPid !== undefined) {
            const [state] = await observer.$queryRaw`
              SELECT ${holder.pid}::int =
                ANY(pg_blocking_pids(${competingPid}::int))
                AS blocked
            `;

            if (state.blocked) {
              blocked = true;
              break;
            }
          }

          await new Promise(resolve => setTimeout(resolve, 25));
        }

        assert.equal(
          blocked,
          true,
          `${table}: independent mutation must wait for authority lock`,
        );

        console.log(`PASS: ${table} concurrent mutation blocked`);

      }, {
        isolationLevel: "Serializable",
        timeout: 12000,
      }).finally(async () => {
        if (competing) await competing;
      });

      if (competingError) throw competingError;

      console.log(`PASS: ${table} mutation completed after lock release`);
    }

    for (const [table, id, suspend, restore] of mutations) {
      await proveContention(table, async tx => {
        const changed = await tx.$executeRawUnsafe(`
          UPDATE ${q(table)}
          SET ${suspend}
          WHERE "id"=$1
        `, id);

        assert.equal(changed, 1);
      });

      await check("DENIED");

      console.log(`PASS: committed ${table} change denies fresh authority`);

      // Isolated synthetic fixture restoration only.
      await observer.$executeRawUnsafe(`
        UPDATE ${q(table)}
        SET ${restore}
        WHERE "id"=$1
      `, id);

      await check("DURABLE_AUTHORITY_LOCKED");
    }

    await proveContention(
      "TenantPermissionGrant",
      async tx => {
        const receipt = await applyPermissionTransaction(
          tx,
          {
            ...adminOperation,
            operationId: "admin-revoke",
            action: "REVOKE",
            expectedVersion: 0,
          },
          provenance("admin-revoke-ref", new Date()),
        );

        assert.equal(receipt.status, "APPLIED_UNCOMMITTED");
      },
    );

    await check("DENIED");

    console.log("PASS: committed administrator revocation denies fresh authority");

    const [history] = await observer.$queryRawUnsafe(`
      SELECT count(*)::int AS count
      FROM ${q("TenantPermissionGrantEvent")}
      WHERE "grantId"='admin-grant'
    `);

    assert.equal(history.count, 2);

    console.log("PASS: exact administrator issuance and revocation history");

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
