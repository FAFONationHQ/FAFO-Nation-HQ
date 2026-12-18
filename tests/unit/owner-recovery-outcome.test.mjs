import { describe, expect, it } from "vitest";
import {
  classifyOwnerRecoveryOutcome,
} from "../../lib/foundation/owner-recovery-outcome.ts";

const baseline = Object.freeze({
  mutationAttempted: false,
  rejectionEstablished: false,
  rollbackEstablished: false,
  durableCommitEstablished: false,
  reciprocalEvidenceEstablished: false,
  deadlineEstablished: false,
});

const classify = overrides =>
  classifyOwnerRecoveryOutcome({ ...baseline, ...overrides });

describe("owner recovery outcome policy", () => {
  it("requires established rejection before mutation", () => {
    expect(classify({ rejectionEstablished: true }).status)
      .toBe("REJECTED");
  });

  it("requires affirmative rollback evidence", () => {
    expect(classify({
      mutationAttempted: true,
      rollbackEstablished: true,
    }).status).toBe("ROLLED_BACK");
  });

  it("does not infer rollback from missing evidence", () => {
    expect(classify({ mutationAttempted: true }).status)
      .toBe("TRANSACTION_UNCONFIRMED");
  });

  it("does not infer rejection from absence of mutation evidence", () => {
    expect(classify({}).status)
      .toBe("TRANSACTION_UNCONFIRMED");
  });

  it("requires durable reciprocal evidence and deadline evidence", () => {
    expect(classify({
      mutationAttempted: true,
      durableCommitEstablished: true,
      reciprocalEvidenceEstablished: true,
      deadlineEstablished: true,
    }).status).toBe("COMMITTED");
  });

  it("preserves committed deadline uncertainty", () => {
    const result = classify({
      mutationAttempted: true,
      durableCommitEstablished: true,
      reciprocalEvidenceEstablished: true,
    });
    expect(result.status).toBe("COMMITTED_DEADLINE_UNCONFIRMED");
    expect(result.reconciliationRequired).toBe(true);
  });

  it("denies success without reciprocal evidence", () => {
    expect(classify({
      mutationAttempted: true,
      durableCommitEstablished: true,
      deadlineEstablished: true,
    }).status).toBe("TRANSACTION_UNCONFIRMED");
  });

  it.each([
    { mutationAttempted: true, rejectionEstablished: true },
    { rollbackEstablished: true },
    { durableCommitEstablished: true },
    {
      mutationAttempted: true,
      durableCommitEstablished: true,
      rollbackEstablished: true,
    },
    { reciprocalEvidenceEstablished: true },
    { deadlineEstablished: true },
    { mutationAttempted: "true" },
    { rollbackEstablished: null },
  ])("fails closed on inconsistent or malformed facts: %j", facts => {
    expect(classify(facts).status)
      .toBe("TRANSACTION_UNCONFIRMED");
  });

  it("fails closed on absent input", () => {
    expect(classifyOwnerRecoveryOutcome(null).status)
      .toBe("TRANSACTION_UNCONFIRMED");
  });

  it("fails closed on incomplete input", () => {
    expect(classifyOwnerRecoveryOutcome({}).status)
      .toBe("TRANSACTION_UNCONFIRMED");
  });

  it("never confers authority or permits automatic retry", () => {
    const keys = Object.keys(baseline);

    for (let mask = 0; mask < 64; mask++) {
      const facts = Object.fromEntries(
        keys.map((key, index) => [
          key,
          Boolean(mask & (1 << index)),
        ]),
      );
      const result = classifyOwnerRecoveryOutcome(facts);

      expect(result.automaticRetryAllowed).toBe(false);
      expect(result.authorityConferred).toBe(false);
      expect(result.freshAuthorizationRequired).toBe(true);
      expect(Object.isFrozen(result)).toBe(true);

      if (result.status === "COMMITTED") {
        expect(facts.mutationAttempted).toBe(true);
        expect(facts.durableCommitEstablished).toBe(true);
        expect(facts.reciprocalEvidenceEstablished).toBe(true);
        expect(facts.deadlineEstablished).toBe(true);
        expect(facts.rollbackEstablished).toBe(false);
        expect(facts.rejectionEstablished).toBe(false);
      }

      if (result.status === "ROLLED_BACK") {
        expect(facts.rollbackEstablished).toBe(true);
        expect(facts.durableCommitEstablished).toBe(false);
      }

      if (result.status === "TRANSACTION_UNCONFIRMED") {
        expect(result.reconciliationRequired).toBe(true);
      }
    }
  });
});
