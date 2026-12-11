import {
  createPrivilegedAdministratorTransactionOwner,
} from "../../lib/foundation/privileged-administrator-composition.ts";

import {
  applyPermissionTransaction,
} from "../../lib/foundation/tenant-permission-transaction.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { test } from "vitest";





test("privileged administrator committed transaction acceptance", async () => {
  const url = process.env.DATABASE_URL;

  assert.equal(
    url,
    "postgresql://pkg1b_test@127.0.0.1:55445/f09_l10r_regression_20261203",
  );

  const schema = "privileged_administrator_" +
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

    await writer.$transaction(
      tx => applyPermissionTransaction(
        tx,
        adminOperation,
        provenance("admin-issue-ref", issuedAt),
      ),
      { isolationLevel: "Serializable" },
    );

    let mode = "valid";
    let permissionGranted = true;
    let identityCalls = 0;

    const dependencies = {
      identities: {
        async resolve(provider, subject) {
          identityCalls++;

          const [record] = await readerClient.$queryRawUnsafe(
            `SELECT * FROM ${q("AuthenticationIdentity")}
             WHERE "provider"=$1 AND "providerSubject"=$2`,
            provider,
            subject,
          );

          if (!record || record.status !== "ACTIVE") {
            return {
              established: false,
              reason: "NOT_ESTABLISHED",
            };
          }

          return {
            established: true,
            memberId: record.memberId,
            identity: {
              id: record.id,
              memberId: record.memberId,
              provider: record.provider,
              providerSubject: record.providerSubject,
              status: record.status,
            },
          };
        },
      },
      members: {
        async read(id) {
          const [record] = await readerClient.$queryRawUnsafe(
            `SELECT "id","status" FROM ${q("User")}
             WHERE "id"=$1`,
            id,
          );

          return record ?? null;
        },
      },
      tenants: {
        async read(id) {
          const [record] = await readerClient.$queryRawUnsafe(
            `SELECT "id","status" FROM ${q("Tenant")}
             WHERE "id"=$1`,
            id,
          );

          return record ?? null;
        },
      },
      memberships: {
        async read(memberId, tenantId) {
          const [record] = await readerClient.$queryRawUnsafe(
            `SELECT "id","memberId","tenantId","status"
             FROM ${q("TenantMembership")}
             WHERE "memberId"=$1 AND "tenantId"=$2`,
            memberId,
            tenantId,
          );

          return record ?? null;
        },
      },
      permissions: {
        async evaluate(query) {
          if (!permissionGranted) {
            return { status: "DENIED" };
          }

          const [record] = await readerClient.$queryRawUnsafe(
            `SELECT "id","state","version"
             FROM ${q("TenantPermissionGrant")}
             WHERE "tenantId"=$1
               AND "memberId"=$2
               AND "membershipId"=$3
               AND "permission"=$4`,
            query.tenantId,
            query.memberId,
            query.membershipId,
            query.permission,
          );

          if (!record || record.state !== "ACTIVE") {
            return { status: "DENIED" };
          }

          return {
            status: "GRANTED",
            authorityId: "synthetic-permission-authority",
            authorityVersion: 1,
            grantId: record.id,
            grantVersion: record.version,
            effectiveAt: issuedAt.toISOString(),
            freshUntil: new Date(
              Date.parse(query.evaluatedAt) + 20000,
            ).toISOString(),
            binding: { ...query },
          };
        },
      },
      freshnessPolicy,
    };

    const observationAuthority = {
      async observe(query) {
        if (
          query.credential !== "synthetic-admin-credential"
          || mode === "revoked"
        ) {
          return { status: "DENIED" };
        }

        if (mode === "unavailable") {
          return { status: "UNAVAILABLE" };
        }

        const at = Date.parse(query.binding.evaluatedAt);
        const first = new Date(at - 1000).toISOString();

        const shared = {
          provider: "synthetic",
          providerSubject: "subject-a",
          sessionId: "synthetic-session",
          authorityId: "synthetic-session-authority",
          authorityVersion: 1,
          binding: { ...query.binding },
        };

        const factors = {
          ...shared,
          firstFactorVerifiedAt: first,
          secondFactorVerifiedAt:
            new Date(at - 500).toISOString(),
        };

        if (mode === "missing-mfa") {
          delete factors.secondFactorVerifiedAt;
        }

        if (mode === "stale-mfa") {
          factors.secondFactorVerifiedAt =
            new Date(at - 120000).toISOString();
        }

        if (mode === "wrong-session") {
          factors.sessionId = "different-session";
        }

        return {
          status: "VERIFIED",
          session: {
            ...shared,
            status: "VERIFIED",
            actorKind: "HUMAN",
            verificationReference: "synthetic-mfa-reference",
            authenticatedAt: first,
            verifiedAt: query.binding.evaluatedAt,
            freshUntil: new Date(at + 20000).toISOString(),
          },
          factors,
        };
      },
    };

    const owner = createPrivilegedAdministratorTransactionOwner(
      writer,
      dependencies,
      observationAuthority,
      {
        maximumFirstFactorAgeMs: 300000,
        maximumSecondFactorAgeMs: 120000,
      },
    );

    const credential = "synthetic-admin-credential";

    const target = operation(
      "mfa-managed-grant",
      "mfa-managed-issue",
    );

    async function inspectTarget() {
      const grants = await observer.$queryRawUnsafe(`
        SELECT * FROM ${q("TenantPermissionGrant")}
        WHERE "tenantId"='tenant-a'
          AND "id"='mfa-managed-grant'
      `);

      const events = await observer.$queryRawUnsafe(`
        SELECT * FROM ${q("TenantPermissionGrantEvent")}
        WHERE "tenantId"='tenant-a'
          AND "grantId"='mfa-managed-grant'
        ORDER BY "version"
      `);

      return { grants, events };
    }

    for (const [scenario, expected] of [
      ["missing-mfa", "DENIED"],
      ["stale-mfa", "DENIED"],
      ["wrong-session", "DENIED"],
      ["revoked", "DENIED"],
      ["unavailable", "UNAVAILABLE"],
    ]) {
      mode = scenario;

      const previousCalls = identityCalls;
      const result = await owner.execute(target, credential);

      assert.equal(result.status, expected, scenario);
      assert.equal(identityCalls, previousCalls);

      assert.deepEqual(await inspectTarget(), {
        grants: [],
        events: [],
      });

      console.log(`PASS: ${scenario} creates no authority records`);
    }

    mode = "valid";
    permissionGranted = false;

    assert.equal(
      (await owner.execute(target, credential)).status,
      "DENIED",
    );

    assert.deepEqual(await inspectTarget(), {
      grants: [],
      events: [],
    });

    console.log("PASS: verified MFA alone cannot confer permission");

    permissionGranted = true;

    const issued = await owner.execute(target, credential);

    assert.equal(issued.status, "COMMITTED");
    assert.equal(issued.version, 0);

    const active = await inspectTarget();

    assert.equal(active.grants.length, 1);
    assert.equal(active.events.length, 1);
    assert.equal(active.grants[0].state, "ACTIVE");
    assert.equal(active.events[0].action, "ISSUE");
    assert.equal(active.events[0].subjectId, "member-a");

    assert.equal(
      active.events[0].evidenceReference,
      "synthetic-mfa-reference",
    );

    assert.equal(
      active.events[0].authorityReference,
      "admin-grant",
    );

    console.log("PASS: MFA-bound administrator issuance committed");

    assert.notEqual(
      (await owner.execute(target, credential)).status,
      "COMMITTED",
    );

    assert.deepEqual(await inspectTarget(), active);

    console.log("PASS: replay cannot alter committed history");

    const revocation = operation(
      "mfa-managed-grant",
      "mfa-managed-revoke",
      "REVOKE",
    );

    mode = "missing-mfa";

    assert.equal(
      (await owner.execute(revocation, credential)).status,
      "DENIED",
    );

    assert.deepEqual(await inspectTarget(), active);

    console.log("PASS: revocation also requires verified MFA");

    mode = "valid";

    const revoked = await owner.execute(
      revocation,
      credential,
    );

    assert.equal(revoked.status, "COMMITTED");
    assert.equal(revoked.version, 1);

    const terminal = await inspectTarget();

    assert.equal(terminal.grants.length, 1);
    assert.equal(terminal.grants[0].state, "REVOKED");
    assert.equal(terminal.events.length, 2);

    assert.deepEqual(
      terminal.events.map(event => event.action),
      ["ISSUE", "REVOKE"],
    );

    assert.equal(
      terminal.events[1].evidenceReference,
      "synthetic-mfa-reference",
    );

    assert.equal(
      terminal.events[1].authorityReference,
      "admin-grant",
    );

    console.log("PASS: MFA-bound revocation and audit history committed");

    assert.notEqual(
      (await owner.execute(revocation, credential)).status,
      "COMMITTED",
    );

    assert.deepEqual(await inspectTarget(), terminal);

    console.log("PASS: terminal history preserved against replay");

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
