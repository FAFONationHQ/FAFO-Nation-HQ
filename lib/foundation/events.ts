import type {
  DurableModuleHealthSnapshot,
  ModuleHealthEvidence,
  ModuleHealthState,
  ModuleId,
  ModuleOperationalState,
} from "./modules.ts";
import { globalScope, scopeKey, tenantScope, type PlatformScope } from "./scope.ts";

export const PLATFORM_EVENT_SEVERITIES = ["GENERAL", "RED_FLAG", "CODE_RED"] as const;
export type PlatformEventSeverity = (typeof PLATFORM_EVENT_SEVERITIES)[number];

export const PLATFORM_EVENT_CLASSIFICATIONS = [
  "DOMAIN",
  "OPERATIONAL",
  "AUDIT",
  "EXPERIENCE",
] as const;
export type PlatformEventClassification = (typeof PLATFORM_EVENT_CLASSIFICATIONS)[number];

export type EventMetadataValue = string | number | boolean | null;

export type PlatformEventEnvelope = Readonly<{
  eventId: string;
  eventType: string;
  eventVersion: number;
  occurredAt: string;
  sourceModule: ModuleId;
  scope: PlatformScope;
  resource: Readonly<{ type: string; id: string }>;
  correlationId: string;
  causationId?: string;
  severity: PlatformEventSeverity;
  classification: PlatformEventClassification;
  metadata: Readonly<Record<string, EventMetadataValue>>;
  provenance: Readonly<{
    kind: "SYSTEM" | "OPERATOR" | "PROVIDER";
    reference?: string;
  }>;
  restrictedContextRef?: string;
}>;

export type CreatePlatformEventInput = Omit<PlatformEventEnvelope, "metadata"> & {
  metadata?: Readonly<Record<string, unknown>>;
};

const FORBIDDEN_METADATA_KEY =
  /(authorization|card|cookie|credential|cvv|pan|password|secret|token|wallet)/i;

const required = (label: string, value: string): string => {
  const normalized = value.trim();
  if (!normalized) throw new Error(`${label} must not be empty.`);
  return normalized;
};

/** Creates a privacy-minimized, provider-neutral platform event envelope. */
export function createPlatformEvent(input: CreatePlatformEventInput): PlatformEventEnvelope {
  if (!Number.isSafeInteger(input.eventVersion) || input.eventVersion < 1) {
    throw new Error("Event version must be a positive safe integer.");
  }
  if (!Number.isFinite(Date.parse(input.occurredAt))) {
    throw new Error("Event timestamp must be an ISO-compatible date.");
  }
  if (!(PLATFORM_EVENT_SEVERITIES as readonly string[]).includes(input.severity)) {
    throw new Error(`Invalid platform event severity: ${input.severity}`);
  }
  if (!(PLATFORM_EVENT_CLASSIFICATIONS as readonly string[]).includes(input.classification)) {
    throw new Error(`Invalid platform event classification: ${input.classification}`);
  }
  if (input.scope.kind === "TENANT" && !input.scope.tenantId.trim()) {
    throw new Error("Tenant-scoped events require a tenant ID.");
  }

  const metadata: Record<string, EventMetadataValue> = {};
  for (const [key, value] of Object.entries(input.metadata ?? {})) {
    if (FORBIDDEN_METADATA_KEY.test(key)) continue;
    if (typeof value === "number" && !Number.isFinite(value)) continue;
    if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
      metadata[key] = typeof value === "string"
        ? value.slice(0, 200)
        : value as number | boolean | null;
    }
  }

  return Object.freeze({
    ...input,
    eventId: required("Event ID", input.eventId),
    eventType: required("Event type", input.eventType),
    sourceModule: required("Source module", input.sourceModule),
    resource: Object.freeze({
      type: required("Resource type", input.resource.type),
      id: required("Resource ID", input.resource.id),
    }),
    correlationId: required("Correlation ID", input.correlationId),
    metadata: Object.freeze(metadata),
    provenance: Object.freeze({ ...input.provenance }),
  });
}

export interface PlatformEventSink {
  publish(event: PlatformEventEnvelope): Promise<void>;
}

export const PLATFORM_MODULE_HEALTH_DECISION_EVENT_TYPE = "platform.module_health.decision" as const;
export const PLATFORM_MODULE_HEALTH_DECISION_EVENT_VERSION = 1 as const;

