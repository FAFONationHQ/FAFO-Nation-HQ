import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";

import { authorize } from "../domain/authorization.ts";
import type { AssetEvidenceReference } from "../domain/editor-assets.ts";
import type { GalleryAccess } from "./repository.ts";

export type GalleryBinaryValidationState =
  | "PENDING"
  | "VALID"
  | "INVALID"
  | "UNSUPPORTED"
  | "UNKNOWN"
  | "INDETERMINATE"
  | "FAILED";

export type GalleryDetectedBinaryFormat = "PNG" | "JPEG" | "GIF" | "WEBP";

export type GalleryPngStructuralFacts = Readonly<{
  format: "PNG";
  width: number;
  height: number;
  bitDepth: number;
  colorModel: "GRAYSCALE" | "TRUECOLOR" | "INDEXED" | "GRAYSCALE_ALPHA" | "TRUECOLOR_ALPHA";
  formatSupportsAlpha: true;
  containsAlphaChannel: boolean;
  transparencyMetadataPresent: boolean;
  pixelsUseTransparency: "UNKNOWN";
  orientationMetadataPresent: boolean;
  structuralCompleteness: "CONTAINER_COMPLETE";
}>;

export type GalleryBinaryValidationEvidence = Readonly<{
  acquisition: AssetEvidenceReference;
  validatorVersion: string;
  validatedAt: string;
  reason: string;
}>;

export type GalleryBinaryValidationRequest = Readonly<{
  validationId: string;
  operationId: string;
  ingestionAttemptId: string;
  validatorVersion: string;
  limits?: Readonly<{
    maxByteCount?: bigint;
    maxProbeBytes?: number;
    timeoutMs?: number;
  }>;
  provenance: AssetEvidenceReference;
  createdAt: string;
}>;

export type GalleryBinaryValidationAttempt = Readonly<{
  tenantId: string;
  validationId: string;
  operationId: string;
  requestFingerprint: string;
  ingestionAttemptId: string;
  validatorVersion: string;
  state: GalleryBinaryValidationState;
  version: number;
  limits: Readonly<{ maxByteCount: bigint; maxProbeBytes: number; timeoutMs: number }>;
  observedChecksum?: string;
  observedByteCount?: bigint;
  detectedFormat?: GalleryDetectedBinaryFormat;
  structuralFacts?: GalleryPngStructuralFacts;
  resultEvidence?: GalleryBinaryValidationEvidence;
  failureCode?: string;
  provenance: AssetEvidenceReference;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}>;

export type GalleryBinaryValidationFailureCode =
  | "INVALID_REQUEST"
  | "IDEMPOTENCY_CONFLICT"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "AUTHORITATIVE_INPUT_INVALID"
  | "STALE_STATE"
  | "PERSISTENCE_FAILURE";

export type GalleryBinaryValidationResult =
  | Readonly<{ ok: true; value: GalleryBinaryValidationAttempt; replayed: boolean }>
  | Readonly<{ ok: false; code: GalleryBinaryValidationFailureCode }>;

export const GALLERY_BINARY_VALIDATION_ENGINEERING_DEFAULTS = Object.freeze({
  maxByteCount: BigInt(25 * 1024 * 1024),
  maxProbeBytes: 64,
  timeoutMs: 10_000,
});

export type GalleryBinaryAcquisitionKey = Readonly<{
  tenantId: string;
  adapterKey: string;
  storageReference: string;
}>;

export type GalleryBinaryAcquisitionResult =
  | Readonly<{
      state: "FOUND";
      chunks: AsyncIterable<Uint8Array>;
      reportedByteCount?: bigint;
      evidence: AssetEvidenceReference;
    }>
  | Readonly<{
      state: "MISSING" | "INACCESSIBLE" | "UNCERTAIN" | "FAILED";
      evidence: AssetEvidenceReference;
      code: string;
    }>;

export interface GalleryBinaryAcquisitionPort {
  acquire(input: GalleryBinaryAcquisitionKey & Readonly<{
    maxByteCount: bigint;
    maxProbeBytes: number;
    signal: AbortSignal;
  }>): Promise<GalleryBinaryAcquisitionResult>;
}

