import {
  deriveMappingOperationFingerprint,
  type MappingOperationFingerprintInput,
} from "./mapping-operation-fingerprint";
import {
  evaluateMappingOperationApproval,
  type OperationApprovalGateResult,
} from "./mapping-operation-approval-gate";
import type {
  BoundMappingApprovalAuthority,
} from "./mapping-approval-validation";
import {
  authorityEvidenceTimestampIsValid,
} from "../domain/authority-evidence";

function deepFreeze(value: unknown): void {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
}

export type PreparedMappingOperation = Readonly<{
  operation: MappingOperationFingerprintInput;
  scopeKey: string;
  requestFingerprint: string;
}>;

export function prepareMappingOperation(
  input: MappingOperationFingerprintInput,
): PreparedMappingOperation {
  const selected: MappingOperationFingerprintInput = {
    tenantId: input.tenantId,
    kind: input.kind,
    scope: input.scope,
    mappingId: input.mappingId,
    operationId: input.operationId,
    subjectId: input.subjectId,
    action: input.action,
    expectedVersion: input.expectedVersion,
    replacementId: input.replacementId,
    mappingPayload: input.mappingPayload,
    dependencyProvenance: input.dependencyProvenance,
  };

  const originalIdentity =
    deriveMappingOperationFingerprint(selected);

  const operation = structuredClone(selected);

  deepFreeze(operation);

  const identity =
    deriveMappingOperationFingerprint(operation);

  if (identity.scopeKey !== originalIdentity.scopeKey
    || identity.requestFingerprint
      !== originalIdentity.requestFingerprint) {
    throw new Error("Operation changed during preparation");
  }

  return Object.freeze({
    operation,
    ...identity,
  });
}

export type PreparedOperationEvaluation = Readonly<{
  prepared: PreparedMappingOperation;
  evidence: OperationApprovalGateResult;
}>;

export async function evaluatePreparedMappingOperation(
  input: MappingOperationFingerprintInput,
  evaluatedAt: string,
  authority?: BoundMappingApprovalAuthority,
): Promise<PreparedOperationEvaluation | undefined> {
  try {
    if (!authorityEvidenceTimestampIsValid(evaluatedAt)) {
      return undefined;
    }

    const prepared = prepareMappingOperation(input);

    const evidence = await evaluateMappingOperationApproval(
      prepared.operation,
      evaluatedAt,
      authority,
    );

    if (evidence.status === "EVIDENCE_VALID"
      && (
        evidence.scopeKey !== prepared.scopeKey
        || evidence.requestFingerprint
          !== prepared.requestFingerprint
      )) {
      return undefined;
    }

    // Prepared evidence is not execution authorization.
    return Object.freeze({ prepared, evidence });
  } catch {
    return undefined;
  }
}