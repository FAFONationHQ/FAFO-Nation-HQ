import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import sharp from "sharp";

import { authorize } from "../domain/authorization.ts";
import { authorityEvidenceFieldsAreValid } from "../domain/authority-evidence.ts";
import type { AssetEvidenceReference } from "../domain/editor-assets.ts";
import type { GalleryBinaryAcquisitionPort, GalleryBinaryAcquisitionResult } from "./binary-validation.ts";
import type { GalleryAccess } from "./repository.ts";
import type {
  GalleryCanonicalRecipe,
  GalleryTransformationEngine,
  GalleryTransformationEngineCapabilities,
  GalleryTransformationEngineRequest,
  GalleryTransformationEngineResult,
  GalleryTransformationRecipe,
} from "./transformation.ts";

export type GalleryTransformationExecutionState = "CLAIMED" | "ENGINE_SUCCEEDED" | "FAILED" | "UNCERTAIN";

export type GalleryTransformationExecutionLimits = Readonly<{
  maxInputBytes: bigint;
  maxOutputBytes: bigint;
  maxWidth: number;
  maxHeight: number;
  maxPixels: bigint;
  timeoutMs: number;
}>;

export const GALLERY_TRANSFORMATION_EXECUTION_DEFAULTS: GalleryTransformationExecutionLimits = Object.freeze({
  maxInputBytes: BigInt(25 * 1024 * 1024),
  maxOutputBytes: BigInt(25 * 1024 * 1024),
  maxWidth: 4096,
  maxHeight: 4096,
  maxPixels: BigInt(16_777_216),
  timeoutMs: 15_000,
});

const HARD_LIMITS = Object.freeze({
  maxInputBytes: BigInt(25 * 1024 * 1024),
  maxOutputBytes: BigInt(25 * 1024 * 1024),
  maxWidth: 8192,
  maxHeight: 8192,
  maxPixels: BigInt(16_777_216),
  timeoutMs: 30_000,
});

export type GalleryTransformationExecutionRequest = Readonly<{
  executionId: string;
  operationId: string;
  transformationId: string;
  expectedTransformationVersion: number;
  retryOfExecutionId?: string;
  limits?: Partial<GalleryTransformationExecutionLimits>;
  provenance: AssetEvidenceReference;
  createdAt: string;
}>;

export type GalleryTransformationExecutionEvidence = Readonly<{
  engineKey: string;
  engineVersion: string;
  recipeVersion: string;
  recipeFingerprint: string;
  inputChecksum: string;
  inputByteCount: string;
  outputChecksum: string;
  outputByteCount: string;
  outputMimeType: "image/png";
  outputWidth: number;
  outputHeight: number;
  completedAt: string;
}>;

export type GalleryTransformationExecutionIncident = Readonly<{
  code: string;
  evidence: AssetEvidenceReference;
}>;

export type GalleryTransformationExecution = Readonly<{
  tenantId: string;
  executionId: string;
  operationId: string;
  requestFingerprint: string;
  transformationId: string;
  retryOfExecutionId?: string;
  state: GalleryTransformationExecutionState;
  version: number;
  engine: GalleryTransformationEngineCapabilities;
  limits: GalleryTransformationExecutionLimits;
  inputChecksum: string;
  inputByteCount: bigint;
  output?: Readonly<{
    checksum: string;
    byteCount: bigint;
    mimeType: "image/png";
    width: number;
    height: number;
  }>;
  resultEvidence?: GalleryTransformationExecutionEvidence;
  failureCode?: string;
  failureEvidence?: AssetEvidenceReference;
  uncertaintyEvidence?: GalleryTransformationExecutionIncident;
  provenance: AssetEvidenceReference;
  createdAt: string;
  updatedAt: string;
  claimedAt: string;
  claimExpiresAt: string;
  completedAt?: string;
}>;

export type GalleryTransformationExecutionFailureCode =
  | "INVALID_REQUEST"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "AUTHORITATIVE_INPUT_INVALID"
  | "IDEMPOTENCY_CONFLICT"
  | "STALE_STATE"
  | "INVALID_TRANSITION"
  | "IN_PROGRESS"
  | "SOURCE_UNAVAILABLE"
  | "SOURCE_INTEGRITY_MISMATCH"
  | "RESOURCE_LIMIT_REJECTED"
  | "ENGINE_FAILED"
  | "EXECUTION_UNCERTAIN"
  | "DETERMINISM_MISMATCH"
  | "PERSISTENCE_FAILURE";

export type GalleryTransformationExecutionResult =
  | Readonly<{
      ok: true;
      value: GalleryTransformationExecution;
      outputBytes?: Uint8Array;
      replayed: boolean;
    }>
  | Readonly<{
      ok: false;
      code: GalleryTransformationExecutionFailureCode;
      value?: GalleryTransformationExecution;
      expectedVersion?: number;
      actualVersion?: number;
    }>;