const acquisitionKey = (input: GalleryBinaryAcquisitionKey): string =>
  JSON.stringify([input.tenantId, input.adapterKey, input.storageReference]);

export class DeterministicGalleryBinaryAcquisitionPort implements GalleryBinaryAcquisitionPort {
  private readonly outcomes = new Map<string, GalleryBinaryAcquisitionResult>();
  readonly calls = new Map<string, number>();

  record(input: GalleryBinaryAcquisitionKey, outcome: GalleryBinaryAcquisitionResult): void {
    this.outcomes.set(acquisitionKey(input), outcome);
  }

  recordBytes(
    input: GalleryBinaryAcquisitionKey,
    chunks: readonly Uint8Array[],
    evidence: AssetEvidenceReference,
    reportedByteCount?: bigint,
  ): void {
    const storedChunks = chunks.map((chunk) => chunk.slice());
    this.record(input, Object.freeze({
      state: "FOUND",
      chunks: {
        async *[Symbol.asyncIterator]() {
          for (const chunk of storedChunks) yield chunk;
        },
      },
      reportedByteCount,
      evidence,
    }));
  }

  async acquire(input: GalleryBinaryAcquisitionKey & Readonly<{
    maxByteCount: bigint;
    maxProbeBytes: number;
    signal: AbortSignal;
  }>): Promise<GalleryBinaryAcquisitionResult> {
    const identity = acquisitionKey(input);
    this.calls.set(identity, (this.calls.get(identity) ?? 0) + 1);
    return this.outcomes.get(identity) ?? Object.freeze({
      state: "UNCERTAIN",
      code: "NO_DETERMINISTIC_ACQUISITION",
      evidence: Object.freeze({
        evidenceReference: "deterministic-acquisition-no-result",
        authorityReference: "deterministic-binary-acquisition",
        recordedAt: "1970-01-01T00:00:00.000Z",
      }),
    });
  }
}

type Client = PrismaClient | Prisma.TransactionClient;
type ValidationRow = Awaited<ReturnType<Client["galleryBinaryValidation"]["findFirstOrThrow"]>>;

type AuthoritativeBinaryInput = Readonly<{
  tenantId: string;
  ingestionAttemptId: string;
  storageOperationId: string;
  adapterKey: string;
  storageReference: string;
  checksum: string;
  byteCount: bigint;
}>;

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

const limitsFor = (request: GalleryBinaryValidationRequest) => Object.freeze({
  maxByteCount: request.limits?.maxByteCount ?? GALLERY_BINARY_VALIDATION_ENGINEERING_DEFAULTS.maxByteCount,
  maxProbeBytes: request.limits?.maxProbeBytes ?? GALLERY_BINARY_VALIDATION_ENGINEERING_DEFAULTS.maxProbeBytes,
  timeoutMs: request.limits?.timeoutMs ?? GALLERY_BINARY_VALIDATION_ENGINEERING_DEFAULTS.timeoutMs,
});

const validRequest = (request: GalleryBinaryValidationRequest): boolean => {
  const limits = limitsFor(request);
  return [request.validationId, request.operationId, request.ingestionAttemptId,
    request.validatorVersion].every(validId)
    && validEvidence(request.provenance)
    && validDate(request.createdAt)
    && limits.maxByteCount > BigInt(0)
    && Number.isSafeInteger(limits.maxProbeBytes) && limits.maxProbeBytes >= 33 && limits.maxProbeBytes <= 65_536
    && Number.isSafeInteger(limits.timeoutMs) && limits.timeoutMs >= 1 && limits.timeoutMs <= 300_000;
};

const fingerprint = (tenantId: string, request: GalleryBinaryValidationRequest): string => {
  const limits = limitsFor(request);
  return createHash("sha256").update(JSON.stringify({
    tenantId,
    ingestionAttemptId: request.ingestionAttemptId,
    validatorVersion: request.validatorVersion,
    maxByteCount: limits.maxByteCount.toString(),
    maxProbeBytes: limits.maxProbeBytes,
    timeoutMs: limits.timeoutMs,
    provenance: request.provenance,
    createdAt: request.createdAt,
  })).digest("hex");
};

