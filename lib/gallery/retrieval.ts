import { Prisma, type PrismaClient } from "@prisma/client";

import { authorize } from "../domain/authorization.ts";
import type {
  AssetEvidenceReference,
  EditorAssetEligibility,
  EditorAssetQualification,
} from "../domain/editor-assets.ts";
import type { EditorProductBinding } from "../domain/editor.ts";
import { decodePersistedRightsAssessment } from "../domain/rights.ts";
import { GalleryEligibilityService } from "./eligibility-service.ts";
import {
  GalleryPublicationAuthorityService,
  PrismaGalleryPublicationAuthorityRepository,
  type GalleryPublicationAuthorityView,
} from "./publication-authority.ts";
import {
  galleryQualificationCoverageKey,
  type GalleryAccess,
  type GalleryAssetLineageRecord,
  type GalleryAssetRecord,
  type GalleryDerivativeRecord,
  type GalleryDesignRecord,
  type GalleryMasterRecord,
  type GalleryMasterVersionRecord,
  type GalleryQualificationRecord,
  type GalleryRepository,
  type GalleryRightsRecord,
} from "./repository.ts";

export type GalleryRetrievalFailureCode =
  | "INVALID_REQUEST"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_STATE"
  | "DATABASE_FAILURE";

export type GalleryRetrievalResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; code: GalleryRetrievalFailureCode }>;

export type GalleryRetrievalPageRequest = Readonly<{
  limit?: number;
  afterId?: string;
}>;

export type GalleryRetrievalPage<T> = Readonly<{
  items: readonly T[];
  nextAfterId?: string;
}>;

export type GalleryRetrievedDesignEdition = Readonly<{
  design: GalleryDesignRecord;
  nationalEditionId: string;
  masters: GalleryRetrievalPage<GalleryMasterRecord>;
}>;

export type GalleryMasterVersionSelection =
  | Readonly<{ kind: "CURRENT" }>
  | Readonly<{ kind: "EXACT"; version: number }>;

export type GalleryRetrievedMasterVersion = Readonly<{
  master: GalleryMasterRecord;
  version: GalleryMasterVersionRecord;
  temporalStatus: "CURRENT" | "HISTORICAL";
}>;

export type GalleryTransformationProvenance = Readonly<{
  registrationId: string;
  operationId: string;
  sourceAssetId: string;
  transformationExecutionId: string;
  outputStorageOperationId: string;
  outputIngestionAttemptId: string;
  outputValidationId: string;
  outputChecksum: string;
  outputMimeType: string;
  outputByteSize: bigint;
  outputStorageReference: string;
  provenance: AssetEvidenceReference;
  createdAt: string;
}>;

export type GalleryRetrievedDerivative = Readonly<{
  design: GalleryDesignRecord;
  master: GalleryMasterRecord;
  version: GalleryMasterVersionRecord;
  temporalStatus: "CURRENT" | "HISTORICAL";
  derivative: GalleryDerivativeRecord;
  assets: GalleryRetrievalPage<GalleryAssetRecord>;
  transformation?: GalleryTransformationProvenance;
}>;

export type GalleryRetrievedAssetAuthority = Readonly<{
  lineage: GalleryAssetLineageRecord;
  publication: GalleryPublicationAuthorityView;
  rights?: GalleryRightsRecord;
  qualification?: GalleryQualificationRecord;
  eligibility?: Readonly<{
    product: EditorProductBinding;
    decision: EditorAssetEligibility;
  }>;
  authorityBoundaries: Readonly<{
    publication: "NOT_PUBLISHED_NO_AUTHORITY" | "ESTABLISHED_BY_PUBLICATION_AUTHORITY";
    storefrontAvailability: "NOT_ESTABLISHED_BY_RETRIEVAL";
    commerceAvailability: "NOT_ESTABLISHED_BY_RETRIEVAL";
  }>;
}>;

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 25;

const validId = (value: string): boolean => ID.test(value);
const permitted = (access: GalleryAccess): boolean =>
  validId(access.tenantId)
  && validId(access.authorization.subjectId)
  && authorize(access.authorization, "custom-shop.operate").allowed;
const success = <T>(value: T): GalleryRetrievalResult<T> => Object.freeze({ ok: true, value });
const failure = (code: GalleryRetrievalFailureCode): GalleryRetrievalResult<never> =>
  Object.freeze({ ok: false, code });
const pageSize = (request: GalleryRetrievalPageRequest): number | undefined => {
  const value = request.limit ?? DEFAULT_PAGE_SIZE;
  return Number.isSafeInteger(value) && value >= 1 && value <= MAX_PAGE_SIZE ? value : undefined;
};
const validPage = (request: GalleryRetrievalPageRequest): boolean =>
  pageSize(request) !== undefined && (request.afterId === undefined || validId(request.afterId));

