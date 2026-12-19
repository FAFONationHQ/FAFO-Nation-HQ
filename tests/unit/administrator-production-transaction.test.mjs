import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  activation: "DISABLED",
  admit: vi.fn(),
}));

vi.mock(
  "../../lib/foundation/administrator-production-binding.ts",
  () => ({
    administratorProductionBinding: {
      get activation() {
        return state.activation;
      },
    },
  }),
);

vi.mock(
  "../../lib/foundation/privileged-administrator-composition.ts",
  () => ({
    requireProductionAdministratorTransaction: state.admit,
  }),
);

import {
  runProductionAdministratorTransaction as run,
} from "../../lib/foundation/administrator-production-transaction.ts";

function fixture() {
  const tx = {};
  const client = {
    $transaction: vi.fn(async callback => callback(tx)),
  };
  const operation = vi.fn().mockResolvedValue("receipt");

  return { tx, client, operation };
}

beforeEach(() => {
  state.activation = "DISABLED";
  state.admit.mockReset();
  state.admit.mockResolvedValue(undefined);
});

describe("guarded production transaction composition", () => {
  for (const role of ["reader", "issuer", "administrator"]) {
    it(`refuses disabled ${role} before opening a transaction`, async () => {
      const { client, operation } = fixture();

      await expect(run(client, role, operation))
        .rejects.toThrow("PRODUCTION_ADMINISTRATOR_UNAVAILABLE");

      expect(client.$transaction).not.toHaveBeenCalled();
      expect(state.admit).not.toHaveBeenCalled();
      expect(operation).not.toHaveBeenCalled();
    });

    it(`admits the exact ${role} transaction before operation`, async () => {
      state.activation = "ENABLED";
      const { tx, client, operation } = fixture();

      expect(await run(client, role, operation)).toBe("receipt");

      expect(state.admit).toHaveBeenCalledExactlyOnceWith(tx, role);
      expect(operation).toHaveBeenCalledExactlyOnceWith(tx);

      expect(state.admit.mock.invocationCallOrder[0])
        .toBeLessThan(operation.mock.invocationCallOrder[0]);

      expect(client.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        {
          isolationLevel: "Serializable",
          maxWait: 1000,
          timeout: 5000,
        },
      );
    });

    it(`contains rejected ${role} admission`, async () => {
      state.activation = "ENABLED";
      state.admit.mockRejectedValue(new Error("synthetic-secret"));

      const { client, operation } = fixture();

      await expect(run(client, role, operation))
        .rejects.toThrow("PROTECTED_TRANSACTION_UNCONFIRMED");

      expect(operation).not.toHaveBeenCalled();
      expect(client.$transaction).toHaveBeenCalledTimes(1);
    });
  }

  it("rejects unknown roles without opening a transaction", async () => {
    state.activation = "ENABLED";
    const { client, operation } = fixture();

    await expect(run(client, "owner", operation))
      .rejects.toThrow("PRODUCTION_ADMINISTRATOR_UNAVAILABLE");

    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it("requires fresh admission for every transaction", async () => {
    state.activation = "ENABLED";
    const { client, operation } = fixture();

    await run(client, "reader", operation);
    await run(client, "reader", operation);

    expect(state.admit).toHaveBeenCalledTimes(2);
    expect(client.$transaction).toHaveBeenCalledTimes(2);
  });

  it("never retries an uncertain transaction acknowledgement", async () => {
    state.activation = "ENABLED";
    const { tx, client, operation } = fixture();

    client.$transaction.mockImplementation(async callback => {
      await callback(tx);
      throw new Error("synthetic-commit-acknowledgement-loss");
    });

    await expect(run(client, "administrator", operation))
      .rejects.toThrow("PROTECTED_TRANSACTION_UNCONFIRMED");

    expect(operation).toHaveBeenCalledTimes(1);
    expect(client.$transaction).toHaveBeenCalledTimes(1);
  });

  it("does not retry a failed operation", async () => {
    state.activation = "ENABLED";
    const { client, operation } = fixture();

    operation.mockRejectedValue(new Error("synthetic-operation-error"));

    await expect(run(client, "issuer", operation))
      .rejects.toThrow("PROTECTED_TRANSACTION_UNCONFIRMED");

    expect(operation).toHaveBeenCalledTimes(1);
    expect(client.$transaction).toHaveBeenCalledTimes(1);
  });
});
