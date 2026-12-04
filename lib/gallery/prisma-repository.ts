import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";

import { authorize } from "../domain/authorization.ts";
import { authorityEvidenceFieldsAreValid } from "../domain/authority-evidence.ts";
import type { AssetEvidenceReference, EditorAssetIdentity, EditorAssetQualification, EditorAssetRightsAssessment } from "../domain/editor-assets.ts";
import { decodePersistedRightsAssessment, nrdcRightsAssessmentIsValid } from "../domain/rights.ts";
import {
  galleryAssetRecordIsStructurallyValid,
  galleryQualificationCoverageKey,
  type GalleryAccess,
  type GalleryAssetLineageRecord,
  type GalleryAssetRecord,
  type GalleryDerivativeRecord,
  type GalleryDesignRecord,
  type GalleryFailureCode,
  type GalleryMasterRecord,
  type GalleryMasterVersionRecord,
  type GalleryQualificationRecord,
  type GalleryRepository,
  type GalleryResult,
  type GalleryRightsRecord,
} from "./repository.ts";

type Client = PrismaClient | Prisma.TransactionClient;
type VersionRow = Readonly<{
  tenantId: string;
  masterId: string;
  version: number;
  versionRef: string;
  lifecycle: string;
  provenance: Prisma.JsonValue;
  createdAt: Date;
}>;

class TransitionFailure extends Error {
  constructor(readonly kind: "STALE" | "INVALID_LINEAGE") {
    super(kind);
  }
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const validId = (value: string): boolean => ID.test(value);
const validDate = (value: string): boolean => Number.isFinite(Date.parse(value));
const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const success = <T>(value: T): GalleryResult<T> => Object.freeze({ ok: true, value });
const failure = (
  code: GalleryFailureCode,
  versions?: { expectedVersion?: number; actualVersion?: number },
): GalleryResult<never> => Object.freeze({ ok: false, code, ...versions });
const permitted = (access: GalleryAccess): boolean =>
  validId(access.tenantId)
  && validId(access.authorization.subjectId)
  && authorize(access.authorization, "custom-shop.operate").allowed;
const scoped = (access: GalleryAccess, tenantId: string): boolean =>
  permitted(access) && access.tenantId === tenantId;
const prismaCode = (error: unknown): string | undefined =>
  error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
const identityKeys = [
  "designId", "nationalEditionId", "productionMasterId", "productionMasterVersion",
  "derivativeId", "assetId", "providerQualificationReferenceId",
] as const;
const sameIdentity = (left: EditorAssetIdentity, right: EditorAssetIdentity): boolean =>
  identityKeys.every((key) => left[key] === right[key]);
const validProduct = (product: EditorAssetQualification["product"]): boolean =>
  [product.catalogProductId, product.productionConfigurationId, product.productionMethodId].every(validId)
  && [product.variantId, product.nationalEditionId, product.productionSurfaceId]
    .every((value) => value === undefined || validId(value));
const rightsFromRow = (row: {
  id: string; masterId: string; masterVersion: number; assessment: Prisma.JsonValue; createdAt: Date;
}): GalleryRightsRecord | undefined => {
  const value = decodePersistedRightsAssessment(row.assessment);
  return value ? Object.freeze({
  assessmentId: row.id,
  masterId: row.masterId,
  masterVersion: row.masterVersion,
  value,
  createdAt: row.createdAt.toISOString(),
  }) : undefined;
};
const qualificationFromRow = (row: {
  id: string; masterId: string; masterVersion: number; coverageKey: string;
  qualification: Prisma.JsonValue; createdAt: Date;
}): GalleryQualificationRecord => Object.freeze({
  qualificationId: row.id,
  masterId: row.masterId,
  masterVersion: row.masterVersion,
  coverageKey: row.coverageKey,
  value: row.qualification as unknown as EditorAssetQualification,
  createdAt: row.createdAt.toISOString(),
});

const designFromRow = (row: { tenantId: string; id: string; createdAt: Date }): GalleryDesignRecord =>
  Object.freeze({ tenantId: row.tenantId, designId: row.id, createdAt: row.createdAt.toISOString() });
const masterFromRow = (row: {
  tenantId: string; id: string; designId: string; nationalEditionId: string | null;
  currentVersion: number; createdAt: Date;
}): GalleryMasterRecord => Object.freeze({
  tenantId: row.tenantId,
  masterId: row.id,
  designId: row.designId,
  nationalEditionId: row.nationalEditionId ?? undefined,
  currentVersion: row.currentVersion,
  createdAt: row.createdAt.toISOString(),
});
const versionFromRow = (row: VersionRow): GalleryMasterVersionRecord => Object.freeze({
  tenantId: row.tenantId,
  masterId: row.masterId,
  version: row.version,
  versionRef: row.versionRef,
  lifecycle: row.lifecycle as GalleryMasterVersionRecord["lifecycle"],
  provenance: row.provenance as AssetEvidenceReference,
  createdAt: row.createdAt.toISOString(),
});
const derivativeFromRow = (row: {
  tenantId: string; id: string; masterId: string; masterVersion: number;
  provenance: Prisma.JsonValue; createdAt: Date;
}): GalleryDerivativeRecord => Object.freeze({
  tenantId: row.tenantId,
  derivativeId: row.id,
  masterId: row.masterId,
  masterVersion: row.masterVersion,
  provenance: row.provenance as AssetEvidenceReference,
  createdAt: row.createdAt.toISOString(),
});

export async function registerGalleryAsset(
  client: Client,
  access: GalleryAccess,
  record: GalleryAssetRecord,
): Promise<GalleryResult<GalleryAssetRecord>> {
  if (!permitted(access)) return failure("FORBIDDEN");
  if (!scoped(access, record.tenantId)) return failure("FORBIDDEN");
  if (!galleryAssetRecordIsStructurallyValid(record) || !authorityEvidenceFieldsAreValid(record.provenance)
    || !validDate(record.createdAt)) return failure("INVALID_STATE");
  try {
    const version = await client.galleryMasterVersion.findUnique({
      where: {
        tenantId_masterId_version: {
          tenantId: access.tenantId,
          masterId: record.identity.productionMasterId,
          version: record.masterVersion,
        },
      },
      include: { master: true },
    });
    if (!version
      || version.versionRef !== record.identity.productionMasterVersion
      || version.master.designId !== record.identity.designId
      || (version.master.nationalEditionId ?? undefined) !== record.identity.nationalEditionId) {
      return failure("INVALID_LINEAGE");
    }
    if ((record.role === "PRODUCTION_MASTER" && record.identity.derivativeId)
      || (record.role === "METHOD_DERIVATIVE" && !record.identity.derivativeId)) {
      return failure("INVALID_LINEAGE");
    }
    const row = await client.galleryAsset.create({
      data: {
        tenantId: record.tenantId,
        id: record.identity.assetId,
        masterId: record.identity.productionMasterId,
        masterVersion: record.masterVersion,
        derivativeId: record.identity.derivativeId,
        role: record.role,
        checksum: record.checksum,
        mimeType: record.mimeType,
        byteSize: record.byteSize,
        storageReference: record.storageReference,
        provenance: json(record.provenance),
        createdAt: new Date(record.createdAt),
      },
    });
    return success(Object.freeze({ ...record, createdAt: row.createdAt.toISOString() }));
  } catch (error) {
    const code = prismaCode(error);
    return failure(code === "P2002" ? "DUPLICATE_IDENTITY"
      : code === "P2003" ? "INVALID_LINEAGE" : "DATABASE_FAILURE");
  }
}
export class PrismaGalleryRepository implements GalleryRepository {
  constructor(private readonly client: PrismaClient) {}

  async createDesign(access: GalleryAccess, record: GalleryDesignRecord): Promise<GalleryResult<GalleryDesignRecord>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!scoped(access, record.tenantId)) return failure("FORBIDDEN");
    if (!validId(record.designId) || !validDate(record.createdAt)) return failure("INVALID_STATE");
    try {
      const row = await this.client.galleryDesign.create({
        data: { tenantId: record.tenantId, id: record.designId, createdAt: new Date(record.createdAt) },
      });
      return success(designFromRow(row));
    } catch (error) {
      return failure(prismaCode(error) === "P2002" ? "DUPLICATE_IDENTITY" : "DATABASE_FAILURE");
    }
  }

  async createMaster(access: GalleryAccess, record: GalleryMasterRecord): Promise<GalleryResult<GalleryMasterRecord>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!scoped(access, record.tenantId)) return failure("FORBIDDEN");
    if (![record.masterId, record.designId].every(validId)
      || (record.nationalEditionId !== undefined && !validId(record.nationalEditionId))
      || record.currentVersion !== 0 || !validDate(record.createdAt)) return failure("INVALID_STATE");
    try {
      const row = await this.client.galleryProductionMaster.create({
        data: {
          tenantId: record.tenantId,
          id: record.masterId,
          designId: record.designId,
          nationalEditionId: record.nationalEditionId,
          currentVersion: 0,
          createdAt: new Date(record.createdAt),
        },
      });
      return success(masterFromRow(row));
    } catch (error) {
      const code = prismaCode(error);
      return failure(code === "P2002" ? "DUPLICATE_IDENTITY"
        : code === "P2003" ? "INVALID_LINEAGE" : "DATABASE_FAILURE");
    }
  }

  private async currentVersion(tenantId: string, masterId: string): Promise<number | undefined> {
    const row = await this.client.galleryProductionMaster.findUnique({
      where: { tenantId_id: { tenantId, id: masterId } },
      select: { currentVersion: true },
    });
    return row?.currentVersion;
  }

  private async advanceVersion(
    access: GalleryAccess,
    expectedVersion: number,
    record: GalleryMasterVersionRecord,
  ): Promise<GalleryResult<GalleryMasterVersionRecord>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!scoped(access, record.tenantId)) return failure("FORBIDDEN");
    if (!validId(record.masterId) || !validId(record.versionRef)
      || !authorityEvidenceFieldsAreValid(record.provenance) || !validDate(record.createdAt)
      || expectedVersion < 0 || record.version !== expectedVersion + 1 || record.lifecycle !== "ACTIVE") {
      return failure("INVALID_STATE");
    }
    const initialVersion = await this.currentVersion(access.tenantId, record.masterId);
    if (initialVersion === undefined) {
      return failure("STALE_VERSION", { expectedVersion, actualVersion: undefined });
    }
    try {
      const row = await this.client.$transaction(async (tx) => {
        const created = await tx.galleryMasterVersion.create({
          data: {
            tenantId: record.tenantId,
            masterId: record.masterId,
            version: record.version,
            versionRef: record.versionRef,
            lifecycle: record.lifecycle,
            provenance: json(record.provenance),
            createdAt: new Date(record.createdAt),
          },
        });
        const changed = await tx.galleryProductionMaster.updateMany({
          where: { tenantId: access.tenantId, id: record.masterId, currentVersion: expectedVersion },
          data: { currentVersion: record.version },
        });
        if (changed.count !== 1) throw new TransitionFailure("STALE");
        if (expectedVersion > 0) {
          const superseded = await tx.galleryMasterVersion.updateMany({
            where: {
              tenantId: access.tenantId,
              masterId: record.masterId,
              version: expectedVersion,
              lifecycle: "ACTIVE",
            },
            data: { lifecycle: "SUPERSEDED" },
          });
          if (superseded.count !== 1) throw new TransitionFailure("INVALID_LINEAGE");
        }
        return created;
      });
      return success(versionFromRow(row));
    } catch (error) {
      if (error instanceof TransitionFailure && error.kind === "INVALID_LINEAGE") {
        return failure("INVALID_LINEAGE");
      }
      const actualVersion = await this.currentVersion(access.tenantId, record.masterId);
      if (error instanceof TransitionFailure || prismaCode(error) === "P2034"
        || (actualVersion !== undefined && actualVersion !== expectedVersion)) {
        return failure("STALE_VERSION", { expectedVersion, actualVersion });
      }
      const code = prismaCode(error);
      return failure(code === "P2002" ? "DUPLICATE_IDENTITY"
        : code === "P2003" ? "INVALID_LINEAGE" : "DATABASE_FAILURE");
    }
  }
  createMasterVersion(
    access: GalleryAccess,
    expectedVersion: number,
    record: GalleryMasterVersionRecord,
  ): Promise<GalleryResult<GalleryMasterVersionRecord>> {
    return this.advanceVersion(access, expectedVersion, record);
  }

  supersedeMasterVersion(
    access: GalleryAccess,
    expectedVersion: number,
    replacement: GalleryMasterVersionRecord,
  ): Promise<GalleryResult<GalleryMasterVersionRecord>> {
    if (expectedVersion < 1) return Promise.resolve(failure("INVALID_STATE"));
    return this.advanceVersion(access, expectedVersion, replacement);
  }

  async getMasterVersion(
    access: GalleryAccess,
    masterId: string,
    version: number,
  ): Promise<GalleryResult<GalleryMasterVersionRecord>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(masterId) || version < 1) return failure("INVALID_STATE");
    try {
      const row = await this.client.galleryMasterVersion.findUnique({
        where: { tenantId_masterId_version: { tenantId: access.tenantId, masterId, version } },
      });
      return row ? success(versionFromRow(row)) : failure("NOT_FOUND");
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }

  async getCurrentMasterVersion(
    access: GalleryAccess,
    masterId: string,
  ): Promise<GalleryResult<GalleryMasterVersionRecord>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(masterId)) return failure("INVALID_STATE");
    try {
      const master = await this.client.galleryProductionMaster.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: masterId } },
      });
      if (!master) return failure("NOT_FOUND");
      if (master.currentVersion < 1) return failure("INVALID_STATE");
      const row = await this.client.galleryMasterVersion.findUnique({
        where: {
          tenantId_masterId_version: {
            tenantId: access.tenantId,
            masterId,
            version: master.currentVersion,
          },
        },
      });
      return row?.lifecycle === "ACTIVE" ? success(versionFromRow(row)) : failure("INVALID_STATE");
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }

  async listMasterVersions(
    access: GalleryAccess,
    masterId: string,
  ): Promise<GalleryResult<readonly GalleryMasterVersionRecord[]>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(masterId)) return failure("INVALID_STATE");
    try {
      const master = await this.client.galleryProductionMaster.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: masterId } },
        select: { id: true },
      });
      if (!master) return failure("NOT_FOUND");
      const rows = await this.client.galleryMasterVersion.findMany({
        where: { tenantId: access.tenantId, masterId },
        orderBy: [{ version: "asc" }, { versionRef: "asc" }],
      });
      return success(Object.freeze(rows.map(versionFromRow)));
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }

  async createDerivative(
    access: GalleryAccess,
    record: GalleryDerivativeRecord,
  ): Promise<GalleryResult<GalleryDerivativeRecord>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!scoped(access, record.tenantId)) return failure("FORBIDDEN");
    if (![record.derivativeId, record.masterId].every(validId) || record.masterVersion < 1
      || !authorityEvidenceFieldsAreValid(record.provenance) || !validDate(record.createdAt)) return failure("INVALID_STATE");
    try {
      const row = await this.client.galleryDerivative.create({
        data: {
          tenantId: record.tenantId,
          id: record.derivativeId,
          masterId: record.masterId,
          masterVersion: record.masterVersion,
          provenance: json(record.provenance),
          createdAt: new Date(record.createdAt),
        },
      });
      return success(derivativeFromRow(row));
    } catch (error) {
      const code = prismaCode(error);
      return failure(code === "P2002" ? "DUPLICATE_IDENTITY"
        : code === "P2003" ? "INVALID_LINEAGE" : "DATABASE_FAILURE");
    }
  }

  registerAsset(access: GalleryAccess, record: GalleryAssetRecord): Promise<GalleryResult<GalleryAssetRecord>> {
    return registerGalleryAsset(this.client, access, record);
  }
  async getAssetLineage(
    access: GalleryAccess,
    assetId: string,
  ): Promise<GalleryResult<GalleryAssetLineageRecord>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(assetId)) return failure("INVALID_STATE");
    try {
      const row = await this.client.galleryAsset.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: assetId } },
        include: {
          derivative: true,
          masterVersionRecord: { include: { master: { include: { design: true } } } },
        },
      });
      if (!row) return failure("NOT_FOUND");
      const version = row.masterVersionRecord;
      const master = version.master;
      const identity = Object.freeze({
        designId: master.designId,
        nationalEditionId: master.nationalEditionId ?? undefined,
        productionMasterId: master.id,
        productionMasterVersion: version.versionRef,
        derivativeId: row.derivativeId ?? undefined,
        assetId: row.id,
      });
      const asset: GalleryAssetRecord = Object.freeze({
        tenantId: row.tenantId,
        identity,
        masterVersion: row.masterVersion,
        role: row.role as GalleryAssetRecord["role"],
        checksum: row.checksum,
        mimeType: row.mimeType,
        byteSize: row.byteSize,
        storageReference: row.storageReference,
        provenance: row.provenance as AssetEvidenceReference,
        createdAt: row.createdAt.toISOString(),
      });
      return success(Object.freeze({
        design: designFromRow(master.design),
        master: masterFromRow(master),
        version: versionFromRow(version),
        derivative: row.derivative ? derivativeFromRow(row.derivative) : undefined,
        asset,
      }));
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }

  async recordRights(
    access: GalleryAccess,
    record: GalleryRightsRecord,
  ): Promise<GalleryResult<GalleryRightsRecord>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    const value = record?.value;
    if (!value || typeof value !== "object" || !value.identity || typeof value.identity !== "object") {
      return failure("INVALID_STATE");
    }
    if (!nrdcRightsAssessmentIsValid(value) || value.tenantId !== access.tenantId || !validId(record.assessmentId)
      || !validId(record.masterId) || record.masterVersion < 1
      || !["EDITOR_REUSE", "CUSTOMER_PRESENTATION"].includes(value.purpose)
      || !value.provenance || !authorityEvidenceFieldsAreValid(value.provenance) || !validDate(record.createdAt)
      || !Array.isArray(value.requiredConsentPurposes) || !Array.isArray(value.consent)
      || value.consent.some((item) => !item || typeof item !== "object"
        || !validDate(item.decidedAt) || !validId(item.policyVersion)
        || !["GRANTED", "REVOKED"].includes(item.status))) return failure("INVALID_STATE");
    const lineage = await this.getAssetLineage(access, value.identity.assetId ?? "");
    if (!lineage.ok) return failure(lineage.code === "FORBIDDEN" ? "FORBIDDEN" : "INVALID_LINEAGE");
    if (record.masterId !== lineage.value.master.masterId
      || record.masterVersion !== lineage.value.version.version
      || !sameIdentity(value.identity, lineage.value.asset.identity)) return failure("INVALID_LINEAGE");
    try {
      const row = await this.client.galleryRightsAssessment.create({
        data: {
          tenantId: access.tenantId,
          id: record.assessmentId,
          masterId: record.masterId,
          masterVersion: record.masterVersion,
          assetId: value.identity.assetId!,
          purpose: value.purpose,
          decision: value.usageDecision,
          assessment: json(value),
          provenance: json(value.provenance),
          createdAt: new Date(record.createdAt),
        },
      });
      return success(rightsFromRow(row)!);
    } catch (error) {
      const code = prismaCode(error);
      return failure(code === "P2002" ? "DUPLICATE_IDENTITY"
        : code === "P2003" ? "INVALID_LINEAGE" : "DATABASE_FAILURE");
    }
  }

  async getRightsAssessment(
    access: GalleryAccess,
    assessmentId: string,
  ): Promise<GalleryResult<GalleryRightsRecord>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(assessmentId)) return failure("INVALID_STATE");
    try {
      const row = await this.client.galleryRightsAssessment.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: assessmentId } },
      });
      if (!row) return failure("NOT_FOUND");
      const decoded = rightsFromRow(row);
      return decoded ? success(decoded) : failure("INVALID_STATE");
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }

  async listRightsAssessments(
    access: GalleryAccess,
    assetId: string,
    purpose: EditorAssetRightsAssessment["purpose"],
  ): Promise<GalleryResult<readonly GalleryRightsRecord[]>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(assetId) || !["EDITOR_REUSE", "CUSTOMER_PRESENTATION"].includes(purpose)) {
      return failure("INVALID_STATE");
    }
    const lineage = await this.getAssetLineage(access, assetId);
    if (!lineage.ok) return lineage;
    try {
      const rows = await this.client.galleryRightsAssessment.findMany({
        where: {
          tenantId: access.tenantId,
          assetId,
          purpose: { in: purpose === "EDITOR_REUSE" ? [purpose, "EDITOR_REFERENCE"] : [purpose] },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      const decoded = rows.map(rightsFromRow).filter((item): item is GalleryRightsRecord => !!item);
      return success(Object.freeze(decoded));
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }

  async recordQualification(
    access: GalleryAccess,
    record: GalleryQualificationRecord,
  ): Promise<GalleryResult<GalleryQualificationRecord>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    const value = record?.value;
    if (!value || typeof value !== "object" || !value.identity || typeof value.identity !== "object"
      || !value.product || typeof value.product !== "object") return failure("INVALID_STATE");
    const expectedCoverage = galleryQualificationCoverageKey(value.identity, value.product);
    if (value.tenantId !== access.tenantId || !validId(record.qualificationId)
      || !validId(record.masterId) || record.masterVersion < 1
      || !["QUALIFIED", "INCOMPATIBLE", "REVIEW_REQUIRED", "UNKNOWN", "SUPERSEDED"].includes(value.status)
      || !validProduct(value.product) || !value.provenance || !authorityEvidenceFieldsAreValid(value.provenance)
      || !validDate(record.createdAt) || record.coverageKey !== expectedCoverage) {
      return failure("INVALID_STATE");
    }
    const lineage = await this.getAssetLineage(access, value.identity.assetId ?? "");
    if (!lineage.ok) return failure(lineage.code === "FORBIDDEN" ? "FORBIDDEN" : "INVALID_LINEAGE");
    if (record.masterId !== lineage.value.master.masterId
      || record.masterVersion !== lineage.value.version.version
      || !sameIdentity(value.identity, lineage.value.asset.identity)) return failure("INVALID_LINEAGE");
    try {
      const row = await this.client.galleryQualification.create({
        data: {
          tenantId: access.tenantId,
          id: record.qualificationId,
          masterId: record.masterId,
          masterVersion: record.masterVersion,
          assetId: value.identity.assetId!,
          status: value.status,
          coverageKey: record.coverageKey,
          qualification: json(value),
          provenance: json(value.provenance),
          createdAt: new Date(record.createdAt),
        },
      });
      return success(qualificationFromRow(row));
    } catch (error) {
      const code = prismaCode(error);
      return failure(code === "P2002" ? "DUPLICATE_IDENTITY"
        : code === "P2003" ? "INVALID_LINEAGE" : "DATABASE_FAILURE");
    }
  }

  async getQualification(
    access: GalleryAccess,
    qualificationId: string,
  ): Promise<GalleryResult<GalleryQualificationRecord>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(qualificationId)) return failure("INVALID_STATE");
    try {
      const row = await this.client.galleryQualification.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: qualificationId } },
      });
      return row ? success(qualificationFromRow(row)) : failure("NOT_FOUND");
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }

  async listQualifications(
    access: GalleryAccess,
    assetId: string,
  ): Promise<GalleryResult<readonly GalleryQualificationRecord[]>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(assetId)) return failure("INVALID_STATE");
    const lineage = await this.getAssetLineage(access, assetId);
    if (!lineage.ok) return lineage;
    try {
      const rows = await this.client.galleryQualification.findMany({
        where: { tenantId: access.tenantId, assetId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      return success(Object.freeze(rows.map(qualificationFromRow)));
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }
}

export type GalleryCustomerPresentationState = "DRAFT" | "READY" | "RETIRED";
export type GalleryCustomerPresentationAction =
  | "ESTABLISH"
  | "UPDATE_METADATA"
  | "MARK_READY"
  | "RETIRE";
export type GalleryCustomerPresentationMetadata = Readonly<{
  title: string;
  shortLabel?: string;
  caption?: string;
  accessibilityKind: "INFORMATIVE" | "DECORATIVE";
  altText?: string;
  role: "PRIMARY" | "DETAIL" | "ALTERNATE";
  groupKey?: string;
  displayOrder: number;
  locale: string;
}>;
export type GalleryCustomerPresentationRecord = GalleryCustomerPresentationMetadata & Readonly<{
  tenantId: string;
  presentationId: string;
  mediaId: string;
  masterId: string;
  masterVersion: number;
  assetId: string;
  state: GalleryCustomerPresentationState;
  version: number;
  createdAt: string;
  updatedAt: string;
}>;
export type GalleryCustomerPresentationEventRecord = Readonly<{
  tenantId: string;
  eventId: string;
  presentationId: string;
  masterId: string;
  masterVersion: number;
  assetId: string;
  operationId: string;
  requestFingerprint: string;
  subjectId: string;
  action: GalleryCustomerPresentationAction;
  previousState?: GalleryCustomerPresentationState;
  resultingState: GalleryCustomerPresentationState;
  previousVersion?: number;
  resultingVersion: number;
  metadataSnapshot: GalleryCustomerPresentationMetadata;
  provenance: AssetEvidenceReference;
  createdAt: string;
}>;
export type GalleryCustomerPresentationView = Readonly<{
  presentation: GalleryCustomerPresentationRecord;
  history: readonly GalleryCustomerPresentationEventRecord[];
}>;
export type GalleryCustomerPresentationRequest = Readonly<{
  presentationId: string;
  eventId: string;
  operationId: string;
  mediaId: string;
  masterId: string;
  masterVersion: number;
  assetId: string;
  expectedVersion: number;
  action: GalleryCustomerPresentationAction;
  metadata: GalleryCustomerPresentationMetadata;
  provenance: AssetEvidenceReference;
  createdAt: string;
}>;
export type GalleryCustomerPresentationLineageLookup = Readonly<{
  assetId: string;
  masterId: string;
  masterVersion: number;
}>;
export type GalleryCustomerPresentationFailureCode =
  | "INVALID_REQUEST"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "LINEAGE_INVALID"
  | "INVALID_TRANSITION"
  | "STALE_STATE"
  | "IDEMPOTENCY_CONFLICT"
  | "PERSISTENCE_FAILURE";
export type GalleryCustomerPresentationResult<T> =
  | Readonly<{ ok: true; value: T; replayed?: boolean }>
  | Readonly<{
      ok: false;
      code: GalleryCustomerPresentationFailureCode;
      actualVersion?: number;
    }>;

type PresentationRow = Awaited<
  ReturnType<PrismaClient["galleryCustomerPresentation"]["findFirstOrThrow"]>
>;
type PresentationEventRow = Awaited<
  ReturnType<PrismaClient["galleryCustomerPresentationEvent"]["findFirstOrThrow"]>
>;

class PresentationFault extends Error {
  constructor(
    readonly code: GalleryCustomerPresentationFailureCode,
    readonly actualVersion?: number,
  ) {
    super(code);
  }
}

const presentationFailure = (
  code: GalleryCustomerPresentationFailureCode,
  actualVersion?: number,
): GalleryCustomerPresentationResult<never> => Object.freeze({ ok: false, code, ...{
  ...(actualVersion === undefined ? {} : { actualVersion }),
} });
const optionalText = (value: string | undefined, maximum: number): boolean =>
  value === undefined || (value.trim().length > 0 && value.length <= maximum);
const validPresentationMetadata = (value: GalleryCustomerPresentationMetadata): boolean =>
  !!value && value.title.trim().length > 0 && value.title.length <= 200
  && optionalText(value.shortLabel, 100) && optionalText(value.caption, 1000)
  && optionalText(value.groupKey, 128)
  && value.locale.trim().length > 0 && value.locale.length <= 35
  && Number.isSafeInteger(value.displayOrder) && value.displayOrder >= 0
  && ["PRIMARY", "DETAIL", "ALTERNATE"].includes(value.role)
  && ((value.accessibilityKind === "INFORMATIVE"
    && typeof value.altText === "string" && value.altText.trim().length > 0 && value.altText.length <= 500)
    || (value.accessibilityKind === "DECORATIVE"
      && (value.altText === undefined || value.altText === "")));
const presentationMetadataFromRow = (row: PresentationRow): GalleryCustomerPresentationMetadata =>
  Object.freeze({
    title: row.title,
    shortLabel: row.shortLabel ?? undefined,
    caption: row.caption ?? undefined,
    accessibilityKind: row.accessibilityKind as GalleryCustomerPresentationMetadata["accessibilityKind"],
    altText: row.altText ?? undefined,
    role: row.role as GalleryCustomerPresentationMetadata["role"],
    groupKey: row.groupKey ?? undefined,
    displayOrder: row.displayOrder,
    locale: row.locale,
  });
const presentationFromRow = (row: PresentationRow): GalleryCustomerPresentationRecord =>
  Object.freeze({
    tenantId: row.tenantId,
    presentationId: row.id,
    mediaId: row.mediaId,
    masterId: row.masterId,
    masterVersion: row.masterVersion,
    assetId: row.assetId,
    state: row.state as GalleryCustomerPresentationState,
    version: row.version,
    ...presentationMetadataFromRow(row),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
const presentationEventFromRow = (
  row: PresentationEventRow,
): GalleryCustomerPresentationEventRecord => Object.freeze({
  tenantId: row.tenantId,
  eventId: row.id,
  presentationId: row.presentationId,
  masterId: row.masterId,
  masterVersion: row.masterVersion,
  assetId: row.assetId,
  operationId: row.operationId,
  requestFingerprint: row.requestFingerprint,
  subjectId: row.subjectId,
  action: row.action as GalleryCustomerPresentationAction,
  previousState: row.previousState as GalleryCustomerPresentationState | undefined,
  resultingState: row.resultingState as GalleryCustomerPresentationState,
  previousVersion: row.previousVersion ?? undefined,
  resultingVersion: row.resultingVersion,
  metadataSnapshot: row.metadataSnapshot as unknown as GalleryCustomerPresentationMetadata,
  provenance: row.provenance as unknown as AssetEvidenceReference,
  createdAt: row.createdAt.toISOString(),
});
const validPresentationRequest = (request: GalleryCustomerPresentationRequest): boolean =>
  !!request && [request.presentationId, request.eventId, request.operationId, request.mediaId,
    request.masterId, request.assetId].every(validId)
  && Number.isSafeInteger(request.masterVersion) && request.masterVersion > 0
  && Number.isSafeInteger(request.expectedVersion) && request.expectedVersion >= 0
  && ["ESTABLISH", "UPDATE_METADATA", "MARK_READY", "RETIRE"].includes(request.action)
  && validPresentationMetadata(request.metadata)
  && authorityEvidenceFieldsAreValid(request.provenance) && validDate(request.createdAt)
  && (request.action !== "ESTABLISH" || request.expectedVersion === 0);
const presentationFingerprint = (
  tenantId: string,
  subjectId: string,
  request: GalleryCustomerPresentationRequest,
): string => createHash("sha256").update(JSON.stringify({ tenantId, subjectId, ...request })).digest("hex");
const samePresentationMetadata = (
  left: GalleryCustomerPresentationMetadata,
  right: GalleryCustomerPresentationMetadata,
): boolean => JSON.stringify(left) === JSON.stringify(right);
const presentationView = async (
  client: Client,
  row: PresentationRow,
): Promise<GalleryCustomerPresentationView> => {
  const history = await client.galleryCustomerPresentationEvent.findMany({
    where: { tenantId: row.tenantId, presentationId: row.id },
    orderBy: [{ resultingVersion: "asc" }, { id: "asc" }],
  });
  return Object.freeze({
    presentation: presentationFromRow(row),
    history: Object.freeze(history.map(presentationEventFromRow)),
  });
};

export class PrismaGalleryCustomerPresentationRepository {
  constructor(private readonly client: PrismaClient) {}

  async read(
    access: GalleryAccess,
    presentationId: string,
  ): Promise<GalleryCustomerPresentationResult<GalleryCustomerPresentationView>> {
    if (!permitted(access)) return presentationFailure("FORBIDDEN");
    if (!validId(presentationId)) return presentationFailure("INVALID_REQUEST");
    try {
      const row = await this.client.galleryCustomerPresentation.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: presentationId } },
      });
      return row
        ? Object.freeze({ ok: true, value: await presentationView(this.client, row) })
        : presentationFailure("NOT_FOUND");
    } catch {
      return presentationFailure("PERSISTENCE_FAILURE");
    }
  }

  async readByExactLineage(
    access: GalleryAccess,
    lineage: GalleryCustomerPresentationLineageLookup,
  ): Promise<GalleryCustomerPresentationResult<GalleryCustomerPresentationView>> {
    if (!permitted(access)) return presentationFailure("FORBIDDEN");
    if (!lineage || !validId(lineage.assetId) || !validId(lineage.masterId)
      || !Number.isSafeInteger(lineage.masterVersion) || lineage.masterVersion < 1) {
      return presentationFailure("INVALID_REQUEST");
    }
    try {
      const row = await this.client.galleryCustomerPresentation.findUnique({
        where: {
          tenantId_assetId_masterId_masterVersion: {
            tenantId: access.tenantId,
            assetId: lineage.assetId,
            masterId: lineage.masterId,
            masterVersion: lineage.masterVersion,
          },
        },
      });
      return row
        ? Object.freeze({ ok: true, value: await presentationView(this.client, row) })
        : presentationFailure("NOT_FOUND");
    } catch {
      return presentationFailure("PERSISTENCE_FAILURE");
    }
  }

  async apply(
    access: GalleryAccess,
    request: GalleryCustomerPresentationRequest,
  ): Promise<GalleryCustomerPresentationResult<GalleryCustomerPresentationView>> {
    if (!permitted(access)) return presentationFailure("FORBIDDEN");
    if (!validPresentationRequest(request)) return presentationFailure("INVALID_REQUEST");
    const requestFingerprint = presentationFingerprint(
      access.tenantId,
      access.authorization.subjectId,
      request,
    );
    try {
      const outcome = await this.client.$transaction(async (tx) => {
        const priorOperation = await tx.galleryCustomerPresentationEvent.findUnique({
          where: { tenantId_operationId: { tenantId: access.tenantId, operationId: request.operationId } },
        });
        if (priorOperation) {
          if (priorOperation.requestFingerprint !== requestFingerprint) {
            throw new PresentationFault("IDEMPOTENCY_CONFLICT");
          }
          const presentation = await tx.galleryCustomerPresentation.findUniqueOrThrow({
            where: { tenantId_id: { tenantId: access.tenantId, id: priorOperation.presentationId } },
          });
          return { presentation, replayed: true };
        }

        const asset = await tx.galleryAsset.findUnique({
          where: { tenantId_id: { tenantId: access.tenantId, id: request.assetId } },
        });
        if (!asset) throw new PresentationFault("NOT_FOUND");
        if (asset.masterId !== request.masterId || asset.masterVersion !== request.masterVersion) {
          throw new PresentationFault("LINEAGE_INVALID");
        }

        if (request.action === "ESTABLISH") {
          const presentation = await tx.galleryCustomerPresentation.create({
            data: {
              tenantId: access.tenantId,
              id: request.presentationId,
              mediaId: request.mediaId,
              masterId: request.masterId,
              masterVersion: request.masterVersion,
              assetId: request.assetId,
              state: "DRAFT",
              version: 0,
              ...request.metadata,
              altText: request.metadata.altText ?? null,
              createdAt: new Date(request.createdAt),
              updatedAt: new Date(request.createdAt),
            },
          });
          await tx.galleryCustomerPresentationEvent.create({
            data: {
              tenantId: access.tenantId,
              id: request.eventId,
              presentationId: request.presentationId,
              masterId: request.masterId,
              masterVersion: request.masterVersion,
              assetId: request.assetId,
              operationId: request.operationId,
              requestFingerprint,
              subjectId: access.authorization.subjectId,
              action: "ESTABLISH",
              previousState: null,
              resultingState: "DRAFT",
              previousVersion: null,
              resultingVersion: 0,
              metadataSnapshot: json(request.metadata),
              provenance: json(request.provenance),
              createdAt: new Date(request.createdAt),
            },
          });
          return { presentation, replayed: false };
        }

        const current = await tx.galleryCustomerPresentation.findUnique({
          where: { tenantId_id: { tenantId: access.tenantId, id: request.presentationId } },
        });
        if (!current) throw new PresentationFault("NOT_FOUND");
        if (current.mediaId !== request.mediaId || current.assetId !== request.assetId
          || current.masterId !== request.masterId || current.masterVersion !== request.masterVersion) {
          throw new PresentationFault("LINEAGE_INVALID");
        }
        if (current.version !== request.expectedVersion) {
          throw new PresentationFault("STALE_STATE", current.version);
        }
        const previousState = current.state as GalleryCustomerPresentationState;
        let resultingState: GalleryCustomerPresentationState;
        if (request.action === "UPDATE_METADATA" && previousState !== "RETIRED") {
          resultingState = previousState;
        } else if (request.action === "MARK_READY" && previousState === "DRAFT") {
          resultingState = "READY";
        } else if (request.action === "RETIRE" && previousState === "READY"
          && samePresentationMetadata(presentationMetadataFromRow(current), request.metadata)) {
          resultingState = "RETIRED";
        } else {
          throw new PresentationFault("INVALID_TRANSITION");
        }
        const resultingVersion = current.version + 1;
        const updated = await tx.galleryCustomerPresentation.updateMany({
          where: {
            tenantId: access.tenantId,
            id: request.presentationId,
            version: request.expectedVersion,
            state: previousState,
          },
          data: {
            state: resultingState,
            version: resultingVersion,
            ...request.metadata,
            altText: request.metadata.altText ?? null,
            updatedAt: new Date(request.createdAt),
          },
        });
        if (updated.count !== 1) throw new PresentationFault("STALE_STATE");
        await tx.galleryCustomerPresentationEvent.create({
          data: {
            tenantId: access.tenantId,
            id: request.eventId,
            presentationId: request.presentationId,
            masterId: request.masterId,
            masterVersion: request.masterVersion,
            assetId: request.assetId,
            operationId: request.operationId,
            requestFingerprint,
            subjectId: access.authorization.subjectId,
            action: request.action,
            previousState,
            resultingState,
            previousVersion: current.version,
            resultingVersion,
            metadataSnapshot: json(request.metadata),
            provenance: json(request.provenance),
            createdAt: new Date(request.createdAt),
          },
        });
        return {
          presentation: await tx.galleryCustomerPresentation.findUniqueOrThrow({
            where: { tenantId_id: { tenantId: access.tenantId, id: request.presentationId } },
          }),
          replayed: false,
        };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return Object.freeze({
        ok: true,
        value: await presentationView(this.client, outcome.presentation),
        replayed: outcome.replayed,
      });
    } catch (error) {
      if (error instanceof PresentationFault) {
        return presentationFailure(error.code, error.actualVersion);
      }
      const code = prismaCode(error);
      if (code === "P2034") return presentationFailure("STALE_STATE");
      if (code === "P2003") return presentationFailure("LINEAGE_INVALID");
      if (code === "P2002") {
        try {
          const prior = await this.client.galleryCustomerPresentationEvent.findUnique({
            where: { tenantId_operationId: { tenantId: access.tenantId, operationId: request.operationId } },
          });
          if (prior?.requestFingerprint === requestFingerprint) {
            const presentation = await this.client.galleryCustomerPresentation.findUniqueOrThrow({
              where: { tenantId_id: { tenantId: access.tenantId, id: prior.presentationId } },
            });
            return Object.freeze({
              ok: true,
              value: await presentationView(this.client, presentation),
              replayed: true,
            });
          }
          return presentationFailure(prior ? "IDEMPOTENCY_CONFLICT" : "INVALID_TRANSITION");
        } catch {
          return presentationFailure("PERSISTENCE_FAILURE");
        }
      }
      return presentationFailure("PERSISTENCE_FAILURE");
    }
  }
}
