import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";

import {
  authorityEvidenceFieldsAreValid,
  authorityEvidenceIdentifierIsValid,
  parseAuthorityEvidenceTimestamp,
} from "../domain/authority-evidence.ts";
import { authorize } from "../domain/authorization.ts";
import type { AssetEvidenceReference } from "../domain/editor-assets.ts";
import type { GalleryAccess } from "./repository.ts";

export type GalleryAssetAuthorityBindingState = "ACTIVE" | "INVALIDATED" | "SUPERSEDED";

export type GalleryAssetAuthorityBindingAction =
  | "ESTABLISH"
  | "INVALIDATE"
  | "REACTIVATE"
  | "SUPERSEDE";

export type GalleryAssetAuthorityBindingVersion = number;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === "object";

export const galleryAssetAuthorityBindingStateIsValid = (
  value: unknown,
): value is GalleryAssetAuthorityBindingState =>
  value === "ACTIVE" || value === "INVALIDATED" || value === "SUPERSEDED";

export const galleryAssetAuthorityBindingActionIsValid = (
  value: unknown,
): value is GalleryAssetAuthorityBindingAction =>
  value === "ESTABLISH" || value === "INVALIDATE" || value === "REACTIVATE" || value === "SUPERSEDE";

export const galleryAssetAuthorityBindingVersionIsValid = (
  value: unknown,
): value is GalleryAssetAuthorityBindingVersion =>
  Number.isSafeInteger(value) && (value as number) >= 0;

export type GalleryAssetAuthorityBindingIdentity = Readonly<{
  tenantId: string;
  bindingId: string;
}>;

export type GalleryAssetAuthorityBindingLineage = Readonly<{
  masterId: string;
  masterVersion: number;
  assetId: string;
}>;

export type GalleryAssetAuthorityBindingIssuer = Readonly<{
  subjectId: string;
}>;

export const galleryAssetAuthorityBindingIdentityIsValid = (
  value: unknown,
): value is GalleryAssetAuthorityBindingIdentity =>
  isRecord(value)
  && authorityEvidenceIdentifierIsValid(value.tenantId)
  && authorityEvidenceIdentifierIsValid(value.bindingId);

export const galleryAssetAuthorityBindingLineageIsValid = (
  value: unknown,
): value is GalleryAssetAuthorityBindingLineage =>
  isRecord(value)
  && authorityEvidenceIdentifierIsValid(value.masterId)
  && Number.isSafeInteger(value.masterVersion)
  && (value.masterVersion as number) > 0
  && authorityEvidenceIdentifierIsValid(value.assetId);

export const galleryAssetAuthorityBindingIssuerIsValid = (
  value: unknown,
): value is GalleryAssetAuthorityBindingIssuer =>
  isRecord(value) && authorityEvidenceIdentifierIsValid(value.subjectId);

export const galleryAssetAuthorityBindingOperationIdentityIsValid = (
  value: unknown,
): value is string => authorityEvidenceIdentifierIsValid(value);

export const galleryAssetAuthorityBindingEvidenceIsValid = (
  value: unknown,
): value is AssetEvidenceReference => authorityEvidenceFieldsAreValid(value);

export type GalleryAssetAuthorityBinding = GalleryAssetAuthorityBindingIdentity
  & GalleryAssetAuthorityBindingLineage
  & Readonly<{
    state: GalleryAssetAuthorityBindingState;
    version: GalleryAssetAuthorityBindingVersion;
    createdAt: string;
    updatedAt: string;
  }>;

export type GalleryAssetAuthorityBindingEvent = GalleryAssetAuthorityBindingIdentity
  & GalleryAssetAuthorityBindingLineage
  & GalleryAssetAuthorityBindingIssuer
  & Readonly<{
    eventId: string;
    operationId: string;
    requestFingerprint: string;
    action: GalleryAssetAuthorityBindingAction;
    previousState?: GalleryAssetAuthorityBindingState;
    resultingState: GalleryAssetAuthorityBindingState;
    previousVersion?: GalleryAssetAuthorityBindingVersion;
    resultingVersion: GalleryAssetAuthorityBindingVersion;
    provenance: AssetEvidenceReference;
    createdAt: string;
  }>;

export type GalleryAssetAuthorityBindingSnapshot = Readonly<{
  binding: GalleryAssetAuthorityBinding;
  history: readonly GalleryAssetAuthorityBindingEvent[];
}>;

