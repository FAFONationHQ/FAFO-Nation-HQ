import {
  afterEach, beforeEach, describe, expect, it, vi,
} from "vitest";

vi.mock(
  "../../lib/foundation/administrator-execution-evidence.ts",
  () => ({
    resolveAdministratorExecutionEvidence: vi.fn(),
  }),
);

import {
  resolveAdministratorExecutionEvidence as resolveEvidence,
} from "../../lib/foundation/administrator-execution-evidence.ts";

import {
  InternalAdministratorPermissionTransactionOwner,
} from "../../lib/foundation/administrator-permission-transaction-owner.ts";

import {
  deriveAdministratorContextSnapshot,
} from "../../lib/foundation/administrator-context-binding.ts";

const base = Date.parse("2026-12-14T12:00:00.000Z");
const stamp = (offset) => new Date(base + offset).toISOString();

function fixture() {
  const operation = {
    tenantId: "fafo-nation",
    memberId: "target-member",
    membershipId: "target-membership",
    permission: "catalog.operate",
    grantId: "target-grant",
    operationId: "protected-operation",
    action: "ISSUE",
    expectedVersion: null,
  };

  const original = {
    tenantId: "fafo-nation",
    identityId: "administrator-identity",
    memberId: "administrator-member",
    membershipId: "administrator-membership",
    permission: "permission.manage",
    evaluatedAt: stamp(0),
    session: {
      status: "VERIFIED",
      actorKind: "HUMAN",
      provider: "clerk",
      providerSubject: "user_test",
      sessionId: "sess_test",
      authorityId: "session-authority",
      authorityVersion: 1,
      verificationReference: "verification-original",
      authenticatedAt: stamp(-5000),
      verifiedAt: stamp(0),
      freshUntil: stamp(25000),
      binding: {
        credentialFingerprint: "a".repeat(64),
        evaluatedAt: stamp(0),
      },
    },
    grant: {
      status: "GRANTED",
      authorityId: "permission-authority",
      authorityVersion: 1,
      grantId: "administrator-grant",
      grantVersion: 0,
      effectiveAt: stamp(-10000),
      freshUntil: stamp(25000),
      binding: {
        tenantId: "fafo-nation",
        memberId: "administrator-member",
        membershipId: "administrator-membership",
        permission: "permission.manage",
        evaluatedAt: stamp(0),
      },
    },
  };

  const fresh = structuredClone(original);

  fresh.evaluatedAt = stamp(2000);
  fresh.session.verifiedAt = stamp(2000);
  fresh.session.binding.evaluatedAt = stamp(2000);
  fresh.grant.binding.evaluatedAt = stamp(2000);
  fresh.session.verificationReference = "verification-fresh";

  const proof = {
    proofId: "b".repeat(64),
    secret: "A".repeat(43),
    issuedAt: stamp(1000),
    expiresAt: stamp(10000),
    retained: deriveAdministratorContextSnapshot(
      operation,
      original,
    ),
  };

  const receipt = {
    status: "APPLIED_UNCOMMITTED",
    tenantId: operation.tenantId,
    grantId: operation.grantId,
    operationId: operation.operationId,
    action: operation.action,
    version: 0,
    proofId: proof.proofId,
    recordedAt: stamp(2000),
  };

  const tx = {
    $queryRaw: vi.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ receipt }]),
  };

  const client = {
    $transaction: vi.fn(async (callback) => callback(tx)),
  };

  const owner = new InternalAdministratorPermissionTransactionOwner(
    client,
    {},
  );

  resolveEvidence.mockResolvedValue({
    status: "ADMINISTRATOR_EVIDENCE_CANDIDATE",
    administrator: fresh,
    operation,
  });

  return {
    operation, original, fresh, proof, receipt, tx, client, owner,
    execute: () => owner.executeProtected(
      operation, "synthetic-credential", proof,
    ),
  };
}

