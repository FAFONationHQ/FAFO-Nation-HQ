import { createHash } from "node:crypto";

import { Prisma, type PrismaClient, type QualificationAuthorityLifecycle } from "@prisma/client";

import {
  authorityEvidenceFieldsAreValid,
  authorityEvidenceIdentifierIsValid,
  parseAuthorityEvidenceTimestamp,
  type ValidAuthorityEvidenceFields,
} from "../domain/authority-evidence.ts";
import { authorize } from "../domain/authorization.ts";
import type { GalleryAccess } from "../gallery/repository.ts";
import {
  compatibilityAuthority,
  defineCompatibilityDecision,
  defineCompatibilityDecisionKey,
  type CompatibilityDecision,
  type CompatibilityDecisionKey,
} from "./product-compatibility.ts";
import type {
  ProductPersistenceOperation,
  QualificationPersistenceBindings,
} from "./prisma-product-truth-repository.ts";

export type QualificationApplicabilityRegistryLookup = Readonly<{
  assetAuthorityBindingId: string;
  key: CompatibilityDecisionKey;
  bindings: QualificationPersistenceBindings;
}>;

export type QualificationAuthorityReference = Readonly<{
  authorityId: string;
  version: number;
}>;

export type QualificationApplicabilityRegistryEntry = Readonly<{
  tenantId: string;
  applicabilityScopeId: string;
  assetAuthorityBindingId: string;
  key: CompatibilityDecisionKey;
  bindings: QualificationPersistenceBindings;
  currentAuthority?: QualificationAuthorityReference;
  authorityVersion: number;
  createdAt: string;
  updatedAt: string;
}>;

export type QualificationAuthorityRecord = Readonly<{
  tenantId: string;
  authorityId: string;
  version: number;
  applicabilityScopeId: string;
  qualificationId: string;
  qualificationPersistenceVersion: number;
  lifecycle: QualificationAuthorityLifecycle;
  predecessor?: QualificationAuthorityReference;
  replacement?: QualificationAuthorityReference;
  provenance: ValidAuthorityEvidenceFields;
  createdAt: string;
}>;

export type QualificationAuthorityReadFailureCode =
  | "INVALID_REQUEST"
  | "NOT_FOUND"
  | "INTEGRITY_FAILURE"
  | "PERSISTENCE_FAILURE";

export type QualificationAuthorityReadResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; code: QualificationAuthorityReadFailureCode }>;

export type QualificationAuthorityQualificationReference = Readonly<{
  qualificationId: string;
  qualificationPersistenceVersion: number;
}>;

type QualificationAuthorityTransitionBase = Readonly<{
  applicability: QualificationApplicabilityRegistryLookup;
  applicabilityScopeId: string;
  operation: ProductPersistenceOperation;
  provenance: ValidAuthorityEvidenceFields;
}>;

export type QualificationAuthorityTransitionState = QualificationAuthorityLifecycle | "INVALIDATED";

export type EstablishQualificationAuthorityInput = QualificationAuthorityTransitionBase & Readonly<{
  action: "ESTABLISH";
  authority: QualificationAuthorityReference;
  qualification: QualificationAuthorityQualificationReference;
  resultingState: "ACTIVE";
}>;

export type InvalidateQualificationAuthorityInput = QualificationAuthorityTransitionBase & Readonly<{
  action: "INVALIDATE";
  authority: QualificationAuthorityReference;
  sourceState: "ACTIVE";
  resultingState: "INVALIDATED";
}>;

export type ReassessQualificationAuthorityInput = QualificationAuthorityTransitionBase & Readonly<{
  action: "REASSESS";
  authority: QualificationAuthorityReference;
  resultingAuthority: QualificationAuthorityReference;
  qualification: QualificationAuthorityQualificationReference;
  outcome: CompatibilityDecision;
  sourceState: "ACTIVE";
  resultingState: "ACTIVE";
}>;

export type RequalifyQualificationAuthorityInput = QualificationAuthorityTransitionBase & Readonly<{
  action: "REQUALIFY";
  predecessorAuthority: QualificationAuthorityReference;
  resultingAuthority: QualificationAuthorityReference;
  qualification: QualificationAuthorityQualificationReference;
  sourceState: "INVALIDATED";
  resultingState: "ACTIVE";
}>;

export type WithdrawQualificationAuthorityInput = QualificationAuthorityTransitionBase & Readonly<{
  action: "WITHDRAW";
  authority: QualificationAuthorityReference;
  sourceState: "ACTIVE" | "INVALIDATED";
  resultingState: "WITHDRAWN";
}>;

export type SupersedeQualificationAuthorityInput = QualificationAuthorityTransitionBase & Readonly<{
  action: "SUPERSEDE";
  predecessorAuthority: QualificationAuthorityReference;
  replacementAuthority: QualificationAuthorityReference;
  qualification: QualificationAuthorityQualificationReference;
  sourceState: "ACTIVE" | "INVALIDATED";
  resultingState: "SUPERSEDED";
}>;

export type QualificationAuthorityTransitionInput =
  | EstablishQualificationAuthorityInput
  | InvalidateQualificationAuthorityInput
  | ReassessQualificationAuthorityInput
  | RequalifyQualificationAuthorityInput
  | WithdrawQualificationAuthorityInput
  | SupersedeQualificationAuthorityInput;

export type QualificationAuthorityTransactionalInput = Exclude<
  QualificationAuthorityTransitionInput,
  ReassessQualificationAuthorityInput
>;

export type QualificationAuthorityTransitionEvent = Readonly<{
  tenantId: string;
  eventId: string;
  applicabilityScopeId: string;
  action: QualificationAuthorityTransitionInput["action"];
  operationId: string;
  requestFingerprint: string;
  previousAuthority?: QualificationAuthorityReference;
  resultingAuthority: QualificationAuthorityReference;
  previousLifecycle?: QualificationAuthorityTransitionState;
  resultingLifecycle: QualificationAuthorityTransitionState;
  provenance: ValidAuthorityEvidenceFields;
  createdAt: string;
}>;

export type QualificationAuthorityTransitionFailureCode =
  | "INVALID_REQUEST"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_TRANSITION"
  | "STALE_STATE"
  | "IDEMPOTENCY_CONFLICT"
  | "INTEGRITY_FAILURE"
  | "PERSISTENCE_FAILURE";

export type QualificationAuthorityTransitionValue = Readonly<{
  applicability: QualificationApplicabilityRegistryEntry;
  authority: QualificationAuthorityRecord;
  event: QualificationAuthorityTransitionEvent;
}>;

export type QualificationAuthorityTransitionResult =
  | Readonly<{
      ok: true;
      value: QualificationAuthorityTransitionValue;
      replayed?: boolean;
    }>
  | Readonly<{
      ok: false;
      code: QualificationAuthorityTransitionFailureCode;
      actualAuthorityVersion?: number;
    }>;

const authorityReferenceIsValid = (value: QualificationAuthorityReference): boolean =>
  authorityEvidenceIdentifierIsValid(value.authorityId)
  && Number.isSafeInteger(value.version)
  && value.version >= 0;

