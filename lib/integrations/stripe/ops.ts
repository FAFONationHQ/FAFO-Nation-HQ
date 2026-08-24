import { createPlatformEvent, type PlatformEventEnvelope } from "../../foundation/events.ts";
import type { PlatformScope } from "../../foundation/scope.ts";
import { STRIPE_MODULE_ID } from "./module.ts";

export type StripeOperationalCondition =
  | "DECLINE"
  | "TECHNICAL_FAILURE"
  | "UNKNOWN_OUTCOME"
  | "SYSTEMIC_FAILURE";

/** Emits through the shared platform envelope; it does not create a Stripe-only alert path. */
export function createStripeOperationalEvent(input: {
  eventId: string;
  condition: StripeOperationalCondition;
  occurredAt: string;
  scope: PlatformScope;
  attemptId: string;
  correlationId: string;
  failureCode?: string;
}): PlatformEventEnvelope {
  return createPlatformEvent({
    eventId: input.eventId,
    eventType: `commerce.payment.provider_${input.condition.toLowerCase()}`,
    eventVersion: 1,
    occurredAt: input.occurredAt,
    sourceModule: STRIPE_MODULE_ID,
    scope: input.scope,
    resource: { type: "PAYMENT_ATTEMPT", id: input.attemptId },
    correlationId: input.correlationId,
    severity: input.condition === "SYSTEMIC_FAILURE"
      ? "CODE_RED"
      : input.condition === "DECLINE" ? "GENERAL" : "RED_FLAG",
    classification: "OPERATIONAL",
    metadata: { provider: "stripe", condition: input.condition, failureCode: input.failureCode },
    provenance: { kind: "SYSTEM" },
  });
}
