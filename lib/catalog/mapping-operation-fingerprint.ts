import {
  authorityEvidenceIdentifierIsValid,
} from "../domain/authority-evidence";
import { deriveCatalogMappingScopeKey } from "./mapping-scope-identity";
import type {
  CatalogMappingPersistenceKind,
} from "../foundation/prisma-catalog-mapping-authority-repository";

export type MappingOperationFingerprintInput = Readonly<{
  tenantId: string;
  kind: CatalogMappingPersistenceKind;
  scope: unknown;
  mappingId: string;
  operationId: string;
  subjectId: string;
  action:
    | "ESTABLISH"
    | "INVALIDATE"
    | "REACTIVATE"
    | "SUPERSEDE"
    | "WITHDRAW";
  expectedVersion: number | null;
  replacementId: string | null;
  mappingPayload: unknown;
  dependencyProvenance: unknown;
}>;

export function deriveMappingOperationFingerprint(
  input: MappingOperationFingerprintInput,
): Readonly<{
  scopeKey: string;
  requestFingerprint: string;
}> {
  const {
    tenantId,
    kind,
    scope,
    mappingId,
    operationId,
    subjectId,
    action,
    expectedVersion,
    replacementId,
    mappingPayload,
    dependencyProvenance,
  } = input;

  if (![mappingId, operationId, subjectId]
    .every(authorityEvidenceIdentifierIsValid)) {
    throw new Error("Invalid operation identity");
  }

  if (![
    "ESTABLISH",
    "INVALIDATE",
    "REACTIVATE",
    "SUPERSEDE",
    "WITHDRAW",
  ].includes(action)) {
    throw new Error("Invalid mapping operation");
  }

  if (action === "ESTABLISH") {
    if (expectedVersion !== null) {
      throw new Error("Establishment cannot have prior version");
    }
  } else if (
    typeof expectedVersion !== "number"
    || !Number.isSafeInteger(expectedVersion)
    || expectedVersion < 0
  ) {
    throw new Error("Invalid expected version");
  }

  if (action === "SUPERSEDE") {
    if (!authorityEvidenceIdentifierIsValid(replacementId)
      || replacementId === mappingId) {
      throw new Error("Invalid replacement identity");
    }
  } else if (replacementId !== null) {
    throw new Error("Unexpected replacement identity");
  }

  const scopeKey = deriveCatalogMappingScopeKey(
    tenantId, kind, scope,
  );

  // Reuse the certified canonical JSON implementation.
  // The explicit domain separates operation fingerprints
  // from ordinary mapping scope identities.
  const operationKey = deriveCatalogMappingScopeKey(
    tenantId,
    kind,
    {
      domain: "catalog-mapping-operation-v1",
      scopeKey,
      scope,
      mappingId,
      operationId,
      subjectId,
      action,
      expectedVersion,
      replacementId,
      mappingPayload,
      dependencyProvenance,
    },
  );

  return Object.freeze({
    scopeKey,
    requestFingerprint: operationKey.slice(3),
  });
}