const qualificationReferenceIsValid = (
  value: QualificationAuthorityQualificationReference,
): boolean => authorityEvidenceIdentifierIsValid(value.qualificationId)
  && Number.isSafeInteger(value.qualificationPersistenceVersion)
  && value.qualificationPersistenceVersion > 0;

export const qualificationAuthorityTransitionInputIsStructurallyValid = (
  value: QualificationAuthorityTransitionInput,
): boolean => {
  const baseIsValid = authorityEvidenceIdentifierIsValid(value.applicabilityScopeId)
    && authorityEvidenceIdentifierIsValid(value.operation.operationId)
    && authorityEvidenceIdentifierIsValid(value.operation.requestFingerprint)
    && Number.isSafeInteger(value.operation.expectedVersion)
    && value.operation.expectedVersion >= 0
    && lookupIsValid(value.applicability)
    && authorityEvidenceFieldsAreValid(value.provenance);
  if (!baseIsValid) return false;
  switch (value.action) {
    case "ESTABLISH":
      return authorityReferenceIsValid(value.authority)
        && qualificationReferenceIsValid(value.qualification)
        && value.resultingState === "ACTIVE";
    case "INVALIDATE":
      return authorityReferenceIsValid(value.authority)
        && value.sourceState === "ACTIVE"
        && value.resultingState === "INVALIDATED";
    case "REASSESS": {
      let outcome: CompatibilityDecision;
      try {
        outcome = defineCompatibilityDecision(value.outcome);
      } catch {
        return false;
      }
      return authorityReferenceIsValid(value.authority)
        && authorityReferenceIsValid(value.resultingAuthority)
        && value.authority.authorityId === value.resultingAuthority.authorityId
        && value.resultingAuthority.version === value.authority.version + 1
        && qualificationReferenceIsValid(value.qualification)
        && value.qualification.qualificationId === outcome.decisionId
        && JSON.stringify(outcome.key) === JSON.stringify(value.applicability.key)
        && value.sourceState === "ACTIVE"
        && value.resultingState === "ACTIVE";
    }
    case "REQUALIFY":
      return authorityReferenceIsValid(value.predecessorAuthority)
        && authorityReferenceIsValid(value.resultingAuthority)
        && value.predecessorAuthority.authorityId !== value.resultingAuthority.authorityId
        && qualificationReferenceIsValid(value.qualification)
        && value.sourceState === "INVALIDATED"
        && value.resultingState === "ACTIVE";
    case "WITHDRAW":
      return authorityReferenceIsValid(value.authority)
        && (value.sourceState === "ACTIVE" || value.sourceState === "INVALIDATED")
        && value.resultingState === "WITHDRAWN";
    case "SUPERSEDE":
      return authorityReferenceIsValid(value.predecessorAuthority)
        && authorityReferenceIsValid(value.replacementAuthority)
        && value.predecessorAuthority.authorityId !== value.replacementAuthority.authorityId
        && qualificationReferenceIsValid(value.qualification)
        && (value.sourceState === "ACTIVE" || value.sourceState === "INVALIDATED")
        && value.resultingState === "SUPERSEDED";
  }
};

export interface QualificationAuthorityReadRepository {
  findApplicability(
    access: GalleryAccess,
    lookup: QualificationApplicabilityRegistryLookup,
  ): Promise<QualificationAuthorityReadResult<QualificationApplicabilityRegistryEntry>>;

  readCurrent(
    access: GalleryAccess,
    lookup: QualificationApplicabilityRegistryLookup,
  ): Promise<QualificationAuthorityReadResult<QualificationAuthorityRecord>>;

  readHistory(
    access: GalleryAccess,
    applicabilityScopeId: string,
  ): Promise<QualificationAuthorityReadResult<readonly QualificationAuthorityRecord[]>>;

  applyAuthorizedTransition(
    access: GalleryAccess,
    request: QualificationAuthorityTransactionalInput,
  ): Promise<QualificationAuthorityTransitionResult>;
}

const success = <T>(value: T): QualificationAuthorityReadResult<T> =>
  Object.freeze({ ok: true, value });

const failure = (code: QualificationAuthorityReadFailureCode): QualificationAuthorityReadResult<never> =>
  Object.freeze({ ok: false, code });

const readPermitted = (access: GalleryAccess): boolean =>
  authorityEvidenceIdentifierIsValid(access.tenantId)
  && authorityEvidenceIdentifierIsValid(access.authorization.subjectId)
  && authorize(access.authorization, "custom-shop.operate").allowed;

const positiveVersion = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0;

const lookupIsValid = (lookup: QualificationApplicabilityRegistryLookup): boolean => {
  try {
    defineCompatibilityDecisionKey(lookup.key);
  } catch {
    return false;
  }
  return authorityEvidenceIdentifierIsValid(lookup.assetAuthorityBindingId)
    && positiveVersion(lookup.bindings.artworkMasterVersion)
    && positiveVersion(lookup.bindings.productVersion)
    && positiveVersion(lookup.bindings.variantVersion)
    && positiveVersion(lookup.bindings.surfaceVersion)
    && (lookup.bindings.nationalEditionVersion === undefined
      || positiveVersion(lookup.bindings.nationalEditionVersion))
    && (lookup.key.nationalEdition === undefined
      ? lookup.bindings.nationalEditionVersion === undefined
      : lookup.bindings.nationalEditionVersion !== undefined);
};

const applicabilityWhere = (lookup: QualificationApplicabilityRegistryLookup) => ({
  tenantId: lookup.key.tenantId,
  assetAuthorityBindingId: lookup.assetAuthorityBindingId,
  artworkMasterId: lookup.key.artworkMaster.id,
  artworkMasterVersion: lookup.bindings.artworkMasterVersion,
  exactAssetId: lookup.key.exactAsset.id,
  productId: lookup.key.product.id,
  productVersion: lookup.bindings.productVersion,
  productDefinitionVersion: lookup.key.product.version,
  variantId: lookup.key.variant.id,
  variantVersion: lookup.bindings.variantVersion,
  variantDefinitionVersion: lookup.key.variant.version,
  surfaceId: lookup.key.surface.id,
  surfaceVersion: lookup.bindings.surfaceVersion,
  surfaceDefinitionVersion: lookup.key.surface.version,
  nationalEditionId: lookup.key.nationalEdition?.id ?? null,
  nationalEditionVersion: lookup.bindings.nationalEditionVersion ?? null,
  nationalEditionDefinitionVersion: lookup.key.nationalEdition?.version ?? null,
  manufacturingAuthority: lookup.key.manufacturingCapability.authority,
  manufacturingCapabilityId: lookup.key.manufacturingCapability.id,
  manufacturingCapabilityVersion: lookup.key.manufacturingCapability.version,
  policyAuthority: lookup.key.policy.authority,
  policyId: lookup.key.policy.id,
  policyVersion: lookup.key.policy.version,
  qualificationVersion: lookup.key.qualificationVersion,
});

