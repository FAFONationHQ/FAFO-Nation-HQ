import { vi } from "vitest";

vi.mock(
  "../../lib/foundation/administrator-execution-evidence",
  () => ({
    resolveAdministratorExecutionEvidence: vi.fn(),
  }),
);

import {
  InternalAdministratorPermissionTransactionOwner,
} from "../../lib/foundation/administrator-permission-transaction-owner";

import {
  resolveAdministratorExecutionEvidence,
} from "../../lib/foundation/administrator-execution-evidence";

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





test("committed administrator transaction ownership acceptance", async () => {
  const url = process.env.DATABASE_URL;

  assert.equal(
    url,
    "postgresql://pkg1b_test@127.0.0.1:55445/f09_l10r_regression_20261203",
  );

  const schema = "administrator_owner_" +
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

    assert.equal(
      vi.isMockFunction(resolveAdministratorExecutionEvidence),
      true,
      "Administrator evidence mock must be registered",
    );

    const owner = new InternalAdministratorPermissionTransactionOwner(
      writer,
      { freshnessPolicy },
    );

    resolveAdministratorExecutionEvidence.mockImplementation(
      async (input, credential) => {
        if (credential !== "synthetic-admin-credential") {
          return { status: "DENIED" };
        }

        const administrator = candidate();

        administrator.session.verificationReference =
          "synthetic-session-evidence";

        return {
          status: "ADMINISTRATOR_EVIDENCE_CANDIDATE",
          operation: input,
          administrator,
        };
      },
    );

    const credential = "synthetic-admin-credential";

    const target = {
      ...operation("managed-grant", "managed-issue"),
      permission: "catalog.operate",
    };

    async function inspectTarget() {
      const grants = await observer.$queryRawUnsafe(`
        SELECT *
        FROM ${q("TenantPermissionGrant")}
        WHERE "tenantId"='tenant-a'
          AND "id"='managed-grant'
      `);

      const events = await observer.$queryRawUnsafe(`
        SELECT *
        FROM ${q("TenantPermissionGrantEvent")}
        WHERE "tenantId"='tenant-a'
          AND "grantId"='managed-grant'
        ORDER BY "version"
      `);

      return { grants, events };
    }

    assert.deepEqual(
      await owner.execute(target, "invalid-credential"),
      { status: "DENIED" },
    );

    assert.deepEqual(
      await inspectTarget(),
      { grants: [], events: [] },
    );

    console.log("PASS: denied authentication creates no records");

    assert.deepEqual(
      await owner.execute({
        ...target,
        subjectId: "fabricated-administrator",
      }, credential),
      { status: "INVALID_REQUEST" },
    );

    assert.deepEqual(
      await owner.execute({
        ...target,
        permission: "permission.manage",
      }, credential),
      { status: "RESTRICTED_PERMISSION" },
    );

    assert.deepEqual(
      await inspectTarget(),
      { grants: [], events: [] },
    );

    console.log("PASS: injected provenance and privileged delegation denied");

    const issued = await owner.execute(target, credential);

    assert.equal(issued.status, "COMMITTED");
    assert.equal(issued.version, 0);
    assert.equal(issued.grantId, "managed-grant");

    const active = await inspectTarget();

    assert.equal(active.grants.length, 1);
    assert.equal(active.events.length, 1);
    assert.equal(active.grants[0].state, "ACTIVE");
    assert.equal(active.grants[0].version, 0);

    assert.equal(
      active.grants[0].issuedAt.toISOString(),
      issued.recordedAt,
    );

    assert.equal(active.events[0].action, "ISSUE");
    assert.equal(active.events[0].subjectId, "member-a");
    assert.equal(active.events[0].authorityReference, "admin-grant");

    assert.equal(
      active.events[0].evidenceReference,
      "synthetic-session-evidence",
    );

    assert.equal(
      active.events[0].recordedAt.toISOString(),
      issued.recordedAt,
    );

    console.log("PASS: independent observer confirms committed issuance and audit attribution");

    const replay = await owner.execute(target, credential);

    assert.notEqual(replay.status, "COMMITTED");
    assert.deepEqual(await inspectTarget(), active);

    console.log("PASS: duplicate operation cannot create additional records");

    const competing = await owner.execute({
      ...target,
      grantId: "competing-managed-grant",
      operationId: "competing-managed-issue",
    }, credential);

    assert.notEqual(competing.status, "COMMITTED");

    const [competingCount] = await observer.$queryRawUnsafe(`
      SELECT count(*)::int AS count
      FROM ${q("TenantPermissionGrant")}
      WHERE "id"='competing-managed-grant'
    `);

    assert.equal(competingCount.count, 0);
    assert.deepEqual(await inspectTarget(), active);

    console.log("PASS: competing active grant rejected without changing committed records");

    const revoked = await owner.execute({
      ...target,
      action: "REVOKE",
      expectedVersion: 0,
      operationId: "managed-revoke",
    }, credential);

    assert.equal(revoked.status, "COMMITTED");
    assert.equal(revoked.version, 1);

    const terminal = await inspectTarget();

    assert.equal(terminal.grants.length, 1);
    assert.equal(terminal.events.length, 2);
    assert.equal(terminal.grants[0].state, "REVOKED");
    assert.equal(terminal.grants[0].version, 1);

    assert.equal(
      terminal.grants[0].revokedAt.toISOString(),
      revoked.recordedAt,
    );

    assert.deepEqual(terminal.events[0], active.events[0]);
    assert.equal(terminal.events[1].action, "REVOKE");
    assert.equal(terminal.events[1].subjectId, "member-a");
    assert.equal(terminal.events[1].authorityReference, "admin-grant");

    assert.equal(
      terminal.events[1].recordedAt.toISOString(),
      revoked.recordedAt,
    );

    console.log("PASS: committed revocation preserves immutable issuance history");

    await writer.$transaction(
      tx => applyPermissionTransaction(
        tx,
        {
          ...adminOperation,
          operationId: "admin-revoke",
          action: "REVOKE",
          expectedVersion: 0,
        },
        provenance("admin-revoke-ref", new Date()),
      ),
      { isolationLevel: "Serializable" },
    );

    await check("DENIED");

    const denied = await owner.execute({
      ...target,
      grantId: "post-revocation-grant",
      operationId: "post-revocation-issue",
    }, credential);

    assert.equal(denied.status, "DENIED");

    const [remaining] = await observer.$queryRawUnsafe(`
      SELECT count(*)::int AS count
      FROM ${q("TenantPermissionGrant")}
      WHERE "id"='post-revocation-grant'
    `);

    assert.equal(remaining.count, 0);
    assert.deepEqual(await inspectTarget(), terminal);

    console.log("PASS: stale administrator evidence cannot authorize after durable revocation");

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
