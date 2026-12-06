import {
  deriveMappingOperationFingerprint,
  type MappingOperationFingerprintInput,
} from "./mapping-operation-fingerprint";
import {
  validateMappingApprovalEvidence,
  type BoundMappingApprovalAuthority,
  type ApprovalValidationStatus,
} from "./mapping-approval-validation";

export type OperationApprovalGateResult =
  | Readonly<{
      status: "EVIDENCE_VALID";
      scopeKey: string;
      requestFingerprint: string;
    }>
  | Readonly<{
      status:
        | Exclude<ApprovalValidationStatus, "EVIDENCE_VALID">
        | "NOT_APPLICABLE";
    }>;

// This gate validates evidence only. It does not authenticate
// callers, establish provider trust or authorize persistence.
export async function evaluateMappingOperationApproval(
  operation: MappingOperationFingerprintInput,
  evaluatedAt: string,
  authority?: BoundMappingApprovalAuthority,
): Promise<OperationApprovalGateResult> {
  try {
    const snapshot = Object.freeze({
      ...operation,
    });

    const identity =
      deriveMappingOperationFingerprint(snapshot);

    const action = snapshot.action;

    if (action === "INVALIDATE" || action === "WITHDRAW") {
      return Object.freeze({
        status: "NOT_APPLICABLE",
      });
    }

    if (!snapshot.mappingPayload
      || typeof snapshot.mappingPayload !== "object"
      || Array.isArray(snapshot.mappingPayload)
      || Object.keys(snapshot.mappingPayload).length === 0
      || !Array.isArray(snapshot.dependencyProvenance)
      || snapshot.dependencyProvenance.length === 0) {
      return Object.freeze({ status: "INVALID" });
    }

    const status = await validateMappingApprovalEvidence({
      tenantId: snapshot.tenantId,
      kind: snapshot.kind,
      scopeKey: identity.scopeKey,
      mappingId: snapshot.mappingId,
      mappingVersion: snapshot.expectedVersion ?? 0,
      operationId: snapshot.operationId,
      subjectId: snapshot.subjectId,
      evaluatedAt,
      action,
      requestFingerprint: identity.requestFingerprint,
    }, authority);

    if (status !== "EVIDENCE_VALID") {
      return Object.freeze({ status });
    }

    return Object.freeze({
      status,
      ...identity,
    });
  } catch {
    return Object.freeze({ status: "INVALID" });
  }
}