const scopeSelect = Object.freeze({
  tenantId: true,
  id: true,
  assetAuthorityBindingId: true,
  artworkMasterId: true,
  artworkMasterVersion: true,
  exactAssetId: true,
  productId: true,
  productVersion: true,
  productDefinitionVersion: true,
  variantId: true,
  variantVersion: true,
  variantDefinitionVersion: true,
  surfaceId: true,
  surfaceVersion: true,
  surfaceDefinitionVersion: true,
  nationalEditionId: true,
  nationalEditionVersion: true,
  nationalEditionDefinitionVersion: true,
  manufacturingAuthority: true,
  manufacturingCapabilityId: true,
  manufacturingCapabilityVersion: true,
  policyAuthority: true,
  policyId: true,
  policyVersion: true,
  qualificationVersion: true,
  currentAuthorityId: true,
  currentAuthorityVersion: true,
  authorityVersion: true,
  createdAt: true,
  updatedAt: true,
} as const);

const qualificationSelect = Object.freeze({
  tenantId: true,
  id: true,
  operationId: true,
  decisionVersion: true,
  state: true,
  artworkMasterAuthority: true,
  artworkMasterId: true,
  artworkMasterVersion: true,
  artworkMasterVersionRef: true,
  exactAssetAuthority: true,
  exactAssetId: true,
  exactAssetVersion: true,
  productId: true,
  productVersion: true,
  productDefinitionVersion: true,
  variantId: true,
  variantVersion: true,
  variantDefinitionVersion: true,
  surfaceId: true,
  surfaceVersion: true,
  surfaceDefinitionVersion: true,
  nationalEditionId: true,
  nationalEditionVersion: true,
  nationalEditionDefinitionVersion: true,
  manufacturingAuthority: true,
  manufacturingCapabilityId: true,
  manufacturingCapabilityVersion: true,
  policyAuthority: true,
  policyId: true,
  policyVersion: true,
  qualificationVersion: true,
  evidence: true,
  dependencyProvenance: true,
  decidedAt: true,
} as const);

const authoritySelect = Object.freeze({
  tenantId: true,
  id: true,
  version: true,
  applicabilityScopeId: true,
  qualificationId: true,
  qualificationPersistenceVersion: true,
  lifecycle: true,
  predecessorAuthorityId: true,
  predecessorAuthorityVersion: true,
  replacementAuthorityId: true,
  replacementAuthorityVersion: true,
  provenance: true,
  createdAt: true,
  qualification: { select: qualificationSelect },
} as const);

const authorityEventSelect = Object.freeze({
  tenantId: true,
  id: true,
  applicabilityScopeId: true,
  operationId: true,
  requestFingerprint: true,
  previousAuthorityId: true,
  previousAuthorityVersion: true,
  resultingAuthorityId: true,
  resultingAuthorityVersion: true,
  previousLifecycle: true,
  resultingLifecycle: true,
  provenance: true,
  createdAt: true,
} as const);

type ScopeRow = Prisma.QualificationApplicabilityScopeGetPayload<{ select: typeof scopeSelect }>;
type AuthorityRow = Prisma.QualificationAuthorityGetPayload<{ select: typeof authoritySelect }>;
type QualificationRow = Prisma.ProductArtworkQualificationGetPayload<{
  select: typeof qualificationSelect;
}>;
type AuthorityEventRow = Prisma.QualificationAuthorityEventGetPayload<{
  select: typeof authorityEventSelect;
}>;

const scopeFromRow = (
  row: NonNullable<ScopeRow>,
  lookup: QualificationApplicabilityRegistryLookup,
): QualificationApplicabilityRegistryEntry =>
  Object.freeze({
    tenantId: row.tenantId,
    applicabilityScopeId: row.id,
    assetAuthorityBindingId: row.assetAuthorityBindingId,
    key: defineCompatibilityDecisionKey(lookup.key),
    bindings: Object.freeze({
      artworkMasterVersion: row.artworkMasterVersion,
      productVersion: row.productVersion,
      variantVersion: row.variantVersion,
      surfaceVersion: row.surfaceVersion,
      ...(row.nationalEditionVersion === null ? {} : { nationalEditionVersion: row.nationalEditionVersion }),
    }),
    ...(row.currentAuthorityId === null || row.currentAuthorityVersion === null
      ? {}
      : { currentAuthority: Object.freeze({ authorityId: row.currentAuthorityId, version: row.currentAuthorityVersion }) }),
    authorityVersion: row.authorityVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });

const authorityFromRow = (row: NonNullable<AuthorityRow>): QualificationAuthorityRecord | null => {
  if (!authorityEvidenceFieldsAreValid(row.provenance)) return null;
  const paired = (
    id: string | null,
    version: number | null,
  ): QualificationAuthorityReference | undefined => id === null || version === null
    ? undefined
    : Object.freeze({ authorityId: id, version });
  if ((row.predecessorAuthorityId === null) !== (row.predecessorAuthorityVersion === null)
    || (row.replacementAuthorityId === null) !== (row.replacementAuthorityVersion === null)) return null;
  const predecessor = paired(row.predecessorAuthorityId, row.predecessorAuthorityVersion);
  const replacement = paired(row.replacementAuthorityId, row.replacementAuthorityVersion);
  return Object.freeze({
    tenantId: row.tenantId,
    authorityId: row.id,
    version: row.version,
    applicabilityScopeId: row.applicabilityScopeId,
    qualificationId: row.qualificationId,
    qualificationPersistenceVersion: row.qualificationPersistenceVersion,
    lifecycle: row.lifecycle,
    ...(predecessor ? { predecessor } : {}),
    ...(replacement ? { replacement } : {}),
    provenance: Object.freeze(row.provenance),
    createdAt: row.createdAt.toISOString(),
  });
};

const qualificationMatches = (
  qualification: QualificationRow,
  lookup: QualificationApplicabilityRegistryLookup,
): boolean => {
  const edition = lookup.key.nationalEdition;
  return qualification.tenantId === lookup.key.tenantId
    && qualification.artworkMasterAuthority === lookup.key.artworkMaster.authority
    && qualification.artworkMasterId === lookup.key.artworkMaster.id
    && qualification.artworkMasterVersion === lookup.bindings.artworkMasterVersion
    && qualification.artworkMasterVersionRef === lookup.key.artworkMaster.version
    && qualification.exactAssetAuthority === lookup.key.exactAsset.authority
    && qualification.exactAssetId === lookup.key.exactAsset.id
    && qualification.exactAssetVersion === lookup.key.exactAsset.version
    && qualification.productId === lookup.key.product.id
    && qualification.productVersion === lookup.bindings.productVersion
    && qualification.productDefinitionVersion === lookup.key.product.version
    && qualification.variantId === lookup.key.variant.id
    && qualification.variantVersion === lookup.bindings.variantVersion
    && qualification.variantDefinitionVersion === lookup.key.variant.version
    && qualification.surfaceId === lookup.key.surface.id
    && qualification.surfaceVersion === lookup.bindings.surfaceVersion
    && qualification.surfaceDefinitionVersion === lookup.key.surface.version
    && qualification.nationalEditionId === (edition?.id ?? null)
    && qualification.nationalEditionVersion === (lookup.bindings.nationalEditionVersion ?? null)
    && qualification.nationalEditionDefinitionVersion === (edition?.version ?? null)
    && qualification.manufacturingAuthority === lookup.key.manufacturingCapability.authority
    && qualification.manufacturingCapabilityId === lookup.key.manufacturingCapability.id
    && qualification.manufacturingCapabilityVersion === lookup.key.manufacturingCapability.version
    && qualification.policyAuthority === lookup.key.policy.authority
    && qualification.policyId === lookup.key.policy.id
    && qualification.policyVersion === lookup.key.policy.version
    && qualification.qualificationVersion === lookup.key.qualificationVersion;
};