export type GalleryAssetAuthorityBindingRequest = Readonly<{
  bindingId: string;
  eventId: string;
  operationId: string;
  masterId: string;
  masterVersion: number;
  assetId: string;
  expectedVersion: GalleryAssetAuthorityBindingVersion;
  action: GalleryAssetAuthorityBindingAction;
  provenance: AssetEvidenceReference;
  createdAt: string;
}>;

export const galleryAssetAuthorityBindingRequestIsStructurallyValid = (
  value: unknown,
): value is GalleryAssetAuthorityBindingRequest => {
  if (!isRecord(value)) return false;
  return authorityEvidenceIdentifierIsValid(value.bindingId)
    && authorityEvidenceIdentifierIsValid(value.eventId)
    && galleryAssetAuthorityBindingOperationIdentityIsValid(value.operationId)
    && galleryAssetAuthorityBindingVersionIsValid(value.expectedVersion)
    && galleryAssetAuthorityBindingActionIsValid(value.action)
    && galleryAssetAuthorityBindingEvidenceIsValid(value.provenance)
    && typeof value.createdAt === "string"
    && Number.isFinite(Date.parse(value.createdAt))
    && galleryAssetAuthorityBindingLineageIsValid(value);
};

export const serializeGalleryAssetAuthorityBindingRequest = (
  tenantId: string,
  subjectId: string,
  request: GalleryAssetAuthorityBindingRequest,
): string => JSON.stringify({
  tenantId,
  subjectId,
  bindingId: request.bindingId,
  eventId: request.eventId,
  operationId: request.operationId,
  masterId: request.masterId,
  masterVersion: request.masterVersion,
  assetId: request.assetId,
  expectedVersion: request.expectedVersion,
  action: request.action,
  provenance: request.provenance,
  createdAt: request.createdAt,
});

export const fingerprintGalleryAssetAuthorityBindingRequest = (
  tenantId: string,
  subjectId: string,
  request: GalleryAssetAuthorityBindingRequest,
): string => createHash("sha256")
  .update(serializeGalleryAssetAuthorityBindingRequest(tenantId, subjectId, request))
  .digest("hex");

export type GalleryAssetAuthorityBindingFailureCode =
  | "INVALID_REQUEST"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "LINEAGE_INVALID"
  | "INVALID_TRANSITION"
  | "STALE_STATE"
  | "IDEMPOTENCY_CONFLICT"
  | "PERSISTENCE_FAILURE";

export type GalleryAssetAuthorityBindingResult<T> =
  | Readonly<{ ok: true; value: T; replayed?: boolean }>
  | Readonly<{
      ok: false;
      code: GalleryAssetAuthorityBindingFailureCode;
      actualVersion?: GalleryAssetAuthorityBindingVersion;
    }>;

export interface GalleryAssetAuthorityBindingRepository {
  readCurrent(
    access: GalleryAccess,
    assetId: string,
  ): Promise<GalleryAssetAuthorityBindingResult<GalleryAssetAuthorityBindingSnapshot>>;

  readHistory(
    access: GalleryAccess,
    bindingId: string,
  ): Promise<GalleryAssetAuthorityBindingResult<readonly GalleryAssetAuthorityBindingEvent[]>>;

  applyAuthorizedOperation(
    access: GalleryAccess,
    request: GalleryAssetAuthorityBindingRequest,
  ): Promise<GalleryAssetAuthorityBindingResult<GalleryAssetAuthorityBindingSnapshot>>;
}

export type GalleryAssetAuthorityBindingPersistenceClient = PrismaClient | Prisma.TransactionClient;

export const galleryAssetAuthorityBindingSelect = Object.freeze({
  tenantId: true,
  id: true,
  masterId: true,
  masterVersion: true,
  assetId: true,
  state: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} as const);

export const galleryAssetAuthorityBindingEventSelect = Object.freeze({
  tenantId: true,
  id: true,
  bindingId: true,
  masterId: true,
  masterVersion: true,
  assetId: true,
  operationId: true,
  requestFingerprint: true,
  subjectId: true,
  action: true,
  previousState: true,
  resultingState: true,
  previousVersion: true,
  resultingVersion: true,
  provenance: true,
  createdAt: true,
} as const);

