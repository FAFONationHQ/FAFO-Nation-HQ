import { canonicalTenantId } from "./tenant.ts";
import type { TenantId } from "./scope.ts";

export const STABLE_SLOT_STATES = ["PENDING", "DELIVERED", "FAILED", "INVALIDATED"] as const;
export type StableSlotState = (typeof STABLE_SLOT_STATES)[number];

export const STABLE_SET_COMPLETION_STATES = ["INCOMPLETE", "COMPLETE", "DEGRADED"] as const;
export type StableSetCompletionState = (typeof STABLE_SET_COMPLETION_STATES)[number];

export type VersionedFoundationReference = Readonly<{
  authority: string;
  id: string;
  version: string;
}>;

export type StableCandidateBinding = Readonly<{
  candidateId: string;
  version: string;
  dependencies: readonly VersionedFoundationReference[];
  batchChildRef?: VersionedFoundationReference;
  customerMediaRef?: VersionedFoundationReference;
}>;

export type StableDeliveryAttempt = Readonly<{
  attemptId: string;
  candidateId: string;
  candidateVersion: string;
  outcome: "PENDING" | "DELIVERED" | "FAILED";
  replacementForCandidateId?: string;
  failureReason?: string;
  occurredAt?: string;
}>;

export type StableImpression = Readonly<{
  impressionId: string;
  slotId: string;
  candidateId: string;
  attemptId: string;
  occurredAt: string;
}>;

export type StableSlot = Readonly<{
  slotId: string;
  role: string;
  order: number;
  state: StableSlotState;
  candidate: StableCandidateBinding;
  attempts: readonly StableDeliveryAttempt[];
  interactionStateRef?: VersionedFoundationReference;
  invalidation?: Readonly<{
    dependency: VersionedFoundationReference;
    reason: string;
  }>;
}>;

export type StableSetCompletionPolicy = Readonly<{
  policyId: string;
  version: string;
  requiredRoles: Readonly<Record<string, number>>;
  allowDegraded: boolean;
  minimumDeliveredWhenDegraded?: number;
}>;

export type StableOperationReceipt = Readonly<{
  operationId: string;
  materialFingerprint: string;
  resultingSetVersion: number;
}>;

export type StableSet = Readonly<{
  tenantId: TenantId;
  setId: string;
  version: number;
  policy: StableSetCompletionPolicy;
  slots: readonly StableSlot[];
  impressions: readonly StableImpression[];
  operationReceipts: readonly StableOperationReceipt[];
}>;

type StableOperationBase = Readonly<{
  operationId: string;
  materialFingerprint: string;
  expectedSetVersion: number;
}>;

export type StableSetOperation =
  | (StableOperationBase & Readonly<{
      kind: "RETRY_FAILED_SLOT";
      slotId: string;
      attemptId: string;
      replacement: StableCandidateBinding;
    }>)
  | (StableOperationBase & Readonly<{
      kind: "MARK_DELIVERED";
      slotId: string;
      attemptId: string;
      occurredAt: string;
    }>)
  | (StableOperationBase & Readonly<{
      kind: "MARK_FAILED";
      slotId: string;
      attemptId: string;
      reason: string;
      occurredAt: string;
    }>)
  | (StableOperationBase & Readonly<{
      kind: "RECORD_IMPRESSION";
      impressionId: string;
      slotId: string;
      candidateId: string;
      attemptId: string;
      occurredAt: string;
    }>)
  | (StableOperationBase & Readonly<{
      kind: "INVALIDATE_DEPENDENCY";
      dependency: VersionedFoundationReference;
      reason: string;
    }>)
  | (StableOperationBase & Readonly<{
      kind: "REVALIDATE_SLOT";
      slotId: string;
      candidate: StableCandidateBinding;
    }>);

export type StableSetOperationResult = Readonly<{
  set: StableSet;
  replayed: boolean;
  affectedSlotIds: readonly string[];
}>;

export const FAFO_STOREFRONT_COMPLETION_POLICY: StableSetCompletionPolicy = Object.freeze({
  policyId: "fafo.storefront.two-hot-two-opportunity",
  version: "1.0.0",
  requiredRoles: Object.freeze({ HOT: 2, OPPORTUNITY: 2 }),
  allowDegraded: false,
});

export function exactFoundationId(value: unknown, label = "identity"): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 255 || value !== value.trim()) {
    throw new Error(`${label} must be an exact bounded nonblank value.`);
  }
  return value;
}

function exactVersion(value: unknown, label: string): string {
  return exactFoundationId(value, label);
}

function exactTimestamp(value: unknown, label: string): string {
  const timestamp = exactFoundationId(value, label);
  if (Number.isNaN(Date.parse(timestamp))) throw new Error(`${label} must be a valid timestamp.`);
  return timestamp;
}

