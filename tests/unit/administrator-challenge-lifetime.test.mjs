import { describe, expect, it } from "vitest";

import {
  deriveAdministratorChallengeLifetime as derive,
  evaluateAdministratorChallengeLifetime as evaluate,
} from "../../lib/foundation/administrator-challenge-lifetime.ts";

const issuedAt = "2026-12-14T12:00:03.000Z";

function fixture() {
  return {
    evaluatedAt: issuedAt,
    session: {
      status: "VERIFIED",
      actorKind: "HUMAN",
      authenticatedAt: "2026-12-14T12:00:00.000Z",
      verifiedAt: "2026-12-14T12:00:01.000Z",
      freshUntil: "2026-12-14T12:00:25.000Z",
      binding: {
        evaluatedAt: "2026-12-14T12:00:01.000Z",
      },
    },
    grant: {
      status: "GRANTED",
      effectiveAt: "2026-12-13T12:00:00.000Z",
      freshUntil: "2026-12-14T12:00:26.000Z",
      binding: {
        evaluatedAt: "2026-12-14T12:00:02.000Z",
      },
    },
  };
}

describe("Administrator challenge lifetime", () => {
  it("preserves the stricter upstream session expiry", () => {
    expect(derive(fixture(), issuedAt)).toEqual({
      issuedAt,
      expiresAt: "2026-12-14T12:00:25.000Z",
    });
  });

  it("preserves the stricter permission expiry", () => {
    const evidence = fixture();

    evidence.grant.freshUntil =
      "2026-12-14T12:00:10.000Z";

    expect(derive(evidence, issuedAt).expiresAt).toBe(
      "2026-12-14T12:00:10.000Z",
    );
  });

  it("cannot exceed the session verification age limit", () => {
    const evidence = fixture();

    evidence.session.freshUntil =
      "2026-12-14T12:05:00.000Z";

    evidence.grant.freshUntil =
      "2026-12-14T12:05:00.000Z";

    expect(derive(evidence, issuedAt).expiresAt).toBe(
      "2026-12-14T12:00:31.000Z",
    );
  });

  it("cannot exceed the permission evaluation age limit", () => {
    const evidence = fixture();

    evidence.session.verifiedAt = issuedAt;
    evidence.session.binding.evaluatedAt =
      "2026-12-14T12:00:01.000Z";

    evidence.session.verifiedAt =
      "2026-12-14T12:00:01.000Z";

    evidence.session.freshUntil =
      "2026-12-14T12:05:00.000Z";

    evidence.grant.freshUntil =
      "2026-12-14T12:05:00.000Z";

    evidence.grant.binding.evaluatedAt =
      "2026-12-14T12:00:01.000Z";

    expect(derive(evidence, issuedAt).expiresAt).toBe(
      "2026-12-14T12:00:31.000Z",
    );
  });

  it("preserves the authentication age limit", () => {
    const evidence = fixture();

    evidence.session.authenticatedAt =
      "2026-12-14T11:55:05.000Z";

    expect(derive(evidence, issuedAt).expiresAt).toBe(
      "2026-12-14T12:00:05.000Z",
    );
  });

  it("never exceeds thirty seconds", () => {
    const evidence = fixture();

    evidence.session.verifiedAt = issuedAt;
    evidence.session.binding.evaluatedAt = issuedAt;
    evidence.grant.binding.evaluatedAt = issuedAt;

    evidence.session.freshUntil =
      "2026-12-14T12:05:00.000Z";

    evidence.grant.freshUntil =
      "2026-12-14T12:05:00.000Z";

    expect(derive(evidence, issuedAt).expiresAt).toBe(
      "2026-12-14T12:00:33.000Z",
    );
  });

  it("accepts evaluation at issuance", () => {
    const evidence = fixture();

    expect(evaluate(
      evidence,
      derive(evidence, issuedAt),
      issuedAt,
    )).toBe("FRESH");
  });

  it("accepts the final millisecond before expiration", () => {
    const evidence = fixture();

    expect(evaluate(
      evidence,
      derive(evidence, issuedAt),
      "2026-12-14T12:00:24.999Z",
    )).toBe("FRESH");
  });

  it.each([
    "2026-12-14T12:00:25.000Z",
    "2026-12-14T12:00:25.001Z",
    "2026-12-14T12:01:00.000Z",
  ])("rejects expired challenges at %s", now => {
    const evidence = fixture();

    expect(evaluate(
      evidence,
      derive(evidence, issuedAt),
      now,
    )).toBe("STALE");
  });

  it("rejects evaluation before issuance", () => {
    const evidence = fixture();

    expect(evaluate(
      evidence,
      derive(evidence, issuedAt),
      "2026-12-14T12:00:02.999Z",
    )).toBe("INVALID");
  });

  it("rejects issuance before evidence evaluation", () => {
    expect(() => derive(
      fixture(),
      "2026-12-14T12:00:02.000Z",
    )).toThrow();
  });

  it("rejects issuance at upstream expiration", () => {
    expect(() => derive(
      fixture(),
      "2026-12-14T12:00:25.000Z",
    )).toThrow();
  });

  it("rejects a caller-extended expiration", () => {
    const evidence = fixture();

    const lifetime = {
      ...derive(evidence, issuedAt),
      expiresAt: "2026-12-14T12:00:33.000Z",
    };

    expect(evaluate(
      evidence, lifetime, issuedAt,
    )).toBe("INVALID");
  });

  it.each([
    "",
    "invalid",
    "2026-02-30T12:00:00.000Z",
    "2026-12-14T12:00:00.000-00:00",
  ])("rejects malformed timestamp %s", timestamp => {
    const evidence = fixture();

    expect(() => derive(evidence, timestamp)).toThrow();

    expect(evaluate(
      evidence,
      derive(evidence, issuedAt),
      timestamp,
    )).toBe("INVALID");
  });

  it("rejects inconsistent evidence chronology", () => {
    const evidence = fixture();

    evidence.session.authenticatedAt =
      "2026-12-14T12:00:04.000Z";

    expect(() => derive(evidence, issuedAt)).toThrow();
  });

  it("rejects non-granted permission evidence", () => {
    const evidence = fixture();
    evidence.grant.status = "DENIED";

    expect(() => derive(evidence, issuedAt)).toThrow();
  });

  it("returns immutable temporal evidence without authority", () => {
    const result = derive(fixture(), issuedAt);

    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.keys(result).sort()).toEqual([
      "expiresAt",
      "issuedAt",
    ]);
  });
});