const attemptFromRow = (row: ValidationRow): GalleryBinaryValidationAttempt => Object.freeze({
  tenantId: row.tenantId,
  validationId: row.id,
  operationId: row.operationId,
  requestFingerprint: row.requestFingerprint,
  ingestionAttemptId: row.ingestionAttemptId,
  validatorVersion: row.validatorVersion,
  state: row.state as GalleryBinaryValidationState,
  version: row.version,
  limits: Object.freeze({
    maxByteCount: row.maxByteCount,
    maxProbeBytes: row.maxProbeBytes,
    timeoutMs: row.timeoutMs,
  }),
  observedChecksum: row.observedChecksum ?? undefined,
  observedByteCount: row.observedByteCount ?? undefined,
  detectedFormat: (row.detectedFormat as GalleryDetectedBinaryFormat | null) ?? undefined,
  structuralFacts: row.structuralFacts
    ? row.structuralFacts as unknown as GalleryPngStructuralFacts
    : undefined,
  resultEvidence: row.resultEvidence
    ? row.resultEvidence as unknown as GalleryBinaryValidationEvidence
    : undefined,
  failureCode: row.failureCode ?? undefined,
  provenance: row.provenance as unknown as AssetEvidenceReference,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  completedAt: row.completedAt?.toISOString(),
});

const failed = (code: GalleryBinaryValidationFailureCode): GalleryBinaryValidationResult =>
  Object.freeze({ ok: false, code });

const terminalMatches = (
  row: ValidationRow,
  terminal: Readonly<{
    state: Exclude<GalleryBinaryValidationState, "PENDING">;
    observedChecksum?: string;
    observedByteCount?: bigint;
    detectedFormat?: GalleryDetectedBinaryFormat;
    structuralFacts?: GalleryPngStructuralFacts;
    resultEvidence: GalleryBinaryValidationEvidence;
    failureCode?: string;
    completedAt: string;
  }>,
): boolean => row.state === terminal.state
  && (row.observedChecksum ?? undefined) === terminal.observedChecksum
  && (row.observedByteCount ?? undefined) === terminal.observedByteCount
  && (row.detectedFormat ?? undefined) === terminal.detectedFormat
  && JSON.stringify(row.structuralFacts ?? undefined) === JSON.stringify(terminal.structuralFacts)
  && (() => {
    const stored = row.resultEvidence as unknown as GalleryBinaryValidationEvidence | null;
    return stored !== null
      && JSON.stringify({ ...stored, validatedAt: undefined })
        === JSON.stringify({ ...terminal.resultEvidence, validatedAt: undefined });
  })()
  && (row.failureCode ?? undefined) === terminal.failureCode;

const authoritativeInput = async (
  client: Client,
  tenantId: string,
  ingestionAttemptId: string,
): Promise<AuthoritativeBinaryInput | undefined> => {
  const ingestion = await client.galleryIngestionAttempt.findUnique({
    where: { tenantId_id: { tenantId, id: ingestionAttemptId } },
  });
  if (!ingestion?.storageOperationId) return undefined;
  const storage = await client.galleryStorageOperation.findUnique({
    where: { tenantId_id: { tenantId, id: ingestion.storageOperationId } },
  });
  if (!storage || storage.state !== "VERIFIED"
    || storage.storageReference !== ingestion.storageReference
    || storage.observedChecksum !== ingestion.checksum
    || storage.observedMimeType !== ingestion.mimeType
    || storage.observedByteSize !== ingestion.byteSize
    || !storage.verificationEvidence || !storage.verifiedAt) return undefined;
  return Object.freeze({
    tenantId,
    ingestionAttemptId,
    storageOperationId: storage.id,
    adapterKey: storage.adapterKey,
    storageReference: storage.storageReference,
    checksum: storage.observedChecksum,
    byteCount: storage.observedByteSize,
  });
};

export class PrismaGalleryBinaryValidationRepository {
  constructor(private readonly client: PrismaClient) {}

