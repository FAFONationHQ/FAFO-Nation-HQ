import { createHash } from "node:crypto";

import type { AssetEvidenceReference } from "../domain/editor-assets.ts";
import type {
  GalleryBinaryAcquisitionPort,
  GalleryBinaryAcquisitionResult,
} from "./binary-validation.ts";
import type { GalleryAccess } from "./repository.ts";
import {
  type GalleryStorageOperation,
  type GalleryStorageReceipt,
  PrismaGalleryStorageRepository,
} from "./storage.ts";
import { PrismaGalleryTransformationExecutionRepository } from "./transformation-execution.ts";

export type GalleryDurableObjectMetadata = Readonly<{
  checksum: string;
  mimeType: string;
  byteCount: bigint;
}>;

export type GalleryDurableObjectObservation =
  | Readonly<{ state: "FOUND"; metadata: GalleryDurableObjectMetadata; receipt: string }>
  | Readonly<{ state: "MISSING" }>
  | Readonly<{ state: "UNCERTAIN"; code: string }>
  | Readonly<{ state: "FAILED"; code: string }>;

export type GalleryDurableObjectRead =
  | Readonly<{ state: "FOUND"; bytes: Uint8Array; metadata: GalleryDurableObjectMetadata; receipt: string }>
  | Exclude<GalleryDurableObjectObservation, { state: "FOUND" }>;

export type GalleryDurableObjectMutation =
  | Readonly<{ state: "STORED"; receipt: string }>
  | Readonly<{ state: "DELETED"; receipt: string }>
  | Readonly<{ state: "UNCERTAIN" | "FAILED"; code: string }>;

export interface GalleryDurableStorageAdapter {
  readonly adapterKey: string;
  put(input: Readonly<{
    tenantId: string;
    storageReference: string;
    bytes: Uint8Array;
    metadata: GalleryDurableObjectMetadata;
    signal?: AbortSignal;
  }>): Promise<GalleryDurableObjectMutation>;
  head(input: Readonly<{
    tenantId: string;
    storageReference: string;
    signal?: AbortSignal;
  }>): Promise<GalleryDurableObjectObservation>;
  get(input: Readonly<{
    tenantId: string;
    storageReference: string;
    maxByteCount: bigint;
    signal?: AbortSignal;
  }>): Promise<GalleryDurableObjectRead>;
  delete(input: Readonly<{
    tenantId: string;
    storageReference: string;
    signal?: AbortSignal;
  }>): Promise<GalleryDurableObjectMutation>;
}

const sha256 = (value: string | Uint8Array): string =>
  createHash("sha256").update(value).digest("hex");

export const galleryDurableStorageReference = (
  tenantId: string,
  executionId: string,
  checksum: string,
): string => `gallery-object-v1:${sha256(JSON.stringify([tenantId, executionId, checksum]))}`;

export const galleryDurableStorageReceipt = (
  tenantId: string,
  storageReference: string,
  metadata: GalleryDurableObjectMetadata,
): string => `gallery-receipt-v1:${sha256(JSON.stringify([
  tenantId, storageReference, metadata.checksum, metadata.mimeType, metadata.byteCount.toString(),
]))}`;

const objectKey = (tenantId: string, storageReference: string): string =>
  JSON.stringify([tenantId, storageReference]);

export class DeterministicGalleryDurableStorageAdapter implements GalleryDurableStorageAdapter {
  readonly adapterKey: string;
  private readonly objects = new Map<string, { bytes: Uint8Array; metadata: GalleryDurableObjectMetadata }>();
  private readonly next = new Map<"put" | "head" | "get" | "delete", { state: "UNCERTAIN" | "FAILED"; code: string }>();

  constructor(adapterKey = "deterministic-durable-storage-v1") { this.adapterKey = adapterKey; }

  failNext(operation: "put" | "head" | "get" | "delete", state: "UNCERTAIN" | "FAILED", code: string): void {
    this.next.set(operation, { state, code });
  }

  corrupt(tenantId: string, storageReference: string, bytes: Uint8Array, metadata: GalleryDurableObjectMetadata): void {
    this.objects.set(objectKey(tenantId, storageReference), { bytes: bytes.slice(), metadata });
  }

  private take(operation: "put" | "head" | "get" | "delete") {
    const outcome = this.next.get(operation);
    this.next.delete(operation);
    return outcome;
  }

