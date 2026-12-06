import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  prepareMappingOperation,
  type PreparedMappingOperation,
} from "../catalog/prepared-mapping-operation";
import {
  mappingAuthorityNextState,
  mappingAuthorityRequiresFreshApproval,
  type MappingAuthorityState,
} from "../catalog/mapping-authority-lifecycle";
import {
  authorityEvidenceFieldsAreValid,
} from "../domain/authority-evidence";

export class MappingTransactionFault extends Error {
  constructor(readonly code:
    | "INVALID_REQUEST"
    | "INVALID_TRANSITION"
    | "NOT_FOUND"
    | "STALE_STATE"
    | "INTEGRITY_FAILURE"
    | "REPLAY_CONFLICT"
  ) {
    super(code);
  }
}

function reject(code: MappingTransactionFault["code"]): never {
  throw new MappingTransactionFault(code);
}

function identifier(domain: string, ...parts: string[]): string {
  return createHash("sha256")
    .update(JSON.stringify([domain, ...parts]))
    .digest("hex");
}

function json(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

export type MappingTransactionEvidence = Readonly<{
  approvalEvidence: unknown;
  provenance: Readonly<{
    evidenceReference: string;
    authorityReference: string;
    recordedAt: string;
  }>;
}>;

/**
 * Internal mechanical transaction primitive.
 * Caller must own a Serializable transaction and roll back on failure.
 * This function does not establish trusted execution authority.
 * Do not expose through production composition or request handlers.
 */
export async function applyMappingTransaction(
  tx: Prisma.TransactionClient,
  supplied: PreparedMappingOperation,
  evidence: MappingTransactionEvidence,
) {
  const prepared = prepareMappingOperation(supplied.operation);
  const op = prepared.operation;

  if (
    prepared.scopeKey !== supplied.scopeKey
    || prepared.requestFingerprint !== supplied.requestFingerprint
  ) {
    reject("INVALID_REQUEST");
  }

  const captured = structuredClone(evidence);

  if (!authorityEvidenceFieldsAreValid(captured.provenance)) {
    reject("INVALID_REQUEST");
  }

  const time = new Date(captured.provenance.recordedAt);

  if (!Number.isFinite(time.getTime())) {
    reject("INVALID_REQUEST");
  }

  const requiresApproval =
    mappingAuthorityRequiresFreshApproval(op.action);

  if (requiresApproval && (
    !captured.approvalEvidence
    || typeof captured.approvalEvidence !== "object"
    || Array.isArray(captured.approvalEvidence)
    || Object.keys(captured.approvalEvidence).length === 0
    || !op.mappingPayload
    || typeof op.mappingPayload !== "object"
    || Array.isArray(op.mappingPayload)
    || Object.keys(op.mappingPayload).length === 0
    || !Array.isArray(op.dependencyProvenance)
    || op.dependencyProvenance.length === 0
  )) {
    reject("INVALID_REQUEST");
  }

  if (!requiresApproval && (
    captured.approvalEvidence !== null
    || op.mappingPayload !== null
    || op.dependencyProvenance !== null
  )) {
    reject("INVALID_REQUEST");
  }

  const tenant = await tx.tenant.findUnique({
    where: { id: op.tenantId },
    select: { status: true },
  });

  if (!tenant || tenant.status !== "ACTIVE") {
    reject("INVALID_REQUEST");
  }

  const replacementOperationId = identifier(
    "mapping-replacement-operation-v1",
    op.tenantId,
    op.operationId,
  );

  const existing = await tx.catalogMappingAuthorityEvent.findUnique({
    where: {
      tenantId_operationId: {
        tenantId: op.tenantId,
        operationId: op.operationId,
      },
    },
  });

  if (existing) {
    if (
      existing.mappingId !== op.mappingId
      || existing.kind !== op.kind
      || existing.subjectId !== op.subjectId
      || existing.action !== op.action
      || existing.requestFingerprint !== prepared.requestFingerprint
      || existing.previousVersion !== op.expectedVersion
      || existing.replacementId !== op.replacementId
      || !isDeepStrictEqual(existing.mappingPayload, op.mappingPayload)
      || !isDeepStrictEqual(
        existing.dependencyProvenance,
        op.dependencyProvenance,
      )
    ) {
      reject("REPLAY_CONFLICT");
    }

    const mapping = await tx.catalogMappingAuthority.findUnique({
      where: {
        tenantId_id: {
          tenantId: op.tenantId,
          id: op.mappingId,
        },
      },
    });

    if (
      !mapping
      || mapping.kind !== op.kind
      || mapping.scopeKey !== prepared.scopeKey
      || !isDeepStrictEqual(mapping.scope, op.scope)
      || mapping.version < existing.resultingVersion
    ) {
      reject("INTEGRITY_FAILURE");
    }

    if (op.action === "SUPERSEDE") {
      const replacement =
        await tx.catalogMappingAuthorityEvent.findUnique({
          where: {
            tenantId_operationId: {
              tenantId: op.tenantId,
              operationId: replacementOperationId,
            },
          },
        });

      if (
        !replacement
        || replacement.mappingId !== op.replacementId
        || replacement.kind !== op.kind
        || replacement.action !== "ESTABLISH"
        || replacement.resultingVersion !== 0
        || replacement.transactionMarker !== existing.transactionMarker
        || replacement.requestFingerprint !== existing.requestFingerprint
        || !isDeepStrictEqual(
          replacement.approvalEvidence,
          existing.approvalEvidence,
        )
        || !isDeepStrictEqual(
          replacement.mappingPayload,
          existing.mappingPayload,
        )
        || !isDeepStrictEqual(
          replacement.dependencyProvenance,
          existing.dependencyProvenance,
        )
      ) {
        reject("INTEGRITY_FAILURE");
      }
    }

    // Historical receipt only; never a current authority projection.
    return Object.freeze({
      status: "REPLAYED" as const,
      mappingId: existing.mappingId,
      resultingVersion: existing.resultingVersion,
      resultingState: existing.resultingState,
      replacementId: existing.replacementId,
      eventId: existing.id,
    });
  }

  const current = await tx.catalogMappingAuthority.findUnique({
    where: {
      tenantId_id: {
        tenantId: op.tenantId,
        id: op.mappingId,
      },
    },
  });

  if (op.action === "ESTABLISH") {
    if (current) reject("INVALID_TRANSITION");
  } else {
    if (!current) reject("NOT_FOUND");

    if (
      current.kind !== op.kind
      || current.scopeKey !== prepared.scopeKey
      || !isDeepStrictEqual(current.scope, op.scope)
    ) {
      reject("INTEGRITY_FAILURE");
    }

    if (current.version !== op.expectedVersion) {
      reject("STALE_STATE");
    }

    if (time.getTime() < current.updatedAt.getTime()) {
      reject("INVALID_REQUEST");
    }

    const governing =
      await tx.catalogMappingAuthorityEvent.findUnique({
        where: {
          tenantId_mappingId_resultingVersion: {
            tenantId: op.tenantId,
            mappingId: op.mappingId,
            resultingVersion: current.version,
          },
        },
      });

    if (
      !governing
      || governing.kind !== current.kind
      || governing.resultingState !== current.state
      || governing.createdAt.getTime() !== current.updatedAt.getTime()
    ) {
      reject("INTEGRITY_FAILURE");
    }
  }

  // Detect noncanonical persisted keys for the same exact scope.
  const scopeRows = await tx.catalogMappingAuthority.findMany({
    where: {
      tenantId: op.tenantId,
      kind: op.kind,
      scope: { equals: json(op.scope) },
    },
  });

  if (scopeRows.some(row => row.scopeKey !== prepared.scopeKey)) {
    reject("INTEGRITY_FAILURE");
  }

  const next = mappingAuthorityNextState(
    current?.state as MappingAuthorityState | undefined,
    op.action,
  );

  if (!next) reject("INVALID_TRANSITION");

  if (
    op.action === "ESTABLISH"
    && scopeRows.length !== 0
  ) {
    reject("INVALID_TRANSITION");
  }

  if (
    next === "ACTIVE"
    || op.action === "SUPERSEDE"
  ) {
    if (scopeRows.some(row =>
      row.state === "ACTIVE" && row.id !== op.mappingId
    )) {
      reject("INVALID_TRANSITION");
    }
  }

  const version = current ? current.version + 1 : 0;

  if (version > 2147483647) reject("INVALID_REQUEST");

  const payload = op.mappingPayload === null
    ? Prisma.DbNull : json(op.mappingPayload);

  const dependencies = op.dependencyProvenance === null
    ? Prisma.DbNull : json(op.dependencyProvenance);

  const approval = captured.approvalEvidence === null
    ? Prisma.DbNull : json(captured.approvalEvidence);

  const eventId = identifier(
    "mapping-event-v1",
    op.tenantId,
    op.operationId,
  );

  if (!current) {
    await tx.catalogMappingAuthority.create({
      data: {
        tenantId: op.tenantId,
        id: op.mappingId,
        kind: op.kind,
        scopeKey: prepared.scopeKey,
        scope: json(op.scope),
        state: next,
        version,
        createdAt: time,
        updatedAt: time,
      },
    });
  } else {
    const changed = await tx.catalogMappingAuthority.updateMany({
      where: {
        tenantId: op.tenantId,
        id: op.mappingId,
        kind: op.kind,
        scopeKey: prepared.scopeKey,
        version: current.version,
        state: current.state,
      },
      data: {
        state: next,
        version,
        updatedAt: time,
      },
    });

    if (changed.count !== 1) reject("STALE_STATE");
  }

  await tx.catalogMappingAuthorityEvent.create({
    data: {
      tenantId: op.tenantId,
      id: eventId,
      mappingId: op.mappingId,
      kind: op.kind,
      operationId: op.operationId,
      requestFingerprint: prepared.requestFingerprint,
      subjectId: op.subjectId,
      action: op.action,
      previousState: current?.state ?? null,
      resultingState: next,
      previousVersion: current?.version ?? null,
      resultingVersion: version,
      mappingPayload: payload,
      approvalEvidence: approval,
      dependencyProvenance: dependencies,
      replacementId: op.replacementId,
      provenance: json(captured.provenance),
      createdAt: time,
    },
  });

  if (op.action === "SUPERSEDE") {
    if (!op.replacementId) reject("INVALID_REQUEST");

    await tx.catalogMappingAuthority.create({
      data: {
        tenantId: op.tenantId,
        id: op.replacementId,
        kind: op.kind,
        scopeKey: prepared.scopeKey,
        scope: json(op.scope),
        state: "ACTIVE",
        version: 0,
        createdAt: time,
        updatedAt: time,
      },
    });

    await tx.catalogMappingAuthorityEvent.create({
      data: {
        tenantId: op.tenantId,
        id: identifier(
          "mapping-event-v1",
          op.tenantId,
          replacementOperationId,
        ),
        mappingId: op.replacementId,
        kind: op.kind,
        operationId: replacementOperationId,
        requestFingerprint: prepared.requestFingerprint,
        subjectId: op.subjectId,
        action: "ESTABLISH",
        previousState: null,
        resultingState: "ACTIVE",
        previousVersion: null,
        resultingVersion: 0,
        mappingPayload: payload,
        approvalEvidence: approval,
        dependencyProvenance: dependencies,
        provenance: json(captured.provenance),
        createdAt: time,
      },
    });
  }

  return Object.freeze({
    status: "APPLIED" as const,
    mappingId: op.mappingId,
    resultingVersion: version,
    resultingState: next,
    replacementId: op.replacementId,
    eventId,
  });
}