type Client = PrismaClient | Prisma.TransactionClient;
type ExecutionRow = Awaited<ReturnType<Client["galleryTransformationExecution"]["findFirstOrThrow"]>>;
type SourceContext = Readonly<{
  tenantId: string;
  transformationId: string;
  transformationVersion: number;
  validationId: string;
  recipe: GalleryCanonicalRecipe;
  adapterKey: string;
  storageReference: string;
  checksum: string;
  byteCount: bigint;
  width: number;
  height: number;
}>;

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const CHECKSUM = /^sha256:[0-9a-f]{64}$/;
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
const failure = (
  code: GalleryTransformationExecutionFailureCode,
  detail?: Omit<Extract<GalleryTransformationExecutionResult, { ok: false }>, "ok" | "code">,
): GalleryTransformationExecutionResult => Object.freeze({ ok: false, code, ...detail });

const limitsFor = (request: GalleryTransformationExecutionRequest): GalleryTransformationExecutionLimits =>
  Object.freeze({
    maxInputBytes: request.limits?.maxInputBytes ?? GALLERY_TRANSFORMATION_EXECUTION_DEFAULTS.maxInputBytes,
    maxOutputBytes: request.limits?.maxOutputBytes ?? GALLERY_TRANSFORMATION_EXECUTION_DEFAULTS.maxOutputBytes,
    maxWidth: request.limits?.maxWidth ?? GALLERY_TRANSFORMATION_EXECUTION_DEFAULTS.maxWidth,
    maxHeight: request.limits?.maxHeight ?? GALLERY_TRANSFORMATION_EXECUTION_DEFAULTS.maxHeight,
    maxPixels: request.limits?.maxPixels ?? GALLERY_TRANSFORMATION_EXECUTION_DEFAULTS.maxPixels,
    timeoutMs: request.limits?.timeoutMs ?? GALLERY_TRANSFORMATION_EXECUTION_DEFAULTS.timeoutMs,
  });

const validLimits = (limits: GalleryTransformationExecutionLimits): boolean =>
  limits.maxInputBytes > BigInt(0) && limits.maxInputBytes <= HARD_LIMITS.maxInputBytes
  && limits.maxOutputBytes > BigInt(0) && limits.maxOutputBytes <= HARD_LIMITS.maxOutputBytes
  && Number.isSafeInteger(limits.maxWidth) && limits.maxWidth > 0 && limits.maxWidth <= HARD_LIMITS.maxWidth
  && Number.isSafeInteger(limits.maxHeight) && limits.maxHeight > 0 && limits.maxHeight <= HARD_LIMITS.maxHeight
  && limits.maxPixels > BigInt(0) && limits.maxPixels <= HARD_LIMITS.maxPixels
  && Number.isSafeInteger(limits.timeoutMs) && limits.timeoutMs > 0 && limits.timeoutMs <= HARD_LIMITS.timeoutMs;

const canonicalCapabilities = (
  capabilities: GalleryTransformationEngineCapabilities,
): GalleryTransformationEngineCapabilities => Object.freeze({
  engineKey: capabilities.engineKey,
  engineVersion: capabilities.engineVersion,
  recipeVersions: Object.freeze([...new Set(capabilities.recipeVersions)].sort()),
  capabilities: Object.freeze([...new Set(capabilities.capabilities)].sort()),
});

const validCapabilities = (capabilities: GalleryTransformationEngineCapabilities): boolean =>
  validId(capabilities.engineKey) && validId(capabilities.engineVersion)
  && capabilities.recipeVersions.length > 0
  && capabilities.recipeVersions.every((value) => value === "gallery-transformation-recipe/v1")
  && capabilities.capabilities.length > 0 && capabilities.capabilities.every((value) => validId(value));

const fingerprint = (
  tenantId: string,
  request: GalleryTransformationExecutionRequest,
  capabilities: GalleryTransformationEngineCapabilities,
  limits: GalleryTransformationExecutionLimits,
): string => createHash("sha256").update(JSON.stringify({
  tenantId,
  transformationId: request.transformationId,
  expectedTransformationVersion: request.expectedTransformationVersion,
  retryOfExecutionId: request.retryOfExecutionId ?? null,
  engine: capabilities,
  limits: {
    maxInputBytes: limits.maxInputBytes.toString(),
    maxOutputBytes: limits.maxOutputBytes.toString(),
    maxWidth: limits.maxWidth,
    maxHeight: limits.maxHeight,
    maxPixels: limits.maxPixels.toString(),
    timeoutMs: limits.timeoutMs,
  },
  provenance: {
    evidenceReference: request.provenance.evidenceReference,
    authorityReference: request.provenance.authorityReference,
    recordedAt: request.provenance.recordedAt,
  },
  createdAt: request.createdAt,
})).digest("hex");

