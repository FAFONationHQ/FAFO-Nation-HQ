import type {
  PlatformEventEnvelope,
  PlatformEventSeverity,
  PlatformModuleHealthDecisionEvent,
} from "./events.ts";
import { evaluateDurableModuleHealth, type ModuleId } from "./modules.ts";
import { scopeKey, type PlatformScope } from "./scope.ts";

export const OPS_CASE_STATES = [
  "OPEN",
  "ACKNOWLEDGED",
  "ASSIGNED",
  "RESOLVED",
  "VALIDATED",
  "RESTORED",
] as const;
export type OpsCaseState = (typeof OPS_CASE_STATES)[number];

export type OpsCaseReference = Readonly<{
  caseId: string;
  sourceEventId: string;
  sourceModule: ModuleId;
  scope: PlatformScope;
  severity: PlatformEventSeverity;
  state: OpsCaseState;
  assigneeRef?: string;
  restrictedContextRef?: string;
}>;

/** Shared ingestion seam for Commerce, Swagger, and later platform modules. */
export interface OpsEventIngestionPort {
  ingest(event: PlatformEventEnvelope): Promise<OpsCaseReference | null>;
}

export type OpsCaseTransition = Readonly<{
  sourceEventId: string;
  sourceModule: ModuleId;
  scope: PlatformScope;
  state: Exclude<OpsCaseState, "OPEN">;
  changedAt: string;
}>;

export type OpsCaseLookup = Readonly<{
  sourceEventId: string;
  sourceModule: ModuleId;
  scope: PlatformScope;
}>;

/** Durable operator seam for advancing an existing Ops case after evidence-based recovery. */
export interface OpsCaseManagementPort {
  currentCase(input: OpsCaseLookup): Promise<OpsCaseReference | null>;
  transitionCase(input: OpsCaseTransition): Promise<OpsCaseReference>;
}

export const PLATFORM_HEALTH_EPISODE_STATES = ["OPEN", "RESTORED"] as const;
export type PlatformHealthEpisodeState = (typeof PLATFORM_HEALTH_EPISODE_STATES)[number];

export type PlatformHealthEpisodeIdentity = Readonly<{
  scope: PlatformScope;
  canonicalModuleId: PlatformModuleHealthDecisionEvent["healthDecision"]["canonicalModuleId"];
  capabilityId: PlatformModuleHealthDecisionEvent["healthDecision"]["capabilityId"];
}>;

export type PlatformHealthEpisodeLookup = PlatformHealthEpisodeIdentity;

export type PlatformHealthEventPosition = Readonly<{
  resultingCasVersion: number;
  occurredAt: string;
  eventId: string;
}>;

/** Durable MOD-0005 episode state. Case linkage uses the existing Ops case identity. */
export type PlatformHealthEpisode = PlatformHealthEpisodeIdentity & Readonly<{
  episodeId: string;
  state: PlatformHealthEpisodeState;
  openedByEventId: string;
  latestEvent: PlatformHealthEventPosition;
  openedAt: string;
  restoredAt?: string;
  caseLookup?: OpsCaseLookup;
}>;

export const PLATFORM_HEALTH_EVENT_RECEIPT_EFFECTS = [
  "OPENED",
  "ADVANCED",
  "RESTORED",
  "NO_OPEN_EPISODE",
  "IGNORED_STALE",
] as const;
export type PlatformHealthEventReceiptEffect =
  (typeof PLATFORM_HEALTH_EVENT_RECEIPT_EFFECTS)[number];

/** Immutable receipt keyed by canonical eventId; duplicates return the same receipt. */
export type PlatformHealthEventReceiptIdentity = PlatformHealthEpisodeIdentity & Readonly<{
  eventId: string;
  sourceModule: PlatformModuleHealthDecisionEvent["sourceModule"];
  position: PlatformHealthEventPosition;
}>;