  async put(input: Parameters<GalleryDurableStorageAdapter["put"]>[0]): Promise<GalleryDurableObjectMutation> {
    const forced = this.take("put");
    if (forced) return Object.freeze(forced);
    const key = objectKey(input.tenantId, input.storageReference);
    const existing = this.objects.get(key);
    if (existing) {
      const same = existing.metadata.checksum === input.metadata.checksum
        && existing.metadata.mimeType === input.metadata.mimeType
        && existing.metadata.byteCount === input.metadata.byteCount
        && sha256(existing.bytes) === sha256(input.bytes);
      return same
        ? Object.freeze({ state: "STORED", receipt: galleryDurableStorageReceipt(input.tenantId, input.storageReference, input.metadata) })
        : Object.freeze({ state: "FAILED", code: "OBJECT_CONFLICT" });
    }
    this.objects.set(key, { bytes: input.bytes.slice(), metadata: Object.freeze({ ...input.metadata }) });
    return Object.freeze({ state: "STORED", receipt: galleryDurableStorageReceipt(input.tenantId, input.storageReference, input.metadata) });
  }

  async head(input: Parameters<GalleryDurableStorageAdapter["head"]>[0]): Promise<GalleryDurableObjectObservation> {
    const forced = this.take("head");
    if (forced) return Object.freeze(forced);
    const value = this.objects.get(objectKey(input.tenantId, input.storageReference));
    return value ? Object.freeze({
      state: "FOUND",
      metadata: value.metadata,
      receipt: galleryDurableStorageReceipt(input.tenantId, input.storageReference, value.metadata),
    }) : Object.freeze({ state: "MISSING" });
  }

  async get(input: Parameters<GalleryDurableStorageAdapter["get"]>[0]): Promise<GalleryDurableObjectRead> {
    const forced = this.take("get");
    if (forced) return Object.freeze(forced);
    const value = this.objects.get(objectKey(input.tenantId, input.storageReference));
    if (!value) return Object.freeze({ state: "MISSING" });
    if (value.metadata.byteCount > input.maxByteCount) {
      return Object.freeze({ state: "FAILED", code: "READ_LIMIT_EXCEEDED" });
    }
    return Object.freeze({
      state: "FOUND",
      bytes: value.bytes.slice(),
      metadata: value.metadata,
      receipt: galleryDurableStorageReceipt(input.tenantId, input.storageReference, value.metadata),
    });
  }

  async delete(input: Parameters<GalleryDurableStorageAdapter["delete"]>[0]): Promise<GalleryDurableObjectMutation> {
    const forced = this.take("delete");
    if (forced) return Object.freeze(forced);
    this.objects.delete(objectKey(input.tenantId, input.storageReference));
    return Object.freeze({ state: "DELETED", receipt: `gallery-delete-v1:${sha256(objectKey(input.tenantId, input.storageReference))}` });
  }
}

export type GalleryTransformationOutputStorageRequest = Readonly<{
  storageOperationId: string;
  operationId: string;
  executionId: string;
  adapterKey: string;
  retryOfStorageOperationId?: string;
  provenance: AssetEvidenceReference;
  createdAt: string;
}>;

export type GalleryTransformationOutputStorageFailureCode =
  | "INVALID_REQUEST" | "FORBIDDEN" | "NOT_FOUND" | "EXECUTION_NOT_SUCCEEDED"
  | "OUTPUT_INTEGRITY_MISMATCH" | "ADAPTER_MISMATCH" | "STORAGE_FAILED"
  | "STORAGE_UNCERTAIN" | "READ_BACK_MISMATCH" | "PERSISTENCE_FAILURE";

export type GalleryTransformationOutputStorageResult =
  | Readonly<{ ok: true; value: GalleryStorageOperation; outputBytes: Uint8Array; replayed: boolean }>
  | Readonly<{ ok: false; code: GalleryTransformationOutputStorageFailureCode; value?: GalleryStorageOperation }>;

const resultFailure = (
  code: GalleryTransformationOutputStorageFailureCode,
  value?: GalleryStorageOperation,
): GalleryTransformationOutputStorageResult => Object.freeze({ ok: false, code, ...(value ? { value } : {}) });