const designFromRow = (row: { tenantId: string; id: string; createdAt: Date }): GalleryDesignRecord =>
  Object.freeze({ tenantId: row.tenantId, designId: row.id, createdAt: row.createdAt.toISOString() });
const masterFromRow = (row: {
  tenantId: string;
  id: string;
  designId: string;
  nationalEditionId: string | null;
  currentVersion: number;
  createdAt: Date;
}): GalleryMasterRecord => Object.freeze({
  tenantId: row.tenantId,
  masterId: row.id,
  designId: row.designId,
  nationalEditionId: row.nationalEditionId ?? undefined,
  currentVersion: row.currentVersion,
  createdAt: row.createdAt.toISOString(),
});
const versionFromRow = (row: {
  tenantId: string;
  masterId: string;
  version: number;
  versionRef: string;
  lifecycle: string;
  provenance: Prisma.JsonValue;
  createdAt: Date;
}): GalleryMasterVersionRecord => Object.freeze({
  tenantId: row.tenantId,
  masterId: row.masterId,
  version: row.version,
  versionRef: row.versionRef,
  lifecycle: row.lifecycle as GalleryMasterVersionRecord["lifecycle"],
  provenance: row.provenance as unknown as AssetEvidenceReference,
  createdAt: row.createdAt.toISOString(),
});
const derivativeFromRow = (row: {
  tenantId: string;
  id: string;
  masterId: string;
  masterVersion: number;
  provenance: Prisma.JsonValue;
  createdAt: Date;
}): GalleryDerivativeRecord => Object.freeze({
  tenantId: row.tenantId,
  derivativeId: row.id,
  masterId: row.masterId,
  masterVersion: row.masterVersion,
  provenance: row.provenance as unknown as AssetEvidenceReference,
  createdAt: row.createdAt.toISOString(),
});
const assetFromRow = (row: {
  tenantId: string;
  id: string;
  masterId: string;
  masterVersion: number;
  derivativeId: string | null;
  role: string;
  checksum: string;
  mimeType: string;
  byteSize: bigint;
  storageReference: string;
  provenance: Prisma.JsonValue;
  createdAt: Date;
}, master: GalleryMasterRecord, version: GalleryMasterVersionRecord): GalleryAssetRecord => Object.freeze({
  tenantId: row.tenantId,
  identity: Object.freeze({
    designId: master.designId,
    nationalEditionId: master.nationalEditionId,
    productionMasterId: master.masterId,
    productionMasterVersion: version.versionRef,
    derivativeId: row.derivativeId ?? undefined,
    assetId: row.id,
  }),
  masterVersion: row.masterVersion,
  role: row.role as GalleryAssetRecord["role"],
  checksum: row.checksum,
  mimeType: row.mimeType,
  byteSize: row.byteSize,
  storageReference: row.storageReference,
  provenance: row.provenance as unknown as AssetEvidenceReference,
  createdAt: row.createdAt.toISOString(),
});
const rightsFromRow = (row: {
  id: string;
  masterId: string;
  masterVersion: number;
  assessment: Prisma.JsonValue;
  createdAt: Date;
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
  id: string;
  masterId: string;
  masterVersion: number;
  coverageKey: string;
  qualification: Prisma.JsonValue;
  createdAt: Date;
}): GalleryQualificationRecord => Object.freeze({
  qualificationId: row.id,
  masterId: row.masterId,
  masterVersion: row.masterVersion,
  coverageKey: row.coverageKey,
  value: row.qualification as unknown as EditorAssetQualification,
  createdAt: row.createdAt.toISOString(),
});

const pageFrom = <T extends { id: string }, R>(
  rows: readonly T[],
  limit: number,
  map: (row: T) => R,
): GalleryRetrievalPage<R> => {
  const hasMore = rows.length > limit;
  const selected = rows.slice(0, limit);
  return Object.freeze({
    items: Object.freeze(selected.map(map)),
    ...(hasMore ? { nextAfterId: selected[selected.length - 1]?.id } : {}),
  });
};

export class GalleryRetrievalService {
  private readonly eligibility: GalleryEligibilityService;
  private readonly publication: GalleryPublicationAuthorityService;

  constructor(
    private readonly client: PrismaClient,
    private readonly repository: GalleryRepository,
  ) {
    this.eligibility = new GalleryEligibilityService(repository);
    this.publication = new GalleryPublicationAuthorityService(
      new PrismaGalleryPublicationAuthorityRepository(client),
    );
  }

