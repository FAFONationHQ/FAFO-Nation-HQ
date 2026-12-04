import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";

import { authorize } from "../domain/authorization.ts";
import { authorityEvidenceFieldsAreValid } from "../domain/authority-evidence.ts";
import type { AssetEvidenceReference } from "../domain/editor-assets.ts";
import {
  GalleryBinaryValidationService,
  type GalleryBinaryValidationAttempt,
} from "./binary-validation.ts";
import {
  GalleryDurableStorageBinaryAcquisitionPort,
  type GalleryDurableStorageAdapter,
} from "./durable-storage.ts";
import { registerGalleryAsset } from "./prisma-repository.ts";
import type { GalleryAccess, GalleryAssetRecord } from "./repository.ts";
import { PrismaGalleryStorageIngestionBridge } from "./storage-ingestion-bridge.ts";

export type GalleryTransformationDerivativeRequest = Readonly<{
  registrationId: string;
  operationId: string;
  transformationId: string;
  executionId: string;
  expectedExecutionVersion: number;
  sourceAssetId: string;
  expectedSourceMasterVersion: number;
  outputStorageOperationId: string;
  outputIngestionAttemptId: string;
  outputIngestionOperationId: string;
  outputValidationId: string;
  outputValidationOperationId: string;
  expectedOutputValidationVersion: number;
  validatorVersion: string;
  derivativeId: string;
  assetId: string;
  provenance: AssetEvidenceReference;
  createdAt: string;
}>;

export type GalleryTransformationDerivativeRegistration = Readonly<{
  tenantId: string;
  registrationId: string;
  operationId: string;
  requestFingerprint: string;
  sourceAssetId: string;
  transformationExecutionId: string;
  outputStorageOperationId: string;
  outputIngestionAttemptId: string;
  outputValidationId: string;
  derivativeId: string;
  assetId: string;
  designId: string;
  nationalEditionId?: string;
  masterId: string;
  masterVersion: number;
  masterVersionRef: string;
  outputChecksum: string;
  outputMimeType: "image/png";
  outputByteSize: bigint;
  outputStorageReference: string;
  provenance: AssetEvidenceReference;
  createdAt: string;
}>;

export type GalleryTransformationDerivativeFailureCode =
  | "INVALID_REQUEST" | "FORBIDDEN" | "NOT_FOUND" | "STALE_STATE"
  | "IDEMPOTENCY_CONFLICT" | "INPUT_GATE_REJECTED" | "STORAGE_NOT_VERIFIED"
  | "OUTPUT_VALIDATION_REJECTED" | "LINEAGE_INVALID" | "PERSISTENCE_FAILURE";

export type GalleryTransformationDerivativeResult =
  | Readonly<{
      ok: true;
      value: GalleryTransformationDerivativeRegistration;
      validation: GalleryBinaryValidationAttempt;
      replayed: boolean;
    }>
  | Readonly<{
      ok: false;
      code: GalleryTransformationDerivativeFailureCode;
      validation?: GalleryBinaryValidationAttempt;
    }>;

type Client = PrismaClient | Prisma.TransactionClient;
type RegistrationRow = Awaited<ReturnType<Client["galleryTransformationDerivativeRegistration"]["findFirstOrThrow"]>>;
type GateContext = Readonly<{
  tenantId: string;
  designId: string;
  nationalEditionId?: string;
  masterId: string;
  masterVersion: number;
  masterVersionRef: string;
  sourceAssetId: string;
  output: Readonly<{
    checksum: string;
    mimeType: "image/png";
    byteSize: bigint;
    storageReference: string;
    adapterKey: string;
    declaredFilename?: string;
  }>;
}>;

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const validId = (value: string): boolean => ID.test(value);
const validDate = (value: string): boolean => Number.isFinite(Date.parse(value));
const permitted = (access: GalleryAccess): boolean => validId(access.tenantId)
  && validId(access.authorization.subjectId)
  && authorize(access.authorization, "custom-shop.operate").allowed;
const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const prismaCode = (error: unknown): string | undefined =>
  error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;

const validRequest = (request: GalleryTransformationDerivativeRequest): boolean => [
  request.registrationId, request.operationId, request.transformationId, request.executionId,
  request.sourceAssetId, request.outputStorageOperationId, request.outputIngestionAttemptId,
  request.outputIngestionOperationId, request.outputValidationId, request.outputValidationOperationId,
  request.validatorVersion, request.derivativeId, request.assetId,
].every(validId)
  && Number.isSafeInteger(request.expectedExecutionVersion) && request.expectedExecutionVersion === 1
  && Number.isSafeInteger(request.expectedSourceMasterVersion) && request.expectedSourceMasterVersion > 0
  && Number.isSafeInteger(request.expectedOutputValidationVersion)
  && request.expectedOutputValidationVersion === 1
  && request.derivativeId !== request.assetId
  && request.assetId !== request.sourceAssetId
  && authorityEvidenceFieldsAreValid(request.provenance) && validDate(request.createdAt);