export const galleryAssetAuthorityBindingPrismaCode = (error: unknown): string | undefined =>
  error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;

export type GalleryAssetAuthorityBindingPersistenceRow = Readonly<{
  tenantId: string;
  id: string;
  masterId: string;
  masterVersion: number;
  assetId: string;
  state: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}>;

export type GalleryAssetAuthorityBindingEventPersistenceRow = Readonly<{
  tenantId: string;
  id: string;
  bindingId: string;
  masterId: string;
  masterVersion: number;
  assetId: string;
  operationId: string;
  requestFingerprint: string;
  subjectId: string;
  action: string;
  previousState: string | null;
  resultingState: string;
  previousVersion: number | null;
  resultingVersion: number;
  provenance: unknown;
  createdAt: Date;
}>;

export const galleryAssetAuthorityBindingFromPersistence = (
  row: GalleryAssetAuthorityBindingPersistenceRow,
): GalleryAssetAuthorityBinding => Object.freeze({
  tenantId: row.tenantId,
  bindingId: row.id,
  masterId: row.masterId,
  masterVersion: row.masterVersion,
  assetId: row.assetId,
  state: row.state as GalleryAssetAuthorityBindingState,
  version: row.version,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export const galleryAssetAuthorityBindingEventFromPersistence = (
  row: GalleryAssetAuthorityBindingEventPersistenceRow,
): GalleryAssetAuthorityBindingEvent => Object.freeze({
  tenantId: row.tenantId,
  bindingId: row.bindingId,
  masterId: row.masterId,
  masterVersion: row.masterVersion,
  assetId: row.assetId,
  subjectId: row.subjectId,
  eventId: row.id,
  operationId: row.operationId,
  requestFingerprint: row.requestFingerprint,
  action: row.action as GalleryAssetAuthorityBindingAction,
  ...(row.previousState === null
    ? {}
    : { previousState: row.previousState as GalleryAssetAuthorityBindingState }),
  resultingState: row.resultingState as GalleryAssetAuthorityBindingState,
  ...(row.previousVersion === null ? {} : { previousVersion: row.previousVersion }),
  resultingVersion: row.resultingVersion,
  provenance: row.provenance as AssetEvidenceReference,
  createdAt: row.createdAt.toISOString(),
});

const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

const success = <T>(
  value: T,
  replayed?: boolean,
): GalleryAssetAuthorityBindingResult<T> => Object.freeze({
  ok: true,
  value,
  ...(replayed === undefined ? {} : { replayed }),
});

const failure = (
  code: GalleryAssetAuthorityBindingFailureCode,
  actualVersion?: GalleryAssetAuthorityBindingVersion,
): GalleryAssetAuthorityBindingResult<never> => Object.freeze({
  ok: false,
  code,
  ...(actualVersion === undefined ? {} : { actualVersion }),
});

class AssetAuthorityBindingFault extends Error {
  constructor(
    readonly code: GalleryAssetAuthorityBindingFailureCode,
    readonly actualVersion?: GalleryAssetAuthorityBindingVersion,
  ) {
    super(code);
  }
}

const writePermitted = (access: GalleryAccess): boolean =>
  authorityEvidenceIdentifierIsValid(access.tenantId)
  && galleryAssetAuthorityBindingIssuerIsValid(access.authorization)
  && authorize(access.authorization, "custom-shop.operate").allowed;

const readPermitted = (access: GalleryAccess): boolean => writePermitted(access);

const resultingStateFor = (
  priorState: GalleryAssetAuthorityBindingState,
  action: GalleryAssetAuthorityBindingAction,
): GalleryAssetAuthorityBindingState | null => {
  if (action === "INVALIDATE" && priorState === "ACTIVE") return "INVALIDATED";
  if (action === "REACTIVATE" && priorState === "INVALIDATED") return "ACTIVE";
  if (action === "SUPERSEDE" && (priorState === "ACTIVE" || priorState === "INVALIDATED")) {
    return "SUPERSEDED";
  }
  return null;
};

const evidenceIsStrictlyNewer = (
  candidate: AssetEvidenceReference,
  prior: AssetEvidenceReference,
): boolean => {
  const candidateTimestamp = parseAuthorityEvidenceTimestamp(candidate.recordedAt);
  const priorTimestamp = parseAuthorityEvidenceTimestamp(prior.recordedAt);
  return candidateTimestamp !== null
    && priorTimestamp !== null
    && candidate.evidenceReference !== prior.evidenceReference
    && candidateTimestamp.epochMilliseconds > priorTimestamp.epochMilliseconds;
};

const resolvedSnapshot = async (
  client: GalleryAssetAuthorityBindingPersistenceClient,
  bindingRow: GalleryAssetAuthorityBindingPersistenceRow,
): Promise<GalleryAssetAuthorityBindingSnapshot | null> => {
  if (!galleryAssetAuthorityBindingStateIsValid(bindingRow.state)
    || !galleryAssetAuthorityBindingVersionIsValid(bindingRow.version)) return null;
  const eventRows = await client.galleryAssetAuthorityBindingEvent.findMany({
    where: { tenantId: bindingRow.tenantId, bindingId: bindingRow.id },
    select: galleryAssetAuthorityBindingEventSelect,
    orderBy: [{ resultingVersion: "asc" }, { id: "asc" }],
  });
  if (eventRows.length !== bindingRow.version + 1) return null;
  const history = eventRows.map(galleryAssetAuthorityBindingEventFromPersistence);
  for (let index = 0; index < history.length; index += 1) {
    const event = history[index];
    if (event.tenantId !== bindingRow.tenantId
      || event.bindingId !== bindingRow.id
      || event.masterId !== bindingRow.masterId
      || event.masterVersion !== bindingRow.masterVersion
      || event.assetId !== bindingRow.assetId
      || event.resultingVersion !== index
      || !galleryAssetAuthorityBindingActionIsValid(event.action)
      || !galleryAssetAuthorityBindingStateIsValid(event.resultingState)
      || !galleryAssetAuthorityBindingEvidenceIsValid(event.provenance)) return null;
    if (index === 0) {
      if (event.action !== "ESTABLISH"
        || event.previousState !== undefined
        || event.previousVersion !== undefined
        || event.resultingState !== "ACTIVE") return null;
      continue;
    }
    const prior = history[index - 1];
    if (event.previousState !== prior.resultingState
      || event.previousVersion !== prior.resultingVersion
      || resultingStateFor(prior.resultingState, event.action) !== event.resultingState) return null;
    if (event.action === "REACTIVATE" && !evidenceIsStrictlyNewer(event.provenance, prior.provenance)) {
      return null;
    }
  }
  const terminal = history.at(-1);
  if (!terminal
    || terminal.resultingState !== bindingRow.state
    || terminal.resultingVersion !== bindingRow.version) return null;
  return Object.freeze({
    binding: galleryAssetAuthorityBindingFromPersistence(bindingRow),
    history: Object.freeze(history),
  });
};

export class PrismaGalleryAssetAuthorityBindingRepository
implements GalleryAssetAuthorityBindingRepository {
  constructor(private readonly client: PrismaClient) {}

  async readCurrent(
    access: GalleryAccess,
    assetId: string,
  ): Promise<GalleryAssetAuthorityBindingResult<GalleryAssetAuthorityBindingSnapshot>> {
    if (!readPermitted(access)) return failure("NOT_FOUND");
    if (!authorityEvidenceIdentifierIsValid(assetId)) return failure("INVALID_REQUEST");
    try {
      const asset = await this.client.galleryAsset.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: assetId } },
        select: { id: true, masterId: true, masterVersion: true },
      });
      if (!asset) return failure("NOT_FOUND");
      const binding = await this.client.galleryAssetAuthorityBinding.findUnique({
        where: { tenantId_assetId: { tenantId: access.tenantId, assetId } },
        select: galleryAssetAuthorityBindingSelect,
      });
      if (!binding
        || binding.state !== "ACTIVE"
        || binding.masterId !== asset.masterId
        || binding.masterVersion !== asset.masterVersion) return failure("NOT_FOUND");
      const snapshot = await resolvedSnapshot(this.client, binding);
      return snapshot ? success(snapshot) : failure("NOT_FOUND");
    } catch {
      return failure("PERSISTENCE_FAILURE");
    }
  }

  async readHistory(
    access: GalleryAccess,
    bindingId: string,
  ): Promise<GalleryAssetAuthorityBindingResult<readonly GalleryAssetAuthorityBindingEvent[]>> {
    if (!readPermitted(access)) return failure("NOT_FOUND");
    if (!authorityEvidenceIdentifierIsValid(bindingId)) return failure("INVALID_REQUEST");
    try {
      const binding = await this.client.galleryAssetAuthorityBinding.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: bindingId } },
        select: galleryAssetAuthorityBindingSelect,
      });
      if (!binding) return failure("NOT_FOUND");
      const snapshot = await resolvedSnapshot(this.client, binding);
      return snapshot ? success(snapshot.history) : failure("NOT_FOUND");
    } catch {
      return failure("PERSISTENCE_FAILURE");
    }
  }

  async applyAuthorizedOperation(
    access: GalleryAccess,
    request: GalleryAssetAuthorityBindingRequest,
  ): Promise<GalleryAssetAuthorityBindingResult<GalleryAssetAuthorityBindingSnapshot>> {
    if (!writePermitted(access)) return failure("FORBIDDEN");
    if (!galleryAssetAuthorityBindingRequestIsStructurallyValid(request)) return failure("INVALID_REQUEST");
    if (request.action === "ESTABLISH" && request.expectedVersion !== 0) return failure("INVALID_REQUEST");
    const requestFingerprint = fingerprintGalleryAssetAuthorityBindingRequest(
      access.tenantId,
      access.authorization.subjectId,
      request,
    );
    try {
      const outcome = await this.client.$transaction(async (tx) => {
        const priorOperation = await tx.galleryAssetAuthorityBindingEvent.findUnique({
          where: {
            tenantId_operationId: {
              tenantId: access.tenantId,
              operationId: request.operationId,
            },
          },
          select: galleryAssetAuthorityBindingEventSelect,
        });
        if (priorOperation) {
          if (priorOperation.requestFingerprint !== requestFingerprint) {
            throw new AssetAuthorityBindingFault("IDEMPOTENCY_CONFLICT");
          }
          const binding = await tx.galleryAssetAuthorityBinding.findUniqueOrThrow({
            where: {
              tenantId_id: {
                tenantId: access.tenantId,
                id: priorOperation.bindingId,
              },
            },
            select: galleryAssetAuthorityBindingSelect,
          });
          return { binding, replayed: true };
        }

        const asset = await tx.galleryAsset.findUnique({
          where: { tenantId_id: { tenantId: access.tenantId, id: request.assetId } },
          select: { id: true, masterId: true, masterVersion: true },
        });
        if (!asset) throw new AssetAuthorityBindingFault("NOT_FOUND");
        if (asset.masterId !== request.masterId || asset.masterVersion !== request.masterVersion) {
          throw new AssetAuthorityBindingFault("LINEAGE_INVALID");
        }

        if (request.action === "ESTABLISH") {
          const binding = await tx.galleryAssetAuthorityBinding.create({
            data: {
              tenantId: access.tenantId,
              id: request.bindingId,
              masterId: request.masterId,
              masterVersion: request.masterVersion,
              assetId: request.assetId,
              state: "ACTIVE",
              version: 0,
              createdAt: new Date(request.createdAt),
              updatedAt: new Date(request.createdAt),
            },
            select: galleryAssetAuthorityBindingSelect,
          });
          await tx.galleryAssetAuthorityBindingEvent.create({
            data: {
              tenantId: access.tenantId,
              id: request.eventId,
              bindingId: request.bindingId,
              masterId: request.masterId,
              masterVersion: request.masterVersion,
              assetId: request.assetId,
              operationId: request.operationId,
              requestFingerprint,
              subjectId: access.authorization.subjectId,
              action: "ESTABLISH",
              previousState: null,
              resultingState: "ACTIVE",
              previousVersion: null,
              resultingVersion: 0,
              provenance: json(request.provenance),
              createdAt: new Date(request.createdAt),
            },
          });
          return { binding, replayed: false };
        }

        const binding = await tx.galleryAssetAuthorityBinding.findUnique({
          where: { tenantId_id: { tenantId: access.tenantId, id: request.bindingId } },
          select: galleryAssetAuthorityBindingSelect,
        });
        if (!binding) throw new AssetAuthorityBindingFault("NOT_FOUND");
        if (binding.assetId !== request.assetId
          || binding.masterId !== request.masterId
          || binding.masterVersion !== request.masterVersion) {
          throw new AssetAuthorityBindingFault("LINEAGE_INVALID");
        }
        if (binding.version !== request.expectedVersion) {
          throw new AssetAuthorityBindingFault("STALE_STATE", binding.version);
        }
        if (!galleryAssetAuthorityBindingStateIsValid(binding.state)) {
          throw new AssetAuthorityBindingFault("INVALID_TRANSITION");
        }
        const resultingState = resultingStateFor(binding.state, request.action);
        if (!resultingState) throw new AssetAuthorityBindingFault("INVALID_TRANSITION");

        const priorEvent = await tx.galleryAssetAuthorityBindingEvent.findUnique({
          where: {
            tenantId_bindingId_resultingVersion: {
              tenantId: access.tenantId,
              bindingId: request.bindingId,
              resultingVersion: binding.version,
            },
          },
          select: galleryAssetAuthorityBindingEventSelect,
        });
        if (!priorEvent || !galleryAssetAuthorityBindingEvidenceIsValid(priorEvent.provenance)) {
          throw new AssetAuthorityBindingFault("INVALID_TRANSITION");
        }
        if (request.action === "REACTIVATE"
          && !evidenceIsStrictlyNewer(request.provenance, priorEvent.provenance)) {
          throw new AssetAuthorityBindingFault("INVALID_TRANSITION");
        }

        const resultingVersion = binding.version + 1;
        const updated = await tx.galleryAssetAuthorityBinding.updateMany({
          where: {
            tenantId: access.tenantId,
            id: request.bindingId,
            masterId: request.masterId,
            masterVersion: request.masterVersion,
            assetId: request.assetId,
            state: binding.state,
            version: request.expectedVersion,
          },
          data: {
            state: resultingState,
            version: resultingVersion,
            updatedAt: new Date(request.createdAt),
          },
        });
        if (updated.count !== 1) throw new AssetAuthorityBindingFault("STALE_STATE");

        await tx.galleryAssetAuthorityBindingEvent.create({
          data: {
            tenantId: access.tenantId,
            id: request.eventId,
            bindingId: request.bindingId,
            masterId: request.masterId,
            masterVersion: request.masterVersion,
            assetId: request.assetId,
            operationId: request.operationId,
            requestFingerprint,
            subjectId: access.authorization.subjectId,
            action: request.action,
            previousState: binding.state,
            resultingState,
            previousVersion: binding.version,
            resultingVersion,
            provenance: json(request.provenance),
            createdAt: new Date(request.createdAt),
          },
        });
        return {
          binding: await tx.galleryAssetAuthorityBinding.findUniqueOrThrow({
            where: { tenantId_id: { tenantId: access.tenantId, id: request.bindingId } },
            select: galleryAssetAuthorityBindingSelect,
          }),
          replayed: false,
        };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

      const snapshot = await resolvedSnapshot(this.client, outcome.binding);
      return snapshot ? success(snapshot, outcome.replayed) : failure("PERSISTENCE_FAILURE");
    } catch (error) {
      if (error instanceof AssetAuthorityBindingFault) {
        return failure(error.code, error.actualVersion);
      }
      const code = galleryAssetAuthorityBindingPrismaCode(error);
      if (code === "P2034") return failure("STALE_STATE");
      if (code === "P2003") return failure("LINEAGE_INVALID");
      if (code === "P2002") {
        try {
          const prior = await this.client.galleryAssetAuthorityBindingEvent.findUnique({
            where: {
              tenantId_operationId: {
                tenantId: access.tenantId,
                operationId: request.operationId,
              },
            },
            select: galleryAssetAuthorityBindingEventSelect,
          });
          if (prior?.requestFingerprint === requestFingerprint) {
            const binding = await this.client.galleryAssetAuthorityBinding.findUniqueOrThrow({
              where: { tenantId_id: { tenantId: access.tenantId, id: prior.bindingId } },
              select: galleryAssetAuthorityBindingSelect,
            });
            const snapshot = await resolvedSnapshot(this.client, binding);
            return snapshot ? success(snapshot, true) : failure("PERSISTENCE_FAILURE");
          }
          if (prior) return failure("IDEMPOTENCY_CONFLICT");
          return failure(request.action === "ESTABLISH" ? "INVALID_TRANSITION" : "STALE_STATE");
        } catch {
          return failure("PERSISTENCE_FAILURE");
        }
      }
      return failure("PERSISTENCE_FAILURE");
    }
  }
}
