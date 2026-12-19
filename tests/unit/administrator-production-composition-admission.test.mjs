import { describe, expect, it, vi } from "vitest";

vi.mock(
  "../../lib/foundation/administrator-production-guard.ts",
  () => ({
    inspectAdministratorProductionTransaction: vi.fn(),
  }),
);

import {
  inspectAdministratorProductionTransaction as inspect,
} from "../../lib/foundation/administrator-production-guard.ts";

import {
  requireProductionAdministratorTransaction as requireAdmission,
} from "../../lib/foundation/privileged-administrator-composition.ts";

vi.mock(
  "../../lib/foundation/administrator-production-acl.ts",
  () => ({
    assessAdministratorProductionAcl: vi.fn().mockResolvedValue(true),
  }),
);

import {
  assessAdministratorProductionAcl as assessAcl,
} from "../../lib/foundation/administrator-production-acl.ts";

describe("production composition admission contract", () => {
  for (const role of ["reader", "issuer", "administrator"]) {
    it(`requires fresh ${role} transaction admission`, async () => {
      const tx = {};
      inspect.mockReset();
      inspect.mockResolvedValue({ admitted: true });

      await expect(
        requireAdmission(tx, role),
      ).resolves.toBeUndefined();

      expect(inspect).toHaveBeenCalledExactlyOnceWith(tx, role);
    });

    it(`throws when ${role} admission is denied`, async () => {
      inspect.mockReset();
      inspect.mockResolvedValue({
        admitted: false,
        reason: "ROLE_IDENTITY",
      });

      await expect(
        requireAdmission({}, role),
      ).rejects.toThrow("PROTECTED_CLIENT_ADMISSION_REJECTED");
    });
  }

  it("does not retain a previous admission", async () => {
    inspect.mockReset();
    inspect
      .mockResolvedValueOnce({ admitted: true })
      .mockResolvedValueOnce({
        admitted: false,
        reason: "LOGGING_POLICY",
      });

    const tx = {};

    await requireAdmission(tx, "issuer");

    await expect(
      requireAdmission(tx, "issuer"),
    ).rejects.toThrow("PROTECTED_CLIENT_ADMISSION_REJECTED");

    expect(inspect).toHaveBeenCalledTimes(2);
  });

  it("rejects unsafe diagnostic configuration", async () => {
    const previous = process.env.DEBUG;

    try {
      process.env.DEBUG = "synthetic-unsafe-diagnostics";
      inspect.mockReset();

      await expect(
        requireAdmission({}, "administrator"),
      ).rejects.toThrow("PROTECTED_CLIENT_ADMISSION_REJECTED");

      expect(inspect).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.DEBUG;
      else process.env.DEBUG = previous;
    }
  });
});

describe("combined production admission", () => {
  it("checks privileges on the same admitted transaction", async () => {
    const tx = {};
    inspect.mockReset();
    inspect.mockResolvedValue({ admitted: true });
    assessAcl.mockClear();
    assessAcl.mockResolvedValue(true);

    await requireAdmission(tx, "issuer");

    expect(inspect).toHaveBeenCalledExactlyOnceWith(tx, "issuer");
    expect(assessAcl).toHaveBeenCalledExactlyOnceWith(tx, "issuer");
  });

  it("rejects privilege drift after session admission", async () => {
    inspect.mockResolvedValue({ admitted: true });
    assessAcl.mockResolvedValueOnce(false);

    await expect(
      requireAdmission({}, "administrator"),
    ).rejects.toThrow("PROTECTED_CLIENT_ADMISSION_REJECTED");
  });

  it("does not query privileges after session rejection", async () => {
    inspect.mockResolvedValue({ admitted: false });
    assessAcl.mockClear();

    await expect(
      requireAdmission({}, "reader"),
    ).rejects.toThrow("PROTECTED_CLIENT_ADMISSION_REJECTED");

    expect(assessAcl).not.toHaveBeenCalled();
  });
});
