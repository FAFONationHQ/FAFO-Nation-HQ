import {
  capabilityHealthFromDurable,
  moduleCapabilityIsAdmitted,
  type DurableModuleHealthSnapshot,
  type ModuleCapabilityAdmissionInput,
  type ModuleHealthRepository,
} from "./modules.ts";
import { paymentOrchestrationManifest } from "./fafo-composition.ts";

export const PAYMENT_ORCHESTRATION_MODULE_ID = "NRDC-MOD-0030" as const;

export const PAYMENT_ORCHESTRATION_CAPABILITIES = [
  "commerce.payment-authorization",
  "commerce.payment-capture",
  "commerce.payment-reconciliation",
] as const;
export type PaymentOrchestrationCapability =
  (typeof PAYMENT_ORCHESTRATION_CAPABILITIES)[number];

export type PaymentCapabilityAdmissionInput = ModuleCapabilityAdmissionInput & Readonly<{
  tenantId: string;
  capability: PaymentOrchestrationCapability;
}>;

/**
 * Pure first-layer MOD-0030 admission. Provider selection and provider admission
 * are intentionally outside this Slice-1 contract.
 */
export function paymentCapabilityIsAdmitted(
  input: PaymentCapabilityAdmissionInput,
  evaluatedAt: Date,
): boolean {
  if (
    Number.isNaN(evaluatedAt.getTime())
    || !input?.manifest
    || !input.operational
    || !input.health
    || typeof input.tenantId !== "string"
    || !input.tenantId.trim()
  ) return false;
  if (
    input.manifest.id !== PAYMENT_ORCHESTRATION_MODULE_ID
    || input.manifest.scope !== "TENANT"
    || input.operational.moduleId !== PAYMENT_ORCHESTRATION_MODULE_ID
    || input.health.moduleId !== PAYMENT_ORCHESTRATION_MODULE_ID
    || input.operational.tenantId !== input.tenantId
    || input.health.tenantId !== input.tenantId
    || input.health.capability !== input.capability
    || !input.manifest.capabilities.includes(input.capability)
  ) return false;
  return moduleCapabilityIsAdmitted(input, evaluatedAt);
}

/**
 * Runtime MOD-0030 admission from existing durable health only. The lookup is
 * deliberately non-creating and provider registration/configuration is not
 * consulted as orchestration health evidence.
 */
export async function paymentCapabilityIsAdmittedFromDurable(
  repository: Pick<ModuleHealthRepository, "currentIfPresent">,
  tenantId: string,
  capability: PaymentOrchestrationCapability,
  evaluatedAt = new Date(),
): Promise<boolean> {
  const current = await repository.currentIfPresent(
    PAYMENT_ORCHESTRATION_MODULE_ID,
    tenantId,
    capability,
    evaluatedAt,
  );
  if (
    !current
    || current.canonicalModuleId !== PAYMENT_ORCHESTRATION_MODULE_ID
    || current.capabilityId !== capability
    || current.tenantId !== tenantId
    || !current.operationalState
    || typeof current.version !== "number"
  ) return false;

  try {
    const durable = current as DurableModuleHealthSnapshot;
    return paymentCapabilityIsAdmitted({
      tenantId,
      capability,
      manifest: paymentOrchestrationManifest,
      operational: {
        moduleId: PAYMENT_ORCHESTRATION_MODULE_ID,
        tenantId,
        state: durable.operationalState,
        registered: true,
        configured: paymentOrchestrationManifest.configurationRequirements.length === 0,
      },
      health: capabilityHealthFromDurable(durable, evaluatedAt),
      requiredDependenciesHealthy: durable.evidence?.requiredDependenciesHealthy === true,
      authorized: true,
    }, evaluatedAt);
  } catch {
    return false;
  }
}
