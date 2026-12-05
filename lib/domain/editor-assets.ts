import { evaluateNrdcRights, type NrdcRightsAssessment } from "./rights.ts";
import type { EditorMasterReference, EditorProductBinding } from "./editor.ts";
import { authorityEvidenceFieldsAreValid } from "./authority-evidence.ts";

/** Parent #4 identities. No visual deduplication or provider-ID substitution. */
export type EditorAssetIdentity = EditorMasterReference & Readonly<{ assetId: string }>;
export type AssetEvidenceReference = Readonly<{
  evidenceReference: string;
  recordedAt: string;
  authorityReference: string;
}>;
export type EditorAssetLineage = Readonly<{
  tenantId: string;
  identity: EditorAssetIdentity;
  role: "PRODUCTION_MASTER" | "METHOD_DERIVATIVE" | "PRESENTATION_ASSET";
  lifecycle: "ACTIVE" | "SUPERSEDED";
  provenance?: AssetEvidenceReference;
}>;

/** Rights authority supplies purpose requirements; this module invents no policy.
 * CUSTOM_SHOP_GALLERY is independent publication consent, never an editor reuse grant.
 */
export type EditorAssetRightsAssessment = NrdcRightsAssessment;

/** Parents #2/#18 supply this exact coverage tuple; Parent #19 owns product IDs.
 * Parent #48 may supply providerQualificationReferenceId later. Its presence alone
 * is never evidence of qualification. Gallery presentation is not an input.
 */
export type EditorAssetQualification = Readonly<{
  tenantId: string;
  identity: EditorAssetIdentity;
  product: EditorProductBinding;
  status: "QUALIFIED" | "INCOMPATIBLE" | "REVIEW_REQUIRED" | "UNKNOWN" | "SUPERSEDED";
  qualificationVersion?: string;
  provenance?: AssetEvidenceReference;
}>;
export type EditorAssetReferenceContext = Readonly<{
  tenantId: string;
  product: EditorProductBinding;
}>;
export type EditorAssetEligibilityPurpose = "EDITOR_REUSE" | "CUSTOMER_PRESENTATION";
export type EditorAssetEligibilityInput = Readonly<{
  context: EditorAssetReferenceContext;
  reference: EditorMasterReference;
  lineage?: EditorAssetLineage;
  rights?: EditorAssetRightsAssessment;
  qualification?: EditorAssetQualification;
  /** Omitted only by the protected legacy editor compatibility entrypoint. */
  purpose?: EditorAssetEligibilityPurpose;
}>;
export type EditorAssetEligibilityReason =
  | "INVALID_IDENTITY" | "IDENTITY_COLLISION" | "TENANT_MISMATCH" | "PROHIBITED_COMMERCE_CONTEXT"
  | "LINEAGE_MISSING" | "REFERENCE_MISMATCH" | "DERIVATIVE_LINEAGE_MISSING"
  | "PRESENTATION_ONLY" | "MASTER_SUPERSEDED" | "LINEAGE_EVIDENCE_MISSING"
  | "RIGHTS_MISSING" | "RIGHTS_SCOPE_MISMATCH" | "RIGHTS_DENIED" | "RIGHTS_REVIEW_REQUIRED"
  | "RIGHTS_EVIDENCE_MISSING" | "CONSENT_MISSING_OR_REVOKED"
  | "QUALIFICATION_MISSING" | "QUALIFICATION_SCOPE_MISMATCH" | "INCOMPATIBLE"
  | "QUALIFICATION_REVIEW_REQUIRED" | "QUALIFICATION_UNKNOWN" | "QUALIFICATION_SUPERSEDED"
  | "QUALIFICATION_EVIDENCE_MISSING" | "NATIONAL_EDITION_MISMATCH"
  | "PRODUCT_MISMATCH" | "METHOD_MISMATCH" | "SURFACE_MISMATCH"
  | "CONFIGURATION_MISMATCH" | "VARIANT_MISMATCH" | "SURFACE_UNRESOLVED";
export type EditorAssetEligibility = Readonly<{
  status: "ELIGIBLE" | "INELIGIBLE" | "REVIEW_REQUIRED";
  eligible: boolean;
  reasons: readonly EditorAssetEligibilityReason[];
}>;

const identityKeys = ["designId", "nationalEditionId", "productionMasterId", "productionMasterVersion",
  "derivativeId", "assetId", "providerQualificationReferenceId"] as const;
const identifier = (value: unknown): boolean => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const validIdentity = (value: EditorMasterReference): boolean =>
  [value.designId, value.productionMasterId, value.productionMasterVersion].every(identifier)
  && identityKeys.every((key) => value[key] === undefined || identifier(value[key]));
const sameIdentity = (a: EditorMasterReference, b: EditorMasterReference): boolean =>
  identityKeys.every((key) => a[key] === b[key]);
const commerceKeys = ["commerceRegion", "currency", "fulfillmentDestination", "fulfillmentDestinationId",
  "retailPrice", "checkout", "checkoutId", "providerJob", "providerJobId"];
const hasCommerce = (value: object): boolean => commerceKeys.some((key) => Object.hasOwn(value, key));

/** Observational current-selection gate. It never rewrites a reference or editor state.
 * Inputs must be obtained from the named authorities in the current tenant scope.
 * Superseded identities remain representable for history, but cannot pass this gate.
 */
