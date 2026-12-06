import assert from "node:assert/strict";
import { test, vi } from "vitest";

vi.mock("../../lib/foundation/catalog-mapping-transaction.ts", () => {
  class MappingTransactionFault extends Error {
    constructor(code) {
      super(code);
      this.code = code;
    }
  }

  return {
    MappingTransactionFault,
    applyMappingTransaction: vi.fn(),
  };
});

import {
  applyMappingTransaction,
  MappingTransactionFault,
} from "../../lib/foundation/catalog-mapping-transaction.ts";

import {
  InternalCatalogMappingTransactionOwner,
} from "../../lib/foundation/catalog-mapping-transaction-owner.ts";

const provenance = {
  evidenceReference: "fixture-evidence",
  authorityReference: "fixture-authority",
};

function operation(changes = {}) {
  return {
    tenantId: "fixture-tenant",
    kind: "EDITOR_PRODUCT_BINDING",
    scope: { productId: "fixture-product" },
    mappingId: "fixture-mapping",
    operationId: "fixture-operation",
    subjectId: "fixture-subject",
    action: "ESTABLISH",
    expectedVersion: null,
    replacementId: null,
    mappingPayload: { syntheticFixture: true },
    dependencyProvenance: [{ reference: "fixture-dependency" }],
    ...changes,
  };
}

function approved(query, changes = {}) {
  return {
    status: "APPROVED",
    authorityId: "fixture-authority",
    authorityVersion: 1,
    approvalId: "fixture-approval",
    approvalVersion: 2,
    approvedAt: new Date(Date.now() - 60000).toISOString(),
    freshUntil: new Date(Date.now() + 60000).toISOString(),
    binding: { ...query },
    ...changes,
  };
}

function harness(options = {}) {
  const state = {
    transactions: 0,
    commits: 0,
    rollbacks: 0,
    constraints: 0,
    approvals: 0,
  };

  const receipt = Object.freeze({
    status: "APPLIED",
    mappingId: "fixture-mapping",
    resultingVersion: 0,
    resultingState: "ACTIVE",
    replacementId: null,
    eventId: "fixture-event",
  });

  applyMappingTransaction.mockReset();
  applyMappingTransaction.mockResolvedValue(receipt);

  const tx = {
    async $executeRawUnsafe(sql) {
      assert.equal(sql, "SET CONSTRAINTS ALL IMMEDIATE");
      state.constraints += 1;
      if (options.constraintFailure) {
        throw new Error("Constraint failure");
      }
      if (options.afterConstraints) {
        options.afterConstraints();
      }
    },
  };

  const client = {
    async $transaction(callback, settings) {
      state.transactions += 1;
      assert.equal(settings.isolationLevel, "Serializable");
      assert.equal(settings.timeout, 15000);
      assert.equal(settings.maxWait, 5000);

      try {
        const result = await callback(tx);

        if (options.commitFailure) {
          throw new Error("Commit outcome unknown");
        }

        if (options.beforeCommit) {
          await options.beforeCommit();
        }

        state.commits += 1;
        return result;
      } catch (error) {
        state.rollbacks += 1;
        throw error;
      }
    },
  };

  const authority = {
    async evaluate(query) {
      state.approvals += 1;
      return options.evaluate
        ? options.evaluate(query)
        : approved(query);
    },
  };

  return {
    state,
    receipt,
    tx,
    owner: new InternalCatalogMappingTransactionOwner(
      client,
      options.missingProvider ? undefined : authority,
    ),
  };
}

for (const kind of [
  "EDITOR_PRODUCT_BINDING",
  "STATIC_PRESENTATION",
]) {
  test(`${kind}: exact evidence reaches writer once`, async () => {
    let decision;

    const h = harness({
      evaluate(query) {
        decision = approved(query);
        return decision;
      },
    });

    const result = await h.owner.execute(
      operation({ kind }),
      provenance,
    );

    assert.equal(result.status, "COMMITTED");
    assert.equal(result.receipt, h.receipt);
    assert.equal(h.state.approvals, 1);
    assert.equal(h.state.commits, 1);
    assert.equal(h.state.constraints, 1);
    assert.equal(applyMappingTransaction.mock.calls.length, 1);

    const [tx, prepared, evidence] =
      applyMappingTransaction.mock.calls[0];

    assert.equal(tx, h.tx);
    assert.deepEqual(evidence.approvalEvidence, decision);
    assert.notEqual(evidence.approvalEvidence, decision);
    assert.equal(
      evidence.approvalEvidence.binding.requestFingerprint,
      prepared.requestFingerprint,
    );
    assert.equal(
      evidence.provenance.authorityReference,
      provenance.authorityReference,
    );
  });
}

for (const [name, options, expected] of [
  [
    "denied approval",
    { evaluate: () => ({ status: "DENIED" }) },
    "APPROVAL_DENIED",
  ],
  [
    "missing provider",
    { missingProvider: true },
    "APPROVAL_UNAVAILABLE",
  ],
  [
    "provider failure",
    { evaluate: () => { throw new Error("Unavailable"); } },
    "APPROVAL_UNAVAILABLE",
  ],
  [
    "expired approval",
    {
      evaluate: query => approved(query, {
        freshUntil: query.evaluatedAt,
      }),
    },
    "APPROVAL_INVALID",
  ],
  [
    "mismatched approval",
    {
      evaluate: query => approved({
        ...query,
        subjectId: "foreign-subject",
      }),
    },
    "APPROVAL_INVALID",
  ],
]) {
  test(`${name}: no write or commit`, async () => {
    const h = harness(options);

    const result = await h.owner.execute(
      operation(),
      provenance,
    );

    assert.equal(result.status, expected);
    assert.equal(h.state.commits, 0);
    assert.equal(h.state.rollbacks, 1);
    assert.equal(applyMappingTransaction.mock.calls.length, 0);
  });
}

