import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";

import { authorize } from "../domain/authorization.ts";
import type { AssetEvidenceReference } from "../domain/editor-assets.ts";
import { registerGalleryAsset } from "./prisma-repository.ts";
import {
  galleryAssetRecordIsStructurallyValid,
  type GalleryAccess,
  type GalleryAssetRecord,
} from "./repository.ts";

export type GalleryIngestionState = "REGISTERED" | "PROCESSING" | "COMPLETED" | "FAILED";
export type GalleryIngestionFailureCode =
  | "INVALID_REQUEST"
  | "INVALID_METADATA"
  | "INTEGRITY_MISMATCH"
  | "STORAGE_REFERENCE_INVALID"
  | "LINEAGE_INVALID"
  | "IDEMPOTENCY_CONFLICT"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "STALE_STATE"
  | "INVALID_TRANSITION"
  | "PERSISTENCE_FAILURE";

export type GalleryIngestionValidation = Readonly<{
  storageReference: string;
  checksum: string;
  mimeType: string;
  byteSize: bigint;
  validatedAt: string;
  evidence: AssetEvidenceReference;
}>;

export interface GalleryStorageMetadataPort {
  inspect(storageReference: string): Promise<GalleryIngestionValidation>;
}

export type GalleryIngestionRegistration = Readonly<{
  attemptId: string;
  operationId: string;
  retryOfAttemptId?: string;
  asset: GalleryAssetRecord;
  declaredFilename?: string;
  createdAt: string;
}>;

export type GalleryIngestionAttempt = Readonly<{
  tenantId: string;
  attemptId: string;
  operationId: string;
  requestFingerprint: string;
  storageOperationId?: string;
  retryOfAttemptId?: string;
  state: GalleryIngestionState;
  version: number;
  asset: GalleryAssetRecord;
  declaredFilename?: string;
  validation?: GalleryIngestionValidation;
  failureCode?: GalleryIngestionFailureCode;
  resultingAssetId?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  failedAt?: string;
}>;

export type GalleryIngestionResult<T> =
  | Readonly<{ ok: true; value: T; replayed?: boolean }>
  | Readonly<{
      ok: false;
      code: GalleryIngestionFailureCode;
      expectedVersion?: number;
      actualVersion?: number;
      actualState?: GalleryIngestionState;
    }>;

type Client = PrismaClient | Prisma.TransactionClient;
type AttemptRow = Awaited<ReturnType<Client["galleryIngestionAttempt"]["findFirstOrThrow"]>>;

