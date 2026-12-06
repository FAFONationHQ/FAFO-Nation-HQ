import { isDeepStrictEqual } from "node:util";
import {
  authorityEvidenceIdentifierIsValid,
  authorityEvidenceTimestampIsValid,
} from "../domain/authority-evidence";
import type {
  MappingApprovalQuery,
  MappingApprovalDecision,
} from "./mapping-approval-authority";

export type BoundMappingApprovalQuery =
  MappingApprovalQuery & Readonly<{
    action: "ESTABLISH" | "REACTIVATE" | "SUPERSEDE";
    requestFingerprint: string;
  }>;

export type BoundMappingApprovalDecision =
  | Readonly<
      Omit<
        Extract<MappingApprovalDecision, { status: "APPROVED" }>,
        "binding"
      > & {
        binding: BoundMappingApprovalQuery;
      }
    >
  | Readonly<{
      status: "DENIED" | "UNAVAILABLE";
    }>;

export interface BoundMappingApprovalAuthority {
  evaluate(
    query: BoundMappingApprovalQuery,
  ): Promise<BoundMappingApprovalDecision>;
}

function validVersion(value: unknown): boolean {
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && value >= 0;
}

function validQuery(query: BoundMappingApprovalQuery): boolean {
  return [
    query.tenantId,
    query.mappingId,
    query.operationId,
    query.subjectId,
  ].every(authorityEvidenceIdentifierIsValid)
    && (
      query.kind === "EDITOR_PRODUCT_BINDING"
      || query.kind === "STATIC_PRESENTATION"
    )
    && typeof query.scopeKey === "string"
    && /^v1:[a-f0-9]{64}$/.test(query.scopeKey)
    && query.scopeKey.length === 67
    && validVersion(query.mappingVersion)
    && ["ESTABLISH", "REACTIVATE", "SUPERSEDE"].includes(query.action)
    && typeof query.requestFingerprint === "string"
    && query.requestFingerprint.length === 64
    && /^[a-f0-9]{64}$/.test(query.requestFingerprint)
    && authorityEvidenceTimestampIsValid(query.evaluatedAt);
}

export type ApprovalValidationStatus =
  | "EVIDENCE_VALID"
  | "DENIED"
  | "INVALID"
  | "UNAVAILABLE";

// Evidence validation does not authenticate the authority provider.
// Production composition must independently establish provider trust.
export async function validateMappingApprovalEvidence(
  query: BoundMappingApprovalQuery,
  authority?: BoundMappingApprovalAuthority,
): Promise<ApprovalValidationStatus> {
  let snapshot: BoundMappingApprovalQuery;

  try {
    snapshot = Object.freeze({
      tenantId: query.tenantId,
      kind: query.kind,
      scopeKey: query.scopeKey,
      mappingId: query.mappingId,
      mappingVersion: query.mappingVersion,
      operationId: query.operationId,
      subjectId: query.subjectId,
      evaluatedAt: query.evaluatedAt,
      action: query.action,
      requestFingerprint: query.requestFingerprint,
    });

    if (!validQuery(snapshot)) return "INVALID";
  } catch {
    return "INVALID";
  }

  if (!authority) return "UNAVAILABLE";

  try {
    const decision = await authority.evaluate(snapshot);

    if (!decision || typeof decision !== "object") {
      return "INVALID";
    }

    if (decision.status === "DENIED") return "DENIED";
    if (decision.status === "UNAVAILABLE") return "UNAVAILABLE";
    if (decision.status !== "APPROVED") return "INVALID";

    if (!isDeepStrictEqual(decision.binding, snapshot)
      || !authorityEvidenceIdentifierIsValid(decision.authorityId)
      || !authorityEvidenceIdentifierIsValid(decision.approvalId)
      || !validVersion(decision.authorityVersion)
      || !validVersion(decision.approvalVersion)
      || !authorityEvidenceTimestampIsValid(decision.approvedAt)
      || !authorityEvidenceTimestampIsValid(decision.freshUntil)) {
      return "INVALID";
    }

    const approved = Date.parse(decision.approvedAt);
    const evaluated = Date.parse(snapshot.evaluatedAt);
    const expires = Date.parse(decision.freshUntil);

    if (!Number.isFinite(approved)
      || !Number.isFinite(evaluated)
      || !Number.isFinite(expires)
      || approved > evaluated
      || evaluated >= expires) {
      return "INVALID";
    }

    return "EVIDENCE_VALID";
  } catch {
    return "UNAVAILABLE";
  }
}