const engineFromRow = (row: ExecutionRow): GalleryTransformationEngineCapabilities => {
  const value = row.engineCapabilities as unknown as GalleryTransformationEngineCapabilities;
  return Object.freeze({
    engineKey: row.engineKey,
    engineVersion: row.engineVersion,
    recipeVersions: Object.freeze([...value.recipeVersions]),
    capabilities: Object.freeze([...value.capabilities]),
  });
};

const fromRow = (row: ExecutionRow): GalleryTransformationExecution => Object.freeze({
  tenantId: row.tenantId,
  executionId: row.id,
  operationId: row.operationId,
  requestFingerprint: row.requestFingerprint,
  transformationId: row.transformationId,
  retryOfExecutionId: row.retryOfExecutionId ?? undefined,
  state: row.state as GalleryTransformationExecutionState,
  version: row.version,
  engine: engineFromRow(row),
  limits: Object.freeze({
    maxInputBytes: row.maxInputBytes,
    maxOutputBytes: row.maxOutputBytes,
    maxWidth: row.maxWidth,
    maxHeight: row.maxHeight,
    maxPixels: row.maxPixels,
    timeoutMs: row.timeoutMs,
  }),
  inputChecksum: row.inputChecksum,
  inputByteCount: row.inputByteCount,
  output: row.outputChecksum && row.outputByteCount !== null && row.outputMimeType
    && row.outputWidth !== null && row.outputHeight !== null ? Object.freeze({
      checksum: row.outputChecksum,
      byteCount: row.outputByteCount,
      mimeType: row.outputMimeType as "image/png",
      width: row.outputWidth,
      height: row.outputHeight,
    }) : undefined,
  resultEvidence: row.resultEvidence
    ? Object.freeze(row.resultEvidence as unknown as GalleryTransformationExecutionEvidence) : undefined,
  failureCode: row.failureCode ?? undefined,
  failureEvidence: row.failureEvidence
    ? Object.freeze(row.failureEvidence as unknown as AssetEvidenceReference) : undefined,
  uncertaintyEvidence: row.uncertaintyEvidence
    ? Object.freeze(row.uncertaintyEvidence as unknown as GalleryTransformationExecutionIncident) : undefined,
  provenance: Object.freeze(row.provenance as unknown as AssetEvidenceReference),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  claimedAt: row.claimedAt.toISOString(),
  claimExpiresAt: row.claimExpiresAt.toISOString(),
  completedAt: row.completedAt?.toISOString(),
});

class ContextFault extends Error {
  constructor(readonly code: GalleryTransformationExecutionFailureCode) { super(code); }
}

const authoritativeContext = async (
  client: Client,
  tenantId: string,
  transformationId: string,
): Promise<SourceContext> => {
  const transformation = await client.galleryTransformationOperation.findUnique({
    where: { tenantId_id: { tenantId, id: transformationId } },
  });
  if (!transformation) throw new ContextFault("NOT_FOUND");
  if (transformation.state !== "REGISTERED" || transformation.version !== 0) {
    throw new ContextFault("AUTHORITATIVE_INPUT_INVALID");
  }
  const validation = await client.galleryBinaryValidation.findUnique({
    where: { tenantId_id: { tenantId, id: transformation.validationId } },
  });
  if (!validation || validation.state !== "VALID" || !validation.observedChecksum
    || validation.observedByteCount === null || validation.detectedFormat !== "PNG"
    || !validation.structuralFacts || !validation.resultEvidence
    || !authorityEvidenceFieldsAreValid(
      (validation.resultEvidence as Record<string, unknown>).acquisition,
    ) || !validation.completedAt) {
    throw new ContextFault("AUTHORITATIVE_INPUT_INVALID");
  }
  const structuralFacts = validation.structuralFacts as Record<string, unknown>;
  if (!Number.isSafeInteger(structuralFacts.width) || !Number.isSafeInteger(structuralFacts.height)
    || (structuralFacts.width as number) <= 0 || (structuralFacts.height as number) <= 0) {
    throw new ContextFault("AUTHORITATIVE_INPUT_INVALID");
  }
  const ingestion = await client.galleryIngestionAttempt.findUnique({
    where: { tenantId_id: { tenantId, id: validation.ingestionAttemptId } },
  });
  if (!ingestion?.storageOperationId) throw new ContextFault("AUTHORITATIVE_INPUT_INVALID");
  const storage = await client.galleryStorageOperation.findUnique({
    where: { tenantId_id: { tenantId, id: ingestion.storageOperationId } },
  });
  if (!storage || storage.state !== "VERIFIED" || !storage.storageReference
    || storage.storageReference !== ingestion.storageReference
    || storage.observedChecksum !== validation.observedChecksum
    || storage.observedByteSize !== validation.observedByteCount
    || storage.observedMimeType !== ingestion.mimeType
    || !authorityEvidenceFieldsAreValid(storage.verificationEvidence) || !storage.verifiedAt) {
    throw new ContextFault("AUTHORITATIVE_INPUT_INVALID");
  }
  const canonicalJson = JSON.stringify(transformation.canonicalRecipe);
  return Object.freeze({
    tenantId,
    transformationId,
    transformationVersion: transformation.version,
    validationId: validation.id,
    recipe: Object.freeze({
      recipeVersion: transformation.recipeVersion as GalleryTransformationRecipe["recipeVersion"],
      canonicalJson,
      recipeFingerprint: transformation.recipeFingerprint,
      recipe: transformation.canonicalRecipe as unknown as GalleryTransformationRecipe,
    }),
    adapterKey: storage.adapterKey,
    storageReference: storage.storageReference,
    checksum: validation.observedChecksum,
    byteCount: validation.observedByteCount,
    width: structuralFacts.width as number,
    height: structuralFacts.height as number,
  });
};

