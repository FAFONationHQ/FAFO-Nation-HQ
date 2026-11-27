import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";

import { authorize } from "../domain/authorization.ts";
import type { AssetEvidenceReference } from "../domain/editor-assets.ts";
import type { GalleryAccess } from "./repository.ts";

export type GalleryPublicationState = "NOT_PUBLISHED" | "PUBLISHED" | "WITHDRAWN";
export type GalleryPublicationAction = "ESTABLISH" | "PUBLISH" | "WITHDRAW";

export type GalleryPublicationAuthority = Readonly<{
  tenantId: string;
  authorityId: string;
  masterId: string;
  masterVersion: number;
  assetId: string;
  state: GalleryPublicationState;
  version: number;
  createdAt: string;
  updatedAt: string;
}>;

export type GalleryPublicationAuthorityEvent = Readonly<{
  tenantId: string;
  eventId: string;
  authorityId: string;
  masterId: string;
  masterVersion: number;
  assetId: string;
  operationId: string;
  requestFingerprint: string;
  subjectId: string;
  action: GalleryPublicationAction;
  previousState?: GalleryPublicationState;
  resultingState: GalleryPublicationState;
  resultingVersion: number;
  provenance: AssetEvidenceReference;
  createdAt: string;
}>;

export type GalleryPublicationAuthorityView =
  | Readonly<{ established: false; state: "NOT_PUBLISHED"; history: readonly [] }>
  | Readonly<{
      established: true;
      state: GalleryPublicationState;
      authority: GalleryPublicationAuthority;
      history: readonly GalleryPublicationAuthorityEvent[];
    }>;

export type GalleryPublicationAuthorityRequest = Readonly<{
  authorityId: string;
  eventId: string;
  operationId: string;
  masterId: string;
  masterVersion: number;
  assetId: string;
  expectedVersion: number;
  action: GalleryPublicationAction;
  provenance: AssetEvidenceReference;
  createdAt: string;
}>;

export type GalleryPublicationAuthorityFailureCode =
  | "INVALID_REQUEST"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "LINEAGE_INVALID"
  | "INVALID_TRANSITION"
  | "STALE_STATE"
  | "IDEMPOTENCY_CONFLICT"
  | "PERSISTENCE_FAILURE";

export type GalleryPublicationAuthorityResult<T> =
  | Readonly<{ ok: true; value: T; replayed?: boolean }>
  | Readonly<{ ok: false; code: GalleryPublicationAuthorityFailureCode; actualVersion?: number }>;

type Client = PrismaClient | Prisma.TransactionClient;
type AuthorityRow = Awaited<ReturnType<Client["galleryPublicationAuthority"]["findFirstOrThrow"]>>;
type EventRow = Awaited<ReturnType<Client["galleryPublicationAuthorityEvent"]["findFirstOrThrow"]>>;

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const validId = (value: string): boolean => ID.test(value);
const validDate = (value: string): boolean => Number.isFinite(Date.parse(value));
const validEvidence = (value: AssetEvidenceReference): boolean =>
  validId(value.evidenceReference) && validId(value.authorityReference) && validDate(value.recordedAt);
const permitted = (access: GalleryAccess): boolean =>
  validId(access.tenantId)
  && validId(access.authorization.subjectId)
  && authorize(access.authorization, "custom-shop.operate").allowed;
const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const prismaCode = (error: unknown): string | undefined =>
  error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;

const validRequest = (request: GalleryPublicationAuthorityRequest): boolean =>
  [request.authorityId, request.eventId, request.operationId, request.masterId, request.assetId].every(validId)
  && Number.isSafeInteger(request.masterVersion) && request.masterVersion > 0
  && Number.isSafeInteger(request.expectedVersion) && request.expectedVersion >= 0
  && (request.action === "ESTABLISH" || request.action === "PUBLISH" || request.action === "WITHDRAW")
  && validEvidence(request.provenance) && validDate(request.createdAt)
  && (request.action !== "ESTABLISH" || request.expectedVersion === 0);

const fingerprint = (tenantId: string, subjectId: string, request: GalleryPublicationAuthorityRequest): string =>
  createHash("sha256").update(JSON.stringify({
    tenantId,
    subjectId,
    authorityId: request.authorityId,
    eventId: request.eventId,
    masterId: request.masterId,
    masterVersion: request.masterVersion,
    assetId: request.assetId,
    expectedVersion: request.expectedVersion,
    action: request.action,
    provenance: request.provenance,
    createdAt: request.createdAt,
  })).digest("hex");

