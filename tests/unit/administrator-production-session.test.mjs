import { describe, expect, it } from "vitest";

import {
  administratorProductionBinding as binding,
} from "../../lib/foundation/administrator-production-binding.ts";

import {
  administratorProductionSessionSql as sql,
  assessAdministratorProductionSession as assess,
} from "../../lib/foundation/administrator-production-session.ts";

const evidence = (role = "reader") => ({
  database: binding.database,
  databaseOid: binding.databaseOid,
  currentRole: binding.roles[role],
  sessionRole: binding.roles[role],
  canLogin: true,
  superuser: false,
  createDatabase: false,
  createRole: false,
  inherit: false,
  replication: false,
  bypassRls: false,
  hasMemberships: false,
  canCreateInPublic: false,
  canCreateInDatabase: false,
  canCreateTemporary: false,
  defaultReadOnly: role === "reader" ? "on" : "off",
  transactionReadOnly: role === "reader" ? "on" : "off",
  transactionIsolation: "serializable",
  synchronousCommit: "on",
  logStatement: "none",
  logParameterMaxLength: "0",
  logParameterMaxLengthOnError: "0",
  logMinDurationStatement: "-1",
  logMinDurationSample: "-1",
  logTransactionSampleRate: "0",
  logDuration: "off",
  logErrorVerbosity: "terse",
  logMinErrorStatement: "panic",
});

describe("production administrator session admission", () => {
  for (const role of ["reader", "issuer", "administrator"]) {
    it(`admits exact synthetic ${role} session`, () => {
      expect(assess(role, [evidence(role)])).toEqual({
        admitted: true,
      });
    });
  }

  for (const flag of [
    "superuser",
    "createDatabase",
    "createRole",
    "inherit",
    "replication",
    "bypassRls",
    "hasMemberships",
    "canCreateInPublic",
    "canCreateInDatabase",
    "canCreateTemporary",
  ]) {
    it(`rejects elevated ${flag}`, () => {
      expect(assess("reader", [{
        ...evidence(), [flag]: true,
      }])).toEqual({
        admitted: false,
        reason: "ELEVATED_AUTHORITY",
      });
    });

    it(`rejects missing ${flag} evidence`, () => {
      const row = evidence();
      delete row[flag];
      expect(assess("reader", [row]).admitted).toBe(false);
    });
  }

  for (const [field, value] of [
    ["database", "other"],
    ["databaseOid", "16395"],
    ["currentRole", "neondb_owner"],
    ["sessionRole", "neondb_owner"],
    ["canLogin", false],
    ["defaultReadOnly", "off"],
    ["transactionReadOnly", "off"],
    ["transactionIsolation", "read committed"],
    ["synchronousCommit", "off"],
    ["logStatement", "all"],
    ["logParameterMaxLength", "-1"],
    ["logParameterMaxLengthOnError", "-1"],
    ["logMinDurationStatement", "0"],
    ["logMinDurationSample", "0"],
    ["logTransactionSampleRate", "1"],
    ["logDuration", "on"],
    ["logErrorVerbosity", "verbose"],
    ["logMinErrorStatement", "error"],
  ]) {
    it(`rejects unsafe ${field}`, () => {
      expect(assess("reader", [{
        ...evidence(), [field]: value,
      }]).admitted).toBe(false);
    });
  }

  for (const role of ["issuer", "administrator"]) {
    it(`rejects read-only ${role} mutation session`, () => {
      expect(assess(role, [{
        ...evidence(role),
        transactionReadOnly: "on",
      }]).admitted).toBe(false);
    });

    it(`rejects reader substitution for ${role}`, () => {
      expect(assess(role, [evidence()]).admitted).toBe(false);
    });
  }

  it("rejects missing and ambiguous evidence", () => {
    for (const rows of [
      null, {}, [], [null], [evidence(), evidence()],
    ]) {
      expect(assess("reader", rows).admitted).toBe(false);
    }
  });

  it("rejects unknown roles", () => {
    expect(assess("owner", [evidence()]).admitted).toBe(false);
  });

  it("uses a static catalog evidence query", () => {
    expect(sql.trim().startsWith("SELECT")).toBe(true);
    expect(sql).toContain("pg_catalog.pg_roles");
    expect(sql).toContain("pg_catalog.pg_auth_members");
    expect(sql).toContain("session_user");
    expect(sql).toContain("current_user");
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|GRANT|REVOKE)\b/i);
  });

  it("does not activate the production binding", () => {
    expect(binding.activation).toBe("DISABLED");
  });
});