describe("trusted proof-bound transaction owner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(base + 2000);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("acknowledges committed exact permission execution", async () => {
    const f = fixture();
    const result = await f.execute();

    expect(result.status).toBe("COMMITTED");
    expect(result.proofId).toBe(f.proof.proofId);
    expect(result.operationId).toBe(f.operation.operationId);
    expect(result).not.toHaveProperty("secret");
    expect(Object.isFrozen(result)).toBe(true);
    expect(f.client.$transaction).toHaveBeenCalledTimes(1);
  });

  it("uses a single protected RPC with bound parameters", async () => {
    const f = fixture();

    await f.execute();

    expect(f.tx.$queryRaw).toHaveBeenCalledTimes(2);

    const [sql, ...parameters] =
      f.tx.$queryRaw.mock.calls[1];

    expect(sql.join("")).toContain(
      "public.execute_administrator_operation_proof",
    );

    expect(parameters).toEqual([
      f.proof.proofId,
      f.proof.secret,
      f.proof.retained.operationCanonical,
      f.fresh.session.sessionId,
    ]);

    expect(sql.join("")).not.toContain(f.proof.secret);
  });

  it("reserves the connection wait within the original budget", async () => {
    const f = fixture();

    await f.execute();

    const options = f.client.$transaction.mock.calls[0][1];

    expect(options.isolationLevel).toBe("Serializable");
    expect(options.maxWait).toBeGreaterThan(0);
    expect(options.timeout).toBeGreaterThan(0);
    expect(options.maxWait + options.timeout).toBeLessThanOrEqual(7000);
  });

  it("rejects operation substitution before opening a transaction", async () => {
    const f = fixture();
    f.operation.operationId = "substituted-operation";

    expect(await f.execute()).toEqual({ status: "INVALID" });
    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("rejects malformed proof identifiers", async () => {
    const f = fixture();
    f.proof.proofId = "invalid";

    expect(await f.execute()).toEqual({ status: "INVALID" });
    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("rejects denied fresh provider authority", async () => {
    const f = fixture();
    resolveEvidence.mockResolvedValue({ status: "DENIED" });

    expect(await f.execute()).toEqual({ status: "DENIED" });
    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("rejects fresh session substitution", async () => {
    const f = fixture();
    f.fresh.session.sessionId = "substituted-session";

    expect(await f.execute()).toEqual({ status: "DENIED" });
    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("rejects cached evidence that predates issuance", async () => {
    const f = fixture();

    resolveEvidence.mockResolvedValue({
      status: "ADMINISTRATOR_EVIDENCE_CANDIDATE",
      administrator: f.original,
      operation: f.operation,
    });

    const result = await f.execute();

    expect(["STALE", "DENIED"]).toContain(result.status);
    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("rejects an exhausted budget after connection acquisition", async () => {
    const f = fixture();

    f.client.$transaction.mockImplementation(async (callback) => {
      vi.setSystemTime(base + 9500);
      return callback(f.tx);
    });

    expect(await f.execute()).toEqual({ status: "STALE" });
    expect(f.tx.$queryRaw).not.toHaveBeenCalled();
  });

  it("rejects clock regression during connection acquisition", async () => {
    const f = fixture();

    f.client.$transaction.mockImplementation(async (callback) => {
      vi.setSystemTime(base + 1900);
      return callback(f.tx);
    });

    expect(await f.execute()).toEqual({ status: "STALE" });
    expect(f.tx.$queryRaw).not.toHaveBeenCalled();
  });

  it("rejects an altered database execution receipt", async () => {
    const f = fixture();
    f.receipt.operationId = "wrong-operation";

    expect(await f.execute()).toEqual({
      status: "TRANSACTION_UNCONFIRMED",
    });

    expect(f.client.$transaction).toHaveBeenCalledTimes(1);
  });

  it("rejects a deadline exhausted before requesting commit", async () => {
    const f = fixture();

    f.tx.$queryRaw
      .mockReset()
      .mockResolvedValueOnce([])
      .mockImplementationOnce(async () => {
        vi.setSystemTime(base + 9500);
        return [{ receipt: f.receipt }];
      });

    expect(await f.execute()).toEqual({ status: "STALE" });
    expect(f.client.$transaction).toHaveBeenCalledTimes(1);
  });

  it("does not retry an uncertain commit", async () => {
    const f = fixture();

    f.client.$transaction.mockImplementation(async (callback) => {
      await callback(f.tx);
      throw new Error("synthetic connection loss at commit");
    });

    expect(await f.execute()).toEqual({
      status: "TRANSACTION_UNCONFIRMED",
    });

    expect(f.client.$transaction).toHaveBeenCalledTimes(1);
  });

  it("distinguishes late commit acknowledgment from rollback", async () => {
    const f = fixture();

    f.client.$transaction.mockImplementation(async (callback) => {
      const receipt = await callback(f.tx);

      vi.setSystemTime(base + 11000);

      return receipt;
    });

    const result = await f.execute();

    expect(result.status).toBe("COMMITTED_DEADLINE_UNCONFIRMED");
    expect(result.proofId).toBe(f.proof.proofId);
    expect(f.client.$transaction).toHaveBeenCalledTimes(1);
  });

  it("does not dispatch a protected administrative permission", async () => {
    const f = fixture();
    f.operation.permission = "permission.manage";

    expect(await f.execute()).toEqual({
      status: "RESTRICTED_PERMISSION",
    });

    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("does not report committed success before transaction resolution", async () => {
    const f = fixture();

    let release;

    const gate = new Promise(resolve => {
      release = resolve;
    });

    let callbackFinished = false;

    f.client.$transaction.mockImplementation(async (callback) => {
      const receipt = await callback(f.tx);
      callbackFinished = true;
      await gate;
      return receipt;
    });

    let acknowledged = false;

    const pending = f.execute().then(result => {
      acknowledged = true;
      return result;
    });

    for (let index = 0; index < 30 && !callbackFinished; index++) {
      await Promise.resolve();
    }

    expect(callbackFinished).toBe(true);
    expect(acknowledged).toBe(false);

    release();

    expect((await pending).status).toBe("COMMITTED");
  });
});

describe("trusted database proof observation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(base + 2000);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function observedFixture() {
    const f = fixture();

    const handle = {
      proofId: f.proof.proofId,
      secret: f.proof.secret,
    };

    const observedReceipt = {
      status: "PROOF_OBSERVED",
      proofId: f.proof.proofId,
      issuedAt: f.proof.issuedAt,
      expiresAt: f.proof.expiresAt,
      retained: structuredClone(f.proof.retained),
    };

    f.client.$queryRaw = vi.fn().mockResolvedValue([
      { receipt: observedReceipt },
    ]);

    return {
      ...f,
      handle,
      observedReceipt,
      executeObserved: () => f.owner.executeObserved(
        f.operation,
        "synthetic-credential",
        handle,
      ),
    };
  }

  it("retrieves exact database metadata and executes through D34", async () => {
    const f = observedFixture();

    const result = await f.executeObserved();

    expect(result.status).toBe("COMMITTED");
    expect(result.proofId).toBe(f.handle.proofId);
    expect(result).not.toHaveProperty("secret");
    expect(f.client.$queryRaw).toHaveBeenCalledTimes(1);
    expect(resolveEvidence).toHaveBeenCalledTimes(2);
    expect(f.client.$transaction).toHaveBeenCalledTimes(1);

    const [sql, ...parameters] =
      f.client.$queryRaw.mock.calls[0];

    expect(sql.join("")).toContain(
      "public.observe_administrator_execution_proof",
    );

    expect(parameters).toEqual([
      f.handle.proofId,
      f.handle.secret,
      f.proof.retained.operationCanonical,
      f.fresh.session.sessionId,
    ]);

    expect(sql.join("")).not.toContain(f.handle.secret);
  });

  it("rejects externally supplied authorization metadata", async () => {
    const f = observedFixture();

    f.handle.expiresAt = stamp(30000);

    expect(await f.executeObserved()).toEqual({
      status: "INVALID",
    });

    expect(f.client.$queryRaw).not.toHaveBeenCalled();
    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("rejects malformed proof handles before authority resolution", async () => {
    const f = observedFixture();

    f.handle.secret = "invalid";

    expect(await f.executeObserved()).toEqual({
      status: "INVALID",
    });

    expect(resolveEvidence).not.toHaveBeenCalled();
    expect(f.client.$queryRaw).not.toHaveBeenCalled();
  });

  it("rejects denied provider authority before observation", async () => {
    const f = observedFixture();

    resolveEvidence.mockResolvedValue({
      status: "DENIED",
    });

    expect(await f.executeObserved()).toEqual({
      status: "DENIED",
    });

    expect(f.client.$queryRaw).not.toHaveBeenCalled();
    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a substituted database proof identifier", async () => {
    const f = observedFixture();

    f.observedReceipt.proofId = "c".repeat(64);

    expect(await f.executeObserved()).toEqual({
      status: "UNAVAILABLE",
    });

    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("rejects unexpected fields including secret material", async () => {
    const f = observedFixture();

    f.observedReceipt.secretDigest = "d".repeat(64);

    const result = await f.executeObserved();

    expect(result).toEqual({
      status: "UNAVAILABLE",
    });

    expect(result).not.toHaveProperty("secretDigest");
    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("rejects altered canonical operation metadata", async () => {
    const f = observedFixture();

    f.observedReceipt.retained.operationCanonical += " ";

    expect(await f.executeObserved()).toEqual({
      status: "INVALID",
    });

    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("rejects corrupted retained context fingerprints", async () => {
    const f = observedFixture();

    f.observedReceipt.retained.contextFingerprint =
      "f".repeat(64);

    expect(await f.executeObserved()).toEqual({
      status: "INVALID",
    });

    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("does not expose observation errors or retry the request", async () => {
    const f = observedFixture();

    f.client.$queryRaw.mockRejectedValue(
      new Error("synthetic database error " + f.handle.secret),
    );

    expect(await f.executeObserved()).toEqual({
      status: "UNAVAILABLE",
    });

    expect(f.client.$queryRaw).toHaveBeenCalledTimes(1);
    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("rejects missing or ambiguous observation receipts", async () => {
    const f = observedFixture();

    f.client.$queryRaw.mockResolvedValueOnce([]);

    expect(await f.executeObserved()).toEqual({
      status: "UNAVAILABLE",
    });

    f.client.$queryRaw.mockResolvedValueOnce([
      { receipt: f.observedReceipt },
      { receipt: f.observedReceipt },
    ]);

    expect(await f.executeObserved()).toEqual({
      status: "UNAVAILABLE",
    });

    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("rejects session substitution during second authority resolution", async () => {
    const f = observedFixture();

    const altered = structuredClone(f.fresh);
    altered.session.sessionId = "substituted-session";

    resolveEvidence
      .mockResolvedValueOnce({
        status: "ADMINISTRATOR_EVIDENCE_CANDIDATE",
        administrator: f.fresh,
        operation: f.operation,
      })
      .mockResolvedValueOnce({
        status: "ADMINISTRATOR_EVIDENCE_CANDIDATE",
        administrator: altered,
        operation: f.operation,
      });

    expect(await f.executeObserved()).toEqual({
      status: "DENIED",
    });

    expect(resolveEvidence).toHaveBeenCalledTimes(2);
    expect(f.client.$transaction).not.toHaveBeenCalled();
  });

  it("rejects proof lifetime exhausted during receipt observation", async () => {
    const f = observedFixture();

    f.client.$queryRaw.mockImplementation(async () => {
      vi.setSystemTime(base + 9500);

      return [{ receipt: f.observedReceipt }];
    });

    expect(await f.executeObserved()).toEqual({
      status: "STALE",
    });

    expect(f.client.$transaction).not.toHaveBeenCalled();
  });
});
