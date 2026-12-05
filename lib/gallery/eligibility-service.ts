import type {
  AssetEvidenceReference,
  EditorAssetEligibility,
  EditorAssetIdentity,
  EditorAssetEligibilityPurpose,
} from "../domain/editor-assets.ts";
import { evaluateEditorAssetReference } from "../domain/editor-assets.ts";
import { authorityEvidenceFieldsAreValid } from "../domain/authority-evidence.ts";
import type { EditorProductBinding } from "../domain/editor.ts";
import {
  galleryQualificationCoverageKey,
  type GalleryAccess,
  type GalleryRepository,
  type GalleryResult,
} from "./repository.ts";

export type GalleryEligibilityPurpose = EditorAssetEligibilityPurpose;
export type GalleryEligibilityInput = Readonly<{
  identity: EditorAssetIdentity;
  product: EditorProductBinding;
}>;
export type GalleryPurposeEligibilityInput = GalleryEligibilityInput & Readonly<{
  purpose: GalleryEligibilityPurpose;
}>;

export type GalleryEligibilityEvidence = Readonly<{
  tenantId: string;
  designId: string;
  nationalEditionId?: string;
  masterId: string;
  masterVersion: number;
  masterVersionRef: string;
  derivativeId?: string;
  assetId: string;
  lineageEvidence: AssetEvidenceReference;
  rightsAssessmentId?: string;
  rightsEvidence?: AssetEvidenceReference;
  qualificationId?: string;
  qualificationEvidence?: AssetEvidenceReference;
  qualificationCoverageKey: string;
  masterAuthority?: Readonly<{ tenantId: string; masterId: string; versionRef: string }>;
  rightsAuthority?: Readonly<{
    tenantId: string;
    assessmentId: string;
    decisionAuthorityReference: string;
    decisionVersion: number;
  }>;
  qualificationAuthority?: Readonly<{
    tenantId: string;
    qualificationId: string;
    qualificationVersion?: string;
  }>;
}>;

export type PersistedGalleryEligibility = Readonly<{
  identity: EditorAssetIdentity;
  product: EditorProductBinding;
  decision: EditorAssetEligibility;
  evidence: GalleryEligibilityEvidence;
}>;

export type PurposeScopedGalleryEligibility = PersistedGalleryEligibility & Readonly<{
  purpose: GalleryEligibilityPurpose;
}>;

export class GalleryEligibilityService {
  constructor(private readonly repository: GalleryRepository) {}

  /** Protected compatibility entrypoint; its meaning remains exactly EDITOR_REUSE. */
  evaluate(
    access: GalleryAccess,
    input: GalleryEligibilityInput,
  ): Promise<GalleryResult<PersistedGalleryEligibility>> {
    return this.evaluatePurpose(access, input, "EDITOR_REUSE");
  }

  async evaluateForPurpose(
    access: GalleryAccess,
    input: GalleryPurposeEligibilityInput,
  ): Promise<GalleryResult<PurposeScopedGalleryEligibility>> {
    if (!input || (input.purpose !== "EDITOR_REUSE" && input.purpose !== "CUSTOMER_PRESENTATION")) {
      return Object.freeze({ ok: false, code: "INVALID_STATE" });
    }
    const evaluated = await this.evaluatePurpose(access, input, input.purpose);
    return evaluated.ok
      ? Object.freeze({ ok: true, value: Object.freeze({ ...evaluated.value, purpose: input.purpose }) })
      : evaluated;
  }

  private async evaluatePurpose(
    access: GalleryAccess,
    input: GalleryEligibilityInput,
    purpose: GalleryEligibilityPurpose,
  ): Promise<GalleryResult<PersistedGalleryEligibility>> {
    if (!input?.identity?.assetId) return Object.freeze({ ok: false, code: "INVALID_STATE" });
    const lineageResult = await this.repository.getAssetLineage(access, input.identity.assetId);
    if (!lineageResult.ok) return lineageResult;
    const rightsResult = await this.repository.listRightsAssessments(
      access,
      input.identity.assetId,
      purpose,
    );
    if (!rightsResult.ok) return rightsResult;
    const qualificationsResult = await this.repository.listQualifications(access, input.identity.assetId);
    if (!qualificationsResult.ok) return qualificationsResult;

    const lineage = lineageResult.value;
    const coverageKey = galleryQualificationCoverageKey(input.identity, input.product);
    const rightsRecord = rightsResult.value[0];
    const rights = rightsRecord?.value;
    const rightsForEvaluation = rights && authorityEvidenceFieldsAreValid(rights.provenance)
      ? rights
      : rights ? Object.freeze({ ...rights, provenance: undefined }) : undefined;
    const qualificationRecord = qualificationsResult.value.find(
      (candidate) => candidate.coverageKey === coverageKey,
    ) ?? qualificationsResult.value[0];

    const decision = evaluateEditorAssetReference({
      context: { tenantId: access.tenantId, product: input.product },
      reference: input.identity,
      lineage: {
        tenantId: lineage.asset.tenantId,
        identity: lineage.asset.identity,
        role: lineage.asset.role,
        lifecycle: lineage.version.lifecycle,
        provenance: lineage.asset.provenance,
      },
      rights: rightsForEvaluation,
      qualification: qualificationRecord?.value,
      purpose,
    });

    return Object.freeze({
      ok: true,
      value: Object.freeze({
        identity: input.identity,
        product: input.product,
        decision,
        evidence: Object.freeze({
          tenantId: lineage.asset.tenantId,
          designId: lineage.design.designId,
          nationalEditionId: lineage.master.nationalEditionId,
          masterId: lineage.master.masterId,
          masterVersion: lineage.version.version,
          masterVersionRef: lineage.version.versionRef,
          derivativeId: lineage.derivative?.derivativeId,
          assetId: lineage.asset.identity.assetId!,
          lineageEvidence: lineage.asset.provenance,
          rightsAssessmentId: rightsRecord?.assessmentId,
          rightsEvidence: rightsRecord?.value.provenance,
          qualificationId: qualificationRecord?.qualificationId,
          qualificationEvidence: qualificationRecord?.value.provenance,
          qualificationCoverageKey: coverageKey,
          masterAuthority: Object.freeze({
            tenantId: lineage.version.tenantId,
            masterId: lineage.version.masterId,
            versionRef: lineage.version.versionRef,
          }),
          rightsAuthority: rightsRecord ? Object.freeze({
            tenantId: rightsRecord.value.tenantId,
            assessmentId: rightsRecord.assessmentId,
            decisionAuthorityReference: rightsRecord.value.decisionAuthorityReference,
            decisionVersion: rightsRecord.value.decisionVersion,
          }) : undefined,
          qualificationAuthority: qualificationRecord ? Object.freeze({
            tenantId: qualificationRecord.value.tenantId,
            qualificationId: qualificationRecord.qualificationId,
            qualificationVersion: qualificationRecord.value.qualificationVersion,
          }) : undefined,
        }),
      }),
    });
  }
}
