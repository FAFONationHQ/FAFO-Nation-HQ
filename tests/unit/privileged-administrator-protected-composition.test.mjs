import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  construct: vi.fn(),
  transaction: vi.fn(),
  issue: vi.fn(),
  ownerConstruction: vi.fn(),
  query: vi.fn(),
  disconnect: vi.fn(),
  observed: vi.fn(),
  historical: vi.fn(),
  direct: vi.fn(),
}));

vi.mock("@prisma/client", () => ({
  PrismaClient: function (options) {
    mock.construct(options);

    return {
      $queryRaw: mock.query,
      $transaction: mock.transaction,
      $disconnect: mock.disconnect,
    };
  },
}));

vi.mock(
  "../../lib/foundation/administrator-permission-transaction-owner.ts",
  () => ({
    InternalAdministratorPermissionTransactionOwner: function (...args) {
      mock.ownerConstruction(...args);
      return {
        executeObserved: mock.observed,
        executeProtected: mock.direct,
        execute: mock.historical,
      };
    },
  }),
);

vi.mock(
  "../../lib/foundation/administrator-operation-webauthn.ts",
  () => ({
    issueProtectedAdministratorProof: mock.issue,
  }),
);

import {
  createProtectedAdministratorService,
  createProtectedAdministratorIssuerService,
} from "../../lib/foundation/privileged-administrator-composition.ts";

const database = `nrdc_d37_${"a".repeat(32)}`;

const configuration = () => ({
  mode: "ISOLATED_LAB",
  databaseOid: "12345",
  databaseUrl:
    "postgresql://nrdc_d23_administrator:synthetic@" +
    `127.0.0.1:60033/${database}?schema=public&connection_limit=2`,
});

const identity = () => ({
  role: "nrdc_d23_administrator",
  session: "nrdc_d23_administrator",
  database,
  oid: "12345",
  host: "127.0.0.1",
  port: 60033,
  restricted: true,
  protected_rpc: true,
  no_direct_authority: true,
  settings_ok: true,
});

const create = (config = configuration()) =>
  createProtectedAdministratorService(config, {}, {}, {});

