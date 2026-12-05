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

type SuccessValue<T> = T extends Readonly<{ ok: true; value: infer Value }> ? Value : never;
type LineageEvidence = SuccessValue<Awaited<ReturnType<GalleryRepository["getAssetLineage"]>>>;
type RightsEvidence = SuccessValue<Awaited<ReturnType<GalleryRepository["listRightsAssessments"]>>>[number];
type QualificationEvidence = SuccessValue<Awaited<ReturnType<GalleryRepository["listQualifications"]>>>[number];
type EligibilityEvidence = SuccessValue<Awaited<ReturnType<GalleryEligibilityService["evaluateForPurpose"]>>>;
type PublicationEvidence = Extract<
  SuccessValue<Awaited<ReturnType<GalleryPublicationAuthorityService["read"]>>>,
  Readonly<{ established: true }>
>;
type PresentationEvidence = SuccessValue<
  Awaited<ReturnType<PrismaGalleryCustomerPresentationRepository["readByExactLineage"]>>
>;

export type ProductBoundCustomerPresentationEvidence = Readonly<{
  lineage: LineageEvidence;
  rights: RightsEvidence;
  qualification: QualificationEvidence;
  eligibility: EligibilityEvidence;
  publication: PublicationEvidence;
  presentation: PresentationEvidence;
}>;

