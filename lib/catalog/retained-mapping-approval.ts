import {
  evaluatePreparedMappingOperation,
  type PreparedOperationEvaluation,
} from "./prepared-mapping-operation";
import type {
  MappingOperationFingerprintInput,
} from "./mapping-operation-fingerprint";
import type {
  BoundMappingApprovalAuthority,
  BoundMappingApprovalDecision,
} from "./mapping-approval-validation";

type ApprovedDecision = Extract<
  BoundMappingApprovalDecision,
  { status: "APPROVED" }
>;

export type RetainedMappingApproval = Readonly<{
  evaluation: PreparedOperationEvaluation;
  approvalEvidence: ApprovedDecision | null;
}>;

/**
 * Retains the exact snapshot inspected by the certified validator.
 * Structural evidence validity does not establish provider trust,
 * execution permission or production authority.
 */
export async function retainMappingApproval(
  input: MappingOperationFingerprintInput,
  evaluatedAt: string,
  authority?: BoundMappingApprovalAuthority,
): Promise<RetainedMappingApproval | undefined> {
  let retained: ApprovedDecision | undefined;
  let calls = 0;

  const capturingAuthority: BoundMappingApprovalAuthority | undefined =
    authority ? {
      async evaluate(query) {
        calls += 1;

        if (calls !== 1) {
          return { status: "UNAVAILABLE" };
        }

        const decision = structuredClone(
          await authority.evaluate(query),
        );

        if (decision.status === "APPROVED") {
          Object.freeze(decision.binding);
          retained = Object.freeze(decision);
          return retained;
        }

        return Object.freeze(decision);
      },
    } : undefined;

  const evaluation = await evaluatePreparedMappingOperation(
    input,
    evaluatedAt,
    capturingAuthority,
  );

  if (!evaluation) return undefined;

  if (evaluation.evidence.status === "EVIDENCE_VALID") {
    if (!retained || calls !== 1) return undefined;

    return Object.freeze({
      evaluation,
      approvalEvidence: retained,
    });
  }

  return Object.freeze({
    evaluation,
    approvalEvidence: null,
  });
}