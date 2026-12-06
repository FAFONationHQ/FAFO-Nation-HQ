import { createHash } from "node:crypto";
import { authorityEvidenceIdentifierIsValid } from "../domain/authority-evidence";
import type { CatalogMappingPersistenceKind } from "../foundation/prisma-catalog-mapping-authority-repository";

function canonicalJson(
  value: unknown,
  ancestors = new Set<object>(),
): string {
  if (value === null) return "null";

  if (typeof value === "string"
    || typeof value === "boolean") {
    return JSON.stringify(value);
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value) || Object.is(value, -0)) {
      throw new Error("Invalid scope number");
    }
    return JSON.stringify(value);
  }

  if (typeof value !== "object") {
    throw new Error("Invalid scope value");
  }

  if (ancestors.has(value)) {
    throw new Error("Cyclic scope");
  }

  ancestors.add(value);

  try {
    if (Array.isArray(value)) {
      if (Object.keys(value).length !== value.length) {
        throw new Error("Invalid scope array");
      }

      const items: string[] = [];

      for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(
          value, String(index),
        );

        if (!descriptor || !("value" in descriptor)) {
          throw new Error("Invalid scope array entry");
        }

        items.push(canonicalJson(descriptor.value, ancestors));
      }

      return `[${items.join(",")}]`;
    }

    const prototype = Object.getPrototypeOf(value);

    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error("Invalid scope object");
    }

    const keys = Object.keys(value).sort();

    if (Reflect.ownKeys(value).length !== keys.length) {
      throw new Error("Invalid scope properties");
    }

    return `{${keys.map((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);

      if (!descriptor || !("value" in descriptor)) {
        throw new Error("Invalid scope property");
      }

      return `${JSON.stringify(key)}:${canonicalJson(
        descriptor.value, ancestors,
      )}`;
    }).join(",")}}`;
  } finally {
    ancestors.delete(value);
  }
}

export function deriveCatalogMappingScopeKey(
  tenantId: string,
  kind: CatalogMappingPersistenceKind,
  scope: unknown,
): string {
  if (!authorityEvidenceIdentifierIsValid(tenantId)) {
    throw new Error("Invalid mapping tenant");
  }

  if (kind !== "EDITOR_PRODUCT_BINDING"
    && kind !== "STATIC_PRESENTATION") {
    throw new Error("Invalid mapping kind");
  }

  if (!scope || typeof scope !== "object"
    || Array.isArray(scope)) {
    throw new Error("Invalid mapping scope");
  }

  const canonical = canonicalJson({
    tenantId,
    kind,
    scope,
  });

  return `v1:${createHash("sha256")
    .update(canonical, "utf8")
    .digest("hex")}`;
}