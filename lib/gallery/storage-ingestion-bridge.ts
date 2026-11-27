import { Prisma, type PrismaClient } from "@prisma/client";

import {
  createGalleryIngestionAttemptInTransaction,
  galleryIngestionAttemptFromRow,
  galleryIngestionRegistrationFailure,
  galleryIngestionRequestFingerprint,
  IngestionFault,
  type GalleryIngestionAttempt,
  type GalleryIngestionRegistration,
} from "./ingestion.ts";
import type { GalleryAccess } from "./repository.ts";
import type { GalleryStorageState } from "./storage.ts";

export type GalleryStorageIngestionBridgeFailureCode =
  | "INVALID_REQUEST"
  | "INVALID_METADATA"
  | "INTEGRITY_MISMATCH"
  | "STORAGE_REFERENCE_INVALID"
  | "STORAGE_NOT_VERIFIED"
  | "STORAGE_RECEIPT_MISMATCH"
  | "IDEMPOTENCY_CONFLICT"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "LINEAGE_INVALID"
  | "INVALID_TRANSITION"
  | "STALE_STATE"
  | "PERSISTENCE_FAILURE";

export type GalleryStorageIngestionBridgeResult =
  | Readonly<{ ok: true; value: GalleryIngestionAttempt; replayed: boolean }>
  | Readonly<{
      ok: false;
      code: GalleryStorageIngestionBridgeFailureCode;
      storageState?: GalleryStorageState;
    }>;

export type GalleryStorageIngestionBridgeRequest = Readonly<{
  storageOperationId: string;
  ingestion: GalleryIngestionRegistration;
}>;

class BridgeFault extends Error {
  constructor(
    readonly code: GalleryStorageIngestionBridgeFailureCode,
    readonly storageState?: GalleryStorageState,
  ) {
    super(code);
  }
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const failure = (
  code: GalleryStorageIngestionBridgeFailureCode,
  storageState?: GalleryStorageState,
): GalleryStorageIngestionBridgeResult => Object.freeze({
  ok: false,
  code,
  ...(storageState === undefined ? {} : { storageState }),
});

const receiptMatches = (
  storage: {
    storageReference: string | null;
    observedChecksum: string | null;
    observedMimeType: string | null;
    observedByteSize: bigint | null;
    verificationEvidence: Prisma.JsonValue | null;
    verifiedAt: Date | null;
    declaredFilename: string | null;
  },
  input: GalleryIngestionRegistration,
): boolean => storage.storageReference !== null
  && storage.observedChecksum !== null
  && storage.observedMimeType !== null
  && storage.observedByteSize !== null
  && storage.verificationEvidence !== null
  && storage.verifiedAt !== null
  && storage.storageReference === input.asset.storageReference
  && storage.observedChecksum === input.asset.checksum
  && storage.observedMimeType === input.asset.mimeType
  && storage.observedByteSize === input.asset.byteSize
  && (storage.declaredFilename ?? undefined) === input.declaredFilename;

export class PrismaGalleryStorageIngestionBridge {
  constructor(private readonly client: PrismaClient) {}

  async bridge(
    access: GalleryAccess,
    request: GalleryStorageIngestionBridgeRequest,
  ): Promise<GalleryStorageIngestionBridgeResult> {
    if (!ID.test(request.storageOperationId)) return failure("INVALID_REQUEST");
    const invalid = galleryIngestionRegistrationFailure(access, request.ingestion);
    if (invalid) return failure(invalid);
    const fingerprint = galleryIngestionRequestFingerprint(
      request.ingestion,
      request.storageOperationId,
    );
    try {
      return await this.client.$transaction(async (tx) => {
        const storage = await tx.galleryStorageOperation.findUnique({
          where: {
            tenantId_id: {
              tenantId: access.tenantId,
              id: request.storageOperationId,
            },
          },
        });
        if (!storage) throw new BridgeFault("NOT_FOUND");
        if (storage.state !== "VERIFIED") {
          throw new BridgeFault("STORAGE_NOT_VERIFIED", storage.state as GalleryStorageState);
        }

        const existing = await tx.galleryIngestionAttempt.findUnique({
          where: {
            tenantId_storageOperationId: {
              tenantId: access.tenantId,
              storageOperationId: request.storageOperationId,
            },
          },
        });
        if (existing) {
          if (existing.requestFingerprint !== fingerprint) {
            throw new BridgeFault("IDEMPOTENCY_CONFLICT");
          }
          const value = galleryIngestionAttemptFromRow(existing);
          return Object.freeze({ ok: true as const, value, replayed: true });
        }

        if (!receiptMatches(storage, request.ingestion)) {
          throw new BridgeFault("STORAGE_RECEIPT_MISMATCH");
        }
        const value = await createGalleryIngestionAttemptInTransaction(
          tx,
          access,
          request.ingestion,
          request.storageOperationId,
        );
        return Object.freeze({ ok: true as const, value, replayed: false });
      });
    } catch (error) {
      if (error instanceof BridgeFault) return failure(error.code, error.storageState);
      if (error instanceof IngestionFault) return failure(error.code);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const existing = await this.client.galleryIngestionAttempt.findUnique({
          where: {
            tenantId_storageOperationId: {
              tenantId: access.tenantId,
              storageOperationId: request.storageOperationId,
            },
          },
        });
        if (existing?.requestFingerprint === fingerprint) {
          const value = galleryIngestionAttemptFromRow(existing);
          return Object.freeze({ ok: true, value, replayed: true });
        }
        return failure("IDEMPOTENCY_CONFLICT");
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
        return failure("LINEAGE_INVALID");
      }
      return failure("PERSISTENCE_FAILURE");
    }
  }
}