const metadataMatches = (left: GalleryDurableObjectMetadata, right: GalleryDurableObjectMetadata): boolean =>
  left.checksum === right.checksum && left.mimeType === right.mimeType && left.byteCount === right.byteCount;

const boundedProviderCall = async <T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T | undefined> => {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(controller.signal),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => { controller.abort(); resolve(undefined); }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

export class GalleryDurableStorageBinaryAcquisitionPort implements GalleryBinaryAcquisitionPort {
  constructor(
    private readonly adapter: GalleryDurableStorageAdapter,
    private readonly expected: Readonly<{
      tenantId: string;
      storageReference: string;
      checksum: string;
      mimeType: string;
      byteCount: bigint;
    }>,
    private readonly clock: () => string = () => new Date().toISOString(),
    private readonly timeoutMs = 15_000,
  ) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
      throw new Error("INVALID_PROVIDER_TIMEOUT");
    }
  }

  async acquire(input: Parameters<GalleryBinaryAcquisitionPort["acquire"]>[0]): Promise<GalleryBinaryAcquisitionResult> {
    const recordedAt = this.clock();
    const evidence = (receipt = "none"): AssetEvidenceReference => Object.freeze({
      evidenceReference: `gallery-read-v1:${sha256(JSON.stringify([
        input.tenantId, input.adapterKey, input.storageReference, receipt,
      ]))}`,
      authorityReference: this.adapter.adapterKey,
      recordedAt,
    });
    if (input.adapterKey !== this.adapter.adapterKey
      || input.tenantId !== this.expected.tenantId
      || input.storageReference !== this.expected.storageReference
      || input.maxByteCount < this.expected.byteCount
      || input.maxByteCount <= BigInt(0)
      || !Number.isSafeInteger(input.maxProbeBytes) || input.maxProbeBytes < 1 || input.signal.aborted) {
      return Object.freeze({ state: "INACCESSIBLE", code: "ACQUISITION_REQUEST_INVALID", evidence: evidence() });
    }
    const read = await boundedProviderCall(
      (signal) => {
        const controller = new AbortController();
        const abort = () => controller.abort();
        input.signal.addEventListener("abort", abort, { once: true });
        signal.addEventListener("abort", abort, { once: true });
        return this.adapter.get({
          tenantId: input.tenantId,
          storageReference: input.storageReference,
          maxByteCount: input.maxByteCount,
          signal: controller.signal,
        }).finally(() => {
          input.signal.removeEventListener("abort", abort);
          signal.removeEventListener("abort", abort);
        });
      },
      this.timeoutMs,
    );
    if (!read) return Object.freeze({ state: "UNCERTAIN", code: "ACQUISITION_TIMEOUT", evidence: evidence() });
    if (read.state !== "FOUND") {
      return Object.freeze({
        state: read.state === "MISSING" ? "MISSING" : read.state,
        code: read.state === "MISSING" ? "OBJECT_MISSING" : read.code,
        evidence: evidence(),
      });
    }
    if (read.metadata.checksum !== this.expected.checksum
      || read.metadata.mimeType !== this.expected.mimeType
      || read.metadata.byteCount !== this.expected.byteCount
      || read.metadata.byteCount !== BigInt(read.bytes.byteLength)
      || read.metadata.byteCount > input.maxByteCount
      || read.metadata.checksum !== `sha256:${sha256(read.bytes)}`) {
      return Object.freeze({ state: "FAILED", code: "READ_INTEGRITY_MISMATCH", evidence: evidence(read.receipt) });
    }
    const bytes = read.bytes.slice();
    return Object.freeze({
      state: "FOUND",
      reportedByteCount: read.metadata.byteCount,
      evidence: evidence(read.receipt),
      chunks: Object.freeze({
        async *[Symbol.asyncIterator]() { yield bytes; },
      }),
    });
  }
}

export class GalleryTransformationOutputStorageService {
  constructor(
    private readonly executions: PrismaGalleryTransformationExecutionRepository,
    private readonly storage: PrismaGalleryStorageRepository,
    private readonly clock: () => string = () => new Date().toISOString(),
    private readonly providerTimeoutMs = 15_000,
  ) {
    if (!Number.isSafeInteger(providerTimeoutMs) || providerTimeoutMs < 1 || providerTimeoutMs > 30_000) {
      throw new Error("INVALID_PROVIDER_TIMEOUT");
    }
  }

