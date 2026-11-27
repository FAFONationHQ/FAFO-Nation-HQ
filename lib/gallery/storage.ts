import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";

import { authorize } from "../domain/authorization.ts";
import type { AssetEvidenceReference } from "../domain/editor-assets.ts";
import type { GalleryAccess } from "./repository.ts";

export type GalleryStorageState =
  | "PENDING"
  | "UNCERTAIN"
  | "VERIFIED"
  | "FAILED"
  | "ORPHANED"
  | "CLEANUP_PENDING";

export type GalleryStorageFailureCode =
  | "INVALID_REQUEST"
  | "INTEGRITY_MISMATCH"
  | "IDEMPOTENCY_CONFLICT"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "STALE_VERSION"
  | "INVALID_TRANSITION"
  | "PERSISTENCE_FAILURE";

export type GalleryStorageExpectedMetadata = Readonly<{
  checksum?: string;
  mimeType?: string;
  byteSize?: bigint;
}>;

export type GalleryStorageReceipt = Readonly<{
  storageReference: string;
  storageReceipt: string;
  checksum: string;
  mimeType: string;
  byteSize: bigint;
  verifiedAt: string;
  evidence: AssetEvidenceReference;
}>;

export type GalleryStorageIncident = Readonly<{
  code: string;
  evidence: AssetEvidenceReference;
}>;

export type GalleryStorageRegistration = Readonly<{
  storageOperationId: string;
  operationId: string;
  retryOfStorageOperationId?: string;
  transformationExecutionId?: string;
  adapterKey: string;
  expected?: GalleryStorageExpectedMetadata;
  declaredFilename?: string;
  provenance: AssetEvidenceReference;
  createdAt: string;
}>;

export type GalleryStorageOperation = Readonly<{
  tenantId: string;
  storageOperationId: string;
  operationId: string;
  requestFingerprint: string;
  retryOfStorageOperationId?: string;
  transformationExecutionId?: string;
  adapterKey: string;
  state: GalleryStorageState;
  version: number;
  expected?: GalleryStorageExpectedMetadata;
  declaredFilename?: string;
  storageReference?: string;
  storageReceipt?: string;
  observed?: Readonly<{ checksum: string; mimeType: string; byteSize: bigint }>;
  provenance: AssetEvidenceReference;
  uncertainty?: GalleryStorageIncident;
  verificationEvidence?: AssetEvidenceReference;
  failureCode?: string;
  failureEvidence?: AssetEvidenceReference;
  orphanEvidence?: AssetEvidenceReference;
  cleanupEvidence?: AssetEvidenceReference;
  createdAt: string;
  updatedAt: string;
  uncertainAt?: string;
  verifiedAt?: string;
  failedAt?: string;
  orphanedAt?: string;
  cleanupRequestedAt?: string;
}>;

export type GalleryStorageResult<T> =
  | Readonly<{ ok: true; value: T; replayed?: boolean }>
  | Readonly<{
      ok: false;
      code: GalleryStorageFailureCode;
      expectedVersion?: number;
      actualVersion?: number;
      actualState?: GalleryStorageState;
    }>;

export type GalleryStoragePortObservation =
  | Readonly<{ state: "VERIFIED"; receipt: GalleryStorageReceipt }>
  | Readonly<{ state: "UNCERTAIN"; incident: GalleryStorageIncident }>
  | Readonly<{ state: "FAILED"; incident: GalleryStorageIncident }>;

export interface GalleryStoragePort {
  inspect(input: Readonly<{
    tenantId: string;
    adapterKey: string;
    operationId: string;
  }>): Promise<GalleryStoragePortObservation>;
}

const portKey = (tenantId: string, adapterKey: string, operationId: string): string =>
  JSON.stringify([tenantId, adapterKey, operationId]);

export class DeterministicGalleryStoragePort implements GalleryStoragePort {
  private readonly observations = new Map<string, GalleryStoragePortObservation>();

  record(
    input: Readonly<{ tenantId: string; adapterKey: string; operationId: string }>,
    observation: GalleryStoragePortObservation,
  ): void {
    this.observations.set(portKey(input.tenantId, input.adapterKey, input.operationId), observation);
  }