export function evaluateEditorAssetReference(input: EditorAssetEligibilityInput): EditorAssetEligibility {
  const { context, reference, lineage, rights, qualification } = input;
  const purpose = input.purpose ?? "EDITOR_REUSE";
  const reasons: EditorAssetEligibilityReason[] = [];
  let blocked = false;
  const add = (reason: EditorAssetEligibilityReason, deny = true) => {
    if (!reasons.includes(reason)) reasons.push(reason);
    blocked ||= deny;
  };
  const result = (): EditorAssetEligibility => Object.freeze({
    status: blocked ? "INELIGIBLE" : reasons.length ? "REVIEW_REQUIRED" : "ELIGIBLE",
    eligible: reasons.length === 0, reasons: Object.freeze([...reasons]),
  });
  // Fail before exposing cross-tenant lineage, rights, or qualification details.
  if ([lineage, rights, qualification].some((record) => record && record.tenantId !== context.tenantId)) {
    add("TENANT_MISMATCH");
    return result();
  }
  if (hasCommerce(context) || hasCommerce(context.product) || hasCommerce(reference)
    || (lineage && hasCommerce(lineage.identity)) || (qualification && hasCommerce(qualification.product))) {
    add("PROHIBITED_COMMERCE_CONTEXT");
  }
  if (!identifier(context.tenantId) || !validIdentity(reference)
    || ![context.product.catalogProductId, context.product.productionConfigurationId,
      context.product.productionMethodId].every(identifier)
    || [context.product.productionSurfaceId, context.product.nationalEditionId, context.product.variantId]
      .some((value) => value !== undefined && !identifier(value))) add("INVALID_IDENTITY");
  const distinct = [reference.designId, reference.productionMasterId, reference.derivativeId, reference.assetId]
    .filter((value) => value !== undefined);
  if (new Set(distinct).size !== distinct.length) add("IDENTITY_COLLISION");
  if (reference.nationalEditionId !== context.product.nationalEditionId) add("NATIONAL_EDITION_MISMATCH");
  if (!context.product.productionSurfaceId) add("SURFACE_UNRESOLVED", false);

  if (!lineage) add("LINEAGE_MISSING", false);
  else {
    if (!validIdentity(lineage.identity) || !identifier(lineage.identity.assetId)) add("INVALID_IDENTITY");
    if (!sameIdentity(reference, lineage.identity)) add("REFERENCE_MISMATCH");
    if (lineage.role === "METHOD_DERIVATIVE" && !lineage.identity.derivativeId) add("DERIVATIVE_LINEAGE_MISSING");
    if (lineage.role === "PRODUCTION_MASTER" && lineage.identity.derivativeId) add("REFERENCE_MISMATCH");
    if (lineage.role === "PRESENTATION_ASSET" && purpose === "EDITOR_REUSE") add("PRESENTATION_ONLY");
    if (!["PRODUCTION_MASTER", "METHOD_DERIVATIVE", "PRESENTATION_ASSET"].includes(lineage.role)) add("INVALID_IDENTITY");
    if (lineage.lifecycle === "SUPERSEDED") add("MASTER_SUPERSEDED");
    else if (lineage.lifecycle !== "ACTIVE") add("INVALID_IDENTITY");
    if (!lineage.provenance || !authorityEvidenceFieldsAreValid(lineage.provenance)) {
      add("LINEAGE_EVIDENCE_MISSING", false);
    }
  }

  if (!rights) add("RIGHTS_MISSING");
  else {
    const evaluated = evaluateNrdcRights(rights, { tenantId: context.tenantId, identity: reference, purpose });
    if (evaluated.reasons.includes("SCOPE_MISMATCH")) add("RIGHTS_SCOPE_MISMATCH");
    if (evaluated.decision === "DENY") add("RIGHTS_DENIED");
    else if (evaluated.decision !== "ALLOW") add("RIGHTS_REVIEW_REQUIRED", false);
    if (evaluated.reasons.includes("EVIDENCE_MISSING")) add("RIGHTS_EVIDENCE_MISSING", false);
    if (evaluated.reasons.includes("CONSENT_MISSING_OR_REVOKED")) add("CONSENT_MISSING_OR_REVOKED");
  }

  if (!qualification) add("QUALIFICATION_MISSING", false);
  else {
    if (!sameIdentity(reference, qualification.identity)) add("QUALIFICATION_SCOPE_MISMATCH");
    const target = qualification.product;
    if (target.catalogProductId !== context.product.catalogProductId) add("PRODUCT_MISMATCH");
    if (target.productionMethodId !== context.product.productionMethodId) add("METHOD_MISMATCH");
    if (target.productionSurfaceId !== context.product.productionSurfaceId) add("SURFACE_MISMATCH");
    if (target.productionConfigurationId !== context.product.productionConfigurationId) add("CONFIGURATION_MISMATCH");
    if (target.variantId !== context.product.variantId) add("VARIANT_MISMATCH");
    if (target.nationalEditionId !== context.product.nationalEditionId) add("NATIONAL_EDITION_MISMATCH");
    switch (qualification.status) {
      case "QUALIFIED": break;
      case "INCOMPATIBLE": add("INCOMPATIBLE"); break;
      case "SUPERSEDED": add("QUALIFICATION_SUPERSEDED"); break;
      case "REVIEW_REQUIRED": add("QUALIFICATION_REVIEW_REQUIRED", false); break;
      default: add("QUALIFICATION_UNKNOWN", false);
    }
    if (!qualification.provenance || !authorityEvidenceFieldsAreValid(qualification.provenance)) {
      add("QUALIFICATION_EVIDENCE_MISSING", false);
    }
  }
  return result();
}
