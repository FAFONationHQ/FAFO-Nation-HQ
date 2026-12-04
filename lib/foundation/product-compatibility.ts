import { canonicalTenantId } from "./tenant.ts";
import type { TenantId } from "./scope.ts";
import { defineFoundationReference, exactFoundationId, type VersionedFoundationReference } from "./stable-set.ts";

export const COMPATIBILITY_DECISION_STATES = [
  "COMPATIBLE",
  "INCOMPATIBLE",
  "REQUIRES_REVIEW",
  "UNKNOWN",
  "STALE",
  "WITHDRAWN",
] as const;
export type CompatibilityDecisionState = (typeof COMPATIBILITY_DECISION_STATES)[number];

export const QUALIFICATION_EVIDENCE_STATES = ["CURRENT", "STALE", "WITHDRAWN", "CONFLICTING"] as const;
export type QualificationEvidenceState = (typeof QUALIFICATION_EVIDENCE_STATES)[number];

export type CompatibilityDecisionKey = Readonly<{
  tenantId: TenantId;
  artworkMaster: VersionedFoundationReference;
  exactAsset: VersionedFoundationReference;
  product: VersionedFoundationReference;
  variant: VersionedFoundationReference;
  surface: VersionedFoundationReference;
  nationalEdition?: VersionedFoundationReference;
  manufacturingCapability: VersionedFoundationReference;
  policy: VersionedFoundationReference;
  qualificationVersion: string;
}>;

export type QualificationEvidence = Readonly<{
  evidence: VersionedFoundationReference;
  state: QualificationEvidenceState;
  observedAt: string;
  freshUntil: string;
  source: "AUTHORITATIVE" | "SYNTHETIC_TEST";
  alphaPreflight?: VersionedFoundationReference;
  providerCapability?: VersionedFoundationReference;
  governedLifecycle?: VersionedFoundationReference;
}>;

export type CompatibilityDecision = Readonly<{
  decisionId: string;
  operationId: string;
  version: string;
  key: CompatibilityDecisionKey;
  state: CompatibilityDecisionState;
  evidence: readonly QualificationEvidence[];
  dependencyProvenance: readonly VersionedFoundationReference[];
  decidedAt: string;
  supersedesDecisionId?: string;
}>;

export type CompatibilityAuthorityResult = Readonly<{
  compatible: boolean;
  reason:
    | "CURRENT_COMPATIBLE"
    | "NON_COMPATIBLE_DECISION"
    | "EXACT_KEY_MISMATCH"
    | "MISSING_EVIDENCE"
    | "STALE_EVIDENCE"
    | "WITHDRAWN_EVIDENCE"
    | "CONFLICTING_EVIDENCE"
    | "SYNTHETIC_EVIDENCE";
}>;

function exactTimestamp(value: unknown, label: string): string {
  const timestamp = exactFoundationId(value, label);
  if (Number.isNaN(Date.parse(timestamp))) throw new Error(`${label} must be a valid timestamp.`);
  return timestamp;
}

export function defineCompatibilityDecisionKey(value: CompatibilityDecisionKey): CompatibilityDecisionKey {
  const tenantId = canonicalTenantId(value.tenantId);
  if (tenantId !== value.tenantId) throw new Error("Compatibility decision tenantId must be exact.");
  return Object.freeze({
    tenantId,
    artworkMaster: defineFoundationReference(value.artworkMaster),
    exactAsset: defineFoundationReference(value.exactAsset),
    product: defineFoundationReference(value.product),
    variant: defineFoundationReference(value.variant),
    surface: defineFoundationReference(value.surface),
    ...(value.nationalEdition ? { nationalEdition: defineFoundationReference(value.nationalEdition) } : {}),
    manufacturingCapability: defineFoundationReference(value.manufacturingCapability),
    policy: defineFoundationReference(value.policy),
    qualificationVersion: exactFoundationId(value.qualificationVersion, "qualification version"),
  });
}

function defineEvidence(value: QualificationEvidence): QualificationEvidence {
  if (!(QUALIFICATION_EVIDENCE_STATES as readonly string[]).includes(value.state)) throw new Error("Unsupported qualification evidence state.");
  if (value.source !== "AUTHORITATIVE" && value.source !== "SYNTHETIC_TEST") throw new Error("Unsupported qualification evidence source.");
  const observedAt = exactTimestamp(value.observedAt, "evidence observedAt");
  const freshUntil = exactTimestamp(value.freshUntil, "evidence freshUntil");
  if (Date.parse(freshUntil) < Date.parse(observedAt)) throw new Error("Evidence freshness cannot precede observation.");
  return Object.freeze({
    evidence: defineFoundationReference(value.evidence),
    state: value.state,
    observedAt,
    freshUntil,
    source: value.source,
    ...(value.alphaPreflight ? { alphaPreflight: defineFoundationReference(value.alphaPreflight) } : {}),
    ...(value.providerCapability ? { providerCapability: defineFoundationReference(value.providerCapability) } : {}),
    ...(value.governedLifecycle ? { governedLifecycle: defineFoundationReference(value.governedLifecycle) } : {}),
  });
}