export function defineFoundationReference(value: VersionedFoundationReference): VersionedFoundationReference {
  return Object.freeze({
    authority: exactFoundationId(value.authority, "reference authority"),
    id: exactFoundationId(value.id, "reference id"),
    version: exactVersion(value.version, "reference version"),
  });
}

function sameReference(left: VersionedFoundationReference, right: VersionedFoundationReference): boolean {
  return left.authority === right.authority && left.id === right.id && left.version === right.version;
}

function defineCandidate(value: StableCandidateBinding): StableCandidateBinding {
  const dependencies = value.dependencies.map(defineFoundationReference);
  const dependencyKeys = dependencies.map(({ authority, id }) => `${authority}\u0000${id}`);
  if (new Set(dependencyKeys).size !== dependencyKeys.length) {
    throw new Error("Candidate dependencies must be unique by authority and identity.");
  }
  return Object.freeze({
    candidateId: exactFoundationId(value.candidateId, "candidateId"),
    version: exactVersion(value.version, "candidate version"),
    dependencies: Object.freeze(dependencies),
    ...(value.batchChildRef ? { batchChildRef: defineFoundationReference(value.batchChildRef) } : {}),
    ...(value.customerMediaRef ? { customerMediaRef: defineFoundationReference(value.customerMediaRef) } : {}),
  });
}

function defineAttempt(value: StableDeliveryAttempt): StableDeliveryAttempt {
  if (value.outcome === "FAILED" && !value.failureReason) throw new Error("A failed attempt requires a reason.");
  if (value.outcome !== "PENDING" && !value.occurredAt) throw new Error("A terminal attempt requires an occurrence time.");
  return Object.freeze({
    attemptId: exactFoundationId(value.attemptId, "attemptId"),
    candidateId: exactFoundationId(value.candidateId, "attempt candidateId"),
    candidateVersion: exactVersion(value.candidateVersion, "attempt candidate version"),
    outcome: value.outcome,
    ...(value.replacementForCandidateId ? { replacementForCandidateId: exactFoundationId(value.replacementForCandidateId, "replacement candidateId") } : {}),
    ...(value.failureReason ? { failureReason: exactFoundationId(value.failureReason, "failure reason") } : {}),
    ...(value.occurredAt ? { occurredAt: exactTimestamp(value.occurredAt, "attempt occurredAt") } : {}),
  });
}

function defineSlot(value: StableSlot): StableSlot {
  if (!Number.isSafeInteger(value.order) || value.order < 0) throw new Error("Slot order must be a nonnegative integer.");
  if (!(STABLE_SLOT_STATES as readonly string[]).includes(value.state)) throw new Error("Unsupported stable slot state.");
  const candidate = defineCandidate(value.candidate);
  const attempts = value.attempts.map(defineAttempt);
  if (new Set(attempts.map(({ attemptId }) => attemptId)).size !== attempts.length) throw new Error("Attempt identities must be unique within a slot.");
  return Object.freeze({
    slotId: exactFoundationId(value.slotId, "slotId"),
    role: exactFoundationId(value.role, "slot role"),
    order: value.order,
    state: value.state,
    candidate,
    attempts: Object.freeze(attempts),
    ...(value.interactionStateRef ? { interactionStateRef: defineFoundationReference(value.interactionStateRef) } : {}),
    ...(value.invalidation ? {
      invalidation: Object.freeze({
        dependency: defineFoundationReference(value.invalidation.dependency),
        reason: exactFoundationId(value.invalidation.reason, "invalidation reason"),
      }),
    } : {}),
  });
}

function definePolicy(value: StableSetCompletionPolicy): StableSetCompletionPolicy {
  const requiredRoles = Object.fromEntries(Object.entries(value.requiredRoles).map(([role, count]) => {
    exactFoundationId(role, "required role");
    if (!Number.isSafeInteger(count) || count < 1) throw new Error("Required role counts must be positive integers.");
    return [role, count];
  }));
  if (Object.keys(requiredRoles).length === 0) throw new Error("A completion policy requires at least one role.");
  if (value.allowDegraded && (!Number.isSafeInteger(value.minimumDeliveredWhenDegraded) || (value.minimumDeliveredWhenDegraded ?? 0) < 1)) {
    throw new Error("A degraded policy requires an explicit positive minimum delivery count.");
  }
  if (!value.allowDegraded && value.minimumDeliveredWhenDegraded !== undefined) throw new Error("A non-degraded policy cannot declare a degraded minimum.");
  return Object.freeze({
    policyId: exactFoundationId(value.policyId, "policyId"),
    version: exactVersion(value.version, "policy version"),
    requiredRoles: Object.freeze(requiredRoles),
    allowDegraded: value.allowDegraded,
    ...(value.minimumDeliveredWhenDegraded === undefined ? {} : { minimumDeliveredWhenDegraded: value.minimumDeliveredWhenDegraded }),
  });
}