import {
  deriveAdministratorExecutionBudget as d33Budget,
} from "../../lib/foundation/administrator-challenge-lifetime.ts";

import {
  describe as d33Describe,
  expect as d33Expect,
  it as d33It,
} from "vitest";

d33Describe("trusted administrator execution deadline", () => {
  const observedAt = "2026-12-14T12:00:01.000Z";

  const proof = () => ({
    issuedAt: "2026-12-14T12:00:00.000Z",
    expiresAt: "2026-12-14T12:00:25.000Z",
  });

  const fresh = () => ({
    evaluatedAt: observedAt,
    session: {
      status: "VERIFIED",
      actorKind: "HUMAN",
      authenticatedAt: "2026-12-14T11:59:55.000Z",
      verifiedAt: observedAt,
      freshUntil: "2026-12-14T12:00:30.000Z",
      binding: { evaluatedAt: observedAt },
    },
    grant: {
      status: "GRANTED",
      effectiveAt: "2026-12-14T11:59:50.000Z",
      freshUntil: "2026-12-14T12:00:30.000Z",
      binding: { evaluatedAt: observedAt },
    },
  });

  d33It("preserves proof expiry and existing transaction ceiling", () => {
    const result = d33Budget(fresh(), proof(), observedAt);

    d33Expect(result).toEqual({
      authorityExpiresAt: "2026-12-14T12:00:25.000Z",
      mustFinishBy: "2026-12-14T12:00:24.000Z",
      transactionTimeoutMs: 15000,
    });

    d33Expect(Object.isFrozen(result)).toBe(true);
  });

  d33It("shortens the budget to the original proof deadline", () => {
    const retained = proof();
    retained.expiresAt = "2026-12-14T12:00:06.000Z";

    d33Expect(
      d33Budget(fresh(), retained, observedAt)
    ).toEqual({
      authorityExpiresAt: retained.expiresAt,
      mustFinishBy: "2026-12-14T12:00:05.000Z",
      transactionTimeoutMs: 4000,
    });
  });

  d33It("honours an earlier fresh session expiration", () => {
    const evidence = fresh();
    evidence.session.freshUntil =
      "2026-12-14T12:00:05.000Z";

    d33Expect(
      d33Budget(evidence, proof(), observedAt)
        .transactionTimeoutMs
    ).toBe(3000);
  });

  d33It("honours an earlier fresh permission expiration", () => {
    const evidence = fresh();
    evidence.grant.freshUntil =
      "2026-12-14T12:00:04.000Z";

    d33Expect(
      d33Budget(evidence, proof(), observedAt)
        .transactionTimeoutMs
    ).toBe(2000);
  });

  d33It("preserves the existing authentication age ceiling", () => {
    const evidence = fresh();
    evidence.session.authenticatedAt =
      "2026-12-14T11:55:05.000Z";

    d33Expect(
      d33Budget(evidence, proof(), observedAt)
        .transactionTimeoutMs
    ).toBe(3000);
  });

  d33It("rejects cached evidence predating proof issuance", () => {
    const evidence = fresh();
    const earlier = "2026-12-14T11:59:59.000Z";

    evidence.evaluatedAt = earlier;
    evidence.session.verifiedAt = earlier;
    evidence.session.binding.evaluatedAt = earlier;
    evidence.grant.binding.evaluatedAt = earlier;

    d33Expect(() => {
      d33Budget(evidence, proof(), observedAt);
    }).toThrow("EXECUTION_DEADLINE_UNAVAILABLE");
  });

  d33It("rejects proof expiration at the observation boundary", () => {
    const retained = proof();
    retained.expiresAt = observedAt;

    d33Expect(() => {
      d33Budget(fresh(), retained, observedAt);
    }).toThrow("EXECUTION_DEADLINE_UNAVAILABLE");
  });

  d33It("rejects execution when only the safety reserve remains", () => {
    const retained = proof();
    retained.expiresAt = "2026-12-14T12:00:02.000Z";

    d33Expect(() => {
      d33Budget(fresh(), retained, observedAt);
    }).toThrow("EXECUTION_DEADLINE_UNAVAILABLE");
  });

  d33It("rejects proof lifetimes beyond the approved ceiling", () => {
    const retained = proof();
    retained.expiresAt = "2026-12-14T12:00:30.001Z";

    d33Expect(() => {
      d33Budget(fresh(), retained, observedAt);
    }).toThrow("EXECUTION_DEADLINE_UNAVAILABLE");
  });

  d33It("rejects future proof issuance", () => {
    const retained = proof();
    retained.issuedAt = "2026-12-14T12:00:02.000Z";

    d33Expect(() => {
      d33Budget(fresh(), retained, observedAt);
    }).toThrow("EXECUTION_DEADLINE_UNAVAILABLE");
  });

  d33It("rejects malformed or noncanonical proof timestamps", () => {
    const retained = proof();
    retained.expiresAt = "2026-12-14T12:00:25Z";

    d33Expect(() => {
      d33Budget(fresh(), retained, observedAt);
    }).toThrow("EXECUTION_DEADLINE_UNAVAILABLE");
  });

  d33It("rejects unavailable or denied fresh authority", () => {
    const evidence = fresh();
    evidence.grant.status = "DENIED";

    d33Expect(() => {
      d33Budget(evidence, proof(), observedAt);
    }).toThrow("EXECUTION_DEADLINE_UNAVAILABLE");
  });
});
