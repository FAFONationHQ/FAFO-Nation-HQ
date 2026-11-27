import { paypalProviderManifest } from "../../foundation/fafo-composition.ts";
import {
  capabilityHealthFromDurable,
  moduleCapabilityIsAdmitted,
  type DurableModuleHealthSnapshot,
  type ModuleHealthRepository,
} from "../../foundation/modules.ts";
import { PAYPAL_CANONICAL_MODULE_ID } from "./module.ts";

export const PAYPAL_ECONOMIC_CAPABILITIES = [
  "commerce.payment-authorization",
  "commerce.payment-capture",
  "commerce.payment-reconciliation",
] as const;
export type PayPalEconomicCapability = (typeof PAYPAL_ECONOMIC_CAPABILITIES)[number];
export const PAYPAL_PROVIDER_EVENT_CAPABILITY = "provider-event-ingestion" as const;
export type PayPalCapability = PayPalEconomicCapability | typeof PAYPAL_PROVIDER_EVENT_CAPABILITY;

export type PayPalAdmissionRuntimeState = Readonly<{
  registered: boolean;
  configured: boolean;
  authorized?: boolean;
}>;

/** Canonical, non-creating, exact-capability MOD-0032 economic admission. */
export async function paypalCapabilityIsAdmittedFromDurable(
  repository: Pick<ModuleHealthRepository, "currentIfPresent">,
  tenantId: string,
  capability: PayPalCapability,
  runtime: PayPalAdmissionRuntimeState,
  evaluatedAt = new Date(),
): Promise<boolean> {
  const current = await repository.currentIfPresent(
    PAYPAL_CANONICAL_MODULE_ID,
    tenantId,
    capability,
    evaluatedAt,
  );
  if (
    !current
    || current.canonicalModuleId !== PAYPAL_CANONICAL_MODULE_ID
    || current.capabilityId !== capability
    || current.tenantId !== tenantId
    || !current.operationalState
    || typeof current.version !== "number"
  ) return false;

  try {
    const durable = current as DurableModuleHealthSnapshot;
    return moduleCapabilityIsAdmitted({
      manifest: paypalProviderManifest,
      operational: {
        moduleId: PAYPAL_CANONICAL_MODULE_ID,
        tenantId,
        state: durable.operationalState,
        registered: runtime.registered,
        configured: runtime.configured,
      },
      health: capabilityHealthFromDurable(durable, evaluatedAt),
      requiredDependenciesHealthy: durable.evidence?.requiredDependenciesHealthy === true,
      authorized: runtime.authorized ?? true,
    }, evaluatedAt);
  } catch {
    return false;
  }
}

export const paypalEconomicCapabilityIsAdmittedFromDurable = (
  repository: Pick<ModuleHealthRepository, "currentIfPresent">,
  tenantId: string,
  capability: PayPalEconomicCapability,
  runtime: PayPalAdmissionRuntimeState,
  evaluatedAt = new Date(),
): Promise<boolean> => paypalCapabilityIsAdmittedFromDurable(
  repository,
  tenantId,
  capability,
  runtime,
  evaluatedAt,
);
