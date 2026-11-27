import { Prisma, type PrismaClient } from "@prisma/client";

import {
  ControlPlaneAuthorizationError,
  authorizeControlPlaneAction,
  type ControlPlaneHealthMutationAuthorization,
  type ControlPlaneProtectedAction,
} from "./foundation/control-plane-authorization.ts";

import {
  createPlatformModuleHealthDecisionEvent,
  type PlatformEventEnvelope,
  type PlatformEventSink,
} from "./foundation/events.ts";
import { controlPlaneCanonicalRegistry } from "./foundation/fafo-composition.ts";
import {
  LEGACY_MODULE_RUNTIME_STATES,
  MODULE_HEALTH_STATES,
  ModuleCompositionError,
  canonicalModuleId,
  evaluateDurableModuleHealth,
  transitionModuleHealth,
  type CapabilityId,
  type CanonicalModuleId,
  type DurableModuleHealthSnapshot,
  type ModuleHealthRepository,
  type ModuleHealthSnapshot,
  type ModuleHealthState,
  type ModuleOperationalState,
} from "./foundation/modules.ts";
import type {
  OpsHealthEpisodeRepository,
  OpsCaseManagementPort,
  OpsCaseLookup,
  OpsCaseReference,
  OpsCaseState,
  OpsCaseTransition,
  OpsEventIngestionPort,
  PlatformHealthDecisionConsumption,
  PlatformHealthEpisode,
  PlatformHealthEpisodeLookup,
  PlatformHealthEventReceipt,
  PlatformHealthEventReceiptEffect,
} from "./foundation/ops.ts";
import {
  healthEpisodeIdentity,
  healthEventPosition,
  isQualifiedHealthyDecision,
} from "./foundation/ops.ts";
import { globalScope, scopeKey, tenantScope } from "./foundation/scope.ts";

const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

const DEFAULT_HEALTH_CAPABILITY = "module.runtime";
const moduleScope = (tenantId?: string) => tenantId ? tenantScope(tenantId) : globalScope();
const healthId = (moduleId: CanonicalModuleId, capabilityId: string, tenantId?: string) =>
  `${scopeKey(moduleScope(tenantId))}:${moduleId}:${capabilityId}`;

const healthIdentity = (moduleId: string): CanonicalModuleId => {
  const resolved = canonicalModuleId(controlPlaneCanonicalRegistry, moduleId);
  if (!resolved) throw new ModuleCompositionError(`Module ${moduleId} has no canonical identity.`);
  return resolved;
};

const normalizedRuntimeState = (
  state: string,
  operationalState: string,
): Readonly<{
  state: ModuleHealthState;
  operationalState: ModuleOperationalState;
  reasonCode?: string;
}> => {
  if ((MODULE_HEALTH_STATES as readonly string[]).includes(state)) {
    return {
      state: state as ModuleHealthState,
      operationalState: operationalState === "DISABLED" ? "DISABLED" : "ENABLED",
    };
  }
  if (!(LEGACY_MODULE_RUNTIME_STATES as readonly string[]).includes(state)) {
    throw new ModuleCompositionError(`Unsupported durable module health state: ${state}`);
  }
  switch (state) {
    case "ACTIVE":
      return { state: "UNCERTAIN", operationalState: "ENABLED", reasonCode: "LEGACY_ACTIVE_UNQUALIFIED" };
    case "CONTAINED":
      return { state: "QUARANTINED", operationalState: "ENABLED" };
    case "RECOVERY_VALIDATION":
      return { state: "REQUALIFYING", operationalState: "ENABLED" };
    case "DISABLED":
      return { state: "UNCERTAIN", operationalState: "DISABLED", reasonCode: "LEGACY_DISABLED_WITHOUT_HEALTH_EVIDENCE" };
    case "DEGRADED":
      return { state: "DEGRADED", operationalState: "ENABLED" };
    case "QUARANTINED":
      return { state: "QUARANTINED", operationalState: "ENABLED" };
    default:
      throw new ModuleCompositionError(`Unsupported durable module health state: ${state}`);
  }
};

type HealthRow = Readonly<{
  id: string;
  scopeKey: string;
  moduleId: string;
  canonicalModuleId: string | null;
  capabilityId: string;
  tenantId: string | null;
  state: string;
  operationalState: string;
  reasonCode: string | null;
  initiatedBy: string;
  changedAt: Date;
  evidenceReference: string | null;
  evidenceObservedAt: Date | null;
  evidenceFreshUntil: Date | null;
  implementationReference: string | null;
  requiredDependenciesHealthy: boolean | null;
  dependencyAssessmentReference: string | null;
  dependenciesAssessedAt: Date | null;
  decisionActorReference: string | null;
  decisionServiceReference: string | null;
  recoveryOutcome: string | null;
  recoveryValidatedAt: Date | null;
  recoveryValidatorRef: string | null;
  version: number;
}>;

