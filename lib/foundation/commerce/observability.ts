import { createPlatformEvent, type PlatformEventEnvelope } from "../events.ts";
import type { PlatformScope } from "../scope.ts";

export const CHECKOUT_FUNNEL_OUTCOMES = [
  "ABANDONED",
  "SWITCHED",
  "DECLINED",
  "TECHNICAL_FAILURE",
  "EXPIRED",
  "COMPLETED",
] as const;
export type CheckoutFunnelOutcome = (typeof CHECKOUT_FUNNEL_OUTCOMES)[number];

export const CHECKOUT_FUNNEL_ACTIONS = [
  "METHOD_DISPLAYED",
  "METHOD_SELECTED",
  "METHOD_SWITCHED",
  "ATTEMPT_STARTED",
  "AUTHENTICATION_STARTED",
  "AUTHENTICATION_COMPLETED",
  "AUTHENTICATION_INTERRUPTED",
  "ATTEMPT_FAILED",
  "PAYMENT_UNKNOWN",
  "PAYMENT_COMPLETED",
  "CHECKOUT_COMPLETED",
] as const;
export type CheckoutFunnelAction = (typeof CHECKOUT_FUNNEL_ACTIONS)[number];

/** Privacy-safe hook only; payment credentials never enter this contract. */
export function createCheckoutFunnelEvent(input: {
  eventId: string;
  action: CheckoutFunnelAction;
  outcome?: CheckoutFunnelOutcome;
  occurredAt: string;
  scope: PlatformScope;
  checkoutId: string;
  correlationId: string;
  provider?: string;
  method?: string;
  durationMs?: number;
}): PlatformEventEnvelope {
  return createPlatformEvent({
    eventId: input.eventId,
    eventType: `commerce.checkout.${input.action.toLowerCase()}`,
    eventVersion: 1,
    occurredAt: input.occurredAt,
    sourceModule: "commerce-checkout",
    scope: input.scope,
    resource: { type: "CHECKOUT", id: input.checkoutId },
    correlationId: input.correlationId,
    severity: input.outcome === "TECHNICAL_FAILURE" ? "RED_FLAG" : "GENERAL",
    classification: "EXPERIENCE",
    metadata: {
      outcome: input.outcome,
      provider: input.provider,
      method: input.method,
      durationMs: input.durationMs,
    },
    provenance: { kind: "SYSTEM" },
  });
}
