import type { ModuleId } from "./modules.ts";
import type { PlatformScope } from "./scope.ts";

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
