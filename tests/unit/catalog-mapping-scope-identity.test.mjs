import assert from "node:assert/strict";
import { test } from "vitest";
import {
  deriveCatalogMappingScopeKey,
} from "../../lib/catalog/mapping-scope-identity.ts";

const tenant = "tenant-scope-fixture";
const kind = "EDITOR_PRODUCT_BINDING";
const derive = (scope) =>
  deriveCatalogMappingScopeKey(tenant, kind, scope);

test("canonical identity is deterministic and versioned", () => {
  const scope = { product: "product-a", version: 1 };
  assert.equal(derive(scope), derive(scope));
  assert.match(derive(scope), /^v1:[a-f0-9]{64}$/);
});

test("nested property ordering does not change identity", () => {
  assert.equal(
    derive({ a: 1, b: { x: 2, y: 3 } }),
    derive({ b: { y: 3, x: 2 }, a: 1 }),
  );
});

test("array ordering remains significant", () => {
  assert.notEqual(
    derive({ values: ["a", "b"] }),
    derive({ values: ["b", "a"] }),
  );
});

test("tenant and mapping kind are isolated", () => {
  const scope = { product: "product-a" };

  assert.notEqual(
    derive(scope),
    deriveCatalogMappingScopeKey("other-tenant", kind, scope),
  );

  assert.notEqual(
    derive(scope),
    deriveCatalogMappingScopeKey(
      tenant, "STATIC_PRESENTATION", scope,
    ),
  );
});

test("scope values and types remain significant", () => {
  assert.notEqual(derive({ version: 1 }), derive({ version: 2 }));
  assert.notEqual(derive({ version: 1 }), derive({ version: "1" }));
  assert.notEqual(derive({ value: null }), derive({}));
});

test("repeated noncyclic objects remain valid", () => {
  const value = { version: 1 };

  assert.equal(
    derive({ a: value, b: value }),
    derive({ a: { version: 1 }, b: { version: 1 } }),
  );
});

const cyclic = {};
cyclic.self = cyclic;

for (const [label, scope] of [
  ["null root", null],
  ["array root", []],
  ["string root", "scope"],
  ["undefined property", { value: undefined }],
  ["nonfinite number", { value: Infinity }],
  ["NaN", { value: NaN }],
  ["negative zero", { value: -0 }],
  ["bigint", { value: 1n }],
  ["date", { value: new Date() }],
  ["function", { value: () => 1 }],
  ["sparse array", { value: Array(2) }],
  ["cyclic object", cyclic],
  ["symbol property", { [Symbol("hidden")]: 1 }],
  ["accessor property", { get value() { return 1; } }],
]) {
  test(`rejects ${label}`, () => {
    assert.throws(() => derive(scope));
  });
}

test("invalid tenant and kind are rejected", () => {
  assert.throws(() =>
    deriveCatalogMappingScopeKey("", kind, {}),
  );

  assert.throws(() =>
    deriveCatalogMappingScopeKey(tenant, "UNKNOWN", {}),
  );
});