const healthSnapshot = (
  row: HealthRow,
  evaluatedAt = new Date(),
): DurableModuleHealthSnapshot => {
  if (!row.canonicalModuleId) {
    throw new ModuleCompositionError(`Durable health row ${row.id} has no canonical module identity.`);
  }
  const canonicalId = healthIdentity(row.canonicalModuleId);
  const normalized = normalizedRuntimeState(row.state, row.operationalState);
  const hasEvidence = [
    row.evidenceReference,
    row.evidenceObservedAt,
    row.evidenceFreshUntil,
    row.implementationReference,
    row.requiredDependenciesHealthy,
    row.dependencyAssessmentReference,
    row.dependenciesAssessedAt,
    row.decisionActorReference,
    row.decisionServiceReference,
  ].some((value) => value !== null);
  const snapshot: DurableModuleHealthSnapshot = Object.freeze({
    moduleId: row.moduleId,
    canonicalModuleId: canonicalId,
    capabilityId: row.capabilityId,
    tenantId: row.tenantId ?? undefined,
    state: normalized.state,
    operationalState: normalized.operationalState,
    reasonCode: row.reasonCode ?? normalized.reasonCode,
    initiatedBy: row.initiatedBy as ModuleHealthSnapshot["initiatedBy"],
    changedAt: row.changedAt.toISOString(),
    version: row.version,
    evidence: hasEvidence
      ? Object.freeze({
          evidenceRef: row.evidenceReference ?? undefined,
          observedAt: row.evidenceObservedAt?.toISOString(),
          freshUntil: row.evidenceFreshUntil?.toISOString(),
          implementationRef: row.implementationReference ?? undefined,
          requiredDependenciesHealthy: row.requiredDependenciesHealthy ?? undefined,
          dependencyAssessmentRef: row.dependencyAssessmentReference ?? undefined,
          dependenciesAssessedAt: row.dependenciesAssessedAt?.toISOString(),
          decisionActorRef: row.decisionActorReference ?? undefined,
          decisionServiceRef: row.decisionServiceReference ?? undefined,
        })
      : undefined,
    recoveryValidation: row.recoveryOutcome === "PASSED"
      && row.recoveryValidatedAt
      && row.recoveryValidatorRef
      ? Object.freeze({
          outcome: "PASSED" as const,
          validatedAt: row.recoveryValidatedAt.toISOString(),
          validatorRef: row.recoveryValidatorRef,
        })
      : undefined,
  });
  return evaluateDurableModuleHealth(snapshot, evaluatedAt) as DurableModuleHealthSnapshot;
};

const controlPlaneHealthActions = (
  current: DurableModuleHealthSnapshot,
  next: ModuleHealthSnapshot,
): readonly ControlPlaneProtectedAction[] => {
  const actions: ControlPlaneProtectedAction[] = [];
  if (next.operationalState !== current.operationalState) {
    actions.push(next.operationalState === "DISABLED" ? "disable" : "enable");
  }
  if (next.state !== current.state) {
    switch (next.state) {
      case "QUARANTINED": actions.push("quarantine"); break;
      case "RECOVERING": actions.push("recovery.initiate"); break;
      case "REQUALIFYING": actions.push("requalify"); break;
      case "HEALTHY": actions.push("reenter"); break;
      default: actions.push("transition");
    }
  }
  return Object.freeze(actions.length ? actions : ["transition"]);
};

type PlatformEventClient = Pick<Prisma.TransactionClient, "platformEvent">;

const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Readonly<Record<string, unknown>>;
  return `{${Object.keys(record).sort().map((key) =>
    `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
};

const eventTenantId = (event: PlatformEventEnvelope): string | null =>
  event.scope.kind === "TENANT" ? event.scope.tenantId : null;