const fingerprint = (tenantId: string, request: GalleryTransformationDerivativeRequest): string =>
  createHash("sha256").update(JSON.stringify({
    tenantId,
    transformationId: request.transformationId,
    executionId: request.executionId,
    expectedExecutionVersion: request.expectedExecutionVersion,
    sourceAssetId: request.sourceAssetId,
    expectedSourceMasterVersion: request.expectedSourceMasterVersion,
    outputStorageOperationId: request.outputStorageOperationId,
    outputIngestionAttemptId: request.outputIngestionAttemptId,
    outputIngestionOperationId: request.outputIngestionOperationId,
    outputValidationId: request.outputValidationId,
    outputValidationOperationId: request.outputValidationOperationId,
    expectedOutputValidationVersion: request.expectedOutputValidationVersion,
    validatorVersion: request.validatorVersion,
    derivativeId: request.derivativeId,
    assetId: request.assetId,
    provenance: request.provenance,
    createdAt: request.createdAt,
  })).digest("hex");

const fromRow = (row: RegistrationRow): GalleryTransformationDerivativeRegistration => Object.freeze({
  tenantId: row.tenantId,
  registrationId: row.id,
  operationId: row.operationId,
  requestFingerprint: row.requestFingerprint,
  sourceAssetId: row.sourceAssetId,
  transformationExecutionId: row.transformationExecutionId,
  outputStorageOperationId: row.outputStorageOperationId,
  outputIngestionAttemptId: row.outputIngestionAttemptId,
  outputValidationId: row.outputValidationId,
  derivativeId: row.derivativeId,
  assetId: row.assetId,
  designId: row.designId,
  nationalEditionId: row.nationalEditionId ?? undefined,
  masterId: row.masterId,
  masterVersion: row.masterVersion,
  masterVersionRef: row.masterVersionRef,
  outputChecksum: row.outputChecksum,
  outputMimeType: row.outputMimeType as "image/png",
  outputByteSize: row.outputByteSize,
  outputStorageReference: row.outputStorageReference,
  provenance: row.provenance as unknown as AssetEvidenceReference,
  createdAt: row.createdAt.toISOString(),
});

class GateFault extends Error {
  constructor(readonly code: GalleryTransformationDerivativeFailureCode) { super(code); }
}

