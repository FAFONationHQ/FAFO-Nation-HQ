import type { EditorAssetQualification } from "../domain/editor-assets.ts";
import {
  evaluateCustomerPresentationRights,
  sameRightsIdentity,
  type NrdcRightsAssessment,
  type NrdcRightsIdentity,
} from "../domain/rights.ts";
import type { GalleryCustomerPresentationRecord } from "./prisma-repository.ts";

export type CustomerPresentationProjectionFailureCode =
  | "NOT_FOUND"
  | "NOT_PRESENTABLE"
  | "RIGHTS_BLOCKED"
  | "QUALIFICATION_BLOCKED"
  | "NOT_ELIGIBLE"
  | "NOT_PUBLISHED"
  | "PRESENTATION_NOT_READY"
  | "PRESENTATION_RETIRED"
  | "ACCESSIBILITY_INVALID";

export type CustomerPresentationLineage = Readonly<{
  tenantId: string;
  identity: NrdcRightsIdentity & Readonly<{ assetId: string }>;
  masterVersion: number;
}>;

export type CustomerPresentationEligibility = Readonly<{
  tenantId: string;
  purpose: "CUSTOMER_PRESENTATION";
  identity: NrdcRightsIdentity & Readonly<{ assetId: string }>;
  status: "ELIGIBLE" | "INELIGIBLE" | "REVIEW_REQUIRED";
  eligible: boolean;
}>;

export type CustomerPresentationPublication = Readonly<{
  tenantId: string;
  masterId: string;
  masterVersion: number;
  assetId: string;
  state: "NOT_PUBLISHED" | "PUBLISHED" | "WITHDRAWN";
}>;

export type CustomerPresentationProjectionInput = Readonly<{
  tenantId: string;
  identity: NrdcRightsIdentity & Readonly<{ assetId: string }>;
  lineage?: CustomerPresentationLineage;
  rights?: NrdcRightsAssessment;
  qualificationRequired: boolean;
  qualification?: EditorAssetQualification;
  eligibility?: CustomerPresentationEligibility;
  publication?: CustomerPresentationPublication;
  presentation?: GalleryCustomerPresentationRecord;
}>;

export type CustomerSafePresentation = Readonly<{
  presentationId: string;
  mediaId: string;
  lineage: Readonly<{
    designId: string;
    masterId: string;
    masterVersion: number;
    masterVersionRef: string;
    assetId: string;
  }>;
  title: string;
  shortLabel?: string;
  caption?: string;
  accessibilityKind: "INFORMATIVE" | "DECORATIVE";
  altText?: string;
  role: "PRIMARY" | "DETAIL" | "ALTERNATE";
  groupKey?: string;
  displayOrder: number;
  locale: string;
  presentationVersion: number;
}>;

export type CustomerPresentationProjectionResult =
  | Readonly<{ ok: true; value: CustomerSafePresentation }>
  | Readonly<{ ok: false; code: CustomerPresentationProjectionFailureCode }>;

const failure = (code: CustomerPresentationProjectionFailureCode): CustomerPresentationProjectionResult =>
  Object.freeze({ ok: false, code });
const validAccessibility = (presentation: GalleryCustomerPresentationRecord): boolean =>
  presentation.accessibilityKind === "INFORMATIVE"
    ? typeof presentation.altText === "string" && presentation.altText.trim().length > 0
    : presentation.accessibilityKind === "DECORATIVE" && presentation.altText === undefined;
const sameLineage = (
  identity: NrdcRightsIdentity & Readonly<{ assetId: string }>,
  lineage: CustomerPresentationLineage,
): boolean => sameRightsIdentity(identity, lineage.identity)
  && Number.isSafeInteger(lineage.masterVersion) && lineage.masterVersion > 0;

/** Pure, fail-closed projection. Every input remains owned by its upstream authority. */
export function projectCustomerPresentation(
  input: CustomerPresentationProjectionInput,
): CustomerPresentationProjectionResult {
  const tenantEvidence = [input.lineage, input.rights, input.qualification, input.eligibility,
    input.publication, input.presentation].filter((value) => value !== undefined);
  if (tenantEvidence.some((value) => value.tenantId !== input.tenantId)) return failure("NOT_FOUND");
  if (!input.lineage) return failure("NOT_FOUND");
  if (!sameLineage(input.identity, input.lineage)) return failure("NOT_PRESENTABLE");

  const rights = evaluateCustomerPresentationRights(input.rights, {
    tenantId: input.tenantId,
    identity: input.identity,
  });
  if (!rights.allowed) return failure("RIGHTS_BLOCKED");

  if (input.qualificationRequired && (!input.qualification
    || input.qualification.status !== "QUALIFIED"
    || !sameRightsIdentity(input.qualification.identity, input.identity))) {
    return failure("QUALIFICATION_BLOCKED");
  }
  if (!input.eligibility || input.eligibility.purpose !== "CUSTOMER_PRESENTATION"
    || !input.eligibility.eligible || input.eligibility.status !== "ELIGIBLE"
    || !sameRightsIdentity(input.eligibility.identity, input.identity)) return failure("NOT_ELIGIBLE");

  const { publication } = input;
  if (!publication || publication.state !== "PUBLISHED") return failure("NOT_PUBLISHED");
  if (publication.assetId !== input.identity.assetId
    || publication.masterId !== input.identity.productionMasterId
    || publication.masterVersion !== input.lineage.masterVersion) return failure("NOT_PRESENTABLE");

  const { presentation } = input;
  if (!presentation) return failure("PRESENTATION_NOT_READY");
  if (presentation.state === "RETIRED") return failure("PRESENTATION_RETIRED");
  if (presentation.state !== "READY") return failure("PRESENTATION_NOT_READY");
  if (presentation.assetId !== input.identity.assetId
    || presentation.masterId !== input.identity.productionMasterId
    || presentation.masterVersion !== input.lineage.masterVersion) return failure("NOT_PRESENTABLE");
  if (!validAccessibility(presentation)) return failure("ACCESSIBILITY_INVALID");

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      presentationId: presentation.presentationId,
      mediaId: presentation.mediaId,
      lineage: Object.freeze({
        designId: input.identity.designId,
        masterId: input.identity.productionMasterId,
        masterVersion: input.lineage.masterVersion,
        masterVersionRef: input.identity.productionMasterVersion,
        assetId: input.identity.assetId,
      }),
      title: presentation.title,
      ...(presentation.shortLabel === undefined ? {} : { shortLabel: presentation.shortLabel }),
      ...(presentation.caption === undefined ? {} : { caption: presentation.caption }),
      accessibilityKind: presentation.accessibilityKind,
      ...(presentation.altText === undefined ? {} : { altText: presentation.altText }),
      role: presentation.role,
      ...(presentation.groupKey === undefined ? {} : { groupKey: presentation.groupKey }),
      displayOrder: presentation.displayOrder,
      locale: presentation.locale,
      presentationVersion: presentation.version,
    }),
  });
}