const authorityFromRow = (row: AuthorityRow): GalleryPublicationAuthority => Object.freeze({
  tenantId: row.tenantId,
  authorityId: row.id,
  masterId: row.masterId,
  masterVersion: row.masterVersion,
  assetId: row.assetId,
  state: row.state as GalleryPublicationState,
  version: row.version,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const eventFromRow = (row: EventRow): GalleryPublicationAuthorityEvent => Object.freeze({
  tenantId: row.tenantId,
  eventId: row.id,
  authorityId: row.authorityId,
  masterId: row.masterId,
  masterVersion: row.masterVersion,
  assetId: row.assetId,
  operationId: row.operationId,
  requestFingerprint: row.requestFingerprint,
  subjectId: row.subjectId,
  action: row.action as GalleryPublicationAction,
  ...(row.previousState ? { previousState: row.previousState as GalleryPublicationState } : {}),
  resultingState: row.resultingState as GalleryPublicationState,
  resultingVersion: row.resultingVersion,
  provenance: row.provenance as unknown as AssetEvidenceReference,
  createdAt: row.createdAt.toISOString(),
});

const success = <T>(value: T, replayed?: boolean): GalleryPublicationAuthorityResult<T> =>
  Object.freeze({ ok: true, value, ...(replayed === undefined ? {} : { replayed }) });
const failure = (
  code: GalleryPublicationAuthorityFailureCode,
  actualVersion?: number,
): GalleryPublicationAuthorityResult<never> =>
  Object.freeze({ ok: false, code, ...(actualVersion === undefined ? {} : { actualVersion }) });

class PublicationFault extends Error {
  constructor(
    readonly code: GalleryPublicationAuthorityFailureCode,
    readonly actualVersion?: number,
  ) {
    super(code);
  }
}

const view = async (client: Client, authority: AuthorityRow): Promise<GalleryPublicationAuthorityView> => {
  const history = await client.galleryPublicationAuthorityEvent.findMany({
    where: { tenantId: authority.tenantId, authorityId: authority.id },
    orderBy: [{ resultingVersion: "asc" }, { id: "asc" }],
  });
  return Object.freeze({
    established: true,
    state: authority.state as GalleryPublicationState,
    authority: authorityFromRow(authority),
    history: Object.freeze(history.map(eventFromRow)),
  });
};

export class PrismaGalleryPublicationAuthorityRepository {
  constructor(private readonly client: PrismaClient) {}

  async getByAsset(
    access: GalleryAccess,
    assetId: string,
  ): Promise<GalleryPublicationAuthorityResult<GalleryPublicationAuthorityView>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(assetId)) return failure("INVALID_REQUEST");
    try {
      const asset = await this.client.galleryAsset.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: assetId } },
        select: { id: true },
      });
      if (!asset) return failure("NOT_FOUND");
      const authority = await this.client.galleryPublicationAuthority.findUnique({
        where: { tenantId_assetId: { tenantId: access.tenantId, assetId } },
      });
      return authority
        ? success(await view(this.client, authority))
        : success(Object.freeze({ established: false, state: "NOT_PUBLISHED", history: Object.freeze([] as const) }));
    } catch {
      return failure("PERSISTENCE_FAILURE");
    }
  }

  async apply(
    access: GalleryAccess,
    request: GalleryPublicationAuthorityRequest,
  ): Promise<GalleryPublicationAuthorityResult<GalleryPublicationAuthorityView>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validRequest(request)) return failure("INVALID_REQUEST");
    const requestFingerprint = fingerprint(access.tenantId, access.authorization.subjectId, request);
    try {
      const outcome = await this.client.$transaction(async (tx) => {
        const priorOperation = await tx.galleryPublicationAuthorityEvent.findUnique({
          where: { tenantId_operationId: { tenantId: access.tenantId, operationId: request.operationId } },
        });
        if (priorOperation) {
          if (priorOperation.requestFingerprint !== requestFingerprint) {
            throw new PublicationFault("IDEMPOTENCY_CONFLICT");
          }
          const authority = await tx.galleryPublicationAuthority.findUniqueOrThrow({
            where: { tenantId_id: { tenantId: access.tenantId, id: priorOperation.authorityId } },
          });
          return { authority, replayed: true };
        }

        const asset = await tx.galleryAsset.findUnique({
          where: { tenantId_id: { tenantId: access.tenantId, id: request.assetId } },
        });
        if (!asset) throw new PublicationFault("NOT_FOUND");
        if (asset.masterId !== request.masterId || asset.masterVersion !== request.masterVersion) {
          throw new PublicationFault("LINEAGE_INVALID");
        }

        if (request.action === "ESTABLISH") {
          const authority = await tx.galleryPublicationAuthority.create({
            data: {
              tenantId: access.tenantId,
              id: request.authorityId,
              masterId: request.masterId,
              masterVersion: request.masterVersion,
              assetId: request.assetId,
              state: "NOT_PUBLISHED",
              version: 0,
              createdAt: new Date(request.createdAt),
              updatedAt: new Date(request.createdAt),
            },
          });
          await tx.galleryPublicationAuthorityEvent.create({
            data: {
              tenantId: access.tenantId,
              id: request.eventId,
              authorityId: request.authorityId,
              masterId: request.masterId,
              masterVersion: request.masterVersion,
              assetId: request.assetId,
              operationId: request.operationId,
              requestFingerprint,
              subjectId: access.authorization.subjectId,
              action: "ESTABLISH",
              previousState: null,
              resultingState: "NOT_PUBLISHED",
              resultingVersion: 0,
              provenance: json(request.provenance),
              createdAt: new Date(request.createdAt),
            },
          });
          return { authority, replayed: false };
        }

        const authority = await tx.galleryPublicationAuthority.findUnique({
          where: { tenantId_id: { tenantId: access.tenantId, id: request.authorityId } },
        });
        if (!authority) throw new PublicationFault("NOT_FOUND");
        if (authority.assetId !== request.assetId || authority.masterId !== request.masterId
          || authority.masterVersion !== request.masterVersion) throw new PublicationFault("LINEAGE_INVALID");
        if (authority.version !== request.expectedVersion) {
          throw new PublicationFault("STALE_STATE", authority.version);
        }
        const expectedState: GalleryPublicationState =
          request.action === "PUBLISH" ? "NOT_PUBLISHED" : "PUBLISHED";
        const resultingState: GalleryPublicationState =
          request.action === "PUBLISH" ? "PUBLISHED" : "WITHDRAWN";
        if (authority.state !== expectedState) throw new PublicationFault("INVALID_TRANSITION");
        const resultingVersion = authority.version + 1;
        const updated = await tx.galleryPublicationAuthority.updateMany({
          where: {
            tenantId: access.tenantId,
            id: request.authorityId,
            version: request.expectedVersion,
            state: expectedState,
          },
          data: {
            state: resultingState,
            version: resultingVersion,
            updatedAt: new Date(request.createdAt),
          },
        });
        if (updated.count !== 1) throw new PublicationFault("STALE_STATE");
        await tx.galleryPublicationAuthorityEvent.create({
          data: {
            tenantId: access.tenantId,
            id: request.eventId,
            authorityId: request.authorityId,
            masterId: request.masterId,
            masterVersion: request.masterVersion,
            assetId: request.assetId,
            operationId: request.operationId,
            requestFingerprint,
            subjectId: access.authorization.subjectId,
            action: request.action,
            previousState: expectedState,
            resultingState,
            resultingVersion,
            provenance: json(request.provenance),
            createdAt: new Date(request.createdAt),
          },
        });
        return {
          authority: await tx.galleryPublicationAuthority.findUniqueOrThrow({
            where: { tenantId_id: { tenantId: access.tenantId, id: request.authorityId } },
          }),
          replayed: false,
        };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return success(await view(this.client, outcome.authority), outcome.replayed);
    } catch (error) {
      if (error instanceof PublicationFault) return failure(error.code, error.actualVersion);
      const code = prismaCode(error);
      if (code === "P2034") return failure("STALE_STATE");
      if (code === "P2003") return failure("LINEAGE_INVALID");
      if (code === "P2002") {
        try {
          const prior = await this.client.galleryPublicationAuthorityEvent.findUnique({
            where: { tenantId_operationId: { tenantId: access.tenantId, operationId: request.operationId } },
          });
          if (prior?.requestFingerprint === requestFingerprint) {
            const authority = await this.client.galleryPublicationAuthority.findUniqueOrThrow({
              where: { tenantId_id: { tenantId: access.tenantId, id: prior.authorityId } },
            });
            return success(await view(this.client, authority), true);
          }
          return failure(prior ? "IDEMPOTENCY_CONFLICT" : "INVALID_TRANSITION");
        } catch {
          return failure("PERSISTENCE_FAILURE");
        }
      }
      return failure("PERSISTENCE_FAILURE");
    }
  }
}

export class GalleryPublicationAuthorityService {
  constructor(private readonly repository: PrismaGalleryPublicationAuthorityRepository) {}

  read(access: GalleryAccess, assetId: string) {
    return this.repository.getByAsset(access, assetId);
  }

  decide(access: GalleryAccess, request: GalleryPublicationAuthorityRequest) {
    return this.repository.apply(access, request);
  }
}