  async get(
    access: GalleryAccess,
    validationId: string,
  ): Promise<GalleryBinaryValidationResult> {
    if (!permitted(access)) return failed("FORBIDDEN");
    if (!validId(validationId)) return failed("INVALID_REQUEST");
    try {
      const row = await this.client.galleryBinaryValidation.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: validationId } },
      });
      return row
        ? Object.freeze({ ok: true, value: attemptFromRow(row), replayed: false })
        : failed("NOT_FOUND");
    } catch {
      return failed("PERSISTENCE_FAILURE");
    }
  }

  async getAuthoritativeInput(
    access: GalleryAccess,
    ingestionAttemptId: string,
  ): Promise<Readonly<{ ok: true; value: AuthoritativeBinaryInput }>
    | Readonly<{ ok: false; code: GalleryBinaryValidationFailureCode }>> {
    if (!permitted(access)) return Object.freeze({ ok: false, code: "FORBIDDEN" });
    if (!validId(ingestionAttemptId)) return Object.freeze({ ok: false, code: "INVALID_REQUEST" });
    try {
      const input = await authoritativeInput(this.client, access.tenantId, ingestionAttemptId);
      return input
        ? Object.freeze({ ok: true, value: input })
        : Object.freeze({ ok: false, code: "NOT_FOUND" });
    } catch {
      return Object.freeze({ ok: false, code: "PERSISTENCE_FAILURE" });
    }
  }

  async register(
    access: GalleryAccess,
    request: GalleryBinaryValidationRequest,
  ): Promise<GalleryBinaryValidationResult> {
    if (!permitted(access)) return failed("FORBIDDEN");
    if (!validRequest(request)) return failed("INVALID_REQUEST");
    const requestFingerprint = fingerprint(access.tenantId, request);
    const limits = limitsFor(request);
    try {
      const row = await this.client.$transaction(async (tx) => {
        if (!await authoritativeInput(tx, access.tenantId, request.ingestionAttemptId)) {
          throw new Error("AUTHORITATIVE_INPUT_INVALID");
        }
        return await tx.galleryBinaryValidation.create({
          data: {
            tenantId: access.tenantId,
            id: request.validationId,
            operationId: request.operationId,
            requestFingerprint,
            ingestionAttemptId: request.ingestionAttemptId,
            validatorVersion: request.validatorVersion,
            state: "PENDING",
            version: 0,
            maxByteCount: limits.maxByteCount,
            maxProbeBytes: limits.maxProbeBytes,
            timeoutMs: limits.timeoutMs,
            provenance: json(request.provenance),
            createdAt: new Date(request.createdAt),
            updatedAt: new Date(request.createdAt),
          },
        });
      });
      return Object.freeze({ ok: true, value: attemptFromRow(row), replayed: false });
    } catch (error) {
      if (error instanceof Error && error.message === "AUTHORITATIVE_INPUT_INVALID") {
        return failed("NOT_FOUND");
      }
      if (prismaCode(error) === "P2002") {
        const byOperation = await this.client.galleryBinaryValidation.findUnique({
          where: { tenantId_operationId: { tenantId: access.tenantId, operationId: request.operationId } },
        });
        if (byOperation && byOperation.requestFingerprint !== requestFingerprint) {
          return failed("IDEMPOTENCY_CONFLICT");
        }
        const existing = byOperation ?? await this.client.galleryBinaryValidation.findUnique({
          where: { tenantId_requestFingerprint: { tenantId: access.tenantId, requestFingerprint } },
        });
        if (existing?.requestFingerprint === requestFingerprint) {
          return Object.freeze({ ok: true, value: attemptFromRow(existing), replayed: true });
        }
        return failed("IDEMPOTENCY_CONFLICT");
      }
      return failed(prismaCode(error) === "P2003" ? "NOT_FOUND" : "PERSISTENCE_FAILURE");
    }
  }

  async finalize(
    access: GalleryAccess,
    validationId: string,
    terminal: Readonly<{
      state: Exclude<GalleryBinaryValidationState, "PENDING">;
      observedChecksum?: string;
      observedByteCount?: bigint;
      detectedFormat?: GalleryDetectedBinaryFormat;
      structuralFacts?: GalleryPngStructuralFacts;
      resultEvidence: GalleryBinaryValidationEvidence;
      failureCode?: string;
      completedAt: string;
    }>,
  ): Promise<GalleryBinaryValidationResult> {
    if (!permitted(access)) return failed("FORBIDDEN");
    if (!validId(validationId) || !validDate(terminal.completedAt)
      || !validEvidence(terminal.resultEvidence.acquisition)
      || !validId(terminal.resultEvidence.validatorVersion)
      || !validDate(terminal.resultEvidence.validatedAt)
      || !validId(terminal.resultEvidence.reason)
      || (terminal.observedChecksum !== undefined && !CHECKSUM.test(terminal.observedChecksum))
      || (terminal.observedByteCount !== undefined && terminal.observedByteCount < BigInt(0))
      || (terminal.failureCode !== undefined && !validId(terminal.failureCode))) {
      return failed("INVALID_REQUEST");
    }
    try {
      const changed = await this.client.galleryBinaryValidation.updateMany({
        where: { tenantId: access.tenantId, id: validationId, state: "PENDING", version: 0 },
        data: {
          state: terminal.state,
          version: 1,
          observedChecksum: terminal.observedChecksum,
          observedByteCount: terminal.observedByteCount,
          detectedFormat: terminal.detectedFormat,
          structuralFacts: terminal.structuralFacts ? json(terminal.structuralFacts) : undefined,
          resultEvidence: json(terminal.resultEvidence),
          failureCode: terminal.failureCode,
          completedAt: new Date(terminal.completedAt),
          updatedAt: new Date(terminal.completedAt),
        },
      });
      const current = await this.client.galleryBinaryValidation.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: validationId } },
      });
      if (!current) return failed("NOT_FOUND");
      if (changed.count === 1) {
        return Object.freeze({ ok: true, value: attemptFromRow(current), replayed: false });
      }
      if (current.state !== "PENDING" && terminalMatches(current, terminal)) {
        return Object.freeze({ ok: true, value: attemptFromRow(current), replayed: true });
      }
      return failed("STALE_STATE");
    } catch {
      return failed("PERSISTENCE_FAILURE");
    }
  }
}