export class IngestionFault extends Error {
  constructor(readonly code: GalleryIngestionFailureCode) {
    super(code);
  }
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const validId = (value: string): boolean => ID.test(value);
const validDate = (value: string): boolean => Number.isFinite(Date.parse(value));
const permitted = (access: GalleryAccess): boolean =>
  validId(access.tenantId)
  && validId(access.authorization.subjectId)
  && authorize(access.authorization, "custom-shop.operate").allowed;
const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const prismaCode = (error: unknown): string | undefined =>
  error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
const success = <T>(value: T, replayed?: boolean): GalleryIngestionResult<T> =>
  Object.freeze({ ok: true, value, ...(replayed === undefined ? {} : { replayed }) });
const failure = (
  code: GalleryIngestionFailureCode,
  detail?: { expectedVersion?: number; actualVersion?: number; actualState?: GalleryIngestionState },
): GalleryIngestionResult<never> => Object.freeze({ ok: false, code, ...detail });

export const galleryIngestionRequestFingerprint = (
  input: GalleryIngestionRegistration,
  storageOperationId?: string,
): string => {
  const asset = input.asset;
  const material = {
    tenantId: asset.tenantId,
    ...(storageOperationId === undefined ? {} : { storageOperationId }),
    retryOfAttemptId: input.retryOfAttemptId ?? null,
    identity: asset.identity,
    role: asset.role,
    masterVersion: asset.masterVersion,
    checksum: asset.checksum,
    mimeType: asset.mimeType,
    byteSize: asset.byteSize.toString(),
    storageReference: asset.storageReference,
    declaredFilename: input.declaredFilename ?? null,
    evidenceReference: asset.provenance.evidenceReference,
    authorityReference: asset.provenance.authorityReference,
  };
  return createHash("sha256").update(JSON.stringify(material)).digest("hex");
};

const validationIsValid = (value: GalleryIngestionValidation): boolean =>
  validId(value.storageReference)
  && /^[a-z0-9]+:[0-9a-f]+$/i.test(value.checksum)
  && value.mimeType.includes("/")
  && value.byteSize > BigInt(0)
  && validDate(value.validatedAt)
  && validId(value.evidence.evidenceReference)
  && validId(value.evidence.authorityReference)
  && validDate(value.evidence.recordedAt);

const candidateFromRow = (row: AttemptRow): GalleryAssetRecord => Object.freeze({
  tenantId: row.tenantId,
  identity: Object.freeze({
    designId: row.designId,
    nationalEditionId: row.nationalEditionId ?? undefined,
    productionMasterId: row.masterId,
    productionMasterVersion: row.masterVersionRef,
    derivativeId: row.derivativeId ?? undefined,
    assetId: row.assetId,
  }),
  masterVersion: row.masterVersion,
  role: row.role as GalleryAssetRecord["role"],
  checksum: row.checksum,
  mimeType: row.mimeType,
  byteSize: row.byteSize,
  storageReference: row.storageReference,
  provenance: row.provenance as AssetEvidenceReference,
  createdAt: row.createdAt.toISOString(),
});

const validationFromJson = (value: Prisma.JsonValue | null): GalleryIngestionValidation | undefined => {
  if (!value) return undefined;
  const stored = value as unknown as Omit<GalleryIngestionValidation, "byteSize"> & { byteSize: string };
  return Object.freeze({ ...stored, byteSize: BigInt(stored.byteSize) });
};

export const galleryIngestionAttemptFromRow = (row: AttemptRow): GalleryIngestionAttempt => Object.freeze({
  tenantId: row.tenantId,
  attemptId: row.id,
  operationId: row.operationId,
  requestFingerprint: row.requestFingerprint,
  storageOperationId: row.storageOperationId ?? undefined,
  retryOfAttemptId: row.retryOfAttemptId ?? undefined,
  state: row.state as GalleryIngestionState,
  version: row.version,
  asset: candidateFromRow(row),
  declaredFilename: row.declaredFilename ?? undefined,
  validation: validationFromJson(row.validation),
  failureCode: row.failureCode as GalleryIngestionFailureCode | undefined,
  resultingAssetId: row.resultingAssetId ?? undefined,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  startedAt: row.startedAt?.toISOString(),
  completedAt: row.completedAt?.toISOString(),
  failedAt: row.failedAt?.toISOString(),
});

const storedValidation = (value: GalleryIngestionValidation): Prisma.InputJsonValue =>
  json({ ...value, byteSize: value.byteSize.toString() });

const sameRetryMaterial = (prior: AttemptRow, input: GalleryIngestionRegistration): boolean => {
  const provenance = prior.provenance as unknown as AssetEvidenceReference;
  const asset = input.asset;
  return prior.tenantId === asset.tenantId
    && prior.designId === asset.identity.designId
    && (prior.nationalEditionId ?? undefined) === asset.identity.nationalEditionId
    && prior.masterId === asset.identity.productionMasterId
    && prior.masterVersion === asset.masterVersion
    && prior.masterVersionRef === asset.identity.productionMasterVersion
    && (prior.derivativeId ?? undefined) === asset.identity.derivativeId
    && prior.assetId === asset.identity.assetId
    && prior.role === asset.role
    && prior.checksum === asset.checksum
    && prior.mimeType === asset.mimeType
    && prior.byteSize === asset.byteSize
    && prior.storageReference === asset.storageReference
    && (prior.declaredFilename ?? undefined) === input.declaredFilename
    && provenance.evidenceReference === asset.provenance.evidenceReference
    && provenance.authorityReference === asset.provenance.authorityReference;
};

export const galleryIngestionRegistrationFailure = (
  access: GalleryAccess,
  input: GalleryIngestionRegistration,
): GalleryIngestionFailureCode | undefined => {
  if (!permitted(access)) return "FORBIDDEN";
  if (input.asset.tenantId !== access.tenantId) return "FORBIDDEN";
  if (![input.attemptId, input.operationId].every(validId)
    || (input.retryOfAttemptId !== undefined && !validId(input.retryOfAttemptId))
    || !galleryAssetRecordIsStructurallyValid(input.asset)
    || !validDate(input.createdAt)
    || input.asset.createdAt !== input.createdAt
    || (input.declaredFilename !== undefined
      && (input.declaredFilename.length < 1 || input.declaredFilename.length > 255))) {
    return "INVALID_REQUEST";
  }
  return undefined;
};

export const createGalleryIngestionAttemptInTransaction = async (
  tx: Prisma.TransactionClient,
  access: GalleryAccess,
  input: GalleryIngestionRegistration,
  storageOperationId?: string,
): Promise<GalleryIngestionAttempt> => {
  const invalid = galleryIngestionRegistrationFailure(access, input);
  if (invalid) throw new IngestionFault(invalid);
  if (storageOperationId !== undefined && !validId(storageOperationId)) {
    throw new IngestionFault("INVALID_REQUEST");
  }
  if (input.retryOfAttemptId) {
    const prior = await tx.galleryIngestionAttempt.findUnique({
      where: { tenantId_id: { tenantId: access.tenantId, id: input.retryOfAttemptId } },
    });
    if (!prior) throw new IngestionFault("LINEAGE_INVALID");
    if (prior.state !== "FAILED") throw new IngestionFault("INVALID_TRANSITION");
    if (!sameRetryMaterial(prior, input)) throw new IngestionFault("IDEMPOTENCY_CONFLICT");
  }
  const row = await tx.galleryIngestionAttempt.create({
    data: {
      tenantId: access.tenantId,
      id: input.attemptId,
      operationId: input.operationId,
      requestFingerprint: galleryIngestionRequestFingerprint(input, storageOperationId),
      storageOperationId,
      retryOfAttemptId: input.retryOfAttemptId,
      state: "REGISTERED",
      version: 0,
      designId: input.asset.identity.designId,
      nationalEditionId: input.asset.identity.nationalEditionId,
      masterId: input.asset.identity.productionMasterId,
      masterVersion: input.asset.masterVersion,
      masterVersionRef: input.asset.identity.productionMasterVersion,
      derivativeId: input.asset.identity.derivativeId,
      assetId: input.asset.identity.assetId!,
      role: input.asset.role,
      checksum: input.asset.checksum,
      mimeType: input.asset.mimeType,
      byteSize: input.asset.byteSize,
      storageReference: input.asset.storageReference,
      declaredFilename: input.declaredFilename,
      provenance: json(input.asset.provenance),
      createdAt: new Date(input.createdAt),
      updatedAt: new Date(input.createdAt),
    },
  });
  return galleryIngestionAttemptFromRow(row);
};

const sameStoredAsset = (row: {
  tenantId: string; id: string; masterId: string; masterVersion: number; derivativeId: string | null;
  role: string; checksum: string; mimeType: string; byteSize: bigint; storageReference: string;
  provenance: Prisma.JsonValue; createdAt: Date;
}, record: GalleryAssetRecord): boolean =>
  row.tenantId === record.tenantId
  && row.id === record.identity.assetId
  && row.masterId === record.identity.productionMasterId
  && row.masterVersion === record.masterVersion
  && (row.derivativeId ?? undefined) === record.identity.derivativeId
  && row.role === record.role
  && row.checksum === record.checksum
  && row.mimeType === record.mimeType
  && row.byteSize === record.byteSize
  && row.storageReference === record.storageReference
  && JSON.stringify(row.provenance) === JSON.stringify(record.provenance)
  && row.createdAt.toISOString() === record.createdAt;

export class PrismaGalleryIngestionRepository {
  constructor(private readonly client: PrismaClient) {}

