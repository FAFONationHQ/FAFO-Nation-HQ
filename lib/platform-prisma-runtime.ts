import { Prisma, type PrismaClient } from "@prisma/client";

import type { PlatformEventEnvelope } from "./foundation/events.ts";
import {
  ModuleCompositionError,
  transitionModuleHealth,
  type ModuleHealthRepository,
  type ModuleHealthSnapshot,
} from "./foundation/modules.ts";
import type {
  OpsCaseManagementPort,
  OpsCaseLookup,
  OpsCaseReference,
  OpsCaseState,
  OpsCaseTransition,
  OpsEventIngestionPort,
} from "./foundation/ops.ts";
import { globalScope, scopeKey, tenantScope } from "./foundation/scope.ts";

const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

const moduleScope = (tenantId?: string) => tenantId ? tenantScope(tenantId) : globalScope();
const healthId = (moduleId: string, tenantId?: string) =>
  `${scopeKey(moduleScope(tenantId))}:${moduleId}`;

type HealthRow = Readonly<{
  id: string;
  moduleId: string;
  tenantId: string | null;
  state: string;
  reasonCode: string | null;
  initiatedBy: string;
  changedAt: Date;
  recoveryOutcome: string | null;
  recoveryValidatedAt: Date | null;
  recoveryValidatorRef: string | null;
  version: number;
}>;

const healthSnapshot = (row: HealthRow): ModuleHealthSnapshot => Object.freeze({
  moduleId: row.moduleId,
  tenantId: row.tenantId ?? undefined,
  state: row.state as ModuleHealthSnapshot["state"],
  reasonCode: row.reasonCode ?? undefined,
  initiatedBy: row.initiatedBy as ModuleHealthSnapshot["initiatedBy"],
  changedAt: row.changedAt.toISOString(),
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

/** Durable runtime source for module containment and validated recovery. */
export class PrismaModuleHealthRepository implements ModuleHealthRepository {
  constructor(private readonly client: PrismaClient) {}

  async current(moduleId: string, tenantId?: string): Promise<ModuleHealthSnapshot> {
    const id = healthId(moduleId, tenantId);
    const existing = await this.client.platformModuleHealth.findUnique({ where: { id } });
    if (existing) return healthSnapshot(existing);
    const timestamp = new Date();
    try {
      return healthSnapshot(await this.client.platformModuleHealth.create({
        data: {
          id,
          scopeKey: scopeKey(moduleScope(tenantId)),
          tenantId,
          moduleId,
          state: "ACTIVE",
          initiatedBy: "SYSTEM",
          changedAt: timestamp,
          version: 1,
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      }));
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      const winner = await this.client.platformModuleHealth.findUnique({ where: { id } });
      if (!winner) throw new ModuleCompositionError("Module health initialization did not commit.");
      return healthSnapshot(winner);
    }
  }

  async transition(next: ModuleHealthSnapshot): Promise<ModuleHealthSnapshot> {
    const id = healthId(next.moduleId, next.tenantId);
    await this.current(next.moduleId, next.tenantId);
    const row = await this.client.platformModuleHealth.findUnique({ where: { id } });
    if (!row) throw new ModuleCompositionError("Module health state is unavailable.");
    const validated = transitionModuleHealth(healthSnapshot(row), next);
    const changedAt = new Date(validated.changedAt);
    const recoveryValidatedAt = validated.recoveryValidation
      ? new Date(validated.recoveryValidation.validatedAt)
      : null;
    const result = await this.client.platformModuleHealth.updateMany({
      where: { id, version: row.version },
      data: {
        state: validated.state,
        reasonCode: validated.reasonCode,
        initiatedBy: validated.initiatedBy,
        changedAt,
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
    return validated;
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