const inputGate = async (
  client: Client,
  tenantId: string,
  request: GalleryTransformationDerivativeRequest,
  requireValidation: boolean,
): Promise<GateContext> => {
  const execution = await client.galleryTransformationExecution.findUnique({
    where: { tenantId_id: { tenantId, id: request.executionId } },
  });
  if (!execution) throw new GateFault("NOT_FOUND");
  if (execution.transformationId !== request.transformationId
    || execution.state !== "ENGINE_SUCCEEDED" || execution.version !== request.expectedExecutionVersion
    || !execution.outputChecksum || execution.outputByteCount === null
    || execution.outputMimeType !== "image/png" || !execution.resultEvidence
    || !authorityEvidenceFieldsAreValid(execution.provenance)) {
    throw new GateFault(execution.version !== request.expectedExecutionVersion ? "STALE_STATE" : "INPUT_GATE_REJECTED");
  }
  const transformation = await client.galleryTransformationOperation.findUnique({
    where: { tenantId_id: { tenantId, id: request.transformationId } },
  });
  if (!transformation || transformation.state !== "REGISTERED" || transformation.version !== 0) {
    throw new GateFault("INPUT_GATE_REJECTED");
  }
  const sourceValidation = await client.galleryBinaryValidation.findUnique({
    where: { tenantId_id: { tenantId, id: transformation.validationId } },
  });
  if (!sourceValidation || sourceValidation.state !== "VALID" || !sourceValidation.observedChecksum
    || sourceValidation.observedByteCount === null || sourceValidation.detectedFormat !== "PNG"
    || !sourceValidation.structuralFacts || !sourceValidation.resultEvidence
    || !authorityEvidenceFieldsAreValid(
      (sourceValidation.resultEvidence as Record<string, unknown>).acquisition,
    )) {
    throw new GateFault("INPUT_GATE_REJECTED");
  }
  const sourceIngestion = await client.galleryIngestionAttempt.findUnique({
    where: { tenantId_id: { tenantId, id: sourceValidation.ingestionAttemptId } },
  });
  if (!sourceIngestion || sourceIngestion.state !== "COMPLETED"
    || sourceIngestion.resultingAssetId !== request.sourceAssetId) throw new GateFault("LINEAGE_INVALID");
  const sourceAsset = await client.galleryAsset.findUnique({
    where: { tenantId_id: { tenantId, id: request.sourceAssetId } },
  });
  if (!sourceAsset || sourceAsset.masterVersion !== request.expectedSourceMasterVersion
    || sourceAsset.id !== sourceIngestion.assetId || sourceAsset.masterId !== sourceIngestion.masterId
    || sourceAsset.masterVersion !== sourceIngestion.masterVersion
    || sourceAsset.checksum !== sourceValidation.observedChecksum
    || sourceAsset.byteSize !== sourceValidation.observedByteCount
    || sourceAsset.checksum !== sourceIngestion.checksum || sourceAsset.mimeType !== sourceIngestion.mimeType
    || sourceAsset.byteSize !== sourceIngestion.byteSize
    || sourceAsset.storageReference !== sourceIngestion.storageReference) throw new GateFault("LINEAGE_INVALID");
  const master = await client.galleryProductionMaster.findUnique({
    where: { tenantId_id: { tenantId, id: sourceAsset.masterId } },
  });
  const masterVersion = await client.galleryMasterVersion.findUnique({
    where: { tenantId_masterId_version: {
      tenantId, masterId: sourceAsset.masterId, version: sourceAsset.masterVersion,
    } },
  });
  if (!master || !masterVersion || masterVersion.versionRef !== sourceIngestion.masterVersionRef) {
    throw new GateFault("LINEAGE_INVALID");
  }
  const storage = await client.galleryStorageOperation.findUnique({
    where: { tenantId_id: { tenantId, id: request.outputStorageOperationId } },
  });
  if (!storage || storage.transformationExecutionId !== execution.id || storage.state !== "VERIFIED"
    || !storage.storageReference || !storage.storageReceipt
    || !authorityEvidenceFieldsAreValid(storage.verificationEvidence) || !storage.verifiedAt
    || storage.observedChecksum !== execution.outputChecksum
    || storage.observedByteSize !== execution.outputByteCount
    || storage.observedMimeType !== execution.outputMimeType) throw new GateFault("STORAGE_NOT_VERIFIED");

  if (requireValidation) {
    const ingestion = await client.galleryIngestionAttempt.findUnique({
      where: { tenantId_id: { tenantId, id: request.outputIngestionAttemptId } },
    });
    const validation = await client.galleryBinaryValidation.findUnique({
      where: { tenantId_id: { tenantId, id: request.outputValidationId } },
    });
    if (!ingestion || ingestion.storageOperationId !== storage.id
      || ingestion.designId !== master.designId
      || (ingestion.nationalEditionId ?? undefined) !== (master.nationalEditionId ?? undefined)
      || ingestion.masterId !== sourceAsset.masterId || ingestion.masterVersion !== sourceAsset.masterVersion
      || ingestion.masterVersionRef !== masterVersion.versionRef || ingestion.derivativeId !== request.derivativeId
      || ingestion.assetId !== request.assetId || ingestion.role !== "METHOD_DERIVATIVE"
      || ingestion.checksum !== storage.observedChecksum || ingestion.mimeType !== storage.observedMimeType
      || ingestion.byteSize !== storage.observedByteSize || ingestion.storageReference !== storage.storageReference
      || !validation || validation.ingestionAttemptId !== ingestion.id
      || validation.state !== "VALID" || validation.version !== request.expectedOutputValidationVersion
      || validation.validatorVersion !== request.validatorVersion || validation.detectedFormat !== "PNG"
      || validation.observedChecksum !== storage.observedChecksum
      || validation.observedByteCount !== storage.observedByteSize
      || !validation.structuralFacts || !validation.resultEvidence
      || !authorityEvidenceFieldsAreValid(
        (validation.resultEvidence as Record<string, unknown>).acquisition,
      )) throw new GateFault("OUTPUT_VALIDATION_REJECTED");
  }

  return Object.freeze({
    tenantId,
    designId: master.designId,
    nationalEditionId: master.nationalEditionId ?? undefined,
    masterId: sourceAsset.masterId,
    masterVersion: sourceAsset.masterVersion,
    masterVersionRef: masterVersion.versionRef,
    sourceAssetId: sourceAsset.id,
    output: Object.freeze({
      checksum: storage.observedChecksum,
      mimeType: "image/png" as const,
      byteSize: storage.observedByteSize,
      storageReference: storage.storageReference,
      adapterKey: storage.adapterKey,
      declaredFilename: storage.declaredFilename ?? undefined,
    }),
  });
};

