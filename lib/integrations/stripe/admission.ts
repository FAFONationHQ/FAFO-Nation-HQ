import { stripeProviderManifest } from "../../foundation/fafo-composition.ts";
import {
  capabilityHealthFromDurable,
  moduleCapabilityIsAdmitted,
  type DurableModuleHealthSnapshot,
  type ModuleHealthRepository,
} from "../../foundation/modules.ts";
import { STRIPE_CANONICAL_MODULE_ID } from "./module.ts";

export const STRIPE_CAPABILITIES = [
  "commerce.payment-authorization",
  "commerce.payment-capture",
  "commerce.payment-reconciliation",
  "provider-event-ingestion",
] as const;
export type StripeCapability = (typeof STRIPE_CAPABILITIES)[number];

export type StripeAdmissionRuntimeState = Readonly<{
  registered: boolean;
  configured: boolean;
  authorized?: boolean;
}>;

/** Canonical, non-creating, exact-capability MOD-0031 admission. */
export async function stripeCapabilityIsAdmittedFromDurable(
  repository: Pick<ModuleHealthRepository, "currentIfPresent">,
  tenantId: string,
  capability: StripeCapability,
  runtime: StripeAdmissionRuntimeState,
  evaluatedAt = new Date(),
): Promise<boolean> {
  const current = await repository.currentIfPresent(
    STRIPE_CANONICAL_MODULE_ID,
    tenantId,
    capability,
    evaluatedAt,
  );
  if (
    !current
    || current.canonicalModuleId !== STRIPE_CANONICAL_MODULE_ID
    || current.capabilityId !== capability
    || current.tenantId !== tenantId
    || !current.operationalState
    || typeof current.version !== "number"
  ) return false;

  try {
    const durable = current as DurableModuleHealthSnapshot;
    return moduleCapabilityIsAdmitted({
      manifest: stripeProviderManifest,
      operational: {
        moduleId: STRIPE_CANONICAL_MODULE_ID,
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
