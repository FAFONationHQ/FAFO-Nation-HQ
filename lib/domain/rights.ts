import { hasActiveConsent, type ConsentDecision, type ConsentPurpose } from "./consent.ts";

export const NRDC_RIGHTS_CONTRACT_VERSION = "NRDC-RIGHTS-1" as const;
export type NrdcRightsDecision = "ALLOW" | "DENY" | "REQUIRE_REVIEW";
export type NrdcRightsPurpose = "EDITOR_REUSE" | "CUSTOMER_PRESENTATION";
export type NrdcRightsIdentity = Readonly<{
  designId: string;
  nationalEditionId?: string;
  productionMasterId: string;
  productionMasterVersion: string;
  derivativeId?: string;
  assetId?: string;
  providerQualificationReferenceId?: string;
}>;
export type NrdcEvidenceReference = Readonly<{
  evidenceReference: string;
  recordedAt: string;
  authorityReference: string;
}>;

/** Neutral authority record. Open string hooks intentionally avoid inventing policy taxonomies. */
export type NrdcRightsAssessment = Readonly<{
  contractVersion: typeof NRDC_RIGHTS_CONTRACT_VERSION;
  tenantId: string;
  identity: NrdcRightsIdentity & Readonly<{ assetId: string }>;
  purpose: NrdcRightsPurpose;
  usageDecision: NrdcRightsDecision;
  restrictionCodes: readonly string[];
  requiredConsentPurposes: readonly ConsentPurpose[];
  consent: readonly ConsentDecision[];
  provenance?: NrdcEvidenceReference;
  criticalContentClassifications?: readonly string[];
  decisionReasons: readonly string[];
  decisionAuthorityReference: string;
  actorClass?: string;
  decidedAt?: string;
  effectiveFrom?: string;
  effectiveUntil?: string;
  decisionVersion: number;
  qualificationReference?: Readonly<{ referenceId: string; status: string }>;
}>;

export type LegacyFafoRightsAssessment = Readonly<{
  tenantId: string;
  identity: NrdcRightsIdentity & Readonly<{ assetId: string }>;
  purpose: "EDITOR_REFERENCE";
  rights: "REUSABLE_FAFO_ASSET" | "REFERENCE_ONLY" | "PREVIOUS_CUSTOM_WORK" | "OWNER_REVIEW_REQUIRED";
  decision: "ALLOWED" | "DENIED" | "REVIEW_REQUIRED";
  requiredConsentPurposes: readonly ConsentPurpose[];
  consent: readonly ConsentDecision[];
  provenance?: NrdcEvidenceReference;
}>;

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const validId = (value: unknown): value is string => typeof value === "string" && ID.test(value);
const identityKeys = ["designId", "nationalEditionId", "productionMasterId", "productionMasterVersion",
  "derivativeId", "assetId", "providerQualificationReferenceId"] as const;
export const sameRightsIdentity = (left: NrdcRightsIdentity, right: NrdcRightsIdentity): boolean =>
  identityKeys.every((key) => left[key] === right[key]);

export function nrdcRightsAssessmentIsValid(value: unknown): value is NrdcRightsAssessment {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<NrdcRightsAssessment>;
  return item.contractVersion === NRDC_RIGHTS_CONTRACT_VERSION
    && validId(item.tenantId) && !!item.identity
    && [item.identity.designId, item.identity.productionMasterId, item.identity.productionMasterVersion]
      .every(validId)
    && validId(item.identity.assetId)
    && [item.identity.nationalEditionId, item.identity.derivativeId,
      item.identity.providerQualificationReferenceId].every((entry) => entry === undefined || validId(entry))
    && (item.purpose === "EDITOR_REUSE" || item.purpose === "CUSTOMER_PRESENTATION")
    && ["ALLOW", "DENY", "REQUIRE_REVIEW"].includes(item.usageDecision ?? "")
    && Array.isArray(item.restrictionCodes) && item.restrictionCodes.every(validId)
    && Array.isArray(item.requiredConsentPurposes) && Array.isArray(item.consent)
    && Array.isArray(item.decisionReasons) && item.decisionReasons.every(validId)
    && validId(item.decisionAuthorityReference)
    && Number.isSafeInteger(item.decisionVersion) && (item.decisionVersion ?? 0) > 0;
}

const legacyDecision = (legacy: LegacyFafoRightsAssessment): NrdcRightsDecision => {
  if (legacy.decision === "DENIED" || legacy.rights === "REFERENCE_ONLY") return "DENY";
  if (legacy.decision !== "ALLOWED" || legacy.rights !== "REUSABLE_FAFO_ASSET") return "REQUIRE_REVIEW";
  return "ALLOW";
};

