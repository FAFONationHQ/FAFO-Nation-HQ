import type Stripe from "stripe";

import { createPlatformEvent } from "../../foundation/events.ts";
import type { PersistedEvent } from "../../foundation/commerce/persistence.ts";
import type { PaymentAttemptState, PaymentState } from "../../foundation/commerce/core.ts";
import type { StripeSdkGateway } from "./gateway.ts";
import { STRIPE_MODULE_ID } from "./module.ts";

export class StripeWebhookError extends Error {
  constructor(readonly code: "INVALID_SIGNATURE" | "MALFORMED_EVENT" | "INVALID_CORRELATION") {
    super(code);
    this.name = "StripeWebhookError";
  }
}

export type NormalizedStripeEvent = Readonly<{
  provider: "stripe";
  providerEventId: string;
  providerObjectId: string;
  eventType: string;
  tenantId: string;
  paymentId: string;
  attemptId: string;
  checkoutId: string;
  orderId?: string;
  targetAttemptState?: PaymentAttemptState;
  targetPaymentState?: PaymentState | "UNKNOWN";
  providerOccurredAt: string;
  sequence: number;
  diagnostic?: Readonly<Record<string, unknown>>;
}>;

export function verifyStripeWebhook(
  gateway: Pick<StripeSdkGateway, "client">,
  payload: string | Buffer,
  signature: string | null,
  webhookSecret: string,
): Stripe.Event {
  if (!signature) throw new StripeWebhookError("INVALID_SIGNATURE");
  try {
    return gateway.client.webhooks.constructEvent(payload, signature, webhookSecret);
  } catch (error) {
    throw new StripeWebhookError(error instanceof SyntaxError ? "MALFORMED_EVENT" : "INVALID_SIGNATURE");
  }
}

const requiredMetadata = (metadata: Stripe.Metadata, key: string): string => {
  const value = metadata[key]?.trim();
  if (!value) throw new StripeWebhookError("INVALID_CORRELATION");
  return value;
};

export function normalizeStripeWebhook(event: Stripe.Event): NormalizedStripeEvent {
  const object = event.data.object;
  if (object.object !== "payment_intent") throw new StripeWebhookError("MALFORMED_EVENT");
  const intent = object as Stripe.PaymentIntent;
  const mapping: Readonly<Record<string, readonly [PaymentAttemptState, PaymentState | "UNKNOWN" | undefined]>> = {
    "payment_intent.amount_capturable_updated": ["AUTHORIZED", "AUTHORIZED"],
    "payment_intent.succeeded": ["CAPTURED", "CAPTURED"],
    "payment_intent.payment_failed": ["DECLINED", "FAILED"],
    "payment_intent.canceled": ["CANCELLED", "CANCELLED"],
    "payment_intent.processing": ["CAPTURE_REQUESTED", undefined],
    "payment_intent.requires_action": ["REQUIRES_ACTION", "REQUIRES_ACTION"],
  };
  const target = mapping[event.type];
  return Object.freeze({
    provider: "stripe",
    providerEventId: event.id,
    providerObjectId: intent.id,
    eventType: event.type,
    tenantId: requiredMetadata(intent.metadata, "nrdc_tenant_id"),
    paymentId: requiredMetadata(intent.metadata, "nrdc_payment_id"),
    attemptId: requiredMetadata(intent.metadata, "nrdc_attempt_id"),
    checkoutId: requiredMetadata(intent.metadata, "nrdc_checkout_id"),
    orderId: intent.metadata.nrdc_order_id?.trim() || undefined,
    targetAttemptState: target?.[0],
    targetPaymentState: target?.[1],
    providerOccurredAt: new Date(event.created * 1000).toISOString(),
    sequence: event.created,
    diagnostic: intent.last_payment_error
      ? Object.freeze({
        failureCode: intent.last_payment_error.decline_code
          ?? intent.last_payment_error.code
          ?? "PAYMENT_FAILED",
      })
      : undefined,
  });
}

export function stripeCanonicalEvent(input: NormalizedStripeEvent): PersistedEvent {
  const transactionId = input.orderId ?? input.paymentId;
  const envelope = createPlatformEvent({
    eventId: `stripe:${input.providerEventId}`,
    eventType: "commerce.payment.provider_evidence",
    eventVersion: 1,
    occurredAt: input.providerOccurredAt,
    sourceModule: STRIPE_MODULE_ID,
    scope: { kind: "TENANT" as const, tenantId: input.tenantId },
    resource: { type: "PAYMENT_ATTEMPT", id: input.attemptId },
    correlationId: input.paymentId,
    severity: "GENERAL",
    classification: "DOMAIN",
    metadata: {
      provider: input.provider,
      providerEventType: input.eventType,
      targetState: input.targetAttemptState,
    },
    provenance: { kind: "PROVIDER", reference: input.providerEventId },
  });
  return Object.freeze({
    ...envelope,
    scope: { kind: "TENANT" as const, tenantId: input.tenantId },
    transactionId,
    sequence: input.sequence,
    payload: Object.freeze({
      provider: input.provider,
      providerObjectId: input.providerObjectId,
      targetAttemptState: input.targetAttemptState ?? null,
      targetPaymentState: input.targetPaymentState ?? null,
    }),
  });
}