export function defineStableSet(value: StableSet): StableSet {
  if (!Number.isSafeInteger(value.version) || value.version < 1) throw new Error("Stable set version must be a positive integer.");
  const tenantId = canonicalTenantId(value.tenantId);
  if (tenantId !== value.tenantId) throw new Error("Stable set tenantId must be exact.");
  const slots = value.slots.map(defineSlot).sort((left, right) => left.order - right.order);
  if (new Set(slots.map(({ slotId }) => slotId)).size !== slots.length) throw new Error("Stable slot identities must be unique.");
  if (new Set(slots.map(({ order }) => order)).size !== slots.length) throw new Error("Stable slot order values must be unique.");
  const impressions = value.impressions.map((impression) => Object.freeze({
    impressionId: exactFoundationId(impression.impressionId, "impressionId"),
    slotId: exactFoundationId(impression.slotId, "impression slotId"),
    candidateId: exactFoundationId(impression.candidateId, "impression candidateId"),
    attemptId: exactFoundationId(impression.attemptId, "impression attemptId"),
    occurredAt: exactTimestamp(impression.occurredAt, "impression occurredAt"),
  }));
  if (new Set(impressions.map(({ impressionId }) => impressionId)).size !== impressions.length) throw new Error("Impression identities must be unique.");
  for (const impression of impressions) {
    const slot = slots.find(({ slotId }) => slotId === impression.slotId);
    const attempt = slot?.attempts.find(({ attemptId }) => attemptId === impression.attemptId);
    if (!slot || slot.state !== "DELIVERED" || slot.candidate.candidateId !== impression.candidateId || attempt?.outcome !== "DELIVERED") {
      throw new Error("Every impression must reference exact actual delivery truth.");
    }
  }
  const operationReceipts = value.operationReceipts.map((receipt) => Object.freeze({
    operationId: exactFoundationId(receipt.operationId, "operation receipt id"),
    materialFingerprint: exactFoundationId(receipt.materialFingerprint, "operation receipt fingerprint"),
    resultingSetVersion: receipt.resultingSetVersion,
  }));
  if (new Set(operationReceipts.map(({ operationId }) => operationId)).size !== operationReceipts.length) {
    throw new Error("Stable operation receipt identities must be unique.");
  }
  if (operationReceipts.some(({ resultingSetVersion }) => !Number.isSafeInteger(resultingSetVersion) || resultingSetVersion < 1 || resultingSetVersion > value.version)) {
    throw new Error("Stable operation receipts must reference valid resulting set versions.");
  }
  return Object.freeze({
    tenantId,
    setId: exactFoundationId(value.setId, "setId"),
    version: value.version,
    policy: definePolicy(value.policy),
    slots: Object.freeze(slots),
    impressions: Object.freeze(impressions),
    operationReceipts: Object.freeze(operationReceipts),
  });
}

export function assessStableSetCompletion(set: StableSet): Readonly<{
  state: StableSetCompletionState;
  delivered: number;
  required: number;
}> {
  const requiredEntries = Object.entries(set.policy.requiredRoles);
  const required = requiredEntries.reduce((total, [, count]) => total + count, 0);
  const roleShapeMatches = requiredEntries.every(([role, count]) => set.slots.filter((slot) => slot.role === role).length === count)
    && set.slots.length === required;
  const delivered = set.slots.filter((slot) => slot.state === "DELIVERED").length;
  if (roleShapeMatches && delivered === required) return Object.freeze({ state: "COMPLETE", delivered, required });
  if (roleShapeMatches && set.policy.allowDegraded && delivered >= (set.policy.minimumDeliveredWhenDegraded ?? required)) {
    return Object.freeze({ state: "DEGRADED", delivered, required });
  }
  return Object.freeze({ state: "INCOMPLETE", delivered, required });
}

export function assertFafoStorefrontSet(set: StableSet): StableSet {
  if (set.policy.policyId !== FAFO_STOREFRONT_COMPLETION_POLICY.policyId || set.policy.version !== FAFO_STOREFRONT_COMPLETION_POLICY.version) {
    throw new Error("FAFO Storefront sets require the approved two-HOT/two-OPPORTUNITY policy.");
  }
  const roleSequence = set.slots.map(({ role }) => role).sort();
  if (roleSequence.join("|") !== "HOT|HOT|OPPORTUNITY|OPPORTUNITY") throw new Error("FAFO Storefront sets require exactly two HOT and two OPPORTUNITY slots.");
  return set;
}

function replaceSlot(set: StableSet, slotId: string, update: (slot: StableSlot) => StableSlot): readonly StableSlot[] {
  let found = false;
  const slots = set.slots.map((slot) => {
    if (slot.slotId !== slotId) return slot;
    found = true;
    return update(slot);
  });
  if (!found) throw new Error(`Stable slot ${slotId} does not exist.`);
  return slots;
}