const authorityQualificationMatches = (
  row: AuthorityRow,
  lookup: QualificationApplicabilityRegistryLookup,
): boolean => qualificationMatches(row.qualification, lookup);

const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

const transitionSuccess = (
  value: QualificationAuthorityTransitionValue,
  replayed: boolean,
): QualificationAuthorityTransitionResult => Object.freeze({ ok: true, value, replayed });

const transitionFailure = (
  code: QualificationAuthorityTransitionFailureCode,
  actualAuthorityVersion?: number,
): QualificationAuthorityTransitionResult => Object.freeze({
  ok: false,
  code,
  ...(actualAuthorityVersion === undefined ? {} : { actualAuthorityVersion }),
});

const qualificationAuthorityEventId = (
  tenantId: string,
  operationId: string,
  resultingAuthorityVersion: number,
): string => `qualification-authority-event:${createHash("sha256")
  .update(JSON.stringify({ tenantId, operationId, resultingAuthorityVersion }))
  .digest("hex")}`;

type QualificationAuthorityTransaction = Prisma.TransactionClient;
type QualificationAuthorityReplayOutcome = Readonly<{
  scope: ScopeRow;
  authority: QualificationAuthorityRecord;
  event: QualificationAuthorityTransitionEvent;
  replayed: true;
}>;

class QualificationAuthorityTransitionFault extends Error {
  constructor(
    readonly code: QualificationAuthorityTransitionFailureCode,
    readonly actualAuthorityVersion?: number,
  ) {
    super(code);
  }
}

const eventFromRow = (
  row: AuthorityEventRow,
  action: QualificationAuthorityTransactionalInput["action"],
): QualificationAuthorityTransitionEvent | null => {
  if (!authorityEvidenceFieldsAreValid(row.provenance)) return null;
  if ((row.previousAuthorityId === null) !== (row.previousAuthorityVersion === null)
    || (row.previousAuthorityId === null) !== (row.previousLifecycle === null)) return null;
  return Object.freeze({
    tenantId: row.tenantId,
    eventId: row.id,
    applicabilityScopeId: row.applicabilityScopeId,
    action,
    operationId: row.operationId,
    requestFingerprint: row.requestFingerprint,
    ...(row.previousAuthorityId === null || row.previousAuthorityVersion === null
      ? {}
      : {
          previousAuthority: Object.freeze({
            authorityId: row.previousAuthorityId,
            version: row.previousAuthorityVersion,
          }),
        }),
    resultingAuthority: Object.freeze({
      authorityId: row.resultingAuthorityId,
      version: row.resultingAuthorityVersion,
    }),
    ...(row.previousLifecycle === null ? {} : { previousLifecycle: row.previousLifecycle }),
    resultingLifecycle: row.resultingLifecycle,
    provenance: Object.freeze(row.provenance),
    createdAt: row.createdAt.toISOString(),
  });
};