describe("protected administrator client composition", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    for (const key of Object.keys(process.env)) {
      if (/^(DEBUG|RUST_LOG|RUST_BACKTRACE|PRISMA_LOG.*|PRISMA_DEBUG.*|OTEL_.*|SENTRY_.*)$/i.test(key)) {
        vi.stubEnv(key, undefined);
      }
    }

    mock.query.mockResolvedValue([identity()]);
    mock.disconnect.mockResolvedValue(undefined);
    mock.observed.mockResolvedValue({ status: "COMMITTED" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("remains closed unless laboratory admission is explicit", async () => {
    const config = configuration();
    config.mode = "DISABLED";

    expect(await create(config)).toBeNull();
    expect(mock.construct).not.toHaveBeenCalled();
  });

  it("rejects production, substituted role and arbitrary URL options", async () => {
    const valid = configuration();

    for (const databaseUrl of [
      valid.databaseUrl.replace("127.0.0.1", "production.invalid"),
      valid.databaseUrl.replace(
        "nrdc_d23_administrator", "nrdc_lab_owner",
      ),
      valid.databaseUrl + "&options=unsafe",
      valid.databaseUrl + "&schema=private",
    ]) {
      expect(await create({
        ...valid, databaseUrl,
      })).toBeNull();
    }

    expect(mock.construct).not.toHaveBeenCalled();
  });

  it("rejects active diagnostic instrumentation before connection", async () => {
    vi.stubEnv("DEBUG", "prisma:*");

    expect(await create()).toBeNull();
    expect(mock.construct).not.toHaveBeenCalled();
  });

  it("rejects a substituted authenticated connection identity", async () => {
    mock.query.mockResolvedValue([{
      ...identity(),
      oid: "99999",
    }]);

    expect(await create()).toBeNull();
    expect(mock.disconnect).toHaveBeenCalledTimes(1);
    expect(mock.observed).not.toHaveBeenCalled();
  });

  it("rejects unsafe logging settings and excess authority", async () => {
    for (const field of [
      "settings_ok",
      "restricted",
      "protected_rpc",
      "no_direct_authority",
    ]) {
      mock.query.mockResolvedValue([{
        ...identity(),
        [field]: false,
      }]);

      expect(await create()).toBeNull();
    }

    expect(mock.disconnect).toHaveBeenCalledTimes(4);
  });

  it("constructs a dedicated silent client with only a protected facade", async () => {
    const service = await create();

    expect(service).not.toBeNull();
    expect(Object.isFrozen(service)).toBe(true);
    expect(Object.keys(service).sort()).toEqual([
      "close", "execute",
    ]);

    expect(mock.construct).toHaveBeenCalledWith({
      datasourceUrl: configuration().databaseUrl,
      log: [],
      errorFormat: "minimal",
    });

    expect(await service.execute(
      "operation", "credential", "handle",
    )).toEqual({ status: "COMMITTED" });

    expect(mock.observed).toHaveBeenCalledWith(
      "operation", "credential", "handle",
    );

    expect(mock.historical).not.toHaveBeenCalled();
    expect(mock.direct).not.toHaveBeenCalled();

    await service.close();
  });

  it("contains connection errors without exposing credentials", async () => {
    mock.query.mockRejectedValue(
      new Error(configuration().databaseUrl),
    );

    expect(await create()).toBeNull();
    expect(mock.disconnect).toHaveBeenCalledTimes(1);
  });

  it("closes idempotently and denies further execution", async () => {
    const service = await create();

    expect(await service.close()).toBe(true);
    expect(await service.close()).toBe(true);

    expect(await service.execute(
      {}, "credential", {},
    )).toEqual({ status: "UNAVAILABLE" });

    expect(mock.disconnect).toHaveBeenCalledTimes(1);
    expect(mock.observed).not.toHaveBeenCalled();
  });

  it("rejects diagnostic activation and contains uncertain execution errors", async () => {
    const service = await create();

    vi.stubEnv("DEBUG", "prisma:*");

    expect(await service.execute(
      {}, "credential", {},
    )).toEqual({ status: "UNAVAILABLE" });

    expect(mock.observed).not.toHaveBeenCalled();

    vi.stubEnv("DEBUG", undefined);

    mock.observed.mockRejectedValue(
      new Error("synthetic sensitive exception"),
    );

    expect(await service.execute(
      {}, "credential", {},
    )).toEqual({ status: "TRANSACTION_UNCONFIRMED" });

    expect(mock.observed).toHaveBeenCalledTimes(1);

    await service.close();
  });
});

describe("same-connection protected admission", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    for (const key of Object.keys(process.env)) {
      if (/^(DEBUG|RUST_LOG|RUST_BACKTRACE|PRISMA_LOG.*|PRISMA_DEBUG.*|OTEL_.*|SENTRY_.*)$/i.test(key)) {
        vi.stubEnv(key, undefined);
      }
    }

    mock.query.mockResolvedValue([identity()]);
    mock.disconnect.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("passes a mandatory admission guard to the protected owner", async () => {
    const service = await create();

    expect(service).not.toBeNull();

    const guard = mock.ownerConstruction.mock.calls[0][2];
    expect(typeof guard).toBe("function");

    const transaction = {
      $queryRaw: vi.fn().mockResolvedValue([identity()]),
    };

    await guard(transaction);

    expect(transaction.$queryRaw).toHaveBeenCalledTimes(1);
    expect(mock.query).toHaveBeenCalledTimes(1);

    const sql = transaction.$queryRaw.mock.calls[0][0].join(" ");

    expect(sql).toContain("log_parameter_max_length_on_error");
    expect(sql).toContain("current_user");
    expect(sql).toContain("has_function_privilege");

    await service.close();
  });

  it("rejects unsafe settings on a subsequently acquired connection", async () => {
    const service = await create();
    const guard = mock.ownerConstruction.mock.calls[0][2];

    await expect(guard({
      $queryRaw: vi.fn().mockResolvedValue([{
        ...identity(), settings_ok: false,
      }]),
    })).rejects.toThrow("PROTECTED_CLIENT_ADMISSION_REJECTED");

    await service.close();
  });

  it("rejects a different database or excess authority after admission", async () => {
    const service = await create();
    const guard = mock.ownerConstruction.mock.calls[0][2];

    for (const row of [
      { ...identity(), oid: "99999" },
      { ...identity(), restricted: false },
      { ...identity(), protected_rpc: false },
      { ...identity(), no_direct_authority: false },
    ]) {
      await expect(guard({
        $queryRaw: vi.fn().mockResolvedValue([row]),
      })).rejects.toThrow("PROTECTED_CLIENT_ADMISSION_REJECTED");
    }

    await service.close();
  });

  it("rejects ambiguous admission and diagnostic activation", async () => {
    const service = await create();
    const guard = mock.ownerConstruction.mock.calls[0][2];

    const query = vi.fn().mockResolvedValue([
      identity(), identity(),
    ]);

    await expect(guard({
      $queryRaw: query,
    })).rejects.toThrow("PROTECTED_CLIENT_ADMISSION_REJECTED");

    query.mockClear();
    vi.stubEnv("DEBUG", "prisma:*");

    await expect(guard({
      $queryRaw: query,
    })).rejects.toThrow("PROTECTED_CLIENT_ADMISSION_REJECTED");

    expect(query).not.toHaveBeenCalled();

    await service.close();
  });
});