export class PrismaGalleryTransformationExecutionRepository {
  constructor(private readonly client: PrismaClient) {}

  async get(access: GalleryAccess, executionId: string): Promise<GalleryTransformationExecutionResult> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(executionId)) return failure("INVALID_REQUEST");
    try {
      const row = await this.client.galleryTransformationExecution.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: executionId } },
      });
      return row ? Object.freeze({ ok: true, value: fromRow(row), replayed: false }) : failure("NOT_FOUND");
    } catch {
      return failure("PERSISTENCE_FAILURE");
    }
  }

  async sourceContext(access: GalleryAccess, transformationId: string): Promise<SourceContext | undefined> {
    if (!permitted(access) || !validId(transformationId)) return undefined;
    try {
      return await authoritativeContext(this.client, access.tenantId, transformationId);
    } catch {
      return undefined;
    }
  }

  async claim(
    access: GalleryAccess,
    request: GalleryTransformationExecutionRequest,
    engineCapabilities: GalleryTransformationEngineCapabilities,
    claimedAt: string,
  ): Promise<GalleryTransformationExecutionResult> {
    if (!permitted(access)) return failure("FORBIDDEN");
    const capabilities = canonicalCapabilities(engineCapabilities);
    const limits = limitsFor(request);
    if (![request.executionId, request.operationId, request.transformationId].every(validId)
      || (request.retryOfExecutionId !== undefined && !validId(request.retryOfExecutionId))
      || !Number.isSafeInteger(request.expectedTransformationVersion)
      || request.expectedTransformationVersion < 0 || !validCapabilities(capabilities)
      || !validLimits(limits) || !authorityEvidenceFieldsAreValid(request.provenance)
      || !validDate(request.createdAt) || !validDate(claimedAt)) return failure("INVALID_REQUEST");
    const requestFingerprint = fingerprint(access.tenantId, request, capabilities, limits);
    const claimed = new Date(claimedAt);
    const claimExpiresAt = new Date(claimed.getTime() + limits.timeoutMs);
    try {
      const row = await this.client.$transaction(async (tx) => {
        const context = await authoritativeContext(tx, access.tenantId, request.transformationId);
        if (context.transformationVersion !== request.expectedTransformationVersion) {
          throw new ContextFault("STALE_STATE");
        }
        if (request.retryOfExecutionId) {
          const prior = await tx.galleryTransformationExecution.findUnique({
            where: { tenantId_id: { tenantId: access.tenantId, id: request.retryOfExecutionId } },
          });
          if (!prior) throw new ContextFault("NOT_FOUND");
          if (prior.transformationId !== request.transformationId
            || !["FAILED", "UNCERTAIN"].includes(prior.state)) throw new ContextFault("INVALID_TRANSITION");
        }
        return await tx.galleryTransformationExecution.create({
          data: {
            tenantId: access.tenantId,
            id: request.executionId,
            operationId: request.operationId,
            requestFingerprint,
            transformationId: request.transformationId,
            retryOfExecutionId: request.retryOfExecutionId,
            state: "CLAIMED",
            version: 0,
            engineKey: capabilities.engineKey,
            engineVersion: capabilities.engineVersion,
            engineCapabilities: json(capabilities),
            maxInputBytes: limits.maxInputBytes,
            maxOutputBytes: limits.maxOutputBytes,
            maxWidth: limits.maxWidth,
            maxHeight: limits.maxHeight,
            maxPixels: limits.maxPixels,
            timeoutMs: limits.timeoutMs,
            inputChecksum: context.checksum,
            inputByteCount: context.byteCount,
            provenance: json(request.provenance),
            createdAt: new Date(request.createdAt),
            updatedAt: claimed,
            claimedAt: claimed,
            claimExpiresAt,
          },
        });
      });
      return Object.freeze({ ok: true, value: fromRow(row), replayed: false });
    } catch (error) {
      if (error instanceof ContextFault) {
        if (error.code === "STALE_STATE") {
          return failure("STALE_STATE", { expectedVersion: request.expectedTransformationVersion, actualVersion: 0 });
        }
        return failure(error.code);
      }
      if (prismaCode(error) === "P2002") {
        try {
          const byOperation = await this.client.galleryTransformationExecution.findUnique({
            where: { tenantId_operationId: { tenantId: access.tenantId, operationId: request.operationId } },
          });
          if (byOperation && byOperation.requestFingerprint !== requestFingerprint) {
            return failure("IDEMPOTENCY_CONFLICT");
          }
          const existing = byOperation ?? await this.client.galleryTransformationExecution.findUnique({
            where: { tenantId_requestFingerprint: { tenantId: access.tenantId, requestFingerprint } },
          });
          return existing?.requestFingerprint === requestFingerprint
            ? Object.freeze({ ok: true, value: fromRow(existing), replayed: true })
            : failure("IDEMPOTENCY_CONFLICT");
        } catch {
          return failure("PERSISTENCE_FAILURE");
        }
      }
      return failure(prismaCode(error) === "P2003" ? "NOT_FOUND" : "PERSISTENCE_FAILURE");
    }
  }

  private async transition(
    access: GalleryAccess,
    executionId: string,
    expectedVersion: number,
    data: Prisma.GalleryTransformationExecutionUpdateManyMutationInput,
  ): Promise<GalleryTransformationExecutionResult> {
    try {
      const changed = await this.client.galleryTransformationExecution.updateMany({
        where: { tenantId: access.tenantId, id: executionId, state: "CLAIMED", version: expectedVersion },
        data,
      });
      const current = await this.client.galleryTransformationExecution.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: executionId } },
      });
      if (!current) return failure("NOT_FOUND");
      if (changed.count !== 1) {
        return current.version !== expectedVersion
          ? failure("STALE_STATE", { value: fromRow(current), expectedVersion, actualVersion: current.version })
          : failure("INVALID_TRANSITION", { value: fromRow(current) });
      }
      return Object.freeze({ ok: true, value: fromRow(current), replayed: false });
    } catch {
      return failure("PERSISTENCE_FAILURE");
    }
  }

  async succeed(
    access: GalleryAccess,
    executionId: string,
    expectedVersion: number,
    output: Readonly<{ checksum: string; byteCount: bigint; mimeType: "image/png"; width: number; height: number }>,
    evidence: GalleryTransformationExecutionEvidence,
  ): Promise<GalleryTransformationExecutionResult> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(executionId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0
      || !CHECKSUM.test(output.checksum) || output.byteCount <= BigInt(0)
      || output.mimeType !== "image/png" || !Number.isSafeInteger(output.width) || output.width <= 0
      || !Number.isSafeInteger(output.height) || output.height <= 0 || !validDate(evidence.completedAt)) {
      return failure("INVALID_REQUEST");
    }
    return await this.transition(access, executionId, expectedVersion, {
      state: "ENGINE_SUCCEEDED",
      version: { increment: 1 },
      outputChecksum: output.checksum,
      outputByteCount: output.byteCount,
      outputMimeType: output.mimeType,
      outputWidth: output.width,
      outputHeight: output.height,
      resultEvidence: json(evidence),
      completedAt: new Date(evidence.completedAt),
      updatedAt: new Date(evidence.completedAt),
    });
  }

  async fail(
    access: GalleryAccess,
    executionId: string,
    expectedVersion: number,
    incident: GalleryTransformationExecutionIncident,
    completedAt: string,
  ): Promise<GalleryTransformationExecutionResult> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(executionId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0
      || !validId(incident.code) || !authorityEvidenceFieldsAreValid(incident.evidence) || !validDate(completedAt)) {
      return failure("INVALID_REQUEST");
    }
    return await this.transition(access, executionId, expectedVersion, {
      state: "FAILED", version: { increment: 1 }, failureCode: incident.code,
      failureEvidence: json(incident.evidence), completedAt: new Date(completedAt), updatedAt: new Date(completedAt),
    });
  }

  async markUncertain(
    access: GalleryAccess,
    executionId: string,
    expectedVersion: number,
    incident: GalleryTransformationExecutionIncident,
    completedAt: string,
  ): Promise<GalleryTransformationExecutionResult> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(executionId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0
      || !validId(incident.code) || !authorityEvidenceFieldsAreValid(incident.evidence) || !validDate(completedAt)) {
      return failure("INVALID_REQUEST");
    }
    return await this.transition(access, executionId, expectedVersion, {
      state: "UNCERTAIN", version: { increment: 1 }, uncertaintyEvidence: json(incident),
      completedAt: new Date(completedAt), updatedAt: new Date(completedAt),
    });
  }
}