const replayAuthorizedTransition = async (
  tx: QualificationAuthorityTransaction,
  tenantId: string,
  request: QualificationAuthorityTransactionalInput,
): Promise<QualificationAuthorityReplayOutcome | null> => {
  const operation = await tx.qualificationAuthorityOperation.findUnique({
    where: { tenantId_id: { tenantId, id: request.operation.operationId } },
  });
  if (!operation) return null;
  if (operation.requestFingerprint !== request.operation.requestFingerprint) {
    throw new QualificationAuthorityTransitionFault("IDEMPOTENCY_CONFLICT");
  }

  const startingReference = request.action === "ESTABLISH"
    ? undefined
    : request.action === "INVALIDATE" || request.action === "WITHDRAW"
      ? request.authority
      : request.predecessorAuthority;
  const finalReference = request.action === "ESTABLISH"
    ? request.authority
    : request.action === "INVALIDATE" || request.action === "WITHDRAW"
      ? Object.freeze({ authorityId: request.authority.authorityId, version: request.authority.version + 1 })
      : request.action === "REQUALIFY"
        ? request.resultingAuthority
        : request.replacementAuthority;
  const replacementOperation = request.action === "REQUALIFY" || request.action === "SUPERSEDE";
  const sourceLifecycle = request.action === "ESTABLISH" ? undefined : request.sourceState;
  const requiredCardinality = replacementOperation ? 2 : 1;
  if (operation.action !== request.action
    || operation.applicabilityScopeId !== request.applicabilityScopeId
    || operation.expectedStartingAuthorityId !== (startingReference?.authorityId ?? null)
    || operation.expectedStartingAuthorityVersion !== (startingReference?.version ?? null)
    || operation.expectedFinalAuthorityId !== finalReference.authorityId
    || operation.expectedFinalAuthorityVersion !== finalReference.version
    || operation.requiredTransitionCount !== requiredCardinality
    || operation.requiredEventCount !== requiredCardinality) {
    throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
  }

  const scope = await tx.qualificationApplicabilityScope.findFirst({
    where: { ...applicabilityWhere(request.applicability), id: request.applicabilityScopeId },
    select: scopeSelect,
  });
  const events = await tx.qualificationAuthorityEvent.findMany({
    where: { tenantId, operationId: operation.id },
    orderBy: { resultingAuthorityVersion: "asc" },
    select: authorityEventSelect,
  });
  if (!scope || events.length !== requiredCardinality
    || scope.currentAuthorityId === null || scope.currentAuthorityVersion === null
    || scope.authorityVersion < finalReference.version) {
    throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
  }

  const eventSetIsExact = events.every((event, index) =>
    event.id === qualificationAuthorityEventId(tenantId, operation.id, event.resultingAuthorityVersion)
    && event.operationId === operation.id
    && event.requestFingerprint === operation.requestFingerprint
    && event.applicabilityScopeId === operation.applicabilityScopeId
    && event.tenantId === tenantId
    && event.resultingAuthorityVersion === finalReference.version - (events.length - 1 - index)
    && authorityEvidenceFieldsAreValid(event.provenance));
  if (!eventSetIsExact) throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");

  const operationAuthorities = await tx.qualificationAuthority.findMany({
    where: {
      tenantId,
      applicabilityScopeId: operation.applicabilityScopeId,
      version: {
        gte: startingReference?.version ?? finalReference.version,
        lte: finalReference.version,
      },
    },
    orderBy: { version: "asc" },
    select: authoritySelect,
  });
  const expectedAuthorityCount = requiredCardinality + (startingReference ? 1 : 0);
  if (operationAuthorities.length !== expectedAuthorityCount) {
    throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
  }
  const startingAuthority = startingReference ? operationAuthorities[0] : undefined;
  const finalAuthority = operationAuthorities[operationAuthorities.length - 1];
  const intermediateAuthority = replacementOperation ? operationAuthorities[1] : undefined;
  if (!finalAuthority
    || finalAuthority.id !== finalReference.authorityId
    || finalAuthority.version !== finalReference.version
    || finalAuthority.lifecycle !== (request.action === "INVALIDATE"
      ? "INVALIDATED"
      : request.action === "WITHDRAW" ? "WITHDRAWN" : "ACTIVE")
    || !authorityQualificationMatches(finalAuthority, request.applicability)
    || !authorityEvidenceFieldsAreValid(finalAuthority.provenance)
    || finalAuthority.replacementAuthorityId !== null
    || finalAuthority.replacementAuthorityVersion !== null) {
    throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
  }
  if (startingReference && (!startingAuthority
    || startingAuthority.id !== startingReference.authorityId
    || startingAuthority.version !== startingReference.version
    || startingAuthority.lifecycle !== sourceLifecycle
    || !authorityQualificationMatches(startingAuthority, request.applicability))) {
    throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
  }

  const firstEvent = events[0];
  const finalEvent = events[events.length - 1];
  if (!firstEvent || !finalEvent) throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
  if (request.action === "ESTABLISH") {
    if (finalAuthority.predecessorAuthorityId !== null
      || finalAuthority.predecessorAuthorityVersion !== null
      || firstEvent.previousAuthorityId !== null
      || firstEvent.previousAuthorityVersion !== null
      || firstEvent.previousLifecycle !== null
      || firstEvent.resultingAuthorityId !== finalAuthority.id
      || firstEvent.resultingLifecycle !== "ACTIVE") {
      throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
    }
  } else if (!replacementOperation) {
    if (!startingAuthority
      || finalAuthority.predecessorAuthorityId !== startingAuthority.id
      || finalAuthority.predecessorAuthorityVersion !== startingAuthority.version
      || firstEvent.previousAuthorityId !== startingAuthority.id
      || firstEvent.previousAuthorityVersion !== startingAuthority.version
      || firstEvent.previousLifecycle !== startingAuthority.lifecycle
      || firstEvent.resultingAuthorityId !== finalAuthority.id
      || firstEvent.resultingLifecycle !== finalAuthority.lifecycle) {
      throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
    }
  } else {
    const successorEvent = events[1];
    const terminalLifecycle: QualificationAuthorityLifecycle = request.action === "REQUALIFY"
      ? "INVALIDATED"
      : "SUPERSEDED";
    if (!startingAuthority || !intermediateAuthority || !successorEvent
      || intermediateAuthority.id !== startingAuthority.id
      || intermediateAuthority.version !== startingAuthority.version + 1
      || intermediateAuthority.lifecycle !== terminalLifecycle
      || intermediateAuthority.predecessorAuthorityId !== startingAuthority.id
      || intermediateAuthority.predecessorAuthorityVersion !== startingAuthority.version
      || intermediateAuthority.replacementAuthorityId !== finalAuthority.id
      || intermediateAuthority.replacementAuthorityVersion !== finalAuthority.version
      || finalAuthority.predecessorAuthorityId !== intermediateAuthority.id
      || finalAuthority.predecessorAuthorityVersion !== intermediateAuthority.version
      || finalAuthority.id === startingAuthority.id
      || firstEvent.previousAuthorityId !== startingAuthority.id
      || firstEvent.previousAuthorityVersion !== startingAuthority.version
      || firstEvent.previousLifecycle !== startingAuthority.lifecycle
      || firstEvent.resultingAuthorityId !== intermediateAuthority.id
      || firstEvent.resultingLifecycle !== intermediateAuthority.lifecycle
      || successorEvent.previousAuthorityId !== intermediateAuthority.id
      || successorEvent.previousAuthorityVersion !== intermediateAuthority.version
      || successorEvent.previousLifecycle !== intermediateAuthority.lifecycle
      || successorEvent.resultingAuthorityId !== finalAuthority.id
      || successorEvent.resultingLifecycle !== "ACTIVE") {
      throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
    }
  }

  const subsequentHistory = await tx.qualificationAuthority.findMany({
    where: {
      tenantId,
      applicabilityScopeId: operation.applicabilityScopeId,
      version: { gte: finalAuthority.version, lte: scope.authorityVersion },
    },
    orderBy: { version: "asc" },
    select: authoritySelect,
  });
  const pointerHistoryIsContiguous = subsequentHistory.length === scope.authorityVersion - finalAuthority.version + 1
    && subsequentHistory.every((authority, index) => index === 0
      ? authority.id === finalAuthority.id && authority.version === finalAuthority.version
      : authority.version === subsequentHistory[index - 1]!.version + 1
        && authority.predecessorAuthorityId === subsequentHistory[index - 1]!.id
        && authority.predecessorAuthorityVersion === subsequentHistory[index - 1]!.version);
  const currentAuthority = subsequentHistory[subsequentHistory.length - 1];
  if (!pointerHistoryIsContiguous || !currentAuthority
    || scope.currentAuthorityId !== currentAuthority.id
    || scope.currentAuthorityVersion !== currentAuthority.version) {
    throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
  }

  const authority = authorityFromRow(finalAuthority);
  const event = eventFromRow(finalEvent, request.action);
  if (!authority || !event) throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
  return Object.freeze({
    scope: {
      ...scope,
      currentAuthorityId: finalAuthority.id,
      currentAuthorityVersion: finalAuthority.version,
      authorityVersion: finalAuthority.version,
      updatedAt: finalEvent.createdAt,
    },
    authority,
    event,
    replayed: true,
  });
};

const evidenceIsStrictlyNewer = (
  candidate: ValidAuthorityEvidenceFields,
  prior: unknown,
): boolean => {
  if (!authorityEvidenceFieldsAreValid(prior)) return false;
  const candidateTimestamp = parseAuthorityEvidenceTimestamp(candidate.recordedAt);
  const priorTimestamp = parseAuthorityEvidenceTimestamp(prior.recordedAt);
  return candidateTimestamp !== null
    && priorTimestamp !== null
    && candidate.evidenceReference !== prior.evidenceReference
    && candidateTimestamp.epochMilliseconds > priorTimestamp.epochMilliseconds;
};

const qualificationIsFreshAndAuthoritative = (
  qualification: QualificationRow,
  lookup: QualificationApplicabilityRegistryLookup,
  evaluatedAt: string,
): boolean => {
  if (!qualificationMatches(qualification, lookup)) return false;
  try {
    const decision = defineCompatibilityDecision({
      decisionId: qualification.id,
      operationId: qualification.operationId,
      version: qualification.decisionVersion,
      key: lookup.key,
      state: qualification.state,
      evidence: qualification.evidence as unknown as CompatibilityDecision["evidence"],
      dependencyProvenance: qualification.dependencyProvenance as unknown as CompatibilityDecision["dependencyProvenance"],
      decidedAt: qualification.decidedAt.toISOString(),
    });
    return compatibilityAuthority(decision, lookup.key, evaluatedAt).compatible;
  } catch {
    return false;
  }
};

