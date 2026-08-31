import type { PlatformEventEnvelope, PlatformEventSeverity } from "./events.ts";
import type { ModuleId } from "./modules.ts";
import type { PlatformScope } from "./scope.ts";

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

export type OpsEscalationRule = Readonly<{
  ruleId: string;
  sourceModule?: ModuleId;
  minimumSeverity: PlatformEventSeverity;
  repeatedEventThreshold?: number;
  notificationRoute: string;
}>;