  private async head(adapter: GalleryDurableStorageAdapter, tenantId: string, storageReference: string) {
    return await boundedProviderCall(
      (signal) => adapter.head({ tenantId, storageReference, signal }), this.providerTimeoutMs,
    ) ?? Object.freeze({ state: "UNCERTAIN" as const, code: "PROVIDER_TIMEOUT" });
  }

  private async get(
    adapter: GalleryDurableStorageAdapter,
    tenantId: string,
    storageReference: string,
    maxByteCount: bigint,
  ) {
    return await boundedProviderCall(
      (signal) => adapter.get({ tenantId, storageReference, maxByteCount, signal }), this.providerTimeoutMs,
    ) ?? Object.freeze({ state: "UNCERTAIN" as const, code: "PROVIDER_TIMEOUT" });
  }

  private async put(
    adapter: GalleryDurableStorageAdapter,
    tenantId: string,
    storageReference: string,
    bytes: Uint8Array,
    metadata: GalleryDurableObjectMetadata,
  ) {
    return await boundedProviderCall(
      (signal) => adapter.put({ tenantId, storageReference, bytes, metadata, signal }), this.providerTimeoutMs,
    ) ?? Object.freeze({ state: "UNCERTAIN" as const, code: "PROVIDER_TIMEOUT" });
  }

  private async remove(adapter: GalleryDurableStorageAdapter, tenantId: string, storageReference: string) {
    return await boundedProviderCall(
      (signal) => adapter.delete({ tenantId, storageReference, signal }), this.providerTimeoutMs,
    ) ?? Object.freeze({ state: "UNCERTAIN" as const, code: "PROVIDER_TIMEOUT" });
  }

  private async uncertain(
    access: GalleryAccess,
    operation: GalleryStorageOperation,
    code: string,
    evidence: AssetEvidenceReference,
  ): Promise<GalleryTransformationOutputStorageResult> {
    if (operation.state === "UNCERTAIN") return resultFailure("STORAGE_UNCERTAIN", operation);
    const changed = await this.storage.markUncertain(access, operation.storageOperationId, operation.version, {
      code, evidence,
    }, this.clock());
    return changed.ok ? resultFailure("STORAGE_UNCERTAIN", changed.value) : resultFailure("PERSISTENCE_FAILURE");
  }

  private async orphan(
    access: GalleryAccess,
    operation: GalleryStorageOperation,
    receipt: string,
    storageReference: string,
    evidence: AssetEvidenceReference,
  ): Promise<GalleryTransformationOutputStorageResult> {
    let uncertain = operation;
    if (uncertain.state === "PENDING") {
      const marked = await this.storage.markUncertain(access, uncertain.storageOperationId, uncertain.version, {
        code: "READ_BACK_MISMATCH", evidence,
      }, this.clock());
      if (!marked.ok) return resultFailure("PERSISTENCE_FAILURE");
      uncertain = marked.value;
    }
    if (uncertain.state !== "UNCERTAIN") return resultFailure("READ_BACK_MISMATCH", uncertain);
    const marked = await this.storage.markOrphaned(access, uncertain.storageOperationId, uncertain.version, {
      storageReference, storageReceipt: receipt,
    }, evidence, this.clock());
    return marked.ok ? resultFailure("READ_BACK_MISMATCH", marked.value) : resultFailure("PERSISTENCE_FAILURE");
  }

