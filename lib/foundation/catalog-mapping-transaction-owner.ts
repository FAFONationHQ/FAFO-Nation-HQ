import type { PrismaClient } from "@prisma/client";
import {
  retainMappingApproval,
} from "../catalog/retained-mapping-approval";
import type {
  MappingOperationFingerprintInput,
} from "../catalog/mapping-operation-fingerprint";
import type {
  BoundMappingApprovalAuthority,
} from "../catalog/mapping-approval-validation";
import {
  prepareMappingOperation,
} from "../catalog/prepared-mapping-operation";
import {
  mappingAuthorityRequiresFreshApproval,
} from "../catalog/mapping-authority-lifecycle";
import {
  authorityEvidenceIdentifierIsValid,
} from "../domain/authority-evidence";
import {
  applyMappingTransaction,
  MappingTransactionFault,
} from "./catalog-mapping-transaction";

export type MappingTransactionReceipt =
  Awaited<ReturnType<typeof applyMappingTransaction>>;

export type MappingTransactionOutcome =
  | Readonly<{
      status: "COMMITTED";
      receipt: MappingTransactionReceipt;
    }>
  | Readonly<{
      status:
        | "INVALID_REQUEST"
        | "APPROVAL_DENIED"
        | "APPROVAL_INVALID"
        | "APPROVAL_UNAVAILABLE"
        | "INVALID_TRANSITION"
        | "NOT_FOUND"
        | "STALE_STATE"
        | "INTEGRITY_FAILURE"
        | "REPLAY_CONFLICT"
        | "TRANSACTION_UNCONFIRMED";
    }>;

type ExecutionProvenance = Readonly<{
  evidenceReference: string;
  authorityReference: string;
}>;

class ExecutionApprovalFault extends Error {
  constructor(readonly disposition:
    | "APPROVAL_DENIED"
    | "APPROVAL_INVALID"
    | "APPROVAL_UNAVAILABLE"
  ) {
    super(disposition);
  }
}

/**
 * Internal transaction ownership and evidence integration.
 *
 * This class does not authenticate callers, establish permissions,
 * or establish the authenticity of an approval provider.
 *
 * Production composition and request-handler exposure are prohibited
 * until trusted execution authority is independently established.
 */
export class InternalCatalogMappingTransactionOwner {
  constructor(
    private readonly client: PrismaClient,
    private readonly approvalAuthority?: BoundMappingApprovalAuthority,
  ) {}

  async execute(
    input: MappingOperationFingerprintInput,
    provenance: ExecutionProvenance,
  ): Promise<MappingTransactionOutcome> {
    let prepared: ReturnType<typeof prepareMappingOperation>;
    let captured: ExecutionProvenance;

    try {
      prepared = prepareMappingOperation(input);

      captured = Object.freeze({
        evidenceReference: provenance.evidenceReference,
        authorityReference: provenance.authorityReference,
      });

      if (
        !authorityEvidenceIdentifierIsValid(captured.evidenceReference)
        || !authorityEvidenceIdentifierIsValid(captured.authorityReference)
      ) {
        return Object.freeze({ status: "INVALID_REQUEST" });
      }
    } catch {
      return Object.freeze({ status: "INVALID_REQUEST" });
    }

    try {
      const receipt = await this.client.$transaction(
        async tx => {
          const evaluatedAt = new Date().toISOString();

          const retained = await retainMappingApproval(
            prepared.operation,
            evaluatedAt,
            this.approvalAuthority,
          );

          if (!retained) {
            throw new ExecutionApprovalFault("APPROVAL_INVALID");
          }

          const evaluation = retained.evaluation;

          if (
            evaluation.prepared.scopeKey !== prepared.scopeKey
            || evaluation.prepared.requestFingerprint
              !== prepared.requestFingerprint
          ) {
            throw new ExecutionApprovalFault("APPROVAL_INVALID");
          }

          const requiresApproval =
            mappingAuthorityRequiresFreshApproval(
              prepared.operation.action,
            );

          const status = evaluation.evidence.status;

          if (status === "DENIED") {
            throw new ExecutionApprovalFault("APPROVAL_DENIED");
          }

          if (status === "UNAVAILABLE") {
            throw new ExecutionApprovalFault("APPROVAL_UNAVAILABLE");
          }

          if (status === "INVALID") {
            throw new ExecutionApprovalFault("APPROVAL_INVALID");
          }

          if (requiresApproval) {
            if (
              status !== "EVIDENCE_VALID"
              || !retained.approvalEvidence
            ) {
              throw new ExecutionApprovalFault("APPROVAL_INVALID");
            }
          } else if (
            status !== "NOT_APPLICABLE"
            || retained.approvalEvidence !== null
          ) {
            throw new ExecutionApprovalFault("APPROVAL_INVALID");
          }

          const recordedAt = new Date().toISOString();

          function verifyFreshness() {
            const approval = retained?.approvalEvidence;

            if (!approval) return;

            const now = Date.now();

            if (
              now < Date.parse(approval.approvedAt)
              || now >= Date.parse(approval.freshUntil)
            ) {
              throw new ExecutionApprovalFault("APPROVAL_INVALID");
            }
          }

          verifyFreshness();

          const result = await applyMappingTransaction(
            tx,
            evaluation.prepared,
            {
              approvalEvidence: retained.approvalEvidence,
              provenance: {
                ...captured,
                recordedAt,
              },
            },
          );

          await tx.$executeRawUnsafe(
            "SET CONSTRAINTS ALL IMMEDIATE",
          );

          verifyFreshness();

          return result;
        },
        {
          isolationLevel: "Serializable",
          maxWait: 5000,
          timeout: 15000,
        },
      );

      // Transaction promise resolves only after successful commit.
      return Object.freeze({
        status: "COMMITTED",
        receipt,
      });
    } catch (error) {
      if (error instanceof ExecutionApprovalFault) {
        return Object.freeze({ status: error.disposition });
      }

      if (error instanceof MappingTransactionFault) {
        return Object.freeze({ status: error.code });
      }

      // Unknown commit or infrastructure outcome must not be
      // represented as a confirmed rollback or successful write.
      // No automatic retry.
      return Object.freeze({
        status: "TRANSACTION_UNCONFIRMED",
      });
    }
  }
}