/** Read compatibility only. Callers must never persist the returned interpretation over history. */
export function decodePersistedRightsAssessment(value: unknown): NrdcRightsAssessment | undefined {
  if (nrdcRightsAssessmentIsValid(value)) return Object.freeze(value);
  if (!value || typeof value !== "object") return undefined;
  const legacy = value as Partial<LegacyFafoRightsAssessment>;
  if (!legacy.identity || legacy.purpose !== "EDITOR_REFERENCE"
    || !["REUSABLE_FAFO_ASSET", "REFERENCE_ONLY", "PREVIOUS_CUSTOM_WORK", "OWNER_REVIEW_REQUIRED"]
      .includes(legacy.rights ?? "")
    || !["ALLOWED", "DENIED", "REVIEW_REQUIRED"].includes(legacy.decision ?? "")
    || !Array.isArray(legacy.requiredConsentPurposes) || !Array.isArray(legacy.consent)) return undefined;
  const complete = legacy as LegacyFafoRightsAssessment;
  return Object.freeze({
    contractVersion: NRDC_RIGHTS_CONTRACT_VERSION,
    tenantId: complete.tenantId,
    identity: complete.identity,
    purpose: "EDITOR_REUSE",
    usageDecision: legacyDecision(complete),
    restrictionCodes: Object.freeze([]),
    requiredConsentPurposes: complete.requiredConsentPurposes,
    consent: complete.consent,
    provenance: complete.provenance,
    decisionReasons: Object.freeze(["LEGACY_COMPATIBILITY_INTERPRETATION"]),
    decisionAuthorityReference: complete.provenance?.authorityReference ?? "LEGACY_AUTHORITY_UNRESOLVED",
    decisionVersion: 1,
  });
}

export type NrdcRightsEvaluation = Readonly<{
  decision: NrdcRightsDecision;
  reasons: readonly ("INVALID" | "SCOPE_MISMATCH" | "EVIDENCE_MISSING" | "CONSENT_MISSING_OR_REVOKED")[];
}>;

export type CustomerPresentationRightsEvaluation = Readonly<{
  allowed: boolean;
  decision: NrdcRightsDecision;
  reasons: readonly (
    | NrdcRightsEvaluation["reasons"][number]
    | "ASSESSMENT_MISSING"
    | "PURPOSE_MISMATCH"
    | "CUSTOM_SHOP_GALLERY_CONSENT_REQUIRED"
    | "DENIED"
    | "REVIEW_REQUIRED"
  )[];
}>;

export function evaluateNrdcRights(
  assessment: NrdcRightsAssessment,
  scope: Readonly<{ tenantId: string; identity: NrdcRightsIdentity; purpose: NrdcRightsPurpose }>,
): NrdcRightsEvaluation {
  const reasons: NrdcRightsEvaluation["reasons"][number][] = [];
  if (!nrdcRightsAssessmentIsValid(assessment)) reasons.push("INVALID");
  if (assessment.tenantId !== scope.tenantId || assessment.purpose !== scope.purpose
    || !sameRightsIdentity(assessment.identity, scope.identity)) reasons.push("SCOPE_MISMATCH");
  if (!assessment.provenance) reasons.push("EVIDENCE_MISSING");
  if (assessment.requiredConsentPurposes.some((purpose) => !hasActiveConsent(assessment.consent, purpose))) {
    reasons.push("CONSENT_MISSING_OR_REVOKED");
  }
  const decision = reasons.length === 0 ? assessment.usageDecision
    : assessment.usageDecision === "DENY" ? "DENY" : "REQUIRE_REVIEW";
  return Object.freeze({ decision, reasons: Object.freeze(reasons) });
}

/** Purpose-specific prerequisite only; it grants no publication, readiness, or delivery authority. */
export function evaluateCustomerPresentationRights(
  assessment: NrdcRightsAssessment | undefined,
  scope: Readonly<{ tenantId: string; identity: NrdcRightsIdentity }>,
): CustomerPresentationRightsEvaluation {
  if (!assessment) {
    return Object.freeze({
      allowed: false,
      decision: "REQUIRE_REVIEW",
      reasons: Object.freeze(["ASSESSMENT_MISSING"] as const),
    });
  }
  const reasons: CustomerPresentationRightsEvaluation["reasons"][number][] = [];
  if (assessment.purpose !== "CUSTOMER_PRESENTATION") reasons.push("PURPOSE_MISMATCH");
  const evaluated = evaluateNrdcRights(assessment, {
    tenantId: scope.tenantId,
    identity: scope.identity,
    purpose: "CUSTOMER_PRESENTATION",
  });
  reasons.push(...evaluated.reasons);
  if (!assessment.requiredConsentPurposes.includes("CUSTOM_SHOP_GALLERY")
    || !hasActiveConsent(assessment.consent, "CUSTOM_SHOP_GALLERY")) {
    reasons.push("CUSTOM_SHOP_GALLERY_CONSENT_REQUIRED");
  }
  if (evaluated.decision === "DENY") reasons.push("DENIED");
  if (evaluated.decision === "REQUIRE_REVIEW") reasons.push("REVIEW_REQUIRED");
  return Object.freeze({
    allowed: evaluated.decision === "ALLOW" && reasons.length === 0,
    decision: evaluated.decision,
    reasons: Object.freeze([...new Set(reasons)]),
  });
}
