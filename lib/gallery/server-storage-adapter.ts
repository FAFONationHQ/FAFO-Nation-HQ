import type { AssetEvidenceReference } from "../domain/editor-assets.ts";
import type { GalleryAccess } from "./repository.ts";
import {
  type GalleryStorageIncident,
  type GalleryStorageOperation,
  type GalleryStorageReceipt,
  type GalleryStorageRegistration,
  type GalleryStorageResult,
  PrismaGalleryStorageRepository,
} from "./storage.ts";

export type GalleryStorageAdapterKey = Readonly<{
  tenantId: string;
  adapterKey: string;
  operationId: string;
}>;

export type GalleryStorageAdapterStoreResult =
  | Readonly<{
      state: "STORED_PENDING_VERIFICATION";
      storageReference: string;
      storageReceipt: string;
    }>
  | Readonly<{ state: "UNCERTAIN"; incident: GalleryStorageIncident }>
  | Readonly<{ state: "FAILED"; incident: GalleryStorageIncident }>;

export type GalleryStorageAdapterObservation =
  | Readonly<{ state: "VERIFIED"; receipt: GalleryStorageReceipt }>
  | Readonly<{
      state: "EXISTS_UNVERIFIED";
      storageReference: string;
      storageReceipt: string;
      evidence: AssetEvidenceReference;
    }>
  | Readonly<{ state: "UNCERTAIN"; incident: GalleryStorageIncident }>
  | Readonly<{ state: "FAILED"; incident: GalleryStorageIncident }>;

export type GalleryStorageAdapterCleanupResult =
  | Readonly<{ state: "CLEANED"; evidence: AssetEvidenceReference }>
  | Readonly<{ state: "UNCERTAIN"; incident: GalleryStorageIncident }>
  | Readonly<{ state: "FAILED"; incident: GalleryStorageIncident }>;

export interface ServerGalleryStorageAdapter {
  readonly adapterKey: string;
  store(input: GalleryStorageAdapterKey & Readonly<{
    body: Uint8Array;
    declaredFilename?: string;
  }>): Promise<GalleryStorageAdapterStoreResult>;
  observe(input: GalleryStorageAdapterKey): Promise<GalleryStorageAdapterObservation>;
  cleanup(input: GalleryStorageAdapterKey & Readonly<{
    storageReference: string;
    storageReceipt: string;
  }>): Promise<GalleryStorageAdapterCleanupResult>;
}

const key = (value: GalleryStorageAdapterKey): string =>
  JSON.stringify([value.tenantId, value.adapterKey, value.operationId]);

const noObservation = (code: string): GalleryStorageIncident => Object.freeze({
  code,
  evidence: Object.freeze({
    evidenceReference: "deterministic-server-adapter-no-observation",
    authorityReference: "deterministic-server-adapter",
    recordedAt: "1970-01-01T00:00:00.000Z",
  }),
});

export class DeterministicServerGalleryStorageAdapter implements ServerGalleryStorageAdapter {
  readonly storeCalls = new Map<string, number>();
  readonly observeCalls = new Map<string, number>();
  readonly cleanupCalls = new Map<string, number>();
  private readonly stores = new Map<string, GalleryStorageAdapterStoreResult>();
  private readonly observations = new Map<string, GalleryStorageAdapterObservation>();
  private readonly cleanups = new Map<string, GalleryStorageAdapterCleanupResult>();

  constructor(readonly adapterKey = "deterministic-server-reference") {}

  recordStore(input: GalleryStorageAdapterKey, result: GalleryStorageAdapterStoreResult): void {
    this.stores.set(key(input), result);
  }

  recordObservation(input: GalleryStorageAdapterKey, result: GalleryStorageAdapterObservation): void {
    this.observations.set(key(input), result);
  }

  recordCleanup(input: GalleryStorageAdapterKey, result: GalleryStorageAdapterCleanupResult): void {
    this.cleanups.set(key(input), result);
  }

  private count(calls: Map<string, number>, input: GalleryStorageAdapterKey): void {
    const identity = key(input);
    calls.set(identity, (calls.get(identity) ?? 0) + 1);
  }

  async store(input: GalleryStorageAdapterKey & Readonly<{
    body: Uint8Array;
    declaredFilename?: string;
  }>): Promise<GalleryStorageAdapterStoreResult> {
    this.count(this.storeCalls, input);
    return this.stores.get(key(input)) ?? Object.freeze({
      state: "UNCERTAIN" as const,
      incident: noObservation("NO_STORE_OUTCOME"),
    });
  }

  async observe(input: GalleryStorageAdapterKey): Promise<GalleryStorageAdapterObservation> {
    this.count(this.observeCalls, input);
    return this.observations.get(key(input)) ?? Object.freeze({
      state: "UNCERTAIN" as const,
      incident: noObservation("NO_OBSERVATION"),
    });
  }

  async cleanup(input: GalleryStorageAdapterKey & Readonly<{
    storageReference: string;
    storageReceipt: string;
  }>): Promise<GalleryStorageAdapterCleanupResult> {
    this.count(this.cleanupCalls, input);
    return this.cleanups.get(key(input)) ?? Object.freeze({
      state: "UNCERTAIN" as const,
      incident: noObservation("NO_CLEANUP_OUTCOME"),
    });
  }
}