  private async verifyReadBack(
    access: GalleryAccess,
    operation: GalleryStorageOperation,
    adapter: GalleryDurableStorageAdapter,
    storageReference: string,
    expected: GalleryDurableObjectMetadata,
    evidence: AssetEvidenceReference,
    observation?: Extract<GalleryDurableObjectObservation, { state: "FOUND" }>,
  ): Promise<GalleryTransformationOutputStorageResult> {
    const head = observation ?? await this.head(adapter, access.tenantId, storageReference);
    if (head.state === "UNCERTAIN") return await this.uncertain(access, operation, head.code, evidence);
    if (head.state === "FAILED" || head.state === "MISSING") {
      return await this.uncertain(access, operation, head.state === "MISSING" ? "OBJECT_MISSING" : head.code, evidence);
    }
    if (!metadataMatches(head.metadata, expected)) {
      return await this.orphan(access, operation, head.receipt, storageReference, evidence);
    }
    const read = await this.get(adapter, access.tenantId, storageReference, expected.byteCount);
    if (read.state === "UNCERTAIN") return await this.uncertain(access, operation, read.code, evidence);
    if (read.state !== "FOUND") {
      return await this.orphan(access, operation, head.receipt, storageReference, evidence);
    }
    const readMetadata: GalleryDurableObjectMetadata = Object.freeze({
      checksum: `sha256:${sha256(read.bytes)}`,
      mimeType: read.metadata.mimeType,
      byteCount: BigInt(read.bytes.byteLength),
    });
    if (!metadataMatches(read.metadata, expected) || !metadataMatches(readMetadata, expected)
      || read.receipt !== head.receipt) {
      return await this.orphan(access, operation, head.receipt, storageReference, evidence);
    }
    if (operation.state === "VERIFIED") {
      if (operation.storageReference !== storageReference || operation.storageReceipt !== head.receipt
        || !operation.observed || !metadataMatches({
          checksum: operation.observed.checksum,
          mimeType: operation.observed.mimeType,
          byteCount: operation.observed.byteSize,
        }, expected)) return resultFailure("READ_BACK_MISMATCH", operation);
      return Object.freeze({ ok: true, value: operation, outputBytes: read.bytes, replayed: true });
    }
    const receipt: GalleryStorageReceipt = Object.freeze({
      storageReference,
      storageReceipt: head.receipt,
      checksum: expected.checksum,
      mimeType: expected.mimeType,
      byteSize: expected.byteCount,
      verifiedAt: this.clock(),
      evidence,
    });
    const verified = await this.storage.verify(access, operation.storageOperationId, operation.version, receipt);
    if (verified.ok) {
      return Object.freeze({ ok: true, value: verified.value, outputBytes: read.bytes, replayed: false });
    }
    const winner = await this.storage.get(access, operation.storageOperationId);
    if (winner.ok && winner.value.state === "VERIFIED") {
      return await this.verifyReadBack(access, winner.value, adapter, storageReference, expected, evidence, head);
    }
    return resultFailure("PERSISTENCE_FAILURE");
  }