export type EvidenceBearingCustomerPresentationResult =
  | Readonly<{
      ok: true;
      value: Readonly<{
        presentation: Extract<CustomerPresentationProjectionResult, Readonly<{ ok: true }>>["value"];
        evidence: ProductBoundCustomerPresentationEvidence;
      }>;
    }>
  | Exclude<ProductBoundCustomerPresentationResult, Readonly<{ ok: true }>>;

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
    const result = await this.projectWithEvidence(input);
    return result.ok ? Object.freeze({ ok: true, value: result.value.presentation }) : result;
  }

  async projectWithEvidence(
    input: ProductBoundCustomerPresentationInput,
  ): Promise<EvidenceBearingCustomerPresentationResult> {
    const { access, assetId, product } = input;
    const lineageResult = await this.dependencies.gallery.getAssetLineage(access, assetId);
    if (!lineageResult.ok) return lineageResult;
    if (!product) return Object.freeze({ ok: false, code: "INVALID_STATE" });

    const lineage = lineageResult.value;
    const identity = lineage.asset.identity;
    const exactLineage = lineage.asset.tenantId === access.tenantId
      && identity.assetId === assetId
      && lineage.master.masterId === identity.productionMasterId
      && lineage.master.nationalEditionId === identity.nationalEditionId
      && lineage.version.masterId === identity.productionMasterId
      && lineage.version.versionRef === identity.productionMasterVersion
      && lineage.asset.masterVersion === lineage.version.version;
    if (!exactLineage) return Object.freeze({ ok: false, code: "NOT_FOUND" });
    const rightsResult = await this.dependencies.gallery.listRightsAssessments(
      access,
      assetId,
      "CUSTOMER_PRESENTATION",
    );
    if (!rightsResult.ok) return rightsResult;

    const qualificationsResult = await this.dependencies.gallery.listQualifications(access, assetId);
    if (!qualificationsResult.ok) return qualificationsResult;
    const coverageKey = galleryQualificationCoverageKey(identity, product);
    const qualificationRecord = qualificationsResult.value.find((candidate) =>
      candidate.coverageKey === coverageKey
      && candidate.value.tenantId === access.tenantId
      && sameRightsIdentity(candidate.value.identity, identity)
      && galleryQualificationCoverageKey(candidate.value.identity, candidate.value.product) === coverageKey
    );
    const qualification = qualificationRecord?.value;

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

    const projected = projectCustomerPresentation({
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
    if (!projected.ok) return projected;

    const rightsRecord = rightsResult.value[0];
    const eligibility = eligibilityResult.value;
    const presentationView = presentationResult.ok ? presentationResult.value : undefined;
    const publicationView = publicationResult.value.established ? publicationResult.value : undefined;
    const presentationEvent = presentationView?.history.at(-1);
    const qualificationLifecycle = (qualification as unknown as {
      evidence?: readonly Readonly<{ state?: string }>[];
    } | undefined)?.evidence;
    const currentQualification = qualificationLifecycle === undefined
      || (qualificationLifecycle.length > 0
        && qualificationLifecycle.every(({ state }) => state === undefined || state === "CURRENT"));
    const reconciled = rightsRecord !== undefined
      && qualificationRecord !== undefined
      && publicationView !== undefined
      && presentationView !== undefined
      && presentationEvent !== undefined
      && authorityEvidenceFieldsAreValid(lineage.asset.provenance)
      && authorityEvidenceFieldsAreValid(lineage.version.provenance)
      && authorityEvidenceFieldsAreValid(rightsRecord.value.provenance)
      && authorityEvidenceFieldsAreValid(qualificationRecord.value.provenance)
      && currentQualification
      && rightsRecord.value.tenantId === access.tenantId
      && rightsRecord.value.purpose === "CUSTOMER_PRESENTATION"
      && sameRightsIdentity(rightsRecord.value.identity, identity)
      && eligibility.purpose === "CUSTOMER_PRESENTATION"
      && sameRightsIdentity(eligibility.identity, identity)
      && galleryQualificationCoverageKey(eligibility.identity, eligibility.product) === coverageKey
      && eligibility.evidence.tenantId === access.tenantId
      && eligibility.evidence.masterId === lineage.master.masterId
      && eligibility.evidence.masterVersion === lineage.version.version
      && eligibility.evidence.masterVersionRef === lineage.version.versionRef
      && eligibility.evidence.assetId === assetId
      && eligibility.evidence.qualificationCoverageKey === coverageKey
      && eligibility.evidence.rightsEvidence !== undefined
      && eligibility.evidence.qualificationEvidence !== undefined
      && sameEvidenceReference(eligibility.evidence.lineageEvidence, lineage.asset.provenance)
      && sameEvidenceReference(eligibility.evidence.rightsEvidence, rightsRecord.value.provenance)
      && sameEvidenceReference(eligibility.evidence.qualificationEvidence, qualificationRecord.value.provenance)
      && publicationView.authority.tenantId === access.tenantId
      && publicationView.authority.masterId === lineage.master.masterId
      && publicationView.authority.masterVersion === lineage.version.version
      && publicationView.authority.assetId === assetId
      && presentationView.presentation.tenantId === access.tenantId
      && presentationView.presentation.masterId === lineage.master.masterId
      && presentationView.presentation.masterVersion === lineage.version.version
      && presentationView.presentation.assetId === assetId
      && presentationEvent.tenantId === presentationView.presentation.tenantId
      && presentationEvent.presentationId === presentationView.presentation.presentationId
      && presentationEvent.masterId === presentationView.presentation.masterId
      && presentationEvent.masterVersion === presentationView.presentation.masterVersion
      && presentationEvent.assetId === presentationView.presentation.assetId
      && presentationEvent.resultingState === presentationView.presentation.state
      && presentationEvent.resultingVersion === presentationView.presentation.version
      && authorityEvidenceFieldsAreValid(presentationEvent.provenance);
    if (!reconciled) return Object.freeze({ ok: false, code: "NOT_PRESENTABLE" });

    return Object.freeze({
      ok: true,
      value: Object.freeze({
        presentation: projected.value,
        evidence: Object.freeze({
          lineage,
          rights: rightsRecord,
          qualification: qualificationRecord,
          eligibility,
          publication: publicationView,
          presentation: presentationView,
        }),
      }),
    });
  }
}

function sameEvidenceReference(
  left: Readonly<{ evidenceReference: string; authorityReference: string; recordedAt: string }>,
  right: Readonly<{ evidenceReference: string; authorityReference: string; recordedAt: string }>,
): boolean {
  return left.evidenceReference === right.evidenceReference
    && left.authorityReference === right.authorityReference
    && left.recordedAt === right.recordedAt;
}