export type GalleryStorageExecutionResult = GalleryStorageResult<GalleryStorageOperation>;
export type GalleryStorageCleanupExecutionResult =
  | Readonly<{ ok: true; value: GalleryStorageAdapterCleanupResult }>
  | Readonly<{ ok: false; code: import("./storage.ts").GalleryStorageFailureCode }>;

export class GalleryStorageExecutionService {
  constructor(private readonly storage: PrismaGalleryStorageRepository) {}

  async initiate(
    access: GalleryAccess,
    registration: GalleryStorageRegistration,
    body: Uint8Array,
    adapter: ServerGalleryStorageAdapter,
  ): Promise<GalleryStorageExecutionResult> {
    if (adapter.adapterKey !== registration.adapterKey || body.byteLength < 1) {
      return Object.freeze({ ok: false, code: "INVALID_REQUEST" });
    }
    const registered = await this.storage.register(access, registration);
    if (!registered.ok || registered.replayed) return registered;
    const adapterInput = {
      tenantId: access.tenantId,
      adapterKey: registration.adapterKey,
      operationId: registration.operationId,
      body,
      declaredFilename: registration.declaredFilename,
    };
    let outcome: GalleryStorageAdapterStoreResult;
    try {
      outcome = await adapter.store(adapterInput);
    } catch {
      outcome = Object.freeze({
        state: "UNCERTAIN",
        incident: Object.freeze({ code: "ADAPTER_EXCEPTION", evidence: registration.provenance }),
      });
    }
    if (outcome.state === "STORED_PENDING_VERIFICATION") return registered;
    if (outcome.state === "UNCERTAIN") {
      return await this.storage.markUncertain(
        access,
        registered.value.storageOperationId,
        registered.value.version,
        outcome.incident,
        outcome.incident.evidence.recordedAt,
      );
    }
    return await this.storage.fail(
      access,
      registered.value.storageOperationId,
      registered.value.version,
      outcome.incident,
      outcome.incident.evidence.recordedAt,
    );
  }

  async resolve(
    access: GalleryAccess,
    storageOperationId: string,
    adapter: ServerGalleryStorageAdapter,
  ): Promise<GalleryStorageExecutionResult> {
    const current = await this.storage.get(access, storageOperationId);
    if (!current.ok) return current;
    if (current.value.adapterKey !== adapter.adapterKey) {
      return Object.freeze({ ok: false, code: "INVALID_REQUEST" });
    }
    if (current.value.state !== "PENDING" && current.value.state !== "UNCERTAIN") {
      return Object.freeze({
        ok: false,
        code: "INVALID_TRANSITION",
        actualVersion: current.value.version,
        actualState: current.value.state,
      });
    }
    const input = {
      tenantId: access.tenantId,
      adapterKey: current.value.adapterKey,
      operationId: current.value.operationId,
    };
    let observation: GalleryStorageAdapterObservation;
    try {
      observation = await adapter.observe(input);
    } catch {
      observation = Object.freeze({
        state: "UNCERTAIN",
        incident: Object.freeze({ code: "ADAPTER_EXCEPTION", evidence: current.value.provenance }),
      });
    }
    if (observation.state === "VERIFIED") {
      return await this.storage.verify(
        access,
        storageOperationId,
        current.value.version,
        observation.receipt,
      );
    }
    if (observation.state === "EXISTS_UNVERIFIED") return current;
    if (observation.state === "UNCERTAIN") {
      if (current.value.state === "UNCERTAIN") return current;
      return await this.storage.markUncertain(
        access,
        storageOperationId,
        current.value.version,
        observation.incident,
        observation.incident.evidence.recordedAt,
      );
    }
    return await this.storage.fail(
      access,
      storageOperationId,
      current.value.version,
      observation.incident,
      observation.incident.evidence.recordedAt,
    );
  }

  async cleanup(
    access: GalleryAccess,
    storageOperationId: string,
    adapter: ServerGalleryStorageAdapter,
  ): Promise<GalleryStorageCleanupExecutionResult> {
    const current = await this.storage.get(access, storageOperationId);
    if (!current.ok) return current;
    if (current.value.adapterKey !== adapter.adapterKey) {
      return Object.freeze({ ok: false, code: "INVALID_REQUEST" });
    }
    if (current.value.state !== "CLEANUP_PENDING"
      || !current.value.storageReference || !current.value.storageReceipt) {
      return Object.freeze({ ok: false, code: "INVALID_TRANSITION" });
    }
    try {
      return Object.freeze({
        ok: true,
        value: await adapter.cleanup({
          tenantId: access.tenantId,
          adapterKey: current.value.adapterKey,
          operationId: current.value.operationId,
          storageReference: current.value.storageReference,
          storageReceipt: current.value.storageReceipt,
        }),
      });
    } catch {
      return Object.freeze({
        ok: true,
        value: Object.freeze({
          state: "UNCERTAIN",
          incident: Object.freeze({
            code: "ADAPTER_EXCEPTION",
            evidence: current.value.provenance,
          }),
        }),
      });
    }
  }
}
