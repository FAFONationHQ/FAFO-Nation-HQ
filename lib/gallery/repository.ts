import type { AuthorizationSubject } from "../domain/authorization.ts";
import type { EditorProductBinding } from "../domain/editor.ts";
import type { AssetEvidenceReference, EditorAssetIdentity, EditorAssetQualification, EditorAssetRightsAssessment } from "../domain/editor-assets.ts";

export type GalleryAccess = Readonly<{ tenantId: string; authorization: AuthorizationSubject }>;
export type GalleryFailureCode = "NOT_FOUND" | "FORBIDDEN" | "CONFLICT" | "STALE_VERSION" | "INVALID_STATE"
  | "INVALID_LINEAGE" | "DUPLICATE_IDENTITY" | "DATABASE_FAILURE";
export type GalleryResult<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; code: GalleryFailureCode; expectedVersion?: number; actualVersion?: number }>;
export type GalleryDesignRecord = Readonly<{ tenantId: string; designId: string; createdAt: string }>;
export type GalleryMasterRecord = Readonly<{ tenantId: string; masterId: string; designId: string; nationalEditionId?: string; currentVersion: number; createdAt: string }>;
export type GalleryMasterVersionRecord = Readonly<{ tenantId: string; masterId: string; version: number; versionRef: string; lifecycle: "ACTIVE" | "SUPERSEDED"; provenance: AssetEvidenceReference; createdAt: string }>;
export type GalleryDerivativeRecord = Readonly<{ tenantId: string; derivativeId: string; masterId: string; masterVersion: number; provenance: AssetEvidenceReference; createdAt: string }>;
export type GalleryAssetRecord = Readonly<{ tenantId: string; identity: EditorAssetIdentity; masterVersion: number; role: "PRODUCTION_MASTER" | "METHOD_DERIVATIVE" | "PRESENTATION_ASSET"; checksum: string; mimeType: string; byteSize: bigint; storageReference: string; provenance: AssetEvidenceReference; createdAt: string }>;
export type GalleryRightsRecord = Readonly<{ assessmentId: string; masterId: string; masterVersion: number; value: EditorAssetRightsAssessment; createdAt: string }>;
export type GalleryQualificationRecord = Readonly<{ qualificationId: string; masterId: string; masterVersion: number; coverageKey: string; value: EditorAssetQualification; createdAt: string }>;
export type GalleryAssetLineageRecord = Readonly<{
  design: GalleryDesignRecord;
  master: GalleryMasterRecord;
  version: GalleryMasterVersionRecord;
  derivative?: GalleryDerivativeRecord;
  asset: GalleryAssetRecord;
}>;

export interface GalleryRepository {
  createDesign(access: GalleryAccess, record: GalleryDesignRecord): Promise<GalleryResult<GalleryDesignRecord>>;
  createMaster(access: GalleryAccess, record: GalleryMasterRecord): Promise<GalleryResult<GalleryMasterRecord>>;
  createMasterVersion(access: GalleryAccess, expectedVersion: number, record: GalleryMasterVersionRecord): Promise<GalleryResult<GalleryMasterVersionRecord>>;
  createDerivative(access: GalleryAccess, record: GalleryDerivativeRecord): Promise<GalleryResult<GalleryDerivativeRecord>>;
  registerAsset(access: GalleryAccess, record: GalleryAssetRecord): Promise<GalleryResult<GalleryAssetRecord>>;
  getMasterVersion(access: GalleryAccess, masterId: string, version: number): Promise<GalleryResult<GalleryMasterVersionRecord>>;
  getCurrentMasterVersion(access: GalleryAccess, masterId: string): Promise<GalleryResult<GalleryMasterVersionRecord>>;
  listMasterVersions(access: GalleryAccess, masterId: string): Promise<GalleryResult<readonly GalleryMasterVersionRecord[]>>;
  supersedeMasterVersion(access: GalleryAccess, expectedVersion: number, replacement: GalleryMasterVersionRecord): Promise<GalleryResult<GalleryMasterVersionRecord>>;
  getAssetLineage(access: GalleryAccess, assetId: string): Promise<GalleryResult<GalleryAssetLineageRecord>>;
  recordRights(access: GalleryAccess, record: GalleryRightsRecord): Promise<GalleryResult<GalleryRightsRecord>>;
  getRightsAssessment(access: GalleryAccess, assessmentId: string): Promise<GalleryResult<GalleryRightsRecord>>;
  listRightsAssessments(access: GalleryAccess, assetId: string, purpose: EditorAssetRightsAssessment["purpose"]): Promise<GalleryResult<readonly GalleryRightsRecord[]>>;
  recordQualification(access: GalleryAccess, record: GalleryQualificationRecord): Promise<GalleryResult<GalleryQualificationRecord>>;
  getQualification(access: GalleryAccess, qualificationId: string): Promise<GalleryResult<GalleryQualificationRecord>>;
  listQualifications(access: GalleryAccess, assetId: string): Promise<GalleryResult<readonly GalleryQualificationRecord[]>>;
}

export function galleryQualificationCoverageKey(
  identity: EditorAssetIdentity,
  product: EditorProductBinding,
): string {
  const fields = [
    identity.designId,
    identity.nationalEditionId,
    identity.productionMasterId,
    identity.productionMasterVersion,
    identity.derivativeId,
    identity.assetId,
    product.catalogProductId,
    product.variantId,
    product.nationalEditionId,
    product.productionConfigurationId,
    product.productionMethodId,
    product.productionSurfaceId,
  ];
  return fields.map((value) => value ?? "-").join("|");
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
export function galleryAssetRecordIsStructurallyValid(record: GalleryAssetRecord): boolean {
  const ids = [record.tenantId, record.identity.designId, record.identity.productionMasterId,
    record.identity.productionMasterVersion, record.identity.assetId];
  if (record.identity.derivativeId) ids.push(record.identity.derivativeId);
  return ids.every((value) => ID.test(value)) && record.masterVersion > 0
    && /^[a-z0-9]+:[0-9a-f]+$/i.test(record.checksum) && record.mimeType.includes("/")
    && record.byteSize > BigInt(0) && ID.test(record.storageReference)
    && record.identity.assetId !== record.identity.productionMasterId
    && (!record.identity.derivativeId || record.identity.derivativeId !== record.identity.productionMasterId)
    && (record.role !== "METHOD_DERIVATIVE" || !!record.identity.derivativeId);
}