  async inspect(input: Readonly<{
    tenantId: string;
    adapterKey: string;
    operationId: string;
  }>): Promise<GalleryStoragePortObservation> {
    const observation = this.observations.get(portKey(input.tenantId, input.adapterKey, input.operationId));
    return observation ?? Object.freeze({
      state: "UNCERTAIN" as const,
      incident: Object.freeze({
        code: "NO_OBSERVATION",
        evidence: Object.freeze({
          evidenceReference: "deterministic-port-no-observation",
          authorityReference: "deterministic-port",
          recordedAt: "1970-01-01T00:00:00.000Z",
        }),
      }),
    });
  }
}

type Client = PrismaClient | Prisma.TransactionClient;
type StorageRow = Awaited<ReturnType<Client["galleryStorageOperation"]["findFirstOrThrow"]>>;

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const CHECKSUM = /^[a-z0-9]+:[0-9a-f]+$/i;
const validId = (value: string): boolean => ID.test(value);
const validDate = (value: string): boolean => Number.isFinite(Date.parse(value));
const validEvidence = (value: AssetEvidenceReference): boolean =>
  validId(value.evidenceReference)
  && validId(value.authorityReference)
  && validDate(value.recordedAt);
const permitted = (access: GalleryAccess): boolean =>
  validId(access.tenantId)
  && validId(access.authorization.subjectId)
  && authorize(access.authorization, "custom-shop.operate").allowed;
const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const prismaCode = (error: unknown): string | undefined =>
  error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
const success = <T>(value: T, replayed?: boolean): GalleryStorageResult<T> =>
  Object.freeze({ ok: true, value, ...(replayed === undefined ? {} : { replayed }) });
const failure = (
  code: GalleryStorageFailureCode,
  detail?: { expectedVersion?: number; actualVersion?: number; actualState?: GalleryStorageState },
): GalleryStorageResult<never> => Object.freeze({ ok: false, code, ...detail });

class StorageFault extends Error {
  constructor(readonly code: GalleryStorageFailureCode) {
    super(code);
  }
}

const validExpected = (value: GalleryStorageExpectedMetadata | undefined): boolean =>
  value === undefined
  || ((value.checksum === undefined || CHECKSUM.test(value.checksum))
    && (value.mimeType === undefined || value.mimeType.includes("/"))
    && (value.byteSize === undefined || value.byteSize > BigInt(0)));

const validReceipt = (value: GalleryStorageReceipt): boolean =>
  validId(value.storageReference)
  && validId(value.storageReceipt)
  && CHECKSUM.test(value.checksum)
  && value.mimeType.includes("/")
  && value.byteSize > BigInt(0)
  && validDate(value.verifiedAt)
  && validEvidence(value.evidence);

const validIncident = (value: GalleryStorageIncident): boolean =>
  validId(value.code) && validEvidence(value.evidence);

const validTransitionRequest = (
  storageOperationId: string,
  expectedVersion: number,
  at: string,
): boolean => validId(storageOperationId)
  && Number.isInteger(expectedVersion)
  && expectedVersion >= 0
  && validDate(at);

const requestFingerprint = (tenantId: string, input: GalleryStorageRegistration): string => {
  const material = {
    tenantId,
    retryOfStorageOperationId: input.retryOfStorageOperationId ?? null,
    transformationExecutionId: input.transformationExecutionId ?? null,
    adapterKey: input.adapterKey,
    expectedChecksum: input.expected?.checksum ?? null,
    expectedMimeType: input.expected?.mimeType ?? null,
    expectedByteSize: input.expected?.byteSize?.toString() ?? null,
    declaredFilename: input.declaredFilename ?? null,
    evidenceReference: input.provenance.evidenceReference,
    authorityReference: input.provenance.authorityReference,
    recordedAt: input.provenance.recordedAt,
    createdAt: input.createdAt,
  };
  return createHash("sha256").update(JSON.stringify(material)).digest("hex");
};