const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    }
    table[n] = value >>> 0;
  }
  return table;
})();

const crcUpdate = (crc: number, bytes: Uint8Array): number => {
  let value = crc;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 0xff]! ^ (value >>> 8);
  return value >>> 0;
};

const ascii = (bytes: Uint8Array): string => String.fromCharCode(...bytes);
const concat = (left: Uint8Array, right: Uint8Array): Uint8Array => {
  const value = new Uint8Array(left.length + right.length);
  value.set(left);
  value.set(right, left.length);
  return value;
};

class StreamingPngValidator {
  private state: "SIGNATURE" | "HEADER" | "DATA" | "CRC" | "DONE" = "SIGNATURE";
  private carry = new Uint8Array();
  private chunkLength = 0;
  private dataRemaining = 0;
  private chunkType = "";
  private crc = 0xffffffff;
  private ihdr = new Uint8Array(13);
  private ihdrOffset = 0;
  private sawIhdr = false;
  private sawIdat = false;
  private sawPlte = false;
  private sawTrns = false;
  private sawExif = false;
  private issue?: "MALFORMED";
  private facts?: Omit<GalleryPngStructuralFacts, "transparencyMetadataPresent" | "orientationMetadataPresent" | "structuralCompleteness">;

  feed(input: Uint8Array): void {
    if (this.issue) return;
    const data = this.carry.length ? concat(this.carry, input) : input;
    this.carry = new Uint8Array();
    let offset = 0;
    while (offset < data.length && !this.issue) {
      if (this.state === "DONE") {
        this.issue = "MALFORMED";
        break;
      }
      const required = this.state === "SIGNATURE" ? 8 : this.state === "HEADER" ? 8
        : this.state === "CRC" ? 4 : 0;
      if (required && data.length - offset < required) {
        this.carry = data.slice(offset);
        return;
      }
      if (this.state === "SIGNATURE") {
        const signature = data.subarray(offset, offset + 8);
        if (!signature.every((byte, index) => byte === PNG_SIGNATURE[index])) {
          this.issue = "MALFORMED";
          return;
        }
        offset += 8;
        this.state = "HEADER";
      } else if (this.state === "HEADER") {
        const view = new DataView(data.buffer, data.byteOffset + offset, 8);
        this.chunkLength = view.getUint32(0);
        this.dataRemaining = this.chunkLength;
        const typeBytes = data.subarray(offset + 4, offset + 8);
        this.chunkType = ascii(typeBytes);
        if (!/^[A-Za-z]{4}$/.test(this.chunkType) || this.chunkLength > 0x7fffffff) {
          this.issue = "MALFORMED";
          return;
        }
        if (!this.sawIhdr && (this.chunkType !== "IHDR" || this.chunkLength !== 13)) {
          this.issue = "MALFORMED";
          return;
        }
        this.crc = crcUpdate(0xffffffff, typeBytes);
        this.ihdrOffset = 0;
        offset += 8;
        this.state = this.dataRemaining === 0 ? "CRC" : "DATA";
      } else if (this.state === "DATA") {
        const count = Math.min(this.dataRemaining, data.length - offset);
        const part = data.subarray(offset, offset + count);
        this.crc = crcUpdate(this.crc, part);
        if (this.chunkType === "IHDR") {
          this.ihdr.set(part, this.ihdrOffset);
          this.ihdrOffset += count;
        }
        this.dataRemaining -= count;
        offset += count;
        if (this.dataRemaining === 0) this.state = "CRC";
      } else if (this.state === "CRC") {
        const actual = new DataView(data.buffer, data.byteOffset + offset, 4).getUint32(0);
        const expected = (this.crc ^ 0xffffffff) >>> 0;
        if (actual !== expected) {
          this.issue = "MALFORMED";
          return;
        }
        offset += 4;
        this.finishChunk();
      }
    }
  }

