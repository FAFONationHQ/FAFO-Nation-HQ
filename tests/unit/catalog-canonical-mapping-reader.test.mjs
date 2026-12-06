import assert from "node:assert/strict";
import { test } from "vitest";
import {
  CanonicalMappingReader,
} from "../../lib/catalog/canonical-mapping-reader.ts";
import {
  deriveCatalogMappingScopeKey,
} from "../../lib/catalog/mapping-scope-identity.ts";

const tenant = "canonical-reader-tenant";
const kind = "EDITOR_PRODUCT_BINDING";
const scope = { product: "fixture-product", version: 1 };
const key = deriveCatalogMappingScopeKey(tenant, kind, scope);
const time = new Date("2026-12-05T12:00:00.000Z");

function record(id, state = "ACTIVE", replacementId = null) {
  const version = state === "ACTIVE" ? 0 : 1;

  return {
    mapping: {
      id,
      tenantId: tenant,
      kind,
      scopeKey: key,
      scope,
      state,
      version,
      updatedAt: time,
    },
    governingEvent: {
      mappingId: id,
      tenantId: tenant,
      kind,
      resultingState: state,
      resultingVersion: version,
      createdAt: time,
      replacementId,
      action: {
        ACTIVE: "ESTABLISH",
        SUPERSEDED: "SUPERSEDE",
        INVALIDATED: "INVALIDATE",
        WITHDRAWN: "WITHDRAW",
      }[state],
    },
  };
}

function harness(result, throws = false) {
  const calls = [];

  const reader = new CanonicalMappingReader({
    async readScope(...args) {
      calls.push(args);
      if (throws) throw new Error("Fixture outage");
      return result;
    },
  });

  return {
    calls,
    read: (input = scope) => reader.read(tenant, kind, input),
  };
}

function found(...records) {
  return harness({ status: "FOUND", records });
}

test("derives exact canonical key internally", async () => {
  const h = found(record("current"));
  const result = await h.read();

  assert.equal(result.status, "CANDIDATE");
  assert.deepEqual(h.calls, [[tenant, kind, key, scope]]);
  assert.equal("approved" in result, false);
  assert.equal("productionAuthorized" in result, false);
});

test("invalid scope never reaches persistence", async () => {
  const h = found(record("current"));

  assert.equal((await h.read([])).status, "INVALID");
  assert.equal(h.calls.length, 0);
});

for (const status of ["NOT_FOUND", "INVALID", "UNAVAILABLE"]) {
  test(`preserves ${status}`, async () => {
    const h = harness({ status, records: [] });
    assert.deepEqual(await h.read(), { status });
  });
}

test("repository exception fails closed", async () => {
  assert.equal(
    (await harness(null, true).read()).status,
    "UNAVAILABLE",
  );
});

test("empty FOUND is invalid", async () => {
  assert.equal((await found().read()).status, "INVALID");
});

test("multiple active mappings conflict", async () => {
  assert.equal(
    (await found(record("a"), record("b")).read()).status,
    "CONFLICTING",
  );
});

for (const state of ["INVALIDATED", "WITHDRAWN", "SUPERSEDED"]) {
  test(`${state} alone cannot confer authority`, async () => {
    assert.equal(
      (await found(record("old", state)).read()).status,
      "INACTIVE",
    );
  });
}

test("explicit replacement chain resolves to current candidate", async () => {
  const current = record("current");

  const result = await found(
    record("old", "SUPERSEDED", "middle"),
    current,
    record("middle", "SUPERSEDED", "current"),
  ).read();

  assert.equal(result.status, "CANDIDATE");
  assert.equal(result.candidate.mapping.id, "current");
});

test("unrelated invalidated record blocks candidate", async () => {
  assert.equal(
    (await found(
      record("old", "INVALIDATED"),
      record("current"),
    ).read()).status,
    "CONFLICTING",
  );
});

test("unrelated withdrawn record blocks candidate", async () => {
  assert.equal(
    (await found(
      record("old", "WITHDRAWN"),
      record("current"),
    ).read()).status,
    "CONFLICTING",
  );
});

test("missing replacement fails closed", async () => {
  assert.equal(
    (await found(
      record("old", "SUPERSEDED", "missing"),
      record("current"),
    ).read()).status,
    "INVALID",
  );
});

test("cyclic replacement history fails closed", async () => {
  assert.equal(
    (await found(
      record("a", "SUPERSEDED", "b"),
      record("b", "SUPERSEDED", "a"),
      record("current"),
    ).read()).status,
    "INVALID",
  );
});

test("competing predecessors conflict", async () => {
  assert.equal(
    (await found(
      record("a", "SUPERSEDED", "current"),
      record("b", "SUPERSEDED", "current"),
      record("current"),
    ).read()).status,
    "CONFLICTING",
  );
});

test("duplicate mapping identity is invalid", async () => {
  assert.equal(
    (await found(record("a"), record("a")).read()).status,
    "INVALID",
  );
});

for (const [label, mutate] of [
  ["foreign tenant", (r) => { r.mapping.tenantId = "foreign"; }],
  ["wrong kind", (r) => { r.mapping.kind = "STATIC_PRESENTATION"; }],
  ["wrong key", (r) => { r.mapping.scopeKey = "wrong"; }],
  ["wrong scope", (r) => { r.mapping.scope = {}; }],
  ["wrong event version", (r) => { r.governingEvent.resultingVersion = 9; }],
  ["wrong event tenant", (r) => { r.governingEvent.tenantId = "foreign"; }],
  ["wrong event state", (r) => { r.governingEvent.resultingState = "WITHDRAWN"; }],
  ["wrong event action", (r) => { r.governingEvent.action = "WITHDRAW"; }],
]) {
  test(`${label} cannot produce a candidate`, async () => {
    const r = record("current");
    mutate(r);
    assert.equal((await found(r).read()).status, "INVALID");
  });
}