const sameRetryMaterial = (prior: StorageRow, input: GalleryStorageRegistration): boolean => {
  const provenance = prior.provenance as unknown as AssetEvidenceReference;
  return prior.adapterKey === input.adapterKey
    && (prior.transformationExecutionId ?? undefined) === input.transformationExecutionId
    && (prior.expectedChecksum ?? undefined) === input.expected?.checksum
    && (prior.expectedMimeType ?? undefined) === input.expected?.mimeType
    && (prior.expectedByteSize ?? undefined) === input.expected?.byteSize
    && (prior.declaredFilename ?? undefined) === input.declaredFilename
    && provenance.evidenceReference === input.provenance.evidenceReference
    && provenance.authorityReference === input.provenance.authorityReference
    && provenance.recordedAt === input.provenance.recordedAt;
};

const rowEvidence = (value: Prisma.JsonValue | null): AssetEvidenceReference | undefined =>
  value ? value as unknown as AssetEvidenceReference : undefined;

const operationFromRow = (row: StorageRow): GalleryStorageOperation => {
  const hasExpected = row.expectedChecksum !== null
    || row.expectedMimeType !== null
    || row.expectedByteSize !== null;
  const hasObserved = row.observedChecksum !== null
    && row.observedMimeType !== null
    && row.observedByteSize !== null;
  return Object.freeze({
    tenantId: row.tenantId,
    storageOperationId: row.id,
    operationId: row.operationId,
    requestFingerprint: row.requestFingerprint,
    retryOfStorageOperationId: row.retryOfOperationId ?? undefined,
    transformationExecutionId: row.transformationExecutionId ?? undefined,
    adapterKey: row.adapterKey,
    state: row.state as GalleryStorageState,
    version: row.version,
    expected: hasExpected ? Object.freeze({
      checksum: row.expectedChecksum ?? undefined,
      mimeType: row.expectedMimeType ?? undefined,
      byteSize: row.expectedByteSize ?? undefined,
    }) : undefined,
    declaredFilename: row.declaredFilename ?? undefined,
    storageReference: row.storageReference ?? undefined,
    storageReceipt: row.storageReceipt ?? undefined,
    observed: hasObserved ? Object.freeze({
      checksum: row.observedChecksum!,
      mimeType: row.observedMimeType!,
      byteSize: row.observedByteSize!,
    }) : undefined,
    provenance: row.provenance as unknown as AssetEvidenceReference,
    uncertainty: row.uncertaintyEvidence
      ? row.uncertaintyEvidence as unknown as GalleryStorageIncident
      : undefined,
    verificationEvidence: rowEvidence(row.verificationEvidence),
    failureCode: row.failureCode ?? undefined,
    failureEvidence: rowEvidence(row.failureEvidence),
    orphanEvidence: rowEvidence(row.orphanEvidence),
    cleanupEvidence: rowEvidence(row.cleanupEvidence),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    uncertainAt: row.uncertainAt?.toISOString(),
    verifiedAt: row.verifiedAt?.toISOString(),
    failedAt: row.failedAt?.toISOString(),
    orphanedAt: row.orphanedAt?.toISOString(),
    cleanupRequestedAt: row.cleanupRequestedAt?.toISOString(),
  });
};

export class PrismaGalleryStorageRepository {
  constructor(private readonly client: PrismaClient) {}