export class SharpGalleryTransformationEngine implements GalleryTransformationEngine {
  readonly capabilities: GalleryTransformationEngineCapabilities = Object.freeze({
    engineKey: "sharp-png-v1",
    engineVersion: `sharp-${sharp.versions.sharp}-libvips-${sharp.versions.vips}`,
    recipeVersions: Object.freeze(["gallery-transformation-recipe/v1"] as const),
    capabilities: Object.freeze(["image.resize"]),
  });

  async transform(request: GalleryTransformationEngineRequest): Promise<GalleryTransformationEngineResult> {
    if (request.engine.engineKey !== this.capabilities.engineKey
      || request.engine.engineVersion !== this.capabilities.engineVersion
      || request.recipe.recipeVersion !== "gallery-transformation-recipe/v1"
      || request.recipe.recipe.kind !== "CAPABILITY_PIPELINE"
      || request.recipe.recipe.steps.length !== 1) {
      return Object.freeze({ state: "UNSUPPORTED_CAPABILITY", code: "ENGINE_CONTRACT_MISMATCH" });
    }
    const step = request.recipe.recipe.steps[0];
    const parameters = step?.parameters;
    if (!step || step.capability !== "image.resize" || !parameters
      || Object.keys(parameters).sort().join(",") !== "height,mode,width"
      || parameters.mode !== "contain" || !Number.isSafeInteger(parameters.width)
      || !Number.isSafeInteger(parameters.height)) {
      return Object.freeze({ state: "UNSUPPORTED_CAPABILITY", code: "UNSUPPORTED_RECIPE" });
    }
    const width = parameters.width as number;
    const height = parameters.height as number;
    if (width <= 0 || height <= 0 || width > request.limits.maxWidth || height > request.limits.maxHeight
      || BigInt(width) * BigInt(height) > request.limits.maxPixels
      || request.input.byteCount !== BigInt(request.input.bytes.byteLength)
      || request.input.byteCount > request.limits.maxInputBytes) {
      return Object.freeze({ state: "FAILED", code: "RESOURCE_LIMIT_REJECTED" });
    }
    const pipeline = sharp(Buffer.from(request.input.bytes), {
      failOn: "warning",
      limitInputPixels: Number(HARD_LIMITS.maxPixels),
      sequentialRead: true,
    });
    const cancel = () => pipeline.destroy(new Error("TRANSFORMATION_CANCELLED"));
    if (request.signal.aborted) cancel();
    else request.signal.addEventListener("abort", cancel, { once: true });
    try {
      const transformed = await pipeline
        .resize(width, height, {
          fit: "contain",
          position: "centre",
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .png({ compressionLevel: 9, adaptiveFiltering: false, palette: false, effort: 10 })
        .toBuffer({ resolveWithObject: true });
      const bytes = new Uint8Array(transformed.data);
      if (request.signal.aborted || BigInt(bytes.byteLength) > request.limits.maxOutputBytes
        || transformed.info.width > request.limits.maxWidth || transformed.info.height > request.limits.maxHeight
        || BigInt(transformed.info.width) * BigInt(transformed.info.height) > request.limits.maxPixels) {
        if (request.signal.aborted) {
          return Object.freeze({ state: "CANCELLED", code: "TRANSFORMATION_CANCELLED" });
        }
        return Object.freeze({ state: "FAILED", code: "RESOURCE_LIMIT_REJECTED" });
      }
      return Object.freeze({
        state: "SUCCEEDED",
        output: Object.freeze({
          bytes,
          checksum: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
          byteCount: BigInt(bytes.byteLength),
          mimeType: "image/png",
          width: transformed.info.width,
          height: transformed.info.height,
        }),
        evidence: Object.freeze({
          engineKey: this.capabilities.engineKey,
          engineVersion: this.capabilities.engineVersion,
          completedAt: new Date().toISOString(),
        }),
      });
    } catch {
      return request.signal.aborted
        ? Object.freeze({ state: "CANCELLED", code: "TRANSFORMATION_CANCELLED" })
        : Object.freeze({ state: "FAILED", code: "ENGINE_REJECTED_INPUT" });
    } finally {
      request.signal.removeEventListener("abort", cancel);
    }
  }
}

const collectAuthoritativeBytes = async (
  acquired: Extract<GalleryBinaryAcquisitionResult, { state: "FOUND" }>,
  expected: Readonly<{ checksum: string; byteCount: bigint }>,
  maxInputBytes: bigint,
  signal: AbortSignal,
): Promise<Uint8Array> => {
  const chunks: Uint8Array[] = [];
  const digest = createHash("sha256");
  let count = BigInt(0);
  for await (const chunk of acquired.chunks) {
    if (signal.aborted || !(chunk instanceof Uint8Array)) throw new Error("SOURCE_UNAVAILABLE");
    count += BigInt(chunk.byteLength);
    if (count > maxInputBytes) throw new Error("SOURCE_RESOURCE_LIMIT");
    digest.update(chunk);
    chunks.push(chunk.slice());
  }
  const checksum = `sha256:${digest.digest("hex")}`;
  if (count !== expected.byteCount || checksum !== expected.checksum
    || (acquired.reportedByteCount !== undefined && acquired.reportedByteCount !== count)) {
    throw new Error("SOURCE_INTEGRITY_MISMATCH");
  }
  const result = new Uint8Array(Number(count));
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
};

const withSignal = async <T>(operation: Promise<T>, signal: AbortSignal): Promise<T> => {
  if (signal.aborted) throw new Error("TRANSFORMATION_CANCELLED");
  return await new Promise<T>((resolve, reject) => {
    const cancelled = () => reject(new Error("TRANSFORMATION_CANCELLED"));
    signal.addEventListener("abort", cancelled, { once: true });
    operation.then(
      (value) => { signal.removeEventListener("abort", cancelled); resolve(value); },
      (error: unknown) => {
        signal.removeEventListener("abort", cancelled);
        reject(error instanceof Error ? error : new Error("SOURCE_READ_FAILED"));
      },
    );
  });
};

export class GalleryTransformationExecutionService {
  constructor(
    private readonly repository: PrismaGalleryTransformationExecutionRepository,
    private readonly engine: GalleryTransformationEngine,
    private readonly clock: () => string = () => new Date().toISOString(),
  ) {}

  async execute(
    access: GalleryAccess,
    request: GalleryTransformationExecutionRequest,
    acquisition: GalleryBinaryAcquisitionPort,
    cancellation?: AbortSignal,
  ): Promise<GalleryTransformationExecutionResult> {
    const now = this.clock();
    const claimed = await this.repository.claim(access, request, this.engine.capabilities, now);
    if (!claimed.ok) return claimed;
    if (claimed.replayed && claimed.value.state === "CLAIMED") {
      if (Date.parse(now) < Date.parse(claimed.value.claimExpiresAt)) {
        return failure("IN_PROGRESS", { value: claimed.value });
      }
      const uncertain = await this.repository.markUncertain(access, claimed.value.executionId, 0, {
        code: "CLAIM_EXPIRED",
        evidence: request.provenance,
      }, now);
      return uncertain.ok
        ? failure("EXECUTION_UNCERTAIN", { value: uncertain.value })
        : uncertain;
    }
    if (claimed.replayed && claimed.value.state === "FAILED") {
      return failure("ENGINE_FAILED", { value: claimed.value });
    }
    if (claimed.replayed && claimed.value.state === "UNCERTAIN") {
      return failure("EXECUTION_UNCERTAIN", { value: claimed.value });
    }
    const context = await this.repository.sourceContext(access, request.transformationId);
    if (!context) return failure("AUTHORITATIVE_INPUT_INVALID", { value: claimed.value });
    if (context.width > claimed.value.limits.maxWidth || context.height > claimed.value.limits.maxHeight
      || BigInt(context.width) * BigInt(context.height) > claimed.value.limits.maxPixels) {
      const limited = await this.repository.fail(access, request.executionId, 0, {
        code: "SOURCE_DIMENSION_LIMIT",
        evidence: request.provenance,
      }, this.clock());
      return limited.ok ? failure("RESOURCE_LIMIT_REJECTED", { value: limited.value }) : limited;
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (cancellation?.aborted) controller.abort();
    else cancellation?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(cancel, claimed.value.limits.timeoutMs);
    try {
      let acquired: GalleryBinaryAcquisitionResult;
      try {
        acquired = await withSignal(acquisition.acquire({
          tenantId: access.tenantId,
          adapterKey: context.adapterKey,
          storageReference: context.storageReference,
          maxByteCount: claimed.value.limits.maxInputBytes,
          maxProbeBytes: 64,
          signal: controller.signal,
        }), controller.signal);
      } catch {
        acquired = controller.signal.aborted
          ? Object.freeze({ state: "UNCERTAIN", code: "SOURCE_READ_TIMEOUT", evidence: request.provenance })
          : Object.freeze({ state: "FAILED", code: "SOURCE_READ_FAILED", evidence: request.provenance });
      }
      if (acquired.state !== "FOUND") {
        const incident = { code: acquired.code, evidence: acquired.evidence };
        const result = acquired.state === "UNCERTAIN"
          ? await this.repository.markUncertain(access, request.executionId, 0, incident, this.clock())
          : await this.repository.fail(access, request.executionId, 0, incident, this.clock());
        return result.ok
          ? failure(acquired.state === "UNCERTAIN" ? "EXECUTION_UNCERTAIN" : "SOURCE_UNAVAILABLE", {
            value: result.value,
          }) : result;
      }
      let inputBytes: Uint8Array;
      try {
        inputBytes = await collectAuthoritativeBytes(acquired, context, claimed.value.limits.maxInputBytes,
          controller.signal);
      } catch (error) {
        const code = error instanceof Error ? error.message : "SOURCE_UNAVAILABLE";
        const incident = { code, evidence: acquired.evidence };
        const knownFailure = code === "SOURCE_INTEGRITY_MISMATCH" || code === "SOURCE_RESOURCE_LIMIT";
        const result = knownFailure
          ? await this.repository.fail(access, request.executionId, 0, incident, this.clock())
          : await this.repository.markUncertain(access, request.executionId, 0, incident, this.clock());
        return result.ok ? failure(code === "SOURCE_INTEGRITY_MISMATCH" ? "SOURCE_INTEGRITY_MISMATCH"
          : code === "SOURCE_RESOURCE_LIMIT" ? "RESOURCE_LIMIT_REJECTED" : "EXECUTION_UNCERTAIN", {
          value: result.value,
        }) : result;
      }
      let engineResult: GalleryTransformationEngineResult;
      try {
        engineResult = await withSignal(this.engine.transform({
          tenantId: access.tenantId,
          transformationId: context.transformationId,
          validationId: context.validationId,
          input: Object.freeze({ bytes: inputBytes, checksum: context.checksum, byteCount: context.byteCount }),
          recipe: context.recipe,
          engine: this.engine.capabilities,
          limits: Object.freeze({
            maxInputBytes: claimed.value.limits.maxInputBytes,
            maxOutputBytes: claimed.value.limits.maxOutputBytes,
            maxWidth: claimed.value.limits.maxWidth,
            maxHeight: claimed.value.limits.maxHeight,
            maxPixels: claimed.value.limits.maxPixels,
            timeoutMs: claimed.value.limits.timeoutMs,
          }),
          signal: controller.signal,
        }), controller.signal);
      } catch {
        engineResult = Object.freeze({ state: "UNCERTAIN", code: "TRANSFORMATION_TIMEOUT" });
      }
      if (engineResult.state !== "SUCCEEDED") {
        const incident = { code: engineResult.code, evidence: request.provenance };
        const uncertain = engineResult.state === "UNCERTAIN" || engineResult.state === "CANCELLED";
        const result = uncertain
          ? await this.repository.markUncertain(access, request.executionId, 0, incident, this.clock())
          : await this.repository.fail(access, request.executionId, 0, incident, this.clock());
        return result.ok ? failure(uncertain ? "EXECUTION_UNCERTAIN" : "ENGINE_FAILED", {
          value: result.value,
        }) : result;
      }
      const observedOutputChecksum = `sha256:${createHash("sha256").update(engineResult.output.bytes).digest("hex")}`;
      const observedOutputByteCount = BigInt(engineResult.output.bytes.byteLength);
      const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
      const outputContractValid = engineResult.output.bytes instanceof Uint8Array
        && observedOutputChecksum === engineResult.output.checksum
        && observedOutputByteCount === engineResult.output.byteCount
        && observedOutputByteCount > BigInt(0)
        && observedOutputByteCount <= claimed.value.limits.maxOutputBytes
        && engineResult.output.mimeType === "image/png"
        && pngSignature.every((byte, index) => engineResult.output.bytes[index] === byte)
        && Number.isSafeInteger(engineResult.output.width) && engineResult.output.width > 0
        && engineResult.output.width <= claimed.value.limits.maxWidth
        && Number.isSafeInteger(engineResult.output.height) && engineResult.output.height > 0
        && engineResult.output.height <= claimed.value.limits.maxHeight
        && BigInt(engineResult.output.width) * BigInt(engineResult.output.height) <= claimed.value.limits.maxPixels;
      if (!outputContractValid) {
        const invalid = await this.repository.fail(access, request.executionId, 0, {
          code: "ENGINE_OUTPUT_INVALID",
          evidence: request.provenance,
        }, this.clock());
        return invalid.ok ? failure("ENGINE_FAILED", { value: invalid.value }) : invalid;
      }
      const completedAt = this.clock();
      const evidence: GalleryTransformationExecutionEvidence = Object.freeze({
        engineKey: this.engine.capabilities.engineKey,
        engineVersion: this.engine.capabilities.engineVersion,
        recipeVersion: context.recipe.recipeVersion,
        recipeFingerprint: context.recipe.recipeFingerprint,
        inputChecksum: context.checksum,
        inputByteCount: context.byteCount.toString(),
        outputChecksum: engineResult.output.checksum,
        outputByteCount: engineResult.output.byteCount.toString(),
        outputMimeType: engineResult.output.mimeType,
        outputWidth: engineResult.output.width,
        outputHeight: engineResult.output.height,
        completedAt,
      });
      if (claimed.replayed && claimed.value.state === "ENGINE_SUCCEEDED") {
        const output = claimed.value.output;
        if (!output || output.checksum !== engineResult.output.checksum
          || output.byteCount !== engineResult.output.byteCount || output.width !== engineResult.output.width
          || output.height !== engineResult.output.height || output.mimeType !== engineResult.output.mimeType) {
          return failure("DETERMINISM_MISMATCH", { value: claimed.value });
        }
        return Object.freeze({ ok: true, value: claimed.value, outputBytes: engineResult.output.bytes, replayed: true });
      }
      const succeeded = await this.repository.succeed(access, request.executionId, 0, engineResult.output, evidence);
      return succeeded.ok
        ? Object.freeze({ ok: true, value: succeeded.value, outputBytes: engineResult.output.bytes, replayed: false })
        : succeeded;
    } finally {
      clearTimeout(timer);
      cancellation?.removeEventListener("abort", cancel);
    }
  }
}
