import { test, expect } from "vitest";
import { PrismaClient } from "@prisma/client";
import {
  applyPermissionTransaction,
} from "../../lib/foundation/tenant-permission-transaction";

import {
  commissionInitialAdministrator,
} from "../../lib/foundation/initial-administrator-commissioning";

import {
  PrismaTenantPermissionAuthority,
} from "../../lib/foundation/prisma-tenant-permission-authority";

test("offline initial administrator commissioning", async () => {
  const url = process.env.NRDC_INITIAL_ADMIN_TEST_URL;

  expect(url).toMatch(
    /^postgresql:\/\/pkg1b_test@127\.0\.0\.1:55445\/nrdc_admin_[a-f0-9]{32}\?schema=public$/
  );

  const db = new PrismaClient({ datasourceUrl: url });
  const approval = {
    tenantId: "test-tenant",
    provider: "test-provider",
    providerSubject: "user_test",
    approvalReference: "owner-approval-synthetic-001",
  };

  try {
    const [identity] = await db.$queryRaw`
      SELECT current_database() AS db,
             current_user AS role,
             inet_server_port() AS port
    `;

    expect(identity.db).toMatch(/^nrdc_admin_[a-f0-9]{32}$/);
    expect(identity.role).toBe("pkg1b_test");
    expect(Number(identity.port)).toBe(55445);

    expect(await db.tenantPermissionGrant.count()).toBe(0);

    expect((await commissionInitialAdministrator(db, {
      ...approval,
      approvalReference: "unapproved",
    })).status).toBe("DENIED");

    expect((await commissionInitialAdministrator(db, {
      ...approval,
      providerSubject: "incorrect-subject",
    })).status).toBe("DENIED");

    expect((await commissionInitialAdministrator(db, {
      ...approval,
      tenantId: "incorrect-tenant",
    })).status).toBe("DENIED");

    expect(await db.tenantPermissionGrant.count()).toBe(0);
    expect(await db.tenantPermissionGrantEvent.count()).toBe(0);

    console.log("INVALID APPROVAL AND IDENTITY: DENIED");

    const restrictedUrl =
      process.env.NRDC_INITIAL_ADMIN_RESTRICTED_TEST_URL;

    expect(restrictedUrl).toMatch(
      /^postgresql:\/\/nrdc_admin_trial_[a-f0-9]{32}@127\.0\.0\.1:55445\/nrdc_admin_[a-f0-9]{32}\?schema=public$/
    );

    expect(new URL(restrictedUrl).pathname)
      .toBe(new URL(url).pathname);

    const restricted = new PrismaClient({
      datasourceUrl: restrictedUrl,
    });

    try {
      const [boundary] = await restricted.$queryRaw`
        SELECT current_user AS role,
               current_database() AS db,
               has_table_privilege(
                 current_user,
                 'public."TenantPermissionGrant"',
                 'INSERT'
               ) AS can_insert
      `;

      expect(boundary.role).toMatch(/^nrdc_admin_trial_/);
      expect(boundary.db).toBe(identity.db);
      expect(boundary.can_insert).toBe(false);

      expect((await commissionInitialAdministrator(
        restricted, approval
      )).status).toBe("DENIED");
    } finally {
      await restricted.$disconnect();
    }

    expect(await db.tenantPermissionGrant.count()).toBe(0);
    expect(await db.tenantPermissionGrantEvent.count()).toBe(0);

    console.log("RESTRICTED DATABASE ROLE: DENIED");

    const competing = new PrismaClient({
      datasourceUrl: url,
    });

    try {
      const outcomes = await Promise.all([
        commissionInitialAdministrator(db, approval),
        commissionInitialAdministrator(competing, approval),
      ]);

      expect(outcomes.filter(
        result => result.status === "COMMITTED"
      )).toHaveLength(1);

      expect(outcomes.filter(
        result =>
          result.status === "DENIED" ||
          result.status === "TRANSACTION_UNCONFIRMED"
      )).toHaveLength(1);
    } finally {
      await competing.$disconnect();
    }

    console.log("CONCURRENT COMMISSIONING: EXACTLY ONE COMMIT");

    const grants = await db.tenantPermissionGrant.findMany();
    const events = await db.tenantPermissionGrantEvent.findMany();

    expect(grants).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect(grants[0].permission).toBe("permission.manage");
    expect(grants[0].state).toBe("ACTIVE");
    expect(grants[0].version).toBe(0);
    expect(events[0].action).toBe("ISSUE");
    expect(events[0].authorityReference)
      .toBe("offline-database-owner-v1");
    expect(events[0].evidenceReference)
      .toBe(approval.approvalReference);

    const reader = new PrismaTenantPermissionAuthority(db, {
      authorityId: "synthetic-commissioning-reader",
      authorityVersion: 1,
      maximumEvidenceAgeMs: 5000,
    });

    const scope = {
      tenantId: grants[0].tenantId,
      memberId: grants[0].memberId,
      membershipId: grants[0].membershipId,
    };

    expect((await reader.evaluate({
      ...scope,
      permission: "permission.manage",
      evaluatedAt: new Date().toISOString(),
    })).status).toBe("GRANTED");

    expect((await reader.evaluate({
      ...scope,
      permission: "system.administer",
      evaluatedAt: new Date().toISOString(),
    })).status).toBe("DENIED");

    console.log("EXISTING PERMISSION READER: PASS");
    console.log("SYSTEM ADMINISTRATION NOT GRANTED");

    expect((await commissionInitialAdministrator(
      db, approval
    )).status).toBe("DENIED");

    expect((await commissionInitialAdministrator(db, {
      ...approval,
      approvalReference: "owner-approval-synthetic-002",
    })).status).toBe("DENIED");

    expect(await db.tenantPermissionGrant.count()).toBe(1);
    expect(await db.tenantPermissionGrantEvent.count()).toBe(1);

    console.log("DUPLICATE COMMISSIONING: DENIED");
    console.log("DURABLE AUDIT HISTORY: PASS");

    // Offline synthetic revocation in this disposable
    // fixture only. Not a production recovery mechanism.
    await db.$transaction(async tx => {
      await applyPermissionTransaction(
        tx,
        {
          ...scope,
          permission: "permission.manage",
          grantId: grants[0].id,
          operationId: "synthetic-owner-revocation-001",
          action: "REVOKE",
          expectedVersion: 0,
        },
        {
          subjectId: scope.memberId,
          evidenceReference: "synthetic-owner-revocation-001",
          authorityReference: "offline-database-owner-v1",
          recordedAt: new Date().toISOString(),
        },
      );
    });

    expect((await reader.evaluate({
      ...scope,
      permission: "permission.manage",
      evaluatedAt: new Date().toISOString(),
    })).status).toBe("DENIED");

    expect((await commissionInitialAdministrator(db, {
      ...approval,
      approvalReference: "owner-approval-synthetic-003",
    })).status).toBe("DENIED");

    const finalGrants =
      await db.tenantPermissionGrant.findMany();

    const finalEvents =
      await db.tenantPermissionGrantEvent.findMany({
        orderBy: { version: "asc" },
      });

    expect(finalGrants).toHaveLength(1);
    expect(finalGrants[0].state).toBe("REVOKED");
    expect(finalGrants[0].version).toBe(1);
    expect(finalEvents).toHaveLength(2);
    expect(finalEvents.map(event => event.action))
      .toEqual(["ISSUE", "REVOKE"]);
    expect(finalEvents[0]).toEqual(events[0]);

    console.log("REVOKED ADMINISTRATOR AUTHORITY: DENIED");
    console.log("RECOMMISSIONING AFTER REVOCATION: DENIED");
    console.log("IMMUTABLE HISTORICAL AUDIT: PASS");
  } finally {
    await db.$disconnect();
  }
}, 30000);