const resultFailure = (
  code: GalleryTransformationDerivativeFailureCode,
  validation?: GalleryBinaryValidationAttempt,
): GalleryTransformationDerivativeResult => Object.freeze({ ok: false, code, ...(validation ? { validation } : {}) });

export class PrismaGalleryTransformationDerivativeRepository {
  constructor(private readonly client: PrismaClient) {}

  async inputGate(access: GalleryAccess, request: GalleryTransformationDerivativeRequest): Promise<GateContext> {
    if (!permitted(access)) throw new GateFault("FORBIDDEN");
    if (!validRequest(request)) throw new GateFault("INVALID_REQUEST");
    return await inputGate(this.client, access.tenantId, request, false);
  }

  async register(
    access: GalleryAccess,
    request: GalleryTransformationDerivativeRequest,
  ): Promise<Readonly<{ ok: true; value: GalleryTransformationDerivativeRegistration; replayed: boolean }>
    | Readonly<{ ok: false; code: GalleryTransformationDerivativeFailureCode }>> {
    if (!permitted(access)) return Object.freeze({ ok: false, code: "FORBIDDEN" });
    if (!validRequest(request)) return Object.freeze({ ok: false, code: "INVALID_REQUEST" });
    const requestFingerprint = fingerprint(access.tenantId, request);
    try {
      const row = await this.client.$transaction(async (tx) => {
        const context = await inputGate(tx, access.tenantId, request, true);
        await tx.galleryDerivative.create({
          data: {
            tenantId: access.tenantId,
            id: request.derivativeId,
            masterId: context.masterId,
            masterVersion: context.masterVersion,
            provenance: json(request.provenance),
            createdAt: new Date(request.createdAt),
          },
        });
        const asset: GalleryAssetRecord = Object.freeze({
          tenantId: access.tenantId,
          identity: Object.freeze({
            designId: context.designId,
            nationalEditionId: context.nationalEditionId,
            productionMasterId: context.masterId,
            productionMasterVersion: context.masterVersionRef,
            derivativeId: request.derivativeId,
            assetId: request.assetId,
          }),
          masterVersion: context.masterVersion,
          role: "METHOD_DERIVATIVE",
          checksum: context.output.checksum,
          mimeType: context.output.mimeType,
          byteSize: context.output.byteSize,
          storageReference: context.output.storageReference,
          provenance: request.provenance,
          createdAt: request.createdAt,
        });
        const registered = await registerGalleryAsset(tx, access, asset);
        if (!registered.ok) throw new GateFault(
          registered.code === "INVALID_LINEAGE" || registered.code === "DUPLICATE_IDENTITY"
            ? "LINEAGE_INVALID" : "PERSISTENCE_FAILURE",
        );
        return await tx.galleryTransformationDerivativeRegistration.create({
          data: {
            tenantId: access.tenantId,
            id: request.registrationId,
            operationId: request.operationId,
            requestFingerprint,
            sourceAssetId: context.sourceAssetId,
            transformationExecutionId: request.executionId,
            outputStorageOperationId: request.outputStorageOperationId,
            outputIngestionAttemptId: request.outputIngestionAttemptId,
            outputValidationId: request.outputValidationId,
            derivativeId: request.derivativeId,
            assetId: request.assetId,
            designId: context.designId,
            nationalEditionId: context.nationalEditionId,
            masterId: context.masterId,
            masterVersion: context.masterVersion,
            masterVersionRef: context.masterVersionRef,
            outputChecksum: context.output.checksum,
            outputMimeType: context.output.mimeType,
            outputByteSize: context.output.byteSize,
            outputStorageReference: context.output.storageReference,
            provenance: json(request.provenance),
            createdAt: new Date(request.createdAt),
          },
        });
      });
      return Object.freeze({ ok: true, value: fromRow(row), replayed: false });
    } catch (error) {
      if (error instanceof GateFault) return Object.freeze({ ok: false, code: error.code });
      if (prismaCode(error) === "P2002") {
        try {
          const byOperation = await this.client.galleryTransformationDerivativeRegistration.findUnique({
            where: { tenantId_operationId: { tenantId: access.tenantId, operationId: request.operationId } },
          });
          const existing = byOperation ?? await this.client.galleryTransformationDerivativeRegistration.findUnique({
            where: { tenantId_requestFingerprint: { tenantId: access.tenantId, requestFingerprint } },
          });
          return existing?.requestFingerprint === requestFingerprint
            ? Object.freeze({ ok: true, value: fromRow(existing), replayed: true })
            : Object.freeze({ ok: false, code: "IDEMPOTENCY_CONFLICT" });
        } catch {
          return Object.freeze({ ok: false, code: "PERSISTENCE_FAILURE" });
        }
      }
      return Object.freeze({
        ok: false,
        code: prismaCode(error) === "P2003" ? "LINEAGE_INVALID" : "PERSISTENCE_FAILURE",
      });
    }
  }
}

