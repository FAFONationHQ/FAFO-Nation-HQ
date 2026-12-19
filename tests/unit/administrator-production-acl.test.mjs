import { describe, expect, it, vi } from "vitest";

import {
  administratorProductionAclSql as sql,
  assessAdministratorProductionAcl as assess,
} from "../../lib/foundation/administrator-production-acl.ts";

const valid = () => ({
  rpcBoundary: true,
  authorityRls: true,
  protectedRls: true,
  noDirectMutation: true,
  noExcessReads: true,
  requiredReads: true,
  exactReaderColumns: true,
  noAdditionalPrivilegedFunctions: true,
});

const transaction = (rows = [valid()]) => ({
  $queryRawUnsafe: vi.fn().mockResolvedValue(rows),
});

describe("production privilege contract", () => {
  for (const role of ["reader", "issuer", "administrator"]) {
    it(`checks ${role} privileges on the supplied transaction`, async () => {
      const tx = transaction();
      expect(await assess(tx, role)).toBe(true);
      expect(tx.$queryRawUnsafe)
        .toHaveBeenCalledExactlyOnceWith(sql, role);
    });
  }

  for (const key of Object.keys(valid())) {
    it(`denies failed ${key} evidence`, async () => {
      const tx = transaction([{ ...valid(), [key]: false }]);
      expect(await assess(tx, "issuer")).toBe(false);
    });

    it(`denies missing ${key} evidence`, async () => {
      const row = valid();
      delete row[key];
      expect(await assess(transaction([row]), "reader"))
        .toBe(false);
    });
  }

  it("rejects malformed or substituted evidence", async () => {
    for (const rows of [
      null, [], [{}], [null], [valid(), valid()],
      [{ ...valid(), rpcBoundary: "true" }],
      [{ ...valid(), extra: true }],
    ]) {
      expect(await assess(transaction(rows), "reader"))
        .toBe(false);
    }
  });

  it("rejects unknown roles without querying", async () => {
    const tx = transaction();
    expect(await assess(tx, "owner")).toBe(false);
    expect(tx.$queryRawUnsafe).not.toHaveBeenCalled();
  });

  it("does not cache privilege decisions", async () => {
    const tx = transaction();
    expect(await assess(tx, "administrator")).toBe(true);
    tx.$queryRawUnsafe.mockResolvedValue([
      { ...valid(), noDirectMutation: false },
    ]);
    expect(await assess(tx, "administrator")).toBe(false);
    expect(tx.$queryRawUnsafe).toHaveBeenCalledTimes(2);
  });

  it("contains database errors", async () => {
    const tx = transaction();
    tx.$queryRawUnsafe.mockRejectedValue(
      new Error("synthetic-sensitive-error"),
    );
    expect(await assess(tx, "issuer")).toBe(false);
  });
});


describe("exact production privilege isolation", () => {
  it("denies excess reader column privileges", async () => {
    expect(await assess(transaction([
      { ...valid(), exactReaderColumns: false },
    ]), "reader")).toBe(false);
  });

  for (const role of ["reader", "issuer", "administrator"]) {
    it(`denies additional privileged functions for ${role}`, async () => {
      expect(await assess(transaction([
        { ...valid(), noAdditionalPrivilegedFunctions: false },
      ]), role)).toBe(false);
    });
  }

  it("requires both additional evidence fields", async () => {
    const row = valid();
    delete row.exactReaderColumns;
    delete row.noAdditionalPrivilegedFunctions;

    expect(await assess(transaction([row]), "reader"))
      .toBe(false);
  });
});