export class PrismaQualificationAuthorityReadRepository
implements QualificationAuthorityReadRepository {
  constructor(private readonly client: PrismaClient) {}

  private async findScope(lookup: QualificationApplicabilityRegistryLookup) {
    return this.client.qualificationApplicabilityScope.findFirst({
      where: applicabilityWhere(lookup),
      select: scopeSelect,
    });
  }

  async findApplicability(
    access: GalleryAccess,
    lookup: QualificationApplicabilityRegistryLookup,
  ): Promise<QualificationAuthorityReadResult<QualificationApplicabilityRegistryEntry>> {
    if (!readPermitted(access)) return failure("NOT_FOUND");
    if (!lookupIsValid(lookup) || lookup.key.tenantId !== access.tenantId) return failure("INVALID_REQUEST");
    try {
      const row = await this.findScope(lookup);
      if (!row) return failure("NOT_FOUND");
      if ((row.currentAuthorityId === null) !== (row.currentAuthorityVersion === null)) {
        return failure("INTEGRITY_FAILURE");
      }
      return success(scopeFromRow(row, lookup));
    } catch {
      return failure("PERSISTENCE_FAILURE");
    }
  }

  async readCurrent(
    access: GalleryAccess,
    lookup: QualificationApplicabilityRegistryLookup,
  ): Promise<QualificationAuthorityReadResult<QualificationAuthorityRecord>> {
    if (!readPermitted(access)) return failure("NOT_FOUND");
    if (!lookupIsValid(lookup) || lookup.key.tenantId !== access.tenantId) return failure("INVALID_REQUEST");
    try {
      const scope = await this.findScope(lookup);
      if (!scope) return failure("NOT_FOUND");
      if ((scope.currentAuthorityId === null) !== (scope.currentAuthorityVersion === null)) {
        return failure("INTEGRITY_FAILURE");
      }
      if (scope.currentAuthorityId === null || scope.currentAuthorityVersion === null) {
        const historicalCount = await this.client.qualificationAuthority.count({
          where: { tenantId: access.tenantId, applicabilityScopeId: scope.id },
        });
        return failure(historicalCount === 0 ? "NOT_FOUND" : "INTEGRITY_FAILURE");
      }
      const authority = await this.client.qualificationAuthority.findUnique({
        where: {
          tenantId_id_version: {
            tenantId: access.tenantId,
            id: scope.currentAuthorityId,
            version: scope.currentAuthorityVersion,
          },
        },
        select: authoritySelect,
      });
      if (!authority
        || authority.applicabilityScopeId !== scope.id
        || !authorityQualificationMatches(authority, lookup)) return failure("INTEGRITY_FAILURE");
      const value = authorityFromRow(authority);
      return value ? success(value) : failure("INTEGRITY_FAILURE");
    } catch {
      return failure("PERSISTENCE_FAILURE");
    }
  }

  async readHistory(
    access: GalleryAccess,
    applicabilityScopeId: string,
  ): Promise<QualificationAuthorityReadResult<readonly QualificationAuthorityRecord[]>> {
    if (!readPermitted(access)) return failure("NOT_FOUND");
    if (!authorityEvidenceIdentifierIsValid(applicabilityScopeId)) return failure("INVALID_REQUEST");
    try {
      const scope = await this.client.qualificationApplicabilityScope.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: applicabilityScopeId } },
        select: { id: true },
      });
      if (!scope) return failure("NOT_FOUND");
      const rows = await this.client.qualificationAuthority.findMany({
        where: { tenantId: access.tenantId, applicabilityScopeId },
        select: authoritySelect,
        orderBy: [{ version: "asc" }, { id: "asc" }],
      });
      const history = rows.map(authorityFromRow);
      if (history.some((record) => record === null)) return failure("INTEGRITY_FAILURE");
      return success(Object.freeze(history as QualificationAuthorityRecord[]));
    } catch {
      return failure("PERSISTENCE_FAILURE");
    }
  }

  async applyAuthorizedTransition(
    access: GalleryAccess,
    request: QualificationAuthorityTransactionalInput,
  ): Promise<QualificationAuthorityTransitionResult> {
    if (!readPermitted(access)) return transitionFailure("FORBIDDEN");
    if (!qualificationAuthorityTransitionInputIsStructurallyValid(request)
      || request.applicability.key.tenantId !== access.tenantId) {
      return transitionFailure("INVALID_REQUEST");
    }
    if (request.action === "ESTABLISH"
      && (request.authority.version !== 0 || request.operation.expectedVersion !== 0)) {
      return transitionFailure("INVALID_REQUEST");
    }
    const eventTime = new Date(request.provenance.recordedAt);

    try {
      const outcome = await this.client.$transaction(async (tx) => {
        const replay = await replayAuthorizedTransition(tx, access.tenantId, request);
        if (replay) return replay;

        const binding = await tx.galleryAssetAuthorityBinding.findUnique({
          where: {
            tenantId_id: {
              tenantId: access.tenantId,
              id: request.applicability.assetAuthorityBindingId,
            },
          },
          select: {
            assetId: true,
            masterId: true,
            masterVersion: true,
            state: true,
          },
        });
        if (!binding) throw new QualificationAuthorityTransitionFault("NOT_FOUND");
        if (binding.assetId !== request.applicability.key.exactAsset.id
          || binding.masterId !== request.applicability.key.artworkMaster.id
          || binding.masterVersion !== request.applicability.bindings.artworkMasterVersion) {
          throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
        }

        if (request.action === "ESTABLISH") {
          if (binding.state !== "ACTIVE") {
            throw new QualificationAuthorityTransitionFault("INVALID_TRANSITION");
          }
          const existingScope = await tx.qualificationApplicabilityScope.findFirst({
            where: {
              OR: [
                { tenantId: access.tenantId, id: request.applicabilityScopeId },
                applicabilityWhere(request.applicability),
              ],
            },
            select: { id: true },
          });
          if (existingScope) throw new QualificationAuthorityTransitionFault("INVALID_TRANSITION");
          const qualification = await tx.productArtworkQualification.findUnique({
            where: {
              tenantId_id_version: {
                tenantId: access.tenantId,
                id: request.qualification.qualificationId,
                version: request.qualification.qualificationPersistenceVersion,
              },
            },
            select: qualificationSelect,
          });
          if (!qualification || !qualificationMatches(qualification, request.applicability)) {
            throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
          }
          const scope = await tx.qualificationApplicabilityScope.create({
            data: {
              tenantId: access.tenantId,
              id: request.applicabilityScopeId,
              assetAuthorityBindingId: request.applicability.assetAuthorityBindingId,
              artworkMasterId: request.applicability.key.artworkMaster.id,
              artworkMasterVersion: request.applicability.bindings.artworkMasterVersion,
              exactAssetId: request.applicability.key.exactAsset.id,
              productId: request.applicability.key.product.id,
              productVersion: request.applicability.bindings.productVersion,
              productDefinitionVersion: request.applicability.key.product.version,
              variantId: request.applicability.key.variant.id,
              variantVersion: request.applicability.bindings.variantVersion,
              variantDefinitionVersion: request.applicability.key.variant.version,
              surfaceId: request.applicability.key.surface.id,
              surfaceVersion: request.applicability.bindings.surfaceVersion,
              surfaceDefinitionVersion: request.applicability.key.surface.version,
              nationalEditionId: request.applicability.key.nationalEdition?.id,
              nationalEditionVersion: request.applicability.bindings.nationalEditionVersion,
              nationalEditionDefinitionVersion: request.applicability.key.nationalEdition?.version,
              manufacturingAuthority: request.applicability.key.manufacturingCapability.authority,
              manufacturingCapabilityId: request.applicability.key.manufacturingCapability.id,
              manufacturingCapabilityVersion: request.applicability.key.manufacturingCapability.version,
              policyAuthority: request.applicability.key.policy.authority,
              policyId: request.applicability.key.policy.id,
              policyVersion: request.applicability.key.policy.version,
              qualificationVersion: request.applicability.key.qualificationVersion,
              authorityVersion: 0,
              createdAt: eventTime,
              updatedAt: eventTime,
            },
            select: scopeSelect,
          });
          const authority = await tx.qualificationAuthority.create({
            data: {
              tenantId: access.tenantId,
              id: request.authority.authorityId,
              version: 0,
              applicabilityScopeId: scope.id,
              qualificationId: request.qualification.qualificationId,
              qualificationPersistenceVersion: request.qualification.qualificationPersistenceVersion,
              lifecycle: "ACTIVE",
              provenance: json(request.provenance),
              createdAt: eventTime,
            },
            select: authoritySelect,
          });
          await tx.qualificationAuthorityOperation.create({
            data: {
              tenantId: access.tenantId,
              id: request.operation.operationId,
              requestFingerprint: request.operation.requestFingerprint,
              action: request.action,
              applicabilityScopeId: scope.id,
              expectedFinalAuthorityId: authority.id,
              expectedFinalAuthorityVersion: authority.version,
              requiredTransitionCount: 1,
              requiredEventCount: 1,
              createdAt: eventTime,
            },
          });
          const event = await tx.qualificationAuthorityEvent.create({
            data: {
              tenantId: access.tenantId,
              id: qualificationAuthorityEventId(
                access.tenantId,
                request.operation.operationId,
                authority.version,
              ),
              applicabilityScopeId: scope.id,
              operationId: request.operation.operationId,
              requestFingerprint: request.operation.requestFingerprint,
              resultingAuthorityId: authority.id,
              resultingAuthorityVersion: authority.version,
              resultingLifecycle: "ACTIVE",
              provenance: json(request.provenance),
              createdAt: eventTime,
            },
            select: authorityEventSelect,
          });
          const pointer = await tx.qualificationApplicabilityScope.updateMany({
            where: {
              tenantId: access.tenantId,
              id: scope.id,
              authorityVersion: 0,
              currentAuthorityId: null,
              currentAuthorityVersion: null,
            },
            data: {
              currentAuthorityId: authority.id,
              currentAuthorityVersion: authority.version,
              updatedAt: eventTime,
            },
          });
          if (pointer.count !== 1) throw new QualificationAuthorityTransitionFault("STALE_STATE");
          const finalScope = await tx.qualificationApplicabilityScope.findUniqueOrThrow({
            where: { tenantId_id: { tenantId: access.tenantId, id: scope.id } },
            select: scopeSelect,
          });
          const authorityValue = authorityFromRow(authority);
          const eventValue = eventFromRow(event, request.action);
          if (!authorityValue || !eventValue) {
            throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
          }
          return { scope: finalScope, authority: authorityValue, event: eventValue, replayed: false };
        }

        const scope = await tx.qualificationApplicabilityScope.findFirst({
          where: {
            ...applicabilityWhere(request.applicability),
            id: request.applicabilityScopeId,
          },
          select: scopeSelect,
        });
        if (!scope) throw new QualificationAuthorityTransitionFault("NOT_FOUND");
        if (scope.currentAuthorityId === null || scope.currentAuthorityVersion === null) {
          throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
        }
        if (scope.authorityVersion !== request.operation.expectedVersion) {
          throw new QualificationAuthorityTransitionFault("STALE_STATE", scope.authorityVersion);
        }
        const current = await tx.qualificationAuthority.findUnique({
          where: {
            tenantId_id_version: {
              tenantId: access.tenantId,
              id: scope.currentAuthorityId,
              version: scope.currentAuthorityVersion,
            },
          },
          select: authoritySelect,
        });
        const latest = await tx.qualificationAuthority.findFirst({
          where: { tenantId: access.tenantId, applicabilityScopeId: scope.id },
          orderBy: { version: "desc" },
          select: { id: true, version: true },
        });
        const currentEvent = await tx.qualificationAuthorityEvent.findUnique({
          where: {
            tenantId_applicabilityScopeId_resultingAuthorityVersion: {
              tenantId: access.tenantId,
              applicabilityScopeId: scope.id,
              resultingAuthorityVersion: scope.currentAuthorityVersion,
            },
          },
          select: authorityEventSelect,
        });
        if (!current || !latest
          || !currentEvent
          || current.applicabilityScopeId !== scope.id
          || current.version !== scope.authorityVersion
          || latest.id !== current.id
          || latest.version !== current.version
          || currentEvent.resultingAuthorityId !== current.id
          || currentEvent.resultingLifecycle !== current.lifecycle
          || !authorityEvidenceFieldsAreValid(currentEvent.provenance)
          || (current.version === 0) !== (current.predecessorAuthorityId === null)
          || current.replacementAuthorityId !== null
          || !authorityQualificationMatches(current, request.applicability)) {
          throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
        }
        if (current.lifecycle === "WITHDRAWN" || current.lifecycle === "SUPERSEDED") {
          throw new QualificationAuthorityTransitionFault("INVALID_TRANSITION");
        }

        const sourceReference = request.action === "INVALIDATE" || request.action === "WITHDRAW"
          ? request.authority
          : request.predecessorAuthority;
        if (sourceReference.authorityId !== current.id || sourceReference.version !== current.version) {
          throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
        }
        if (request.sourceState !== current.lifecycle) {
          throw new QualificationAuthorityTransitionFault("INVALID_TRANSITION");
        }

        let resultingAuthority: AuthorityRow;
        let resultingLifecycle: QualificationAuthorityLifecycle;
        let intermediateAuthority: AuthorityRow | undefined;
        if (request.action === "INVALIDATE" || request.action === "WITHDRAW") {
          const resultingVersion = current.version + 1;
          resultingLifecycle = request.action === "INVALIDATE" ? "INVALIDATED" : "WITHDRAWN";
          resultingAuthority = await tx.qualificationAuthority.create({
            data: {
              tenantId: access.tenantId,
              id: current.id,
              version: resultingVersion,
              applicabilityScopeId: scope.id,
              qualificationId: current.qualificationId,
              qualificationPersistenceVersion: current.qualificationPersistenceVersion,
              lifecycle: resultingLifecycle,
              predecessorAuthorityId: current.id,
              predecessorAuthorityVersion: current.version,
              provenance: json(request.provenance),
              createdAt: eventTime,
            },
            select: authoritySelect,
          });
        } else {
          if (binding.state !== "ACTIVE") {
            throw new QualificationAuthorityTransitionFault("INVALID_TRANSITION");
          }
          const replacement = request.action === "REQUALIFY"
            ? request.resultingAuthority
            : request.replacementAuthority;
          if (replacement.version !== current.version + 2) {
            throw new QualificationAuthorityTransitionFault("INVALID_TRANSITION");
          }
          const qualificationReference = request.qualification;
          const qualification = await tx.productArtworkQualification.findUnique({
            where: {
              tenantId_id_version: {
                tenantId: access.tenantId,
                id: qualificationReference.qualificationId,
                version: qualificationReference.qualificationPersistenceVersion,
              },
            },
            select: qualificationSelect,
          });
          if (!qualification
            || !qualificationIsFreshAndAuthoritative(
              qualification,
              request.applicability,
              request.provenance.recordedAt,
            )
            || !evidenceIsStrictlyNewer(request.provenance, current.provenance)) {
            throw new QualificationAuthorityTransitionFault("INVALID_TRANSITION");
          }
          const terminalVersion = current.version + 1;
          const terminalLifecycle: QualificationAuthorityLifecycle = request.action === "REQUALIFY"
            ? "INVALIDATED"
            : "SUPERSEDED";
          const terminal = await tx.qualificationAuthority.create({
            data: {
              tenantId: access.tenantId,
              id: current.id,
              version: terminalVersion,
              applicabilityScopeId: scope.id,
              qualificationId: current.qualificationId,
              qualificationPersistenceVersion: current.qualificationPersistenceVersion,
              lifecycle: terminalLifecycle,
              predecessorAuthorityId: current.id,
              predecessorAuthorityVersion: current.version,
              provenance: json(request.provenance),
              createdAt: eventTime,
            },
            select: authoritySelect,
          });
          intermediateAuthority = terminal;
          resultingAuthority = await tx.qualificationAuthority.create({
            data: {
              tenantId: access.tenantId,
              id: replacement.authorityId,
              version: replacement.version,
              applicabilityScopeId: scope.id,
              qualificationId: qualificationReference.qualificationId,
              qualificationPersistenceVersion: qualificationReference.qualificationPersistenceVersion,
              lifecycle: "ACTIVE",
              predecessorAuthorityId: terminal.id,
              predecessorAuthorityVersion: terminal.version,
              provenance: json(request.provenance),
              createdAt: eventTime,
            },
            select: authoritySelect,
          });
          await tx.qualificationAuthority.update({
            where: {
              tenantId_id_version: {
                tenantId: access.tenantId,
                id: terminal.id,
                version: terminal.version,
              },
            },
            data: {
              replacementAuthorityId: resultingAuthority.id,
              replacementAuthorityVersion: resultingAuthority.version,
            },
          });
          resultingLifecycle = "ACTIVE";
        }

        const requiredCardinality = intermediateAuthority ? 2 : 1;
        await tx.qualificationAuthorityOperation.create({
          data: {
            tenantId: access.tenantId,
            id: request.operation.operationId,
            requestFingerprint: request.operation.requestFingerprint,
            action: request.action,
            applicabilityScopeId: scope.id,
            expectedStartingAuthorityId: current.id,
            expectedStartingAuthorityVersion: current.version,
            expectedFinalAuthorityId: resultingAuthority.id,
            expectedFinalAuthorityVersion: resultingAuthority.version,
            requiredTransitionCount: requiredCardinality,
            requiredEventCount: requiredCardinality,
            createdAt: eventTime,
          },
        });

        if (intermediateAuthority) {
          await tx.qualificationAuthorityEvent.create({
            data: {
              tenantId: access.tenantId,
              id: qualificationAuthorityEventId(
                access.tenantId,
                request.operation.operationId,
                intermediateAuthority.version,
              ),
              applicabilityScopeId: scope.id,
              operationId: request.operation.operationId,
              requestFingerprint: request.operation.requestFingerprint,
              previousAuthorityId: current.id,
              previousAuthorityVersion: current.version,
              resultingAuthorityId: intermediateAuthority.id,
              resultingAuthorityVersion: intermediateAuthority.version,
              previousLifecycle: current.lifecycle,
              resultingLifecycle: intermediateAuthority.lifecycle,
              provenance: json(request.provenance),
              createdAt: eventTime,
            },
          });
        }

        const event = await tx.qualificationAuthorityEvent.create({
          data: {
            tenantId: access.tenantId,
            id: qualificationAuthorityEventId(
              access.tenantId,
              request.operation.operationId,
              resultingAuthority.version,
            ),
            applicabilityScopeId: scope.id,
            operationId: request.operation.operationId,
            requestFingerprint: request.operation.requestFingerprint,
            previousAuthorityId: intermediateAuthority?.id ?? current.id,
            previousAuthorityVersion: intermediateAuthority?.version ?? current.version,
            resultingAuthorityId: resultingAuthority.id,
            resultingAuthorityVersion: resultingAuthority.version,
            previousLifecycle: intermediateAuthority?.lifecycle ?? current.lifecycle,
            resultingLifecycle,
            provenance: json(request.provenance),
            createdAt: eventTime,
          },
          select: authorityEventSelect,
        });
        const pointer = await tx.qualificationApplicabilityScope.updateMany({
          where: {
            tenantId: access.tenantId,
            id: scope.id,
            authorityVersion: request.operation.expectedVersion,
            currentAuthorityId: current.id,
            currentAuthorityVersion: current.version,
          },
          data: {
            currentAuthorityId: resultingAuthority.id,
            currentAuthorityVersion: resultingAuthority.version,
            authorityVersion: resultingAuthority.version,
            updatedAt: eventTime,
          },
        });
        if (pointer.count !== 1) {
          throw new QualificationAuthorityTransitionFault("STALE_STATE", scope.authorityVersion);
        }
        const finalScope = await tx.qualificationApplicabilityScope.findUniqueOrThrow({
          where: { tenantId_id: { tenantId: access.tenantId, id: scope.id } },
          select: scopeSelect,
        });
        const authorityValue = authorityFromRow(resultingAuthority);
        const eventValue = eventFromRow(event, request.action);
        if (!authorityValue || !eventValue) {
          throw new QualificationAuthorityTransitionFault("INTEGRITY_FAILURE");
        }
        return { scope: finalScope, authority: authorityValue, event: eventValue, replayed: false };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

      return transitionSuccess(Object.freeze({
        applicability: scopeFromRow(outcome.scope, request.applicability),
        authority: outcome.authority,
        event: outcome.event,
      }), outcome.replayed);
    } catch (error) {
      if (error instanceof QualificationAuthorityTransitionFault) {
        return transitionFailure(error.code, error.actualAuthorityVersion);
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === "P2034") return transitionFailure("STALE_STATE");
        if (error.code === "P2003") return transitionFailure("INTEGRITY_FAILURE");
        if (error.code === "P2002") {
          try {
            const replay = await this.client.$transaction(
              (tx) => replayAuthorizedTransition(tx, access.tenantId, request),
              { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
            );
            if (!replay) {
              return transitionFailure(request.action === "ESTABLISH" ? "INVALID_TRANSITION" : "STALE_STATE");
            }
            return transitionSuccess(Object.freeze({
              applicability: scopeFromRow(replay.scope, request.applicability),
              authority: replay.authority,
              event: replay.event,
            }), true);
          } catch (replayError) {
            if (replayError instanceof QualificationAuthorityTransitionFault) {
              return transitionFailure(replayError.code, replayError.actualAuthorityVersion);
            }
            return transitionFailure("PERSISTENCE_FAILURE");
          }
        }
      }
      return transitionFailure("PERSISTENCE_FAILURE");
    }
  }
}