describe("independent protected issuer composition", () => {
  const issuerConfig = () => ({
    ...configuration(),
    databaseUrl: configuration().databaseUrl.replace(
      "nrdc_d23_administrator", "nrdc_d23_issuer",
    ),
  });

  const issuerIdentity = () =>
    Object.fromEntries(
      Object.entries(identity()).map(([key, value]) => [
        key,
        value === "nrdc_d23_administrator"
          ? "nrdc_d23_issuer"
          : value,
      ]),
    );

  const request = () => ({
    challenge: "synthetic-challenge",
    operationFingerprint: "a".repeat(64),
    contextFingerprint: "b".repeat(64),
    previousCounter: 4,
    newCounter: 5,
    proofId: "c".repeat(64),
    secretDigest: "d".repeat(64),
    verifiedAt: new Date(Date.now() - 100).toISOString(),
    freshUntil: new Date(Date.now() + 20000).toISOString(),
  });

  let transactionQuery;
  let events;
  let unsafe;
  let invalidReceipt;

  beforeEach(() => {
    vi.resetAllMocks();

    for (const key of Object.keys(process.env)) {
      if (/^(DEBUG|RUST_LOG|RUST_BACKTRACE|PRISMA_LOG.*|PRISMA_DEBUG.*|OTEL_.*|SENTRY_.*)$/i.test(key)) {
        vi.stubEnv(key, undefined);
      }
    }

    events = [];
    unsafe = false;
    invalidReceipt = false;

    mock.query.mockResolvedValue([issuerIdentity()]);
    mock.disconnect.mockResolvedValue(undefined);

    transactionQuery = vi.fn(async (strings) => {
      const sql = strings.join(" ");

      if (sql.includes("has_function_privilege")) {
        events.push("guard");

        return [{
          ...issuerIdentity(),
          settings_ok: !unsafe,
        }];
      }

      if (sql.includes(
        "FROM public.persist_administrator_operation_proof("
      )) {
        events.push("persist");

        return [{
          proofId: invalidReceipt
            ? "e".repeat(64)
            : "c".repeat(64),
          issuedAt: new Date(),
          expiresAt: new Date(Date.now() + 10000),
        }];
      }

      if (sql.includes("synchronous_commit")) {
        events.push("transaction-policy");
        return [];
      }

      throw new Error("UNEXPECTED_QUERY");
    });

    mock.transaction.mockImplementation(async (callback) => {
      const receipt = await callback({
        $queryRaw: transactionQuery,
      });

      events.push("commit-confirmed");
      return receipt;
    });

    mock.issue.mockImplementation(
      async (_context, _credential, _response, _resolver, persist) => {
        const receipt = await persist(request());

        return {
          status: "PROOF_PERSISTED",
          proofId: receipt.proofId,
        };
      },
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const issue = (service) =>
    service.issue({}, {}, {}, async () => null);

  it("rejects disabled and administrator-role issuer configuration", async () => {
    expect(await createProtectedAdministratorIssuerService({
      ...issuerConfig(), mode: "DISABLED",
    })).toBeNull();

    expect(await createProtectedAdministratorIssuerService(
      configuration(),
    )).toBeNull();

    expect(mock.construct).not.toHaveBeenCalled();
  });

  it("rejects issuer connection identity and excess privileges", async () => {
    for (const row of [
      identity(),
      { ...issuerIdentity(), protected_rpc: false },
      { ...issuerIdentity(), no_direct_authority: false },
      { ...issuerIdentity(), settings_ok: false },
    ]) {
      mock.query.mockResolvedValue([row]);

      expect(await createProtectedAdministratorIssuerService(
        issuerConfig(),
      )).toBeNull();
    }

    expect(mock.disconnect).toHaveBeenCalledTimes(4);
  });

  it("uses guarded committed persistence behind the existing issuance service", async () => {
    const service = await createProtectedAdministratorIssuerService(
      issuerConfig(),
    );

    expect(service).not.toBeNull();
    expect(Object.keys(service).sort()).toEqual([
      "close", "issue",
    ]);

    expect(await issue(service)).toEqual({
      status: "PROOF_PERSISTED",
      proofId: "c".repeat(64),
    });

    expect(events).toEqual([
      "transaction-policy",
      "guard",
      "persist",
      "commit-confirmed",
    ]);

    expect(mock.transaction).toHaveBeenCalledTimes(1);

    expect(mock.transaction.mock.calls[0][1].isolationLevel)
      .toBe("Serializable");

    await service.close();
  });

  it("rejects unsafe acquired connection before persistence", async () => {
    const service = await createProtectedAdministratorIssuerService(
      issuerConfig(),
    );

    unsafe = true;

    expect(await issue(service)).toBeNull();

    expect(events).toEqual([
      "transaction-policy", "guard",
    ]);

    expect(mock.transaction).toHaveBeenCalledTimes(1);

    await service.close();
  });

  it("rejects a substituted persistence receipt before commit", async () => {
    const service = await createProtectedAdministratorIssuerService(
      issuerConfig(),
    );

    invalidReceipt = true;

    expect(await issue(service)).toBeNull();

    expect(events).toEqual([
      "transaction-policy", "guard", "persist",
    ]);

    await service.close();
  });

  it("does not deliver a proof when transaction completion is uncertain", async () => {
    const service = await createProtectedAdministratorIssuerService(
      issuerConfig(),
    );

    mock.transaction.mockImplementation(async (callback) => {
      await callback({ $queryRaw: transactionQuery });
      throw new Error("SYNTHETIC_COMMIT_UNCONFIRMED");
    });

    expect(await issue(service)).toBeNull();
    expect(mock.transaction).toHaveBeenCalledTimes(1);
    expect(events).not.toContain("commit-confirmed");

    await service.close();
  });

  it("rejects diagnostic activation and further issuance after closure", async () => {
    const service = await createProtectedAdministratorIssuerService(
      issuerConfig(),
    );

    vi.stubEnv("DEBUG", "prisma:*");

    expect(await issue(service)).toBeNull();

    vi.stubEnv("DEBUG", undefined);

    expect(await service.close()).toBe(true);
    expect(await service.close()).toBe(true);
    expect(await issue(service)).toBeNull();

    expect(mock.issue).not.toHaveBeenCalled();
    expect(mock.disconnect).toHaveBeenCalledTimes(1);
  });
});