  async register(
    access: GalleryAccess,
    input: GalleryStorageRegistration,
  ): Promise<GalleryStorageResult<GalleryStorageOperation>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (![input.storageOperationId, input.operationId, input.adapterKey].every(validId)
      || (input.retryOfStorageOperationId !== undefined && !validId(input.retryOfStorageOperationId))
      || (input.transformationExecutionId !== undefined && !validId(input.transformationExecutionId))
      || !validExpected(input.expected)
      || !validEvidence(input.provenance)
      || !validDate(input.createdAt)
      || (input.declaredFilename !== undefined
        && (input.declaredFilename.length < 1 || input.declaredFilename.length > 255))) {
      return failure("INVALID_REQUEST");
    }
    const fingerprint = requestFingerprint(access.tenantId, input);
    try {
      const row = await this.client.$transaction(async (tx) => {
        if (input.retryOfStorageOperationId) {
          const prior = await tx.galleryStorageOperation.findUnique({
            where: {
              tenantId_id: {
                tenantId: access.tenantId,
                id: input.retryOfStorageOperationId,
              },
            },
          });
          if (!prior) throw new StorageFault("NOT_FOUND");
          if (prior.state !== "FAILED") throw new StorageFault("INVALID_TRANSITION");
          if (!sameRetryMaterial(prior, input)) throw new StorageFault("IDEMPOTENCY_CONFLICT");
        }
        return await tx.galleryStorageOperation.create({
          data: {
            tenantId: access.tenantId,
            id: input.storageOperationId,
            operationId: input.operationId,
            requestFingerprint: fingerprint,
            retryOfOperationId: input.retryOfStorageOperationId,
            transformationExecutionId: input.transformationExecutionId,
            adapterKey: input.adapterKey,
            state: "PENDING",
            version: 0,
            expectedChecksum: input.expected?.checksum,
            expectedMimeType: input.expected?.mimeType,
            expectedByteSize: input.expected?.byteSize,
            declaredFilename: input.declaredFilename,
            provenance: json(input.provenance),
            createdAt: new Date(input.createdAt),
            updatedAt: new Date(input.createdAt),
          },
        });
      });
      return success(operationFromRow(row), false);
    } catch (error) {
      if (error instanceof StorageFault) return failure(error.code);
      if (prismaCode(error) === "P2002") {
        const existing = await this.client.galleryStorageOperation.findUnique({
          where: {
            tenantId_operationId: {
              tenantId: access.tenantId,
              operationId: input.operationId,
            },
          },
        });
        if (existing?.requestFingerprint === fingerprint) {
          return success(operationFromRow(existing), true);
        }
        return failure("IDEMPOTENCY_CONFLICT");
      }
      return failure(prismaCode(error) === "P2003" ? "NOT_FOUND" : "PERSISTENCE_FAILURE");
    }
  }

  async get(
    access: GalleryAccess,
    storageOperationId: string,
  ): Promise<GalleryStorageResult<GalleryStorageOperation>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(storageOperationId)) return failure("INVALID_REQUEST");
    try {
      const row = await this.client.galleryStorageOperation.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: storageOperationId } },
      });
      return row ? success(operationFromRow(row)) : failure("NOT_FOUND");
    } catch {
      return failure("PERSISTENCE_FAILURE");
    }
  }

  private async failedTransition(
    access: GalleryAccess,
    storageOperationId: string,
    expectedVersion: number,
  ): Promise<GalleryStorageResult<never>> {
    const row = await this.client.galleryStorageOperation.findUnique({
      where: { tenantId_id: { tenantId: access.tenantId, id: storageOperationId } },
      select: { version: true, state: true },
    });
    if (!row) return failure("NOT_FOUND");
    if (row.version !== expectedVersion) {
      return failure("STALE_VERSION", {
        expectedVersion,
        actualVersion: row.version,
        actualState: row.state as GalleryStorageState,
      });
    }
    return failure("INVALID_TRANSITION", {
      expectedVersion,
      actualVersion: row.version,
      actualState: row.state as GalleryStorageState,
    });
  }

  private async transition(
    access: GalleryAccess,
    storageOperationId: string,
    expectedVersion: number,
    fromStates: readonly GalleryStorageState[],
    data: Prisma.GalleryStorageOperationUpdateManyMutationInput,
  ): Promise<GalleryStorageResult<GalleryStorageOperation>> {
    try {
      const changed = await this.client.galleryStorageOperation.updateMany({
        where: {
          tenantId: access.tenantId,
          id: storageOperationId,
          state: { in: [...fromStates] },
          version: expectedVersion,
        },
        data,
      });
      if (changed.count !== 1) {
        return await this.failedTransition(access, storageOperationId, expectedVersion);
      }
      return await this.get(access, storageOperationId);
    } catch {
      return failure("PERSISTENCE_FAILURE");
    }
  }

  async markUncertain(
    access: GalleryAccess,
    storageOperationId: string,
    expectedVersion: number,
    incident: GalleryStorageIncident,
    uncertainAt: string,
  ): Promise<GalleryStorageResult<GalleryStorageOperation>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validTransitionRequest(storageOperationId, expectedVersion, uncertainAt)
      || !validIncident(incident)) return failure("INVALID_REQUEST");
    return await this.transition(access, storageOperationId, expectedVersion, ["PENDING"], {
      state: "UNCERTAIN",
      version: { increment: 1 },
      uncertaintyEvidence: json(incident),
      uncertainAt: new Date(uncertainAt),
      updatedAt: new Date(uncertainAt),
    });
  }

  async verify(
    access: GalleryAccess,
    storageOperationId: string,
    expectedVersion: number,
    receipt: GalleryStorageReceipt,
  ): Promise<GalleryStorageResult<GalleryStorageOperation>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(storageOperationId) || !Number.isInteger(expectedVersion) || expectedVersion < 0
      || !validReceipt(receipt)) return failure("INVALID_REQUEST");
    const current = await this.get(access, storageOperationId);
    if (!current.ok) return current;
    if (current.value.version !== expectedVersion) {
      return failure("STALE_VERSION", {
        expectedVersion,
        actualVersion: current.value.version,
        actualState: current.value.state,
      });
    }
    if (current.value.state !== "PENDING" && current.value.state !== "UNCERTAIN") {
      return failure("INVALID_TRANSITION", {
        expectedVersion,
        actualVersion: current.value.version,
        actualState: current.value.state,
      });
    }
    if ((current.value.expected?.checksum !== undefined
        && current.value.expected.checksum !== receipt.checksum)
      || (current.value.expected?.mimeType !== undefined
        && current.value.expected.mimeType !== receipt.mimeType)
      || (current.value.expected?.byteSize !== undefined
        && current.value.expected.byteSize !== receipt.byteSize)) {
      return failure("INTEGRITY_MISMATCH");
    }
    return await this.transition(access, storageOperationId, expectedVersion, ["PENDING", "UNCERTAIN"], {
      state: "VERIFIED",
      version: { increment: 1 },
      storageReference: receipt.storageReference,
      storageReceipt: receipt.storageReceipt,
      observedChecksum: receipt.checksum,
      observedMimeType: receipt.mimeType,
      observedByteSize: receipt.byteSize,
      verificationEvidence: json(receipt.evidence),
      verifiedAt: new Date(receipt.verifiedAt),
      updatedAt: new Date(receipt.verifiedAt),
    });
  }

  async fail(
    access: GalleryAccess,
    storageOperationId: string,
    expectedVersion: number,
    incident: GalleryStorageIncident,
    failedAt: string,
  ): Promise<GalleryStorageResult<GalleryStorageOperation>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validTransitionRequest(storageOperationId, expectedVersion, failedAt)
      || !validIncident(incident)) return failure("INVALID_REQUEST");
    return await this.transition(access, storageOperationId, expectedVersion, ["PENDING", "UNCERTAIN"], {
      state: "FAILED",
      version: { increment: 1 },
      failureCode: incident.code,
      failureEvidence: json(incident.evidence),
      failedAt: new Date(failedAt),
      updatedAt: new Date(failedAt),
    });
  }

  async markOrphaned(
    access: GalleryAccess,
    storageOperationId: string,
    expectedVersion: number,
    object: Readonly<{ storageReference: string; storageReceipt: string }>,
    evidence: AssetEvidenceReference,
    orphanedAt: string,
  ): Promise<GalleryStorageResult<GalleryStorageOperation>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validTransitionRequest(storageOperationId, expectedVersion, orphanedAt)
      || !validId(object.storageReference) || !validId(object.storageReceipt)
      || !validEvidence(evidence)) return failure("INVALID_REQUEST");
    return await this.transition(access, storageOperationId, expectedVersion, ["UNCERTAIN"], {
      state: "ORPHANED",
      version: { increment: 1 },
      storageReference: object.storageReference,
      storageReceipt: object.storageReceipt,
      orphanEvidence: json(evidence),
      orphanedAt: new Date(orphanedAt),
      updatedAt: new Date(orphanedAt),
    });
  }

  async requestCleanup(
    access: GalleryAccess,
    storageOperationId: string,
    expectedVersion: number,
    evidence: AssetEvidenceReference,
    requestedAt: string,
  ): Promise<GalleryStorageResult<GalleryStorageOperation>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validTransitionRequest(storageOperationId, expectedVersion, requestedAt)
      || !validEvidence(evidence)) return failure("INVALID_REQUEST");
    return await this.transition(access, storageOperationId, expectedVersion, ["ORPHANED"], {
      state: "CLEANUP_PENDING",
      version: { increment: 1 },
      cleanupEvidence: json(evidence),
      cleanupRequestedAt: new Date(requestedAt),
      updatedAt: new Date(requestedAt),
    });
  }
}
