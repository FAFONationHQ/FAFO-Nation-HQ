import { describe, expect, it, vi } from "vitest";

import {
  administratorProductionBinding as binding,
} from "../../lib/foundation/administrator-production-binding.ts";

import {
  administratorProductionSessionSql as sql,
} from "../../lib/foundation/administrator-production-session.ts";

import {
  inspectAdministratorProductionTransaction as inspect,
  createAdministratorProductionTransactionGuard as guard,
} from "../../lib/foundation/administrator-production-guard.ts";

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

const transaction = (role = "reader") => ({
  $queryRawUnsafe: vi.fn().mockResolvedValue([evidence(role)]),
});

describe("production transaction admission guard", () => {
  for (const role of ["reader", "issuer", "administrator"]) {
    it(`queries the supplied ${role} transaction`, async () => {
      const tx = transaction(role);

      expect(await inspect(tx, role)).toEqual({
        admitted: true,
      });

      expect(tx.$queryRawUnsafe).toHaveBeenCalledExactlyOnceWith(sql);
    });

    it(`rejects substituted ${role} session identity`, async () => {
      const tx = transaction(role);

      tx.$queryRawUnsafe.mockResolvedValue([{
        ...evidence(role),
        sessionRole: "neondb_owner",
      }]);

      expect(await guard(role)(tx)).toBe(false);
    });
  }

  it("never reuses a previous admission decision", async () => {
    const tx = transaction();
    const check = guard("reader");

    expect(await check(tx)).toBe(true);

    tx.$queryRawUnsafe.mockResolvedValue([{
      ...evidence(),
      bypassRls: true,
    }]);

    expect(await check(tx)).toBe(false);
    expect(tx.$queryRawUnsafe).toHaveBeenCalledTimes(2);
  });

  it("independently checks different transaction clients", async () => {
    const first = transaction();
    const second = transaction();

    second.$queryRawUnsafe.mockResolvedValue([{
      ...evidence(),
      databaseOid: "99999",
    }]);

    const check = guard("reader");

    expect(await check(first)).toBe(true);
    expect(await check(second)).toBe(false);

    expect(first.$queryRawUnsafe).toHaveBeenCalledTimes(1);
    expect(second.$queryRawUnsafe).toHaveBeenCalledTimes(1);
  });

  for (const method of [
    "$transaction",
    "$connect",
    "$disconnect",
  ]) {
    it(`rejects root-client capability ${method}`, async () => {
      const tx = {
        ...transaction(),
        [method]: vi.fn(),
      };

      expect(await guard("reader")(tx)).toBe(false);
      expect(tx.$queryRawUnsafe).not.toHaveBeenCalled();
    });
  }

  it("rejects missing transaction clients", async () => {
    for (const tx of [null, undefined, {}, []]) {
      expect(await guard("reader")(tx)).toBe(false);
    }
  });

  it("rejects unknown roles before database access", async () => {
    const tx = transaction();

    expect(await guard("owner")(tx)).toBe(false);
    expect(tx.$queryRawUnsafe).not.toHaveBeenCalled();
  });

  it("contains sensitive database errors", async () => {
    const tx = transaction();

    tx.$queryRawUnsafe.mockRejectedValue(
      new Error("synthetic-sensitive-credential"),
    );

    const result = await inspect(tx, "reader");

    expect(result).toEqual({
      admitted: false,
      reason: "INVALID_EVIDENCE",
    });

    expect(JSON.stringify(result)).not.toContain(
      "synthetic-sensitive-credential",
    );
  });

  it("rejects malformed database evidence", async () => {
    const tx = transaction();

    for (const rows of [
      null, [], [{}], [evidence(), evidence()],
    ]) {
      tx.$queryRawUnsafe.mockResolvedValue(rows);
      expect(await guard("reader")(tx)).toBe(false);
    }
  });

  it("rejects cross-role guard substitution", async () => {
    expect(await guard("issuer")(transaction("reader"))).toBe(false);
    expect(await guard("administrator")(transaction("issuer"))).toBe(false);
  });

  it("does not activate production", () => {
    expect(binding.activation).toBe("DISABLED");
  });
});