export function applyStableSetOperation(setInput: StableSet, operation: StableSetOperation): StableSetOperationResult {
  const set = defineStableSet(setInput);
  const operationId = exactFoundationId(operation.operationId, "operationId");
  const materialFingerprint = exactFoundationId(operation.materialFingerprint, "material fingerprint");
  const prior = set.operationReceipts.find((receipt) => receipt.operationId === operationId);
  if (prior) {
    if (prior.materialFingerprint !== materialFingerprint) throw new Error("Stable operation identity was reused with changed material.");
    return Object.freeze({ set, replayed: true, affectedSlotIds: Object.freeze([]) });
  }
  if (operation.expectedSetVersion !== set.version) throw new Error("Stable set version conflict.");

  let slots = set.slots;
  let impressions = set.impressions;
  let affectedSlotIds: string[] = [];
  if (operation.kind === "RETRY_FAILED_SLOT") {
    const replacement = defineCandidate(operation.replacement);
    slots = replaceSlot(set, operation.slotId, (slot) => {
      if (slot.state !== "FAILED" && slot.state !== "INVALIDATED") throw new Error("Only a failed or invalidated slot can be retried.");
      affectedSlotIds = [slot.slotId];
      return defineSlot({
        ...slot,
        state: "PENDING",
        candidate: replacement,
        attempts: [...slot.attempts, {
          attemptId: operation.attemptId,
          candidateId: replacement.candidateId,
          candidateVersion: replacement.version,
          outcome: "PENDING",
          replacementForCandidateId: slot.candidate.candidateId,
        }],
        invalidation: undefined,
      });
    });
  } else if (operation.kind === "MARK_DELIVERED" || operation.kind === "MARK_FAILED") {
    slots = replaceSlot(set, operation.slotId, (slot) => {
      const attemptIndex = slot.attempts.findIndex(({ attemptId }) => attemptId === operation.attemptId);
      if (attemptIndex < 0 || slot.attempts[attemptIndex]?.outcome !== "PENDING") throw new Error("Delivery outcome requires the exact pending attempt.");
      const attempts = slot.attempts.map((attempt, index) => index === attemptIndex ? defineAttempt({
        ...attempt,
        outcome: operation.kind === "MARK_DELIVERED" ? "DELIVERED" : "FAILED",
        occurredAt: operation.occurredAt,
        ...(operation.kind === "MARK_FAILED" ? { failureReason: operation.reason } : {}),
      }) : attempt);
      affectedSlotIds = [slot.slotId];
      return defineSlot({ ...slot, attempts, state: operation.kind === "MARK_DELIVERED" ? "DELIVERED" : "FAILED" });
    });
  } else if (operation.kind === "RECORD_IMPRESSION") {
    const slot = set.slots.find(({ slotId }) => slotId === operation.slotId);
    const attempt = slot?.attempts.find(({ attemptId }) => attemptId === operation.attemptId);
    if (!slot || slot.state !== "DELIVERED" || slot.candidate.candidateId !== operation.candidateId || attempt?.outcome !== "DELIVERED") {
      throw new Error("An impression requires exact actual delivery truth.");
    }
    impressions = [...impressions, Object.freeze({
      impressionId: exactFoundationId(operation.impressionId, "impressionId"),
      slotId: slot.slotId,
      candidateId: slot.candidate.candidateId,
      attemptId: attempt.attemptId,
      occurredAt: exactTimestamp(operation.occurredAt, "impression occurredAt"),
    })];
    affectedSlotIds = [slot.slotId];
  } else if (operation.kind === "INVALIDATE_DEPENDENCY") {
    const dependency = defineFoundationReference(operation.dependency);
    const reason = exactFoundationId(operation.reason, "invalidation reason");
    slots = set.slots.map((slot) => {
      if (!slot.candidate.dependencies.some((reference) => sameReference(reference, dependency))) return slot;
      affectedSlotIds.push(slot.slotId);
      return defineSlot({ ...slot, state: "INVALIDATED", invalidation: { dependency, reason } });
    });
  } else {
    slots = replaceSlot(set, operation.slotId, (slot) => {
      if (slot.state !== "INVALIDATED") throw new Error("Scoped revalidation requires an invalidated slot.");
      affectedSlotIds = [slot.slotId];
      return defineSlot({ ...slot, candidate: operation.candidate, state: "PENDING", invalidation: undefined });
    });
  }

  const nextVersion = set.version + 1;
  const nextSet = defineStableSet({
    ...set,
    version: nextVersion,
    slots,
    impressions,
    operationReceipts: [...set.operationReceipts, { operationId, materialFingerprint, resultingSetVersion: nextVersion }],
  });
  return Object.freeze({ set: nextSet, replayed: false, affectedSlotIds: Object.freeze(affectedSlotIds) });
}