const assertMatchingPlatformEvent = (
  existing: Readonly<{
    id: string;
    scopeKey: string;
    tenantId: string | null;
    sourceModule: string;
    eventType: string;
    eventVersion: number;
    occurredAt: Date;
    correlationId: string;
    causationId: string | null;
    envelope: Prisma.JsonValue;
  }>,
  event: PlatformEventEnvelope,
): void => {
  const matches = existing.id === event.eventId
    && existing.scopeKey === scopeKey(event.scope)
    && existing.tenantId === eventTenantId(event)
    && existing.sourceModule === event.sourceModule
    && existing.eventType === event.eventType
    && existing.eventVersion === event.eventVersion
    && existing.occurredAt.toISOString() === event.occurredAt
    && existing.correlationId === event.correlationId
    && existing.causationId === (event.causationId ?? null)
    && canonicalJson(existing.envelope) === canonicalJson(event);
  if (!matches) {
    throw new ModuleCompositionError(`Platform Event identity collision for ${event.eventId}.`);
  }
};

const persistPlatformEvent = async (
  client: PlatformEventClient,
  event: PlatformEventEnvelope,
): Promise<void> => {
  const existing = await client.platformEvent.findUnique({ where: { id: event.eventId } });
  if (existing) {
    assertMatchingPlatformEvent(existing, event);
    return;
  }
  try {
    await client.platformEvent.create({
      data: {
        id: event.eventId,
        scopeKey: scopeKey(event.scope),
        tenantId: eventTenantId(event),
        sourceModule: event.sourceModule,
        eventType: event.eventType,
        eventVersion: event.eventVersion,
        occurredAt: new Date(event.occurredAt),
        correlationId: event.correlationId,
        causationId: event.causationId,
        envelope: json(event),
        createdAt: new Date(),
      },
    });
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error;
    const winner = await client.platformEvent.findUnique({ where: { id: event.eventId } });
    if (!winner) throw new ModuleCompositionError("Platform Event persistence did not commit.");
    assertMatchingPlatformEvent(winner, event);
  }
};

/** Immutable generic Platform Event ledger; reads and duplicate replay never invoke module health. */
export class PrismaPlatformEventRepository implements PlatformEventSink {
  constructor(private readonly client: PrismaClient) {}

  async publish(event: PlatformEventEnvelope): Promise<void> {
    await persistPlatformEvent(this.client, event);
  }

  async event(eventId: string): Promise<PlatformEventEnvelope | null> {
    const existing = await this.client.platformEvent.findUnique({ where: { id: eventId } });
    if (!existing) return null;
    const envelope = JSON.parse(JSON.stringify(existing.envelope)) as PlatformEventEnvelope;
    assertMatchingPlatformEvent(existing, envelope);
    return Object.freeze(envelope);
  }
}

/** Durable runtime source for module containment and validated recovery. */
export class PrismaModuleHealthRepository implements ModuleHealthRepository {
  constructor(private readonly client: PrismaClient) {}

