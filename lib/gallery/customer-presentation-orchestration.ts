import { sameRightsIdentity } from "../domain/rights.ts";
import { authorityEvidenceFieldsAreValid } from "../domain/authority-evidence.ts";
import type { EditorProductBinding } from "../domain/editor.ts";
import {
  projectCustomerPresentation,
  type CustomerPresentationProjectionResult,
  type CustomerPresentationPublication,
} from "./customer-presentation-projection.ts";
import type { GalleryEligibilityService } from "./eligibility-service.ts";
import type {
  GalleryCustomerPresentationFailureCode,
  PrismaGalleryCustomerPresentationRepository,
} from "./prisma-repository.ts";
import type {
  GalleryPublicationAuthorityFailureCode,
  GalleryPublicationAuthorityService,
} from "./publication-authority.ts";
import {
  galleryQualificationCoverageKey,
  type GalleryAccess,
  type GalleryFailureCode,
  type GalleryRepository,
} from "./repository.ts";

export type ProductBoundCustomerPresentationInput = Readonly<{
  access: GalleryAccess;
  assetId: string;
  product: EditorProductBinding;
}>;

export type ProductBoundCustomerPresentationInfrastructureFailureCode =
  | GalleryFailureCode
  | GalleryPublicationAuthorityFailureCode
  | GalleryCustomerPresentationFailureCode;
export type ProductBoundCustomerPresentationResult =
  | CustomerPresentationProjectionResult
  | Readonly<{ ok: false; code: ProductBoundCustomerPresentationInfrastructureFailureCode }>;

type OrchestrationDependencies = Readonly<{
  gallery: Pick<GalleryRepository, "getAssetLineage" | "listRightsAssessments" | "listQualifications">;
  eligibility: Pick<GalleryEligibilityService, "evaluateForPurpose">;
  publication: Pick<GalleryPublicationAuthorityService, "read">;
  presentations: Pick<PrismaGalleryCustomerPresentationRepository, "readByExactLineage">;
}>;

/** Stateless composition only. Every fact remains owned by its source authority. */
export class ProductBoundCustomerPresentationOrchestrationService {
  constructor(private readonly dependencies: OrchestrationDependencies) {}

  async project(
    input: ProductBoundCustomerPresentationInput,
  ): Promise<ProductBoundCustomerPresentationResult> {
    const { access, assetId, product } = input;
    const lineageResult = await this.dependencies.gallery.getAssetLineage(access, assetId);
    if (!lineageResult.ok) return lineageResult;
    if (!product) return Object.freeze({ ok: false, code: "INVALID_STATE" });

    const lineage = lineageResult.value;
    const identity = lineage.asset.identity;
    const rightsResult = await this.dependencies.gallery.listRightsAssessments(
      access,
      assetId,
      "CUSTOMER_PRESENTATION",
    );
    if (!rightsResult.ok) return rightsResult;

    const qualificationsResult = await this.dependencies.gallery.listQualifications(access, assetId);
    if (!qualificationsResult.ok) return qualificationsResult;
    const coverageKey = galleryQualificationCoverageKey(identity, product);
    const qualification = qualificationsResult.value.find((candidate) =>
      candidate.coverageKey === coverageKey
      && candidate.value.tenantId === access.tenantId
      && sameRightsIdentity(candidate.value.identity, identity)
      && galleryQualificationCoverageKey(candidate.value.identity, candidate.value.product) === coverageKey
    )?.value;

    const eligibilityResult = await this.dependencies.eligibility.evaluateForPurpose(access, {
      purpose: "CUSTOMER_PRESENTATION",
      identity,
      product,
    });
    if (!eligibilityResult.ok) return eligibilityResult;

    const publicationResult = await this.dependencies.publication.read(access, assetId);
    if (!publicationResult.ok) return publicationResult;
    if (publicationResult.value.established) {
      const { authority, history } = publicationResult.value;
      const governingEvent = history.at(-1);
      const authoritativePublication = governingEvent
        && governingEvent.tenantId === authority.tenantId
        && governingEvent.authorityId === authority.authorityId
        && governingEvent.masterId === authority.masterId
        && governingEvent.masterVersion === authority.masterVersion
        && governingEvent.assetId === authority.assetId
        && governingEvent.action === "PUBLISH"
        && governingEvent.resultingState === authority.state
        && governingEvent.resultingVersion === authority.version
        && authorityEvidenceFieldsAreValid(governingEvent.provenance);
      if (!authoritativePublication) return Object.freeze({ ok: false, code: "NOT_PUBLISHED" });
    }
    const publication: CustomerPresentationPublication = publicationResult.value.established
      ? Object.freeze({
        tenantId: publicationResult.value.authority.tenantId,
        masterId: publicationResult.value.authority.masterId,
        masterVersion: publicationResult.value.authority.masterVersion,
        assetId: publicationResult.value.authority.assetId,
        state: publicationResult.value.authority.state,
      })
      : Object.freeze({
        tenantId: access.tenantId,
        masterId: lineage.master.masterId,
        masterVersion: lineage.version.version,
        assetId,
        state: "NOT_PUBLISHED",
      });

    const presentationResult = await this.dependencies.presentations.readByExactLineage(access, {
      assetId,
      masterId: lineage.master.masterId,
      masterVersion: lineage.version.version,
    });
    if (!presentationResult.ok && presentationResult.code !== "NOT_FOUND") return presentationResult;

    return projectCustomerPresentation({
      tenantId: access.tenantId,
      identity,
      lineage: Object.freeze({ tenantId: access.tenantId, identity, masterVersion: lineage.version.version }),
      rights: rightsResult.value[0]?.value,
      qualificationRequired: true,
      qualification,
      eligibility: Object.freeze({
        tenantId: eligibilityResult.value.evidence.tenantId,
        purpose: "CUSTOMER_PRESENTATION",
        identity: eligibilityResult.value.identity,
        status: eligibilityResult.value.decision.status,
        eligible: eligibilityResult.value.decision.eligible,
      }),
      publication,
      presentation: presentationResult.ok ? presentationResult.value.presentation : undefined,
    });
  }
}