for (const action of ["INVALIDATE", "WITHDRAW"]) {
  test(`${action}: no approval fabricated`, async () => {
    const h = harness({ missingProvider: true });

    const result = await h.owner.execute(
      operation({
        action,
        expectedVersion: 0,
        mappingPayload: null,
        dependencyProvenance: null,
      }),
      provenance,
    );

    assert.equal(result.status, "COMMITTED");
    assert.equal(h.state.approvals, 0);
    assert.equal(
      applyMappingTransaction.mock.calls[0][2].approvalEvidence,
      null,
    );
  });
}

test("invalid request never opens transaction", async () => {
  const h = harness();

  const result = await h.owner.execute(
    operation({ tenantId: "" }),
    provenance,
  );

  assert.equal(result.status, "INVALID_REQUEST");
  assert.equal(h.state.transactions, 0);
});

test("invalid provenance never opens transaction", async () => {
  const h = harness();

  const result = await h.owner.execute(
    operation(),
    { ...provenance, authorityReference: "" },
  );

  assert.equal(result.status, "INVALID_REQUEST");
  assert.equal(h.state.transactions, 0);
});

test("stale writer fault rolls back without retry", async () => {
  const h = harness();

  applyMappingTransaction.mockRejectedValue(
    new MappingTransactionFault("STALE_STATE"),
  );

  const result = await h.owner.execute(
    operation(),
    provenance,
  );

  assert.equal(result.status, "STALE_STATE");
  assert.equal(h.state.rollbacks, 1);
  assert.equal(h.state.transactions, 1);
  assert.equal(h.state.commits, 0);
});

test("constraint failure never returns success", async () => {
  const h = harness({ constraintFailure: true });

  const result = await h.owner.execute(
    operation(),
    provenance,
  );

  assert.equal(result.status, "TRANSACTION_UNCONFIRMED");
  assert.equal(h.state.commits, 0);
  assert.equal(h.state.transactions, 1);
  assert.equal(h.state.rollbacks, 1);
});

test("unknown commit outcome never returns success", async () => {
  const h = harness({ commitFailure: true });

  const result = await h.owner.execute(
    operation(),
    provenance,
  );

  assert.equal(result.status, "TRANSACTION_UNCONFIRMED");
  assert.equal(h.state.transactions, 1);
  assert.equal(h.state.commits, 0);
});

test("receipt withheld until transaction resolves", async () => {
  let release;
  let entered;

  const waiting = new Promise(resolve => {
    release = resolve;
  });

  const reached = new Promise(resolve => {
    entered = resolve;
  });

  const h = harness({
    async beforeCommit() {
      entered();
      await waiting;
    },
  });

  let settled = false;

  const pending = h.owner.execute(
    operation(),
    provenance,
  ).then(result => {
    settled = true;
    return result;
  });

  await reached;

  assert.equal(settled, false);
  assert.equal(h.state.commits, 0);

  release();

  const result = await pending;

  assert.equal(result.status, "COMMITTED");
  assert.equal(h.state.commits, 1);
});

test("approval expiring during evaluation prevents write", async () => {
  vi.useFakeTimers();

  try {
    const h = harness({
      evaluate(query) {
        const decision = approved(query);
        vi.setSystemTime(new Date(decision.freshUntil));
        return decision;
      },
    });

    const result = await h.owner.execute(
      operation(),
      provenance,
    );

    assert.equal(result.status, "APPROVAL_INVALID");
    assert.equal(applyMappingTransaction.mock.calls.length, 0);
    assert.equal(h.state.rollbacks, 1);
  } finally {
    vi.useRealTimers();
  }
});

test("approval expiring before commit triggers rollback", async () => {
  vi.useFakeTimers();

  try {
    const h = harness({
      afterConstraints() {
        vi.setSystemTime(new Date(Date.now() + 120000));
      },
    });

    const result = await h.owner.execute(
      operation(),
      provenance,
    );

    assert.equal(result.status, "APPROVAL_INVALID");
    assert.equal(applyMappingTransaction.mock.calls.length, 1);
    assert.equal(h.state.rollbacks, 1);
    assert.equal(h.state.commits, 0);
  } finally {
    vi.useRealTimers();
  }
});

test("caller mutation cannot change prepared operation", async () => {
  const input = operation();

  const h = harness({
    evaluate(query) {
      input.mappingPayload.syntheticFixture = false;
      input.subjectId = "changed-subject";
      return approved(query);
    },
  });

  const result = await h.owner.execute(input, provenance);

  assert.equal(result.status, "COMMITTED");

  const prepared = applyMappingTransaction.mock.calls[0][1];

  assert.equal(prepared.operation.subjectId, "fixture-subject");
  assert.equal(
    prepared.operation.mappingPayload.syntheticFixture,
    true,
  );
});