  private finishChunk(): void {
    if (this.chunkType === "IHDR") {
      if (this.sawIhdr) {
        this.issue = "MALFORMED";
        return;
      }
      this.sawIhdr = true;
      const view = new DataView(this.ihdr.buffer);
      const width = view.getUint32(0);
      const height = view.getUint32(4);
      const bitDepth = this.ihdr[8]!;
      const colorType = this.ihdr[9]!;
      const validDepths: Record<number, readonly number[]> = {
        0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16],
      };
      const models = ["GRAYSCALE", "", "TRUECOLOR", "INDEXED", "GRAYSCALE_ALPHA", "", "TRUECOLOR_ALPHA"] as const;
      if (width === 0 || height === 0 || !validDepths[colorType]?.includes(bitDepth)
        || this.ihdr[10] !== 0 || this.ihdr[11] !== 0 || ![0, 1].includes(this.ihdr[12]!)) {
        this.issue = "MALFORMED";
        return;
      }
      this.facts = {
        format: "PNG",
        width,
        height,
        bitDepth,
        colorModel: models[colorType] as GalleryPngStructuralFacts["colorModel"],
        formatSupportsAlpha: true,
        containsAlphaChannel: colorType === 4 || colorType === 6,
        pixelsUseTransparency: "UNKNOWN",
      };
    } else if (this.chunkType === "PLTE") {
      if (this.sawIdat || this.chunkLength === 0 || this.chunkLength % 3 !== 0) this.issue = "MALFORMED";
      this.sawPlte = true;
    } else if (this.chunkType === "IDAT") {
      if (!this.sawIhdr || (this.facts?.colorModel === "INDEXED" && !this.sawPlte)) this.issue = "MALFORMED";
      this.sawIdat = true;
    } else if (this.chunkType === "IEND") {
      if (this.chunkLength !== 0 || !this.sawIdat) this.issue = "MALFORMED";
      this.state = "DONE";
      return;
    } else if (this.chunkType === "tRNS") {
      if (this.sawIdat) this.issue = "MALFORMED";
      this.sawTrns = true;
    } else if (this.chunkType === "eXIf") {
      this.sawExif = true;
    } else if (this.chunkType.charCodeAt(0) >= 65 && this.chunkType.charCodeAt(0) <= 90) {
      this.issue = "MALFORMED";
    }
    if (!this.issue) this.state = "HEADER";
  }

  finish(): Readonly<{ ok: true; facts: GalleryPngStructuralFacts }>
    | Readonly<{ ok: false; reason: "MALFORMED" | "TRUNCATED" }> {
    if (this.issue) return Object.freeze({ ok: false, reason: this.issue });
    if (this.state !== "DONE" || this.carry.length > 0 || !this.facts) {
      return Object.freeze({ ok: false, reason: "TRUNCATED" });
    }
    return Object.freeze({
      ok: true,
      facts: Object.freeze({
        ...this.facts,
        transparencyMetadataPresent: this.sawTrns,
        orientationMetadataPresent: this.sawExif,
        structuralCompleteness: "CONTAINER_COMPLETE",
      }),
    });
  }
}

const detectFormat = (probe: Uint8Array): GalleryDetectedBinaryFormat | undefined => {
  if (probe.length >= 8 && PNG_SIGNATURE.every((byte, index) => probe[index] === byte)) return "PNG";
  if (probe.length >= 3 && probe[0] === 0xff && probe[1] === 0xd8 && probe[2] === 0xff) return "JPEG";
  if (probe.length >= 6 && ["GIF87a", "GIF89a"].includes(ascii(probe.subarray(0, 6)))) return "GIF";
  if (probe.length >= 12 && ascii(probe.subarray(0, 4)) === "RIFF"
    && ascii(probe.subarray(8, 12)) === "WEBP") return "WEBP";
  return undefined;
};

const withSignal = async <T>(
  operation: Promise<T>,
  signal: AbortSignal,
): Promise<T> => {
  if (signal.aborted) throw new Error("VALIDATION_TIMEOUT");
  return await new Promise<T>((resolve, reject) => {
    const aborted = () => reject(new Error("VALIDATION_TIMEOUT"));
    signal.addEventListener("abort", aborted, { once: true });
    operation.then(
      (value) => {
        signal.removeEventListener("abort", aborted);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", aborted);
        reject(error instanceof Error ? error : new Error("OPERATION_FAILURE"));
      },
    );
  });
};

export class GalleryBinaryValidationService {
  constructor(
    private readonly repository: PrismaGalleryBinaryValidationRepository,
    private readonly clock: () => string = () => new Date().toISOString(),
  ) {}

  async validate(
    access: GalleryAccess,
    request: GalleryBinaryValidationRequest,
    acquisition: GalleryBinaryAcquisitionPort,
    cancellation?: AbortSignal,
  ): Promise<GalleryBinaryValidationResult> {
    const registered = await this.repository.register(access, request);
    if (!registered.ok || registered.value.state !== "PENDING") return registered;
    const input = await this.repository.getAuthoritativeInput(access, request.ingestionAttemptId);
    if (!input.ok) return failed(input.code);
    const limits = registered.value.limits;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (cancellation?.aborted) controller.abort();
    else cancellation?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(cancel, limits.timeoutMs);
    let acquired: GalleryBinaryAcquisitionResult;
    try {
      acquired = await withSignal(acquisition.acquire({
        tenantId: access.tenantId,
        adapterKey: input.value.adapterKey,
        storageReference: input.value.storageReference,
        maxByteCount: limits.maxByteCount,
        maxProbeBytes: limits.maxProbeBytes,
        signal: controller.signal,
      }), controller.signal);
    } catch {
      acquired = Object.freeze({ state: "FAILED", code: "RETRIEVAL_FAILURE", evidence: request.provenance });
    }
    if (acquired.state !== "FOUND") {
      clearTimeout(timer);
      cancellation?.removeEventListener("abort", cancel);
      return await this.repository.finalize(access, registered.value.validationId, {
        state: "FAILED",
        resultEvidence: {
          acquisition: acquired.evidence,
          validatorVersion: request.validatorVersion,
          validatedAt: this.clock(),
          reason: acquired.state,
        },
        failureCode: acquired.code,
        completedAt: this.clock(),
      });
    }

    const digest = createHash("sha256");
    const parser = new StreamingPngValidator();
    let observed = BigInt(0);
    let probe: Uint8Array<ArrayBufferLike> = new Uint8Array();
    let failureCode: string | undefined;
    const iterator = acquired.chunks[Symbol.asyncIterator]();
    try {
      while (true) {
        const next = await withSignal(iterator.next(), controller.signal);
        if (next.done) break;
        if (!(next.value instanceof Uint8Array)) throw new Error("INVALID_CHUNK");
        observed += BigInt(next.value.byteLength);
        if (observed > limits.maxByteCount) {
          failureCode = "RESOURCE_LIMIT_EXCEEDED";
          controller.abort();
          break;
        }
        digest.update(next.value);
        if (probe.length < limits.maxProbeBytes) {
          probe = concat(probe, next.value.subarray(0, limits.maxProbeBytes - probe.length));
        }
        parser.feed(next.value);
      }
    } catch (error) {
      failureCode = error instanceof Error && error.message === "VALIDATION_TIMEOUT"
        ? "VALIDATION_TIMEOUT" : "RETRIEVAL_FAILURE";
    } finally {
      clearTimeout(timer);
      cancellation?.removeEventListener("abort", cancel);
      if (failureCode) void iterator.return?.().catch(() => undefined);
    }

    const completedAt = this.clock();
    const baseEvidence = (reason: string): GalleryBinaryValidationEvidence => Object.freeze({
      acquisition: acquired.evidence,
      validatorVersion: request.validatorVersion,
      validatedAt: completedAt,
      reason,
    });
    if (failureCode === "RESOURCE_LIMIT_EXCEEDED") {
      return await this.repository.finalize(access, registered.value.validationId, {
        state: "INDETERMINATE",
        observedByteCount: observed,
        resultEvidence: baseEvidence(failureCode),
        failureCode,
        completedAt,
      });
    }
    if (failureCode) {
      return await this.repository.finalize(access, registered.value.validationId, {
        state: "FAILED",
        observedByteCount: observed,
        resultEvidence: baseEvidence(failureCode),
        failureCode,
        completedAt,
      });
    }
    const observedChecksum = `sha256:${digest.digest("hex")}`;
    const common = { observedChecksum, observedByteCount: observed, completedAt };
    if (observed === BigInt(0)) {
      return await this.repository.finalize(access, registered.value.validationId, {
        ...common, state: "INVALID", resultEvidence: baseEvidence("ZERO_BYTE"), failureCode: "ZERO_BYTE",
      });
    }
    if ((acquired.reportedByteCount !== undefined && acquired.reportedByteCount !== observed)
      || input.value.byteCount !== observed) {
      return await this.repository.finalize(access, registered.value.validationId, {
        ...common, state: "INVALID", resultEvidence: baseEvidence("BYTE_COUNT_MISMATCH"),
        failureCode: "BYTE_COUNT_MISMATCH",
      });
    }
    if (input.value.checksum !== observedChecksum) {
      return await this.repository.finalize(access, registered.value.validationId, {
        ...common, state: "INVALID", resultEvidence: baseEvidence("CHECKSUM_MISMATCH"),
        failureCode: "CHECKSUM_MISMATCH",
      });
    }
    const detectedFormat = detectFormat(probe);
    if (!detectedFormat) {
      return await this.repository.finalize(access, registered.value.validationId, {
        ...common, state: "UNKNOWN", resultEvidence: baseEvidence("UNKNOWN_FORMAT"),
        failureCode: "UNKNOWN_FORMAT",
      });
    }
    if (detectedFormat !== "PNG") {
      return await this.repository.finalize(access, registered.value.validationId, {
        ...common, detectedFormat, state: "UNSUPPORTED",
        resultEvidence: baseEvidence("UNSUPPORTED_FORMAT"), failureCode: "UNSUPPORTED_FORMAT",
      });
    }
    const structure = parser.finish();
    if (!structure.ok) {
      return await this.repository.finalize(access, registered.value.validationId, {
        ...common, detectedFormat, state: "INVALID",
        resultEvidence: baseEvidence(structure.reason), failureCode: structure.reason,
      });
    }
    return await this.repository.finalize(access, registered.value.validationId, {
      ...common,
      detectedFormat,
      structuralFacts: structure.facts,
      state: "VALID",
      resultEvidence: baseEvidence("PNG_CONTAINER_VALID"),
      completedAt,
    });
  }
}