export function defineCompatibilityDecision(value: CompatibilityDecision): CompatibilityDecision {
  if (!(COMPATIBILITY_DECISION_STATES as readonly string[]).includes(value.state)) throw new Error("Unsupported compatibility decision state.");
  const evidence = value.evidence.map(defineEvidence);
  const evidenceKeys = evidence.map(({ evidence: reference }) => `${reference.authority}\u0000${reference.id}\u0000${reference.version}`);
  if (new Set(evidenceKeys).size !== evidence.length) throw new Error("Qualification evidence identities must be unique.");
  const dependencies = value.dependencyProvenance.map(defineFoundationReference);
  return Object.freeze({
    decisionId: exactFoundationId(value.decisionId, "decisionId"),
    operationId: exactFoundationId(value.operationId, "operationId"),
    version: exactFoundationId(value.version, "decision version"),
    key: defineCompatibilityDecisionKey(value.key),
    state: value.state,
    evidence: Object.freeze(evidence),
    dependencyProvenance: Object.freeze(dependencies),
    decidedAt: exactTimestamp(value.decidedAt, "decidedAt"),
    ...(value.supersedesDecisionId ? { supersedesDecisionId: exactFoundationId(value.supersedesDecisionId, "superseded decisionId") } : {}),
  });
}

function sameReference(left: VersionedFoundationReference | undefined, right: VersionedFoundationReference | undefined): boolean {
  if (!left || !right) return left === right;
  return left.authority === right.authority && left.id === right.id && left.version === right.version;
}

export function sameCompatibilityDecisionKey(left: CompatibilityDecisionKey, right: CompatibilityDecisionKey): boolean {
  return left.tenantId === right.tenantId
    && sameReference(left.artworkMaster, right.artworkMaster)
    && sameReference(left.exactAsset, right.exactAsset)
    && sameReference(left.product, right.product)
    && sameReference(left.variant, right.variant)
    && sameReference(left.surface, right.surface)
    && sameReference(left.nationalEdition, right.nationalEdition)
    && sameReference(left.manufacturingCapability, right.manufacturingCapability)
    && sameReference(left.policy, right.policy)
    && left.qualificationVersion === right.qualificationVersion;
}

export function compatibilityAuthority(
  decisionInput: CompatibilityDecision | undefined,
  requestedKeyInput: CompatibilityDecisionKey,
  evaluatedAt: string,
): CompatibilityAuthorityResult {
  if (!decisionInput) return Object.freeze({ compatible: false, reason: "MISSING_EVIDENCE" });
  const decision = defineCompatibilityDecision(decisionInput);
  const requestedKey = defineCompatibilityDecisionKey(requestedKeyInput);
  if (!sameCompatibilityDecisionKey(decision.key, requestedKey)) return Object.freeze({ compatible: false, reason: "EXACT_KEY_MISMATCH" });
  if (decision.state !== "COMPATIBLE") return Object.freeze({ compatible: false, reason: "NON_COMPATIBLE_DECISION" });
  if (decision.evidence.length === 0) return Object.freeze({ compatible: false, reason: "MISSING_EVIDENCE" });
  if (decision.evidence.some(({ source }) => source === "SYNTHETIC_TEST")) return Object.freeze({ compatible: false, reason: "SYNTHETIC_EVIDENCE" });
  if (decision.evidence.some(({ state }) => state === "WITHDRAWN")) return Object.freeze({ compatible: false, reason: "WITHDRAWN_EVIDENCE" });
  if (decision.evidence.some(({ state }) => state === "CONFLICTING")) return Object.freeze({ compatible: false, reason: "CONFLICTING_EVIDENCE" });
  const evaluationTime = Date.parse(exactTimestamp(evaluatedAt, "compatibility evaluatedAt"));
  if (decision.evidence.some(({ state, freshUntil }) => state === "STALE" || Date.parse(freshUntil) < evaluationTime)) {
    return Object.freeze({ compatible: false, reason: "STALE_EVIDENCE" });
  }
  return Object.freeze({ compatible: true, reason: "CURRENT_COMPATIBLE" });
}

export function compatibilityConfersOnlyQualification(result: CompatibilityAuthorityResult): Readonly<{
  compatible: boolean;
  publicationAuthorized: false;
  availabilityAuthorized: false;
  paymentAdmitted: false;
  productionApproved: false;
}> {
  return Object.freeze({
    compatible: result.compatible,
    publicationAuthorized: false,
    availabilityAuthorized: false,
    paymentAdmitted: false,
    productionApproved: false,
  });
}
