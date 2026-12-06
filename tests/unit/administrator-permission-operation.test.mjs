import { describe, expect, it } from "vitest";

import {
  prepareAdministratorPermissionOperation as prepare,
} from "../../lib/foundation/administrator-permission-operation";

const request = (overrides = {}) => ({
  tenantId: "tenant-a",
  memberId: "member-a",
  membershipId: "membership-a",
  permission: "catalog.operate",
  grantId: "grant-a",
  operationId: "operation-a",
  action: "ISSUE",
  expectedVersion: null,
  ...overrides,
});

describe("administrator permission operation boundary", () => {
  it("prepares exact issuance without conferring authority", () => {
    const input = request();
    const result = prepare(input);

    expect(result).toEqual({
      status: "PREPARED",
      operation: input,
    });

    expect(result.operation).not.toBe(input);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.operation)).toBe(true);
  });

  it("prepares exact revocation", () => {
    const input = request({
      action: "REVOKE",
      expectedVersion: 0,
    });

    expect(prepare(input)).toEqual({
      status: "PREPARED",
      operation: input,
    });
  });

  it("retains an independent immutable snapshot", () => {
    const input = request();
    const result = prepare(input);

    input.tenantId = "tenant-b";
    input.permission = "permission.manage";

    expect(result.operation.tenantId).toBe("tenant-a");
    expect(result.operation.permission).toBe("catalog.operate");
  });

  it("accepts a null-prototype data record", () => {
    const input = Object.assign(Object.create(null), request());

    expect(prepare(input).status).toBe("PREPARED");
  });

  it.each([
    null,
    undefined,
    false,
    123,
    "request",
    [],
    new Date(),
  ])("rejects non-record input %s", input => {
    expect(prepare(input).status).toBe("INVALID_REQUEST");
  });

  it.each(Object.keys(request()))(
    "rejects missing field %s",
    field => {
      const input = request();
      delete input[field];

      expect(prepare(input).status).toBe("INVALID_REQUEST");
    },
  );

  it.each([
    "subjectId",
    "actorId",
    "actorMemberId",
    "actorMembershipId",
    "authorityReference",
    "evidenceReference",
    "recordedAt",
    "evaluatedAt",
    "roles",
    "permissions",
    "credential",
    "authorization",
    "bootstrap",
    "override",
  ])("rejects caller-supplied authority field %s", field => {
    expect(prepare(request({
      [field]: "fabricated",
    })).status).toBe("INVALID_REQUEST");
  });

  it.each([
    ["tenantId", ""],
    ["tenantId", " tenant-a"],
    ["memberId", ""],
    ["memberId", 123],
    ["membershipId", ""],
    ["membershipId", "membership-a "],
    ["permission", "unknown.permission"],
    ["permission", ["catalog.operate"]],
    ["grantId", ""],
    ["grantId", "invalid grant"],
    ["operationId", ""],
    ["operationId", "invalid operation"],
    ["action", "REACTIVATE"],
    ["action", "BOOTSTRAP"],
    ["expectedVersion", 0],
    ["expectedVersion", undefined],
  ])("rejects malformed %s: %s", (field, value) => {
    expect(prepare(request({
      [field]: value,
    })).status).toBe("INVALID_REQUEST");
  });

  it.each([null, 1, -1, -0, "0", undefined])(
    "rejects invalid revocation version %s",
    expectedVersion => {
      expect(prepare(request({
        action: "REVOKE",
        expectedVersion,
      })).status).toBe("INVALID_REQUEST");
    },
  );

  it.each([
    ["permission.manage", "ISSUE", null],
    ["permission.manage", "REVOKE", 0],
    ["system.administer", "ISSUE", null],
    ["system.administer", "REVOKE", 0],
  ])("restricts privileged delegation: %s %s",
    (permission, action, expectedVersion) => {
      expect(prepare(request({
        permission,
        action,
        expectedVersion,
      }))).toEqual({
        status: "RESTRICTED_PERMISSION",
      });
    },
  );

  it("rejects accessors without executing them", () => {
    let accessed = false;
    const input = request();

    Object.defineProperty(input, "tenantId", {
      enumerable: true,
      get() {
        accessed = true;
        return "tenant-a";
      },
    });

    expect(prepare(input).status).toBe("INVALID_REQUEST");
    expect(accessed).toBe(false);
  });

  it("rejects hidden authority fields", () => {
    const input = request();

    Object.defineProperty(input, "subjectId", {
      value: "fabricated",
    });

    expect(prepare(input).status).toBe("INVALID_REQUEST");
  });

  it("rejects symbol fields", () => {
    const input = request({
      [Symbol("authority")]: true,
    });

    expect(prepare(input).status).toBe("INVALID_REQUEST");
  });

  it("rejects inherited authority records", () => {
    const input = Object.assign(
      Object.create({ subjectId: "fabricated" }),
      request(),
    );

    expect(prepare(input).status).toBe("INVALID_REQUEST");
  });

  it("rejects non-enumerable required fields", () => {
    const input = request();

    Object.defineProperty(input, "tenantId", {
      enumerable: false,
    });

    expect(prepare(input).status).toBe("INVALID_REQUEST");
  });

  it("fails closed on malformed object inspection", () => {
    const input = new Proxy(request(), {
      ownKeys() {
        throw new Error("synthetic inspection failure");
      },
    });

    expect(prepare(input).status).toBe("INVALID_REQUEST");
  });
});