  async getDesign(
    access: GalleryAccess,
    designId: string,
  ): Promise<GalleryRetrievalResult<GalleryDesignRecord>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(designId)) return failure("INVALID_REQUEST");
    try {
      const row = await this.client.galleryDesign.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: designId } },
      });
      return row ? success(designFromRow(row)) : failure("NOT_FOUND");
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }

  async getDesignEdition(
    access: GalleryAccess,
    designId: string,
    nationalEditionId: string,
    page: GalleryRetrievalPageRequest = {},
  ): Promise<GalleryRetrievalResult<GalleryRetrievedDesignEdition>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (![designId, nationalEditionId].every(validId) || !validPage(page)) return failure("INVALID_REQUEST");
    const limit = pageSize(page)!;
    try {
      const design = await this.client.galleryDesign.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: designId } },
      });
      if (!design) return failure("NOT_FOUND");
      const rows = await this.client.galleryProductionMaster.findMany({
        where: {
          tenantId: access.tenantId,
          designId,
          nationalEditionId,
          ...(page.afterId ? { id: { gt: page.afterId } } : {}),
        },
        orderBy: { id: "asc" },
        take: limit + 1,
      });
      if (rows.length === 0 && page.afterId === undefined) return failure("NOT_FOUND");
      return success(Object.freeze({
        design: designFromRow(design),
        nationalEditionId,
        masters: pageFrom(rows, limit, masterFromRow),
      }));
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }

  async getMaster(
    access: GalleryAccess,
    masterId: string,
  ): Promise<GalleryRetrievalResult<GalleryMasterRecord>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(masterId)) return failure("INVALID_REQUEST");
    try {
      const row = await this.client.galleryProductionMaster.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: masterId } },
      });
      return row ? success(masterFromRow(row)) : failure("NOT_FOUND");
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }

  async getMasterVersion(
    access: GalleryAccess,
    masterId: string,
    selection: GalleryMasterVersionSelection,
  ): Promise<GalleryRetrievalResult<GalleryRetrievedMasterVersion>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(masterId)
      || (selection.kind !== "CURRENT" && selection.kind !== "EXACT")
      || (selection.kind === "EXACT"
        && (!Number.isSafeInteger(selection.version) || selection.version < 1))) return failure("INVALID_REQUEST");
    try {
      const masterRow = await this.client.galleryProductionMaster.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: masterId } },
      });
      if (!masterRow) return failure("NOT_FOUND");
      if (selection.kind === "CURRENT" && masterRow.currentVersion < 1) return failure("INVALID_STATE");
      const requestedVersion = selection.kind === "CURRENT" ? masterRow.currentVersion : selection.version;
      const versionRow = await this.client.galleryMasterVersion.findUnique({
        where: { tenantId_masterId_version: {
          tenantId: access.tenantId, masterId, version: requestedVersion,
        } },
      });
      if (!versionRow) return failure("NOT_FOUND");
      if (selection.kind === "CURRENT" && versionRow.lifecycle !== "ACTIVE") return failure("INVALID_STATE");
      return success(Object.freeze({
        master: masterFromRow(masterRow),
        version: versionFromRow(versionRow),
        temporalStatus: requestedVersion === masterRow.currentVersion ? "CURRENT" : "HISTORICAL",
      }));
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }

  async listDerivatives(
    access: GalleryAccess,
    masterId: string,
    masterVersion: number,
    page: GalleryRetrievalPageRequest = {},
  ): Promise<GalleryRetrievalResult<GalleryRetrievalPage<GalleryDerivativeRecord>>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(masterId) || !Number.isSafeInteger(masterVersion) || masterVersion < 1 || !validPage(page)) {
      return failure("INVALID_REQUEST");
    }
    const limit = pageSize(page)!;
    try {
      const version = await this.client.galleryMasterVersion.findUnique({
        where: { tenantId_masterId_version: { tenantId: access.tenantId, masterId, version: masterVersion } },
        select: { version: true },
      });
      if (!version) return failure("NOT_FOUND");
      const rows = await this.client.galleryDerivative.findMany({
        where: {
          tenantId: access.tenantId,
          masterId,
          masterVersion,
          ...(page.afterId ? { id: { gt: page.afterId } } : {}),
        },
        orderBy: { id: "asc" },
        take: limit + 1,
      });
      return success(pageFrom(rows, limit, derivativeFromRow));
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }

  async getDerivative(
    access: GalleryAccess,
    derivativeId: string,
    assetPage: GalleryRetrievalPageRequest = {},
  ): Promise<GalleryRetrievalResult<GalleryRetrievedDerivative>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(derivativeId) || !validPage(assetPage)) return failure("INVALID_REQUEST");
    const limit = pageSize(assetPage)!;
    try {
      const row = await this.client.galleryDerivative.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: derivativeId } },
        include: {
          masterVersionRecord: { include: { master: { include: { design: true } } } },
          transformationRegistration: true,
          assets: {
            where: assetPage.afterId ? { id: { gt: assetPage.afterId } } : undefined,
            orderBy: { id: "asc" },
            take: limit + 1,
          },
        },
      });
      if (!row) return failure("NOT_FOUND");
      const master = masterFromRow(row.masterVersionRecord.master);
      const version = versionFromRow(row.masterVersionRecord);
      const transformation = row.transformationRegistration;
      return success(Object.freeze({
        design: designFromRow(row.masterVersionRecord.master.design),
        master,
        version,
        temporalStatus: row.masterVersion === master.currentVersion ? "CURRENT" : "HISTORICAL",
        derivative: derivativeFromRow(row),
        assets: pageFrom(row.assets, limit, (asset) => assetFromRow(asset, master, version)),
        ...(transformation ? { transformation: Object.freeze({
          registrationId: transformation.id,
          operationId: transformation.operationId,
          sourceAssetId: transformation.sourceAssetId,
          transformationExecutionId: transformation.transformationExecutionId,
          outputStorageOperationId: transformation.outputStorageOperationId,
          outputIngestionAttemptId: transformation.outputIngestionAttemptId,
          outputValidationId: transformation.outputValidationId,
          outputChecksum: transformation.outputChecksum,
          outputMimeType: transformation.outputMimeType,
          outputByteSize: transformation.outputByteSize,
          outputStorageReference: transformation.outputStorageReference,
          provenance: transformation.provenance as unknown as AssetEvidenceReference,
          createdAt: transformation.createdAt.toISOString(),
        }) } : {}),
      }));
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }

  async getAssetAuthority(
    access: GalleryAccess,
    assetId: string,
    product?: EditorProductBinding,
  ): Promise<GalleryRetrievalResult<GalleryRetrievedAssetAuthority>> {
    if (!permitted(access)) return failure("FORBIDDEN");
    if (!validId(assetId)) return failure("INVALID_REQUEST");
    const lineage = await this.repository.getAssetLineage(access, assetId);
    if (!lineage.ok) return failure(lineage.code === "FORBIDDEN" ? "FORBIDDEN"
      : lineage.code === "NOT_FOUND" ? "NOT_FOUND" : "DATABASE_FAILURE");
    try {
      const publication = await this.publication.read(access, assetId);
      if (!publication.ok) return failure(publication.code === "FORBIDDEN" ? "FORBIDDEN"
        : publication.code === "NOT_FOUND" ? "NOT_FOUND" : "DATABASE_FAILURE");
      const rightsRow = await this.client.galleryRightsAssessment.findFirst({
        where: { tenantId: access.tenantId, assetId, purpose: { in: ["EDITOR_REUSE", "EDITOR_REFERENCE"] } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      const coverageKey = product
        ? galleryQualificationCoverageKey(lineage.value.asset.identity, product)
        : undefined;
      const qualificationRow = coverageKey ? await this.client.galleryQualification.findFirst({
        where: { tenantId: access.tenantId, assetId, coverageKey },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }) : undefined;
      let eligibilityView: GalleryRetrievedAssetAuthority["eligibility"];
      if (product) {
        const eligibility = await this.eligibility.evaluate(access, {
          identity: lineage.value.asset.identity,
          product,
        });
        if (!eligibility.ok) return failure(eligibility.code === "FORBIDDEN" ? "FORBIDDEN"
          : eligibility.code === "NOT_FOUND" ? "NOT_FOUND" : "DATABASE_FAILURE");
        eligibilityView = Object.freeze({ product, decision: eligibility.value.decision });
      }
      return success(Object.freeze({
        lineage: lineage.value,
        publication: publication.value,
        ...(rightsRow && rightsFromRow(rightsRow) ? { rights: rightsFromRow(rightsRow)! } : {}),
        ...(qualificationRow ? { qualification: qualificationFromRow(qualificationRow) } : {}),
        ...(eligibilityView ? { eligibility: eligibilityView } : {}),
        authorityBoundaries: Object.freeze({
          publication: publication.value.established
            ? "ESTABLISHED_BY_PUBLICATION_AUTHORITY" as const
            : "NOT_PUBLISHED_NO_AUTHORITY" as const,
          storefrontAvailability: "NOT_ESTABLISHED_BY_RETRIEVAL" as const,
          commerceAvailability: "NOT_ESTABLISHED_BY_RETRIEVAL" as const,
        }),
      }));
    } catch {
      return failure("DATABASE_FAILURE");
    }
  }
}
