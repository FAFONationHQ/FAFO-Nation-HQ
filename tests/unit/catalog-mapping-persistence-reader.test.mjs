import assert from "node:assert/strict";
import { test } from "vitest";
import {
  PrismaCatalogMappingAuthorityRepository,
} from "../../lib/foundation/prisma-catalog-mapping-authority-repository.ts";

const tenantId = "tenant-reader-fixture";
const kind = "EDITOR_PRODUCT_BINDING";
const scopeKey = "reader-fixture-scope";
const scope = { productId: "fixture-product" };
const time = new Date("2026-12-05T12:00:00.000Z");

function row(overrides = {}) {
  return {
    tenantId,
    kind,
    scopeKey,
    scope,
    id: "mapping-fixture",
    state: "ACTIVE",
    version: 0,
    createdAt: time,
    updatedAt: time,
    ...overrides,
  };
}

function event(mapping, overrides = {}) {
  return {
    tenantId: mapping.tenantId,
    mappingId: mapping.id,
    kind: mapping.kind,
    resultingVersion: mapping.version,
    resultingState: mapping.state,
    createdAt: mapping.updatedAt,
    ...overrides,
  };
}

function harness(rows, events, unavailable = false) {
  const calls = [];
  const client = {
    async $transaction(callback, options) {
      calls.push(["transaction", options]);
      if (unavailable) throw new Error("Fixture outage");

      return callback({
        catalogMappingAuthority: {
          async findMany(query) {
            calls.push(["mapping", query]);
            return rows;
          },
        },
        catalogMappingAuthorityEvent: {
          async findMany(query) {
            calls.push(["event", query]);
            return events.filter(
              (item) => item.mappingId === query.where.mappingId
            );
          },
        },
      });
    },
  };

  const repository =
    new PrismaCatalogMappingAuthorityRepository(client);

  return {
    calls,
    read: (...args) => repository.readScope(
      ...(args.length ? args : [tenantId, kind, scopeKey, scope])
    ),
  };
}

test("exact current snapshot uses consistent transaction and tenant predicates", async () => {
  const mapping = row();
  const h = harness([mapping], [event(mapping)]);
  const result = await h.read();

  assert.equal(result.status, "FOUND");
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].mapping.id, mapping.id);

  assert.deepEqual(h.calls[0], [
    "transaction", { isolationLevel: "RepeatableRead" },
  ]);

  assert.deepEqual(h.calls[1][1].where, {
    tenantId, kind, scopeKey,
  });

  assert.deepEqual(h.calls[2][1].where, {
    tenantId,
    mappingId: mapping.id,
    kind,
    resultingVersion: 0,
  });
});

test("absence remains distinct from infrastructure failure", async () => {
  assert.deepEqual(await harness([], []).read(), {
    status: "NOT_FOUND", records: [],
  });

  assert.deepEqual(await harness([], [], true).read(), {
    status: "UNAVAILABLE", records: [],
  });
});

for (const [label, overrides] of [
  ["foreign tenant", { tenantId: "foreign-tenant" }],
  ["wrong kind", { kind: "STATIC_PRESENTATION" }],
  ["wrong scope key", { scopeKey: "wrong-scope" }],
  ["wrong scope payload", { scope: { productId: "other" } }],
  ["negative version", { version: -1 }],
  ["fractional version", { version: 0.5 }],
  ["unknown lifecycle", { state: "UNKNOWN" }],
]) {
  test(`rejects ${label}`, async () => {
    const mapping = row(overrides);
    const h = harness([mapping], [event(mapping)]);
    assert.equal((await h.read()).status, "INVALID");
    assert.equal(h.calls.length, 2);
  });
}

for (const [label, overrides] of [
  ["foreign event tenant", { tenantId: "foreign-tenant" }],
  ["wrong event kind", { kind: "STATIC_PRESENTATION" }],
  ["wrong event version", { resultingVersion: 1 }],
  ["wrong event state", { resultingState: "WITHDRAWN" }],
  ["wrong event timestamp", { createdAt: new Date(0) }],
]) {
  test(`rejects ${label}`, async () => {
    const mapping = row();
    const h = harness([mapping], [event(mapping, overrides)]);
    assert.equal((await h.read()).status, "INVALID");
  });
}

test("missing governing event is invalid, not absent", async () => {
  assert.equal(
    (await harness([row()], []).read()).status,
    "INVALID",
  );
});

test("duplicate governing events are invalid", async () => {
  const mapping = row();
  const h = harness([mapping], [event(mapping), event(mapping)]);
  assert.equal((await h.read()).status, "INVALID");
});

test("historical replacement records remain visible without granting authority", async () => {
  const predecessor = row({
    id: "predecessor",
    state: "SUPERSEDED",
    version: 3,
  });

  const replacement = row({ id: "replacement" });

  const h = harness(
    [predecessor, replacement],
    [event(predecessor), event(replacement)],
  );

  const result = await h.read();

  assert.equal(result.status, "FOUND");
  assert.equal(result.records.length, 2);

  assert.deepEqual(
    result.records.map(({ mapping }) => mapping.state),
    ["SUPERSEDED", "ACTIVE"],
  );

  assert.equal("approved" in result, false);
  assert.equal("productionAuthorized" in result, false);
});

for (const state of ["INVALIDATED", "WITHDRAWN", "SUPERSEDED"]) {
  test(`${state} remains recorded without becoming active`, async () => {
    const mapping = row({ state, version: 1 });
    const result = await harness([mapping], [event(mapping)]).read();

    assert.equal(result.status, "FOUND");
    assert.equal(result.records[0].mapping.state, state);
  });
}

for (const [label, args] of [
  ["invalid tenant", ["", kind, scopeKey, scope]],
  ["invalid kind", [tenantId, "UNKNOWN", scopeKey, scope]],
  ["invalid key", [tenantId, kind, "", scope]],
  ["null scope", [tenantId, kind, scopeKey, null]],
  ["array scope", [tenantId, kind, scopeKey, []]],
]) {
  test(`${label} rejected before persistence access`, async () => {
    const h = harness([], []);
    assert.equal((await h.read(...args)).status, "INVALID");
    assert.equal(h.calls.length, 0);
  });
}

test("snapshot containers are frozen", async () => {
  const mapping = row();
  const result = await harness([mapping], [event(mapping)]).read();

  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.records), true);
  assert.equal(Object.isFrozen(result.records[0]), true);
  assert.equal(Object.isFrozen(result.records[0].mapping), true);
  assert.equal(Object.isFrozen(result.records[0].governingEvent), true);
});