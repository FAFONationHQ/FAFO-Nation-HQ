import { createPlatformEvent, type PlatformEventEnvelope } from "../../foundation/events.ts";
import type { PlatformScope } from "../../foundation/scope.ts";
import { PAYPAL_MODULE_ID } from "./module.ts";

export type PayPalOperationalCondition =
  | "DECLINE"
  | "TECHNICAL_FAILURE"
  | "UNKNOWN_OUTCOME"
  | "SYSTEMIC_FAILURE";

/** Emits through the shared platform envelope; PayPal does not receive a private alert path. */
export function createPayPalOperationalEvent(input: {
  eventId: string;
  condition: PayPalOperationalCondition;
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
    sourceModule: PAYPAL_MODULE_ID,
    scope: input.scope,
    resource: { type: "PAYMENT_ATTEMPT", id: input.attemptId },
    correlationId: input.correlationId,
    severity: input.condition === "SYSTEMIC_FAILURE"
      ? "CODE_RED"
      : input.condition === "DECLINE" ? "GENERAL" : "RED_FLAG",
    classification: "OPERATIONAL",
    metadata: { provider: "paypal", condition: input.condition, failureCode: input.failureCode },
    provenance: { kind: "SYSTEM" },
  });
}