  async current(
    moduleId: string,
    tenantId?: string,
    capabilityId: CapabilityId = DEFAULT_HEALTH_CAPABILITY,
    evaluatedAt = new Date(),
  ): Promise<DurableModuleHealthSnapshot> {
    const canonicalId = healthIdentity(moduleId);
    const scope = scopeKey(moduleScope(tenantId));
    const id = healthId(canonicalId, capabilityId, tenantId);
    const existing = await this.client.platformModuleHealth.findUnique({
      where: {
        scopeKey_canonicalModuleId_capabilityId: {
          scopeKey: scope,
          canonicalModuleId: canonicalId,
          capabilityId,
        },
      },
    });
    if (existing) return healthSnapshot(existing, evaluatedAt);
    const timestamp = new Date();
    try {
      return healthSnapshot(await this.client.platformModuleHealth.create({
        data: {
          id,
          scopeKey: scope,
          tenantId,
          moduleId,
          canonicalModuleId: canonicalId,
          capabilityId,
          state: "UNCERTAIN",
          operationalState: "DISABLED",
          reasonCode: "NO_HEALTH_EVIDENCE",
          initiatedBy: "SYSTEM",
          changedAt: timestamp,
          version: 1,
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      }), evaluatedAt);
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      const winner = await this.client.platformModuleHealth.findUnique({
        where: {
          scopeKey_canonicalModuleId_capabilityId: {
            scopeKey: scope,
            canonicalModuleId: canonicalId,
            capabilityId,
          },
        },
      });
      if (!winner) throw new ModuleCompositionError("Module health initialization did not commit.");
      return healthSnapshot(winner, evaluatedAt);
    }
  }

  async currentIfPresent(
    moduleId: string,
    tenantId?: string,
    capabilityId: CapabilityId = DEFAULT_HEALTH_CAPABILITY,
    evaluatedAt = new Date(),
  ): Promise<DurableModuleHealthSnapshot | null> {
    const canonicalId = healthIdentity(moduleId);
    const existing = await this.client.platformModuleHealth.findUnique({
      where: {
        scopeKey_canonicalModuleId_capabilityId: {
          scopeKey: scopeKey(moduleScope(tenantId)),
          canonicalModuleId: canonicalId,
          capabilityId,
        },
      },
    });
    return existing ? healthSnapshot(existing, evaluatedAt) : null;
  }

  async transition(
    next: ModuleHealthSnapshot,
    authorization: ControlPlaneHealthMutationAuthorization = {},
  ): Promise<DurableModuleHealthSnapshot> {
    const canonicalId = healthIdentity(next.canonicalModuleId ?? next.moduleId);
    const capabilityId = next.capabilityId ?? DEFAULT_HEALTH_CAPABILITY;
    const scope = scopeKey(moduleScope(next.tenantId));
    return this.client.$transaction(async (transaction) => {
      const row = await transaction.platformModuleHealth.findUnique({
        where: {
          scopeKey_canonicalModuleId_capabilityId: {
            scopeKey: scope,
            canonicalModuleId: canonicalId,
            capabilityId,
          },
        },
      });
      if (!row) throw new ModuleCompositionError("Module health state is unavailable.");
      const transitionTime = new Date(next.changedAt);
      const current = healthSnapshot(row, transitionTime);
      const normalized = normalizedRuntimeState(next.state, next.operationalState ?? current.operationalState);
      const evidence = next.evidence ?? current.evidence;
      const validated = transitionModuleHealth(current, {
        ...next,
        moduleId: current.moduleId,
        canonicalModuleId: canonicalId,
        capabilityId,
        state: normalized.state,
        operationalState: normalized.operationalState,
        reasonCode: next.reasonCode ?? normalized.reasonCode,
        version: next.version ?? current.version,
        evidence,
      });
      const changedAt = new Date(validated.changedAt);
      const recoveryValidatedAt = validated.recoveryValidation
        ? new Date(validated.recoveryValidation.validatedAt)
        : null;
      const expectedVersion = validated.version ?? row.version;
      for (const action of controlPlaneHealthActions(current, validated)) {
        const decision = authorizeControlPlaneAction(authorization.authority, {
          action,
          actorKind: validated.initiatedBy === "OPERATOR" ? "HUMAN" : "SERVICE",
          scope: validated.tenantId ? "TENANT" : "GLOBAL",
          ...(validated.tenantId ? { tenantId: validated.tenantId } : {}),
          canonicalModuleId: canonicalId,
          capabilityId,
        }, authorization.policy);
        if (!decision.allowed) throw new ControlPlaneAuthorizationError(decision.reason);
      }
      const result = await transaction.platformModuleHealth.updateMany({
        where: { id: row.id, version: expectedVersion },
        data: {
          state: validated.state,
          operationalState: validated.operationalState,
          reasonCode: validated.reasonCode,
          initiatedBy: validated.initiatedBy,
          changedAt,
          evidenceReference: validated.evidence?.evidenceRef ?? null,
          evidenceObservedAt: validated.evidence?.observedAt
            ? new Date(validated.evidence.observedAt)
            : null,
          evidenceFreshUntil: validated.evidence?.freshUntil
            ? new Date(validated.evidence.freshUntil)
            : null,
          implementationReference: validated.evidence?.implementationRef ?? null,
          requiredDependenciesHealthy: validated.evidence?.requiredDependenciesHealthy ?? null,
          dependencyAssessmentReference: validated.evidence?.dependencyAssessmentRef ?? null,
          dependenciesAssessedAt: validated.evidence?.dependenciesAssessedAt
            ? new Date(validated.evidence.dependenciesAssessedAt)
            : null,
          decisionActorReference: validated.evidence?.decisionActorRef ?? null,
          decisionServiceReference: validated.evidence?.decisionServiceRef ?? null,
          recoveryOutcome: validated.recoveryValidation?.outcome,
          recoveryValidatedAt,
          recoveryValidatorRef: validated.recoveryValidation?.validatorRef,
          version: { increment: 1 },
          updatedAt: new Date(),
        },
      });
      if (result.count !== 1) {
        throw new ModuleCompositionError("Concurrent module health transition detected.");
      }
      const reloaded = await transaction.platformModuleHealth.findUnique({
        where: {
          scopeKey_canonicalModuleId_capabilityId: {
            scopeKey: scope,
            canonicalModuleId: canonicalId,
            capabilityId,
          },
        },
      });
      if (!reloaded) throw new ModuleCompositionError("Module health transition did not commit.");
      const resulting = healthSnapshot(reloaded, transitionTime);
      await persistPlatformEvent(transaction, createPlatformModuleHealthDecisionEvent({
        previous: current,
        resulting,
      }));
      return resulting;
    });
  }
}

/** One shared durable Ops ingestion path; General events remain evidence without opening a case. */
const OPS_CASE_TRANSITIONS: Readonly<Record<OpsCaseState, readonly OpsCaseState[]>> = {
  OPEN: ["ACKNOWLEDGED", "RESOLVED"],
  ACKNOWLEDGED: ["ASSIGNED", "RESOLVED"],
  ASSIGNED: ["RESOLVED"],
  RESOLVED: ["VALIDATED"],
  VALIDATED: ["RESTORED"],
  RESTORED: [],
};

type OpsCaseRow = Readonly<{
  id: string;
  sourceEventId: string;
  sourceModule: string;
  scopeKey: string;
  tenantId: string | null;
  severity: string;
  caseState: string | null;
  restrictedContextRef: string | null;
}>;

const opsCaseReference = (
  row: OpsCaseRow,
  input: OpsCaseLookup,
): OpsCaseReference | null => row.caseState ? Object.freeze({
  caseId: row.id,
  sourceEventId: row.sourceEventId,
  sourceModule: input.sourceModule,
  scope: input.scope,
  severity: row.severity as OpsCaseReference["severity"],
  state: row.caseState as OpsCaseState,
  restrictedContextRef: row.restrictedContextRef ?? undefined,
}) : null;

type HealthEpisodeRow = Readonly<{
  id: string;
  scopeKey: string;
  tenantId: string | null;
  canonicalModuleId: string;
  capabilityId: string;
  state: string;
  openedByEventId: string;
  latestEventId: string;
  latestCasVersion: number;
  latestEventOccurredAt: Date;
  restoredByEventId: string | null;
  caseSourceEventId: string | null;
  caseSourceModule: string | null;
  openedAt: Date;
  restoredAt: Date | null;
}>;

type HealthReceiptRow = Readonly<{
  sourceEventId: string;
  sourceModule: string;
  scopeKey: string;
  tenantId: string | null;
  canonicalModuleId: string;
  capabilityId: string;
  resultingCasVersion: number;
  eventOccurredAt: Date;
  effect: string;
  episodeId: string | null;
}>;

const episodeScope = (tenantId: string | null) => tenantId ? tenantScope(tenantId) : globalScope();

const healthEpisodeFromRow = (row: HealthEpisodeRow): PlatformHealthEpisode => {
  const scope = episodeScope(row.tenantId);
  if (scopeKey(scope) !== row.scopeKey) {
    throw new ModuleCompositionError("Durable health episode scope is inconsistent.");
  }
  const caseLookup = row.caseSourceEventId && row.caseSourceModule ? Object.freeze({
    sourceEventId: row.caseSourceEventId,
    sourceModule: row.caseSourceModule,
    scope,
  }) : undefined;
  return Object.freeze({
    episodeId: row.id,
    scope,
    canonicalModuleId: row.canonicalModuleId as CanonicalModuleId,
    capabilityId: row.capabilityId,
    state: row.state as PlatformHealthEpisode["state"],
    openedByEventId: row.openedByEventId,
    latestEvent: Object.freeze({
      resultingCasVersion: row.latestCasVersion,
      occurredAt: row.latestEventOccurredAt.toISOString(),
      eventId: row.latestEventId,
    }),
    openedAt: row.openedAt.toISOString(),
    ...(row.restoredAt ? { restoredAt: row.restoredAt.toISOString() } : {}),
    ...(caseLookup ? { caseLookup } : {}),
  });
};

const healthReceiptFromRow = (row: HealthReceiptRow): PlatformHealthEventReceipt => {
  const scope = episodeScope(row.tenantId);
  if (scopeKey(scope) !== row.scopeKey || row.sourceModule !== "NRDC-MOD-0003") {
    throw new ModuleCompositionError("Durable health receipt identity is inconsistent.");
  }
  return Object.freeze({
    eventId: row.sourceEventId,
    sourceModule: "NRDC-MOD-0003",
    scope,
    canonicalModuleId: row.canonicalModuleId as CanonicalModuleId,
    capabilityId: row.capabilityId,
    position: Object.freeze({
      resultingCasVersion: row.resultingCasVersion,
      occurredAt: row.eventOccurredAt.toISOString(),
      eventId: row.sourceEventId,
    }),
    effect: row.effect as PlatformHealthEventReceiptEffect,
    ...(row.episodeId ? { episodeId: row.episodeId } : {}),
  });
};

const sameHealthDecisionReceipt = (
  row: HealthReceiptRow,
  event: import("./foundation/events.ts").PlatformModuleHealthDecisionEvent,
): boolean => row.sourceEventId === event.eventId
  && row.sourceModule === event.sourceModule
  && row.scopeKey === scopeKey(event.scope)
  && row.tenantId === (event.scope.kind === "TENANT" ? event.scope.tenantId : null)
  && row.canonicalModuleId === event.healthDecision.canonicalModuleId
  && row.capabilityId === event.healthDecision.capabilityId
  && row.resultingCasVersion === event.healthDecision.resultingCasVersion
  && row.eventOccurredAt.toISOString() === new Date(event.occurredAt).toISOString();

const healthConsumptionResult = async (
  transaction: Prisma.TransactionClient,
  receiptRow: HealthReceiptRow,
): Promise<PlatformHealthDecisionConsumption> => {
  const episodeRow = receiptRow.episodeId
    ? await transaction.platformHealthEpisode.findUnique({ where: { id: receiptRow.episodeId } })
    : null;
  return Object.freeze({
    receipt: healthReceiptFromRow(receiptRow),
    episode: episodeRow ? healthEpisodeFromRow(episodeRow) : null,
  });
};

const MAX_HEALTH_CONSUMPTION_ATTEMPTS = 3;

/** Durable MOD-0005 consumer; canonical event persistence remains owned by MOD-0004. */
export class PrismaOpsHealthEpisodeRepository implements OpsHealthEpisodeRepository {
  constructor(private readonly client: PrismaClient) {}