export type PlatformModuleHealthDecisionPayload = Readonly<{
  canonicalModuleId: DurableModuleHealthSnapshot["canonicalModuleId"];
  capabilityId: DurableModuleHealthSnapshot["capabilityId"];
  previousEvaluatedHealth: ModuleHealthState;
  resultingEvaluatedHealth: ModuleHealthState;
  resultingOperationalState: ModuleOperationalState;
  reason?: string;
  decisionTimestamp: string;
  evidence?: ModuleHealthEvidence;
  recoveryRequalificationContext?: DurableModuleHealthSnapshot["recoveryValidation"];
  resultingCasVersion: number;
  decisionProvenance: Readonly<{
    kind: DurableModuleHealthSnapshot["initiatedBy"];
    reference?: string;
  }>;
}>;

export type PlatformModuleHealthDecisionEvent = PlatformEventEnvelope & Readonly<{
  eventType: typeof PLATFORM_MODULE_HEALTH_DECISION_EVENT_TYPE;
  eventVersion: typeof PLATFORM_MODULE_HEALTH_DECISION_EVENT_VERSION;
  sourceModule: "NRDC-MOD-0003";
  classification: "AUDIT";
  severity: "GENERAL";
  healthDecision: PlatformModuleHealthDecisionPayload;
}>;

export type CreatePlatformModuleHealthDecisionEventInput = Readonly<{
  previous: DurableModuleHealthSnapshot;
  resulting: DurableModuleHealthSnapshot;
  correlationId?: string;
  causationId?: string;
}>;

const sameHealthIdentity = (
  previous: DurableModuleHealthSnapshot,
  resulting: DurableModuleHealthSnapshot,
): boolean => previous.canonicalModuleId === resulting.canonicalModuleId
  && previous.capabilityId === resulting.capabilityId
  && previous.tenantId === resulting.tenantId;

/** Records an already-authoritative MOD-0003 health transition as immutable evidence. */
export function createPlatformModuleHealthDecisionEvent(
  input: CreatePlatformModuleHealthDecisionEventInput,
): PlatformModuleHealthDecisionEvent {
  const { previous, resulting } = input;
  if (!sameHealthIdentity(previous, resulting)) {
    throw new Error("Module health decision identity must remain stable across the transition.");
  }
  if (resulting.version !== previous.version + 1) {
    throw new Error("Module health decision must preserve the resulting CAS version.");
  }
  const scope = resulting.tenantId ? tenantScope(resulting.tenantId) : globalScope();
  const durableScopeKey = scopeKey(scope);
  const identity = `${durableScopeKey}:${resulting.canonicalModuleId}:${resulting.capabilityId}`;
  const evidence = resulting.evidence
    ? Object.freeze({ ...resulting.evidence })
    : undefined;
  const recoveryRequalificationContext = resulting.recoveryValidation
    ? Object.freeze({ ...resulting.recoveryValidation })
    : undefined;
  const decisionReference = resulting.initiatedBy === "OPERATOR"
    ? resulting.evidence?.decisionActorRef
    : resulting.evidence?.decisionServiceRef;
  const decisionProvenance = Object.freeze({
    kind: resulting.initiatedBy,
    ...(decisionReference ? { reference: decisionReference } : {}),
  });
  const healthDecision = Object.freeze({
    canonicalModuleId: resulting.canonicalModuleId,
    capabilityId: resulting.capabilityId,
    previousEvaluatedHealth: previous.state,
    resultingEvaluatedHealth: resulting.state,
    resultingOperationalState: resulting.operationalState,
    ...(resulting.reasonCode ? { reason: resulting.reasonCode } : {}),
    decisionTimestamp: resulting.changedAt,
    ...(evidence ? { evidence } : {}),
    ...(recoveryRequalificationContext ? { recoveryRequalificationContext } : {}),
    resultingCasVersion: resulting.version,
    decisionProvenance,
  });
  const envelope = createPlatformEvent({
    eventId: `health:${identity}:${resulting.version}`,
    eventType: PLATFORM_MODULE_HEALTH_DECISION_EVENT_TYPE,
    eventVersion: PLATFORM_MODULE_HEALTH_DECISION_EVENT_VERSION,
    occurredAt: resulting.changedAt,
    sourceModule: "NRDC-MOD-0003",
    scope,
    resource: {
      type: "MODULE_HEALTH_CAPABILITY",
      id: `${resulting.canonicalModuleId}:${resulting.capabilityId}`,
    },
    correlationId: input.correlationId ?? `health:${identity}`,
    ...(input.causationId ? { causationId: input.causationId } : {}),
    severity: "GENERAL",
    classification: "AUDIT",
    metadata: {
      canonicalModuleId: resulting.canonicalModuleId,
      capabilityId: resulting.capabilityId,
      resultingHealth: resulting.state,
      operationalState: resulting.operationalState,
      resultingVersion: resulting.version,
    },
    provenance: decisionProvenance,
  });
  return Object.freeze({ ...envelope, healthDecision }) as PlatformModuleHealthDecisionEvent;
}