  async register(
    access: GalleryAccess,
    input: GalleryIngestionRegistration,
  ): Promise<GalleryIngestionResult<GalleryIngestionAttempt>> {
    const invalid = galleryIngestionRegistrationFailure(access, input);
    if (invalid) return failure(invalid);
    const fingerprint = galleryIngestionRequestFingerprint(input);
    try {
      const attempt = await this.client.$transaction(
        (tx) => createGalleryIngestionAttemptInTransaction(tx, access, input),
      );
      return success(attempt, false);
    } catch (error) {
      if (error instanceof IngestionFault) return failure(error.code);
      if (prismaCode(error) === "P2002") {
        const existing = await this.client.galleryIngestionAttempt.findUnique({
          where: {
            tenantId_operationId: { tenantId: access.tenantId, operationId: input.operationId },
          },
        });
        if (existing?.requestFingerprint === fingerprint) {
          return success(galleryIngestionAttemptFromRow(existing), true);
        }
        return failure("IDEMPOTENCY_CONFLICT");
      }
      return failure(prismaCode(error) === "P2003" ? "LINEAGE_INVALID" : "PERSISTENCE_FAILURE");
    }
  }

  async get(
    access: GalleryAccess,
    attemptId: string,
  ): Promise<GalleryIngestionResult<GalleryIngestionAttempt>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(attemptId)) return failure("INVALID_REQUEST");
    try {
      const row = await this.client.galleryIngestionAttempt.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: attemptId } },
      });
      return row ? success(galleryIngestionAttemptFromRow(row)) : failure("NOT_FOUND");
    } catch {
      return failure("PERSISTENCE_FAILURE");
    }
  }

  private async failedTransition(
    access: GalleryAccess,
    attemptId: string,
    expectedVersion: number,
  ): Promise<GalleryIngestionResult<never>> {
    const row = await this.client.galleryIngestionAttempt.findUnique({
      where: { tenantId_id: { tenantId: access.tenantId, id: attemptId } },
      select: { version: true, state: true },
    });
    if (!row) return failure("NOT_FOUND");
    if (row.state !== "REGISTERED" && row.state !== "PROCESSING") {
      return failure("INVALID_TRANSITION", {
        expectedVersion,
        actualVersion: row.version,
        actualState: row.state as GalleryIngestionState,
      });
    }
    return failure("STALE_STATE", {
      expectedVersion,
      actualVersion: row.version,
      actualState: row.state as GalleryIngestionState,
    });
  }

  async startProcessing(
    access: GalleryAccess,
    attemptId: string,
    expectedVersion: number,
    startedAt: string,
  ): Promise<GalleryIngestionResult<GalleryIngestionAttempt>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(attemptId) || !Number.isInteger(expectedVersion) || expectedVersion < 0
      || !validDate(startedAt)) return failure("INVALID_REQUEST");
    try {
      const changed = await this.client.galleryIngestionAttempt.updateMany({
        where: {
          tenantId: access.tenantId,
          id: attemptId,
          state: "REGISTERED",
          version: expectedVersion,
        },
        data: {
          state: "PROCESSING",
          version: { increment: 1 },
          startedAt: new Date(startedAt),
          updatedAt: new Date(startedAt),
        },
      });
      if (changed.count !== 1) return await this.failedTransition(access, attemptId, expectedVersion);
      return await this.get(access, attemptId);
    } catch {
      return failure("PERSISTENCE_FAILURE");
    }
  }

  async fail(
    access: GalleryAccess,
    attemptId: string,
    expectedVersion: number,
    failureCode: Exclude<GalleryIngestionFailureCode, "FORBIDDEN" | "NOT_FOUND" | "STALE_STATE">,
    failedAt: string,
    validation?: GalleryIngestionValidation,
  ): Promise<GalleryIngestionResult<GalleryIngestionAttempt>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(attemptId) || !Number.isInteger(expectedVersion) || expectedVersion < 0
      || !validDate(failedAt) || !validId(failureCode)
      || (validation !== undefined && !validationIsValid(validation))) return failure("INVALID_REQUEST");
    try {
      const changed = await this.client.galleryIngestionAttempt.updateMany({
        where: {
          tenantId: access.tenantId,
          id: attemptId,
          state: "PROCESSING",
          version: expectedVersion,
        },
        data: {
          state: "FAILED",
          version: { increment: 1 },
          failureCode,
          validation: validation ? storedValidation(validation) : undefined,
          failedAt: new Date(failedAt),
          updatedAt: new Date(failedAt),
        },
      });
      if (changed.count !== 1) return await this.failedTransition(access, attemptId, expectedVersion);
      return await this.get(access, attemptId);
    } catch {
      return failure("PERSISTENCE_FAILURE");
    }
  }

  async complete(
    access: GalleryAccess,
    attemptId: string,
    expectedVersion: number,
    validation: GalleryIngestionValidation,
    completedAt: string,
  ): Promise<GalleryIngestionResult<GalleryIngestionAttempt>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(attemptId) || !Number.isInteger(expectedVersion) || expectedVersion < 0
      || !validationIsValid(validation) || !validDate(completedAt)) return failure("INVALID_REQUEST");
    try {
      const row = await this.client.$transaction(async (tx) => {
        const current = await tx.galleryIngestionAttempt.findUnique({
          where: { tenantId_id: { tenantId: access.tenantId, id: attemptId } },
        });
        if (!current) throw new IngestionFault("NOT_FOUND");
        if (current.state !== "PROCESSING") throw new IngestionFault("INVALID_TRANSITION");
        if (current.version !== expectedVersion) throw new IngestionFault("STALE_STATE");
        if (validation.storageReference !== current.storageReference
          || validation.checksum !== current.checksum
          || validation.mimeType !== current.mimeType
          || validation.byteSize !== current.byteSize) throw new IngestionFault("INTEGRITY_MISMATCH");

        const candidate = candidateFromRow(current);
        const existing = await tx.galleryAsset.findUnique({
          where: { tenantId_id: { tenantId: access.tenantId, id: current.assetId } },
        });
        if (existing) {
          if (!sameStoredAsset(existing, candidate)) throw new IngestionFault("LINEAGE_INVALID");
        } else {
          const registered = await registerGalleryAsset(tx, access, candidate);
          if (!registered.ok) {
            throw new IngestionFault(
              registered.code === "INVALID_LINEAGE" ? "LINEAGE_INVALID" : "PERSISTENCE_FAILURE",
            );
          }
        }

        const changed = await tx.galleryIngestionAttempt.updateMany({
          where: {
            tenantId: access.tenantId,
            id: attemptId,
            state: "PROCESSING",
            version: expectedVersion,
          },
          data: {
            state: "COMPLETED",
            version: { increment: 1 },
            validation: storedValidation(validation),
            resultingAssetId: current.assetId,
            completedAt: new Date(completedAt),
            updatedAt: new Date(completedAt),
          },
        });
        if (changed.count !== 1) throw new IngestionFault("STALE_STATE");
        return await tx.galleryIngestionAttempt.findUniqueOrThrow({
          where: { tenantId_id: { tenantId: access.tenantId, id: attemptId } },
        });
      });
      return success(galleryIngestionAttemptFromRow(row));
    } catch (error) {
      if (error instanceof IngestionFault) {
        if (error.code === "STALE_STATE" || error.code === "INVALID_TRANSITION") {
          return await this.failedTransition(access, attemptId, expectedVersion);
        }
        return failure(error.code);
      }
      const current = await this.get(access, attemptId);
      if (current.ok && current.value.version !== expectedVersion) {
        return failure(
          current.value.state === "COMPLETED" || current.value.state === "FAILED"
            ? "INVALID_TRANSITION"
            : "STALE_STATE",
          {
            expectedVersion,
            actualVersion: current.value.version,
            actualState: current.value.state,
          },
        );
      }
      return failure("PERSISTENCE_FAILURE");
    }
  }
}