  async consumeHealthDecision(
    event: import("./foundation/events.ts").PlatformModuleHealthDecisionEvent,
  ): Promise<PlatformHealthDecisionConsumption> {
    const occurredAt = new Date(event.occurredAt);
    if (
      event.sourceModule !== "NRDC-MOD-0003"
      || event.eventType !== "platform.module_health.decision"
      || !(MODULE_HEALTH_STATES as readonly string[]).includes(
        event.healthDecision.resultingEvaluatedHealth,
      )
      || event.resource.type !== "MODULE_HEALTH_CAPABILITY"
      || event.resource.id !== `${event.healthDecision.canonicalModuleId}:${event.healthDecision.capabilityId}`
      || !Number.isSafeInteger(event.healthDecision.resultingCasVersion)
      || event.healthDecision.resultingCasVersion < 1
      || !Number.isFinite(occurredAt.getTime())
    ) throw new ModuleCompositionError("Canonical health decision event is invalid.");

    for (let attempt = 1; attempt <= MAX_HEALTH_CONSUMPTION_ATTEMPTS; attempt += 1) {
      try {
        return await this.client.$transaction(async (transaction) => {
          const scoped = scopeKey(event.scope);
          const tenantId = event.scope.kind === "TENANT" ? event.scope.tenantId : null;
          const identity = healthEpisodeIdentity(event);
          const position = healthEventPosition(event);
          const canonicalEvent = await transaction.platformEvent.findUnique({
            where: { id: event.eventId },
          });
          if (
            !canonicalEvent
            || canonicalEvent.scopeKey !== scoped
            || canonicalEvent.tenantId !== tenantId
            || canonicalEvent.sourceModule !== event.sourceModule
            || canonicalEvent.eventType !== event.eventType
            || canonicalEvent.eventVersion !== event.eventVersion
            || canonicalEvent.occurredAt.toISOString() !== occurredAt.toISOString()
            || canonicalJson(canonicalEvent.envelope) !== canonicalJson(event)
          ) throw new ModuleCompositionError("Canonical health decision event is not durably established by MOD-0004.");

          const replay = await transaction.platformHealthEventReceipt.findUnique({
            where: { sourceEventId: event.eventId },
          });
          if (replay) {
            if (!sameHealthDecisionReceipt(replay, event)) {
              throw new ModuleCompositionError("Health event receipt identity conflicts with canonical event evidence.");
            }
            return healthConsumptionResult(transaction, replay);
          }

          const latest = await transaction.platformHealthEpisode.findFirst({
            where: {
              scopeKey: scoped,
              canonicalModuleId: identity.canonicalModuleId,
              capabilityId: identity.capabilityId,
            },
            orderBy: [
              { latestCasVersion: "desc" },
              { latestEventOccurredAt: "desc" },
              { latestEventId: "desc" },
            ],
          });
          const active = latest?.state === "OPEN" ? latest : null;
          const stale = Boolean(latest && position.resultingCasVersion <= latest.latestCasVersion);
          const reportedHealthy = event.healthDecision.resultingEvaluatedHealth === "HEALTHY";
          const qualifiedHealthy = isQualifiedHealthyDecision(event);
          if (reportedHealthy && !qualifiedHealthy) {
            throw new ModuleCompositionError("HEALTHY event lacks canonical qualification evidence.");
          }
          const caseRow = await transaction.platformOpsEvent.findUnique({
            where: { sourceEventId: event.eventId },
          });
          const linkedCase = caseRow?.caseState
            && caseRow.scopeKey === scoped
            && caseRow.tenantId === tenantId
            && caseRow.sourceModule === event.sourceModule
            ? caseRow
            : null;

          let episode = latest;
          let effect: PlatformHealthEventReceiptEffect;
          if (stale) {
            effect = "IGNORED_STALE";
          } else if (qualifiedHealthy) {
            if (!active) {
              effect = "NO_OPEN_EPISODE";
              episode = null;
            } else {
              effect = "RESTORED";
              episode = await transaction.platformHealthEpisode.update({
                where: { id: active.id },
                data: {
                  state: "RESTORED",
                  latestEventId: event.eventId,
                  latestCasVersion: position.resultingCasVersion,
                  latestEventOccurredAt: occurredAt,
                  restoredByEventId: event.eventId,
                  restoredAt: occurredAt,
                  updatedAt: occurredAt,
                  ...(!active.caseSourceEventId && linkedCase ? {
                    caseSourceEventId: linkedCase.sourceEventId,
                    caseSourceModule: linkedCase.sourceModule,
                  } : {}),
                },
              });
            }
          } else if (active) {
            effect = "ADVANCED";
            episode = await transaction.platformHealthEpisode.update({
              where: { id: active.id },
              data: {
                latestEventId: event.eventId,
                latestCasVersion: position.resultingCasVersion,
                latestEventOccurredAt: occurredAt,
                updatedAt: occurredAt,
                ...(!active.caseSourceEventId && linkedCase ? {
                  caseSourceEventId: linkedCase.sourceEventId,
                  caseSourceModule: linkedCase.sourceModule,
                } : {}),
              },
            });
          } else {
            effect = "OPENED";
            episode = await transaction.platformHealthEpisode.create({
              data: {
                id: `health-episode:${event.eventId}`,
                scopeKey: scoped,
                tenantId,
                canonicalModuleId: identity.canonicalModuleId,
                capabilityId: identity.capabilityId,
                state: "OPEN",
                openedByEventId: event.eventId,
                latestEventId: event.eventId,
                latestCasVersion: position.resultingCasVersion,
                latestEventOccurredAt: occurredAt,
                ...(linkedCase ? {
                  caseSourceEventId: linkedCase.sourceEventId,
                  caseSourceModule: linkedCase.sourceModule,
                } : {}),
                openedAt: occurredAt,
                createdAt: occurredAt,
                updatedAt: occurredAt,
              },
            });
          }

          const receipt = await transaction.platformHealthEventReceipt.create({
            data: {
              id: `health-receipt:${event.eventId}`,
              sourceEventId: event.eventId,
              sourceModule: event.sourceModule,
              scopeKey: scoped,
              tenantId,
              canonicalModuleId: identity.canonicalModuleId,
              capabilityId: identity.capabilityId,
              resultingCasVersion: position.resultingCasVersion,
              eventOccurredAt: occurredAt,
              effect,
              episodeId: episode?.id,
              consumedAt: new Date(),
            },
          });
          return healthConsumptionResult(transaction, receipt);
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        const code = (error as { code?: string }).code;
        if ((code === "P2034" || code === "P2002") && attempt < MAX_HEALTH_CONSUMPTION_ATTEMPTS) {
          continue;
        }
        throw error;
      }
    }
    throw new ModuleCompositionError("Health decision consumption retry budget was exhausted.");
  }

  async currentHealthEpisode(input: PlatformHealthEpisodeLookup): Promise<PlatformHealthEpisode | null> {
    const scoped = scopeKey(input.scope);
    const tenantId = input.scope.kind === "TENANT" ? input.scope.tenantId : null;
    const row = await this.client.platformHealthEpisode.findFirst({
      where: {
        scopeKey: scoped,
        tenantId,
        canonicalModuleId: input.canonicalModuleId,
        capabilityId: input.capabilityId,
        state: "OPEN",
      },
    });
    return row ? healthEpisodeFromRow(row) : null;
  }

  async healthEpisodeByCase(input: OpsCaseLookup): Promise<PlatformHealthEpisode | null> {
    const scoped = scopeKey(input.scope);
    const tenantId = input.scope.kind === "TENANT" ? input.scope.tenantId : null;
    const row = await this.client.platformHealthEpisode.findUnique({
      where: { caseSourceEventId: input.sourceEventId },
    });
    if (!row) return null;
    if (
      row.scopeKey !== scoped
      || row.tenantId !== tenantId
      || row.caseSourceModule !== input.sourceModule
    ) throw new ModuleCompositionError("Health episode is unavailable for the requested Ops case scope.");
    return healthEpisodeFromRow(row);
  }
}

export class PrismaOpsEventIngestion implements OpsEventIngestionPort, OpsCaseManagementPort {
  constructor(private readonly client: PrismaClient) {}

  async ingest(event: PlatformEventEnvelope): Promise<OpsCaseReference | null> {
    const scoped = scopeKey(event.scope);
    const tenantId = event.scope.kind === "TENANT" ? event.scope.tenantId : undefined;
    const caseState = event.severity === "GENERAL" ? undefined : "OPEN";
    try {
      await this.client.platformOpsEvent.create({
        data: {
          id: `ops:${event.eventId}`,
          sourceEventId: event.eventId,
          sourceModule: event.sourceModule,
          scopeKey: scoped,
          tenantId,
          severity: event.severity,
          eventType: event.eventType,
          caseState,
          restrictedContextRef: event.restrictedContextRef,
          envelope: json(event),
          createdAt: new Date(event.occurredAt),
          updatedAt: new Date(),
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      const existing = await this.client.platformOpsEvent.findUnique({
        where: { sourceEventId: event.eventId },
      });
      if (!existing || existing.scopeKey !== scoped || existing.sourceModule !== event.sourceModule) {
        throw new ModuleCompositionError("Ops event identity conflicts with another scope or module.");
      }
    }
    return caseState ? Object.freeze({
      caseId: `ops:${event.eventId}`,
      sourceEventId: event.eventId,
      sourceModule: event.sourceModule,
      scope: event.scope,
      severity: event.severity,
      state: caseState,
      restrictedContextRef: event.restrictedContextRef,
    }) : null;
  }

  async currentCase(input: OpsCaseLookup): Promise<OpsCaseReference | null> {
    const row = await this.client.platformOpsEvent.findUnique({
      where: { sourceEventId: input.sourceEventId },
    });
    const expectedScope = scopeKey(input.scope);
    const expectedTenantId = input.scope.kind === "TENANT" ? input.scope.tenantId : null;
    if (!row) return null;
    if (
      row.sourceModule !== input.sourceModule
      || row.scopeKey !== expectedScope
      || row.tenantId !== expectedTenantId
    ) {
      throw new ModuleCompositionError("Ops case is unavailable in the requested scope or module.");
    }
    return opsCaseReference(row, input);
  }

  async transitionCase(input: OpsCaseTransition): Promise<OpsCaseReference> {
    const row = await this.client.platformOpsEvent.findUnique({
      where: { sourceEventId: input.sourceEventId },
    });
    const expectedScope = scopeKey(input.scope);
    const expectedTenantId = input.scope.kind === "TENANT" ? input.scope.tenantId : null;
    if (
      !row
      || row.sourceModule !== input.sourceModule
      || row.scopeKey !== expectedScope
      || row.tenantId !== expectedTenantId
      || !row.caseState
    ) {
      throw new ModuleCompositionError("Ops case is unavailable in the requested scope or module.");
    }
    const currentState = row.caseState as OpsCaseState;
    if (currentState !== input.state) {
      if (!OPS_CASE_TRANSITIONS[currentState]?.includes(input.state)) {
        throw new ModuleCompositionError("Ops case transition is not allowed.");
      }
      const changedAt = new Date(input.changedAt);
      if (!Number.isFinite(changedAt.getTime())) {
        throw new ModuleCompositionError("Ops case transition timestamp is invalid.");
      }
      const changed = await this.client.platformOpsEvent.updateMany({
        where: { id: row.id, caseState: currentState },
        data: { caseState: input.state, updatedAt: changedAt },
      });
      if (changed.count !== 1) {
        throw new ModuleCompositionError("Concurrent Ops case transition detected.");
      }
    }
    const reference = opsCaseReference({ ...row, caseState: input.state }, input);
    if (!reference) throw new ModuleCompositionError("Ops case state is unavailable.");
    return reference;
  }
}