  async store(
    access: GalleryAccess,
    request: GalleryTransformationOutputStorageRequest,
    outputBytes: Uint8Array,
    adapter: GalleryDurableStorageAdapter,
  ): Promise<GalleryTransformationOutputStorageResult> {
    if (!(outputBytes instanceof Uint8Array)) return resultFailure("INVALID_REQUEST");
    if (adapter.adapterKey !== request.adapterKey) {
      return resultFailure("ADAPTER_MISMATCH");
    }
    const execution = await this.executions.get(access, request.executionId);
    if (!execution.ok) return resultFailure(execution.code === "FORBIDDEN" ? "FORBIDDEN"
      : execution.code === "NOT_FOUND" ? "NOT_FOUND" : "PERSISTENCE_FAILURE");
    if (execution.value.state !== "ENGINE_SUCCEEDED" || !execution.value.output) {
      return resultFailure("EXECUTION_NOT_SUCCEEDED");
    }
    const expected: GalleryDurableObjectMetadata = Object.freeze({
      checksum: execution.value.output.checksum,
      mimeType: execution.value.output.mimeType,
      byteCount: execution.value.output.byteCount,
    });
    if (BigInt(outputBytes.byteLength) !== expected.byteCount
      || `sha256:${sha256(outputBytes)}` !== expected.checksum) return resultFailure("OUTPUT_INTEGRITY_MISMATCH");
    const storageReference = galleryDurableStorageReference(
      access.tenantId, execution.value.executionId, expected.checksum,
    );
    const registered = await this.storage.register(access, {
      storageOperationId: request.storageOperationId,
      operationId: request.operationId,
      retryOfStorageOperationId: request.retryOfStorageOperationId,
      transformationExecutionId: request.executionId,
      adapterKey: request.adapterKey,
      expected: { checksum: expected.checksum, mimeType: expected.mimeType, byteSize: expected.byteCount },
      declaredFilename: "transformed-output.png",
      provenance: request.provenance,
      createdAt: request.createdAt,
    });
    if (!registered.ok) return resultFailure(registered.code === "FORBIDDEN" ? "FORBIDDEN"
      : registered.code === "NOT_FOUND" ? "NOT_FOUND"
        : registered.code === "PERSISTENCE_FAILURE" ? "PERSISTENCE_FAILURE" : "INVALID_REQUEST");
    const operation = registered.value;
    if (operation.state === "FAILED") return resultFailure("STORAGE_FAILED", operation);
    if (["ORPHANED", "CLEANUP_PENDING"].includes(operation.state)) {
      return resultFailure("READ_BACK_MISMATCH", operation);
    }
    if (operation.state === "VERIFIED") {
      return await this.verifyReadBack(access, operation, adapter, storageReference, expected, request.provenance);
    }
    if (registered.replayed) {
      const observed = await this.head(adapter, access.tenantId, storageReference);
      if (observed.state === "FOUND") {
        return await this.verifyReadBack(access, operation, adapter, storageReference, expected,
          request.provenance, observed);
      }
      if (operation.state === "UNCERTAIN" || observed.state !== "MISSING") {
        return observed.state === "UNCERTAIN"
          ? await this.uncertain(access, operation, observed.code, request.provenance)
          : resultFailure("STORAGE_UNCERTAIN", operation);
      }
    }
    const written = await this.put(adapter, access.tenantId, storageReference, outputBytes, expected);
    if (written.state === "UNCERTAIN") {
      const uncertain = await this.uncertain(access, operation, written.code, request.provenance);
      const current = uncertain.value;
      if (!current) return uncertain;
      const observed = await this.head(adapter, access.tenantId, storageReference);
      return observed.state === "FOUND"
        ? await this.verifyReadBack(access, current, adapter, storageReference, expected, request.provenance, observed)
        : uncertain;
    }
    if (written.state === "FAILED") {
      if (written.code === "OBJECT_CONFLICT") {
        const observed = await this.head(adapter, access.tenantId, storageReference);
        if (observed.state === "FOUND") {
          return await this.orphan(access, operation, observed.receipt, storageReference, request.provenance);
        }
      }
      const failed = await this.storage.fail(access, operation.storageOperationId, operation.version, {
        code: written.code, evidence: request.provenance,
      }, this.clock());
      return failed.ok ? resultFailure("STORAGE_FAILED", failed.value) : resultFailure("PERSISTENCE_FAILURE");
    }
    return await this.verifyReadBack(access, operation, adapter, storageReference, expected, request.provenance);
  }

  async cleanup(
    access: GalleryAccess,
    storageOperationId: string,
    evidence: AssetEvidenceReference,
    requestedAt: string,
    adapter: GalleryDurableStorageAdapter,
  ): Promise<Readonly<{ ok: boolean; code: string; value?: GalleryStorageOperation }>> {
    const loaded = await this.storage.get(access, storageOperationId);
    if (!loaded.ok) return Object.freeze({ ok: false, code: loaded.code });
    if (loaded.value.adapterKey !== adapter.adapterKey || !loaded.value.storageReference) {
      return Object.freeze({ ok: false, code: "ADAPTER_MISMATCH", value: loaded.value });
    }
    const storageReference = loaded.value.storageReference;
    let operation = loaded.value;
    if (operation.state === "ORPHANED") {
      const pending = await this.storage.requestCleanup(access, storageOperationId, operation.version, evidence, requestedAt);
      if (!pending.ok) return Object.freeze({ ok: false, code: pending.code });
      operation = pending.value;
    }
    if (operation.state !== "CLEANUP_PENDING") {
      return Object.freeze({ ok: false, code: "INVALID_TRANSITION", value: operation });
    }
    const deleted = await this.remove(adapter, access.tenantId, storageReference);
    if (deleted.state !== "DELETED") return Object.freeze({
      ok: false,
      code: deleted.state === "STORED" ? "MALFORMED_ADAPTER_RESPONSE" : deleted.code,
      value: operation,
    });
    const checked = await this.head(adapter, access.tenantId, storageReference);
    return checked.state === "MISSING"
      ? Object.freeze({ ok: true, code: "CLEANUP_VERIFIED", value: operation })
      : Object.freeze({ ok: false, code: checked.state === "FOUND" ? "CLEANUP_NOT_EFFECTIVE" : checked.code, value: operation });
  }
}