export type PlatformHealthEventReceipt = PlatformHealthEventReceiptIdentity & Readonly<{
  effect: PlatformHealthEventReceiptEffect;
  episodeId?: string;
}>;

export type PlatformHealthDecisionConsumption = Readonly<{
  receipt: PlatformHealthEventReceipt;
  episode: PlatformHealthEpisode | null;
}>;

/**
 * Durable MOD-0005 boundary. Implementations must consume each eventId once and
 * reject or no-op older CAS positions without duplicating episode or case effects.
 */
export interface OpsHealthEpisodeRepository {
  consumeHealthDecision(
    event: PlatformModuleHealthDecisionEvent,
  ): Promise<PlatformHealthDecisionConsumption>;
  /** Returns only the currently OPEN episode for this exact scoped capability. */
  currentHealthEpisode(input: PlatformHealthEpisodeLookup): Promise<PlatformHealthEpisode | null>;
  healthEpisodeByCase(input: OpsCaseLookup): Promise<PlatformHealthEpisode | null>;
}

export function healthEpisodeIdentity(
  event: PlatformModuleHealthDecisionEvent,
): PlatformHealthEpisodeIdentity {
  return Object.freeze({
    scope: event.scope,
    canonicalModuleId: event.healthDecision.canonicalModuleId,
    capabilityId: event.healthDecision.capabilityId,
  });
}

export function healthEventPosition(
  event: PlatformModuleHealthDecisionEvent,
): PlatformHealthEventPosition {
  return Object.freeze({
    resultingCasVersion: event.healthDecision.resultingCasVersion,
    occurredAt: event.occurredAt,
    eventId: event.eventId,
  });
}

export function healthEventReceiptIdentity(
  event: PlatformModuleHealthDecisionEvent,
): PlatformHealthEventReceiptIdentity {
  return Object.freeze({
    ...healthEpisodeIdentity(event),
    eventId: event.eventId,
    sourceModule: event.sourceModule,
    position: healthEventPosition(event),
  });
}

/** Orders one scoped capability stream by its MOD-0003 CAS version. */
export function compareHealthEventPosition(
  left: PlatformHealthEventPosition,
  right: PlatformHealthEventPosition,
): number {
  if (left.resultingCasVersion !== right.resultingCasVersion) {
    return left.resultingCasVersion - right.resultingCasVersion;
  }
  const timestampOrder = left.occurredAt.localeCompare(right.occurredAt);
  return timestampOrder || left.eventId.localeCompare(right.eventId);
}

/** Consumes MOD-0003's authoritative result; MOD-0005 does not recompute health. */
export function isQualifiedHealthyDecision(
  event: PlatformModuleHealthDecisionEvent,
): boolean {
  const decision = event.healthDecision;
  if (decision.resultingEvaluatedHealth !== "HEALTHY") return false;
  const evaluatedAt = new Date(decision.decisionTimestamp);
  if (Number.isNaN(evaluatedAt.getTime())) return false;
  const evaluated = evaluateDurableModuleHealth({
    moduleId: decision.canonicalModuleId,
    canonicalModuleId: decision.canonicalModuleId,
    capabilityId: decision.capabilityId,
    tenantId: event.scope.kind === "TENANT" ? event.scope.tenantId : undefined,
    state: decision.resultingEvaluatedHealth,
    operationalState: decision.resultingOperationalState,
    initiatedBy: decision.decisionProvenance.kind,
    changedAt: decision.decisionTimestamp,
    evidence: decision.evidence,
  }, evaluatedAt);
  return evaluated.state === "HEALTHY";
}

export function healthEpisodeIdentityKey(identity: PlatformHealthEpisodeIdentity): string {
  return `${scopeKey(identity.scope)}:${identity.canonicalModuleId}:${identity.capabilityId}`;
}

export type OpsEscalationRule = Readonly<{
  ruleId: string;
  sourceModule?: ModuleId;
  minimumSeverity: PlatformEventSeverity;
  repeatedEventThreshold?: number;
  notificationRoute: string;
}>;