export class GalleryTransformationDerivativeService {
  constructor(
    private readonly repository: PrismaGalleryTransformationDerivativeRepository,
    private readonly bridge: PrismaGalleryStorageIngestionBridge,
    private readonly validation: GalleryBinaryValidationService,
    private readonly clock: () => string = () => new Date().toISOString(),
  ) {}

  async execute(
    access: GalleryAccess,
    request: GalleryTransformationDerivativeRequest,
    adapter: GalleryDurableStorageAdapter,
    cancellation?: AbortSignal,
  ): Promise<GalleryTransformationDerivativeResult> {
    let context: GateContext;
    try {
      context = await this.repository.inputGate(access, request);
    } catch (error) {
      return resultFailure(error instanceof GateFault ? error.code : "PERSISTENCE_FAILURE");
    }
    if (adapter.adapterKey !== context.output.adapterKey) return resultFailure("INPUT_GATE_REJECTED");
    const candidate: GalleryAssetRecord = Object.freeze({
      tenantId: access.tenantId,
      identity: Object.freeze({
        designId: context.designId,
        nationalEditionId: context.nationalEditionId,
        productionMasterId: context.masterId,
        productionMasterVersion: context.masterVersionRef,
        derivativeId: request.derivativeId,
        assetId: request.assetId,
      }),
      masterVersion: context.masterVersion,
      role: "METHOD_DERIVATIVE",
      checksum: context.output.checksum,
      mimeType: context.output.mimeType,
      byteSize: context.output.byteSize,
      storageReference: context.output.storageReference,
      provenance: request.provenance,
      createdAt: request.createdAt,
    });
    const bridged = await this.bridge.bridge(access, {
      storageOperationId: request.outputStorageOperationId,
      ingestion: {
        attemptId: request.outputIngestionAttemptId,
        operationId: request.outputIngestionOperationId,
        asset: candidate,
        declaredFilename: context.output.declaredFilename,
        createdAt: request.createdAt,
      },
    });
    if (!bridged.ok) return resultFailure(bridged.code === "FORBIDDEN" ? "FORBIDDEN"
      : bridged.code === "STORAGE_NOT_VERIFIED" ? "STORAGE_NOT_VERIFIED"
        : bridged.code === "IDEMPOTENCY_CONFLICT" ? "IDEMPOTENCY_CONFLICT" : "INPUT_GATE_REJECTED");
    const validated = await this.validation.validate(access, {
      validationId: request.outputValidationId,
      operationId: request.outputValidationOperationId,
      ingestionAttemptId: request.outputIngestionAttemptId,
      validatorVersion: request.validatorVersion,
      provenance: request.provenance,
      createdAt: request.createdAt,
    }, new GalleryDurableStorageBinaryAcquisitionPort(adapter, {
      tenantId: access.tenantId,
      storageReference: context.output.storageReference,
      checksum: context.output.checksum,
      mimeType: context.output.mimeType,
      byteCount: context.output.byteSize,
    }, this.clock), cancellation);
    if (!validated.ok) return resultFailure(validated.code === "FORBIDDEN" ? "FORBIDDEN"
      : validated.code === "IDEMPOTENCY_CONFLICT" ? "IDEMPOTENCY_CONFLICT"
        : validated.code === "STALE_STATE" ? "STALE_STATE" : "PERSISTENCE_FAILURE");
    if (validated.value.state !== "VALID") return resultFailure("OUTPUT_VALIDATION_REJECTED", validated.value);
    const registered = await this.repository.register(access, request);
    return registered.ok
      ? Object.freeze({ ok: true, value: registered.value, validation: validated.value, replayed: registered.replayed })
      : resultFailure(registered.code, validated.value);
  }
}
