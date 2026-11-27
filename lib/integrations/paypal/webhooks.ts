import { createPlatformEvent } from "../../foundation/events.ts";
import type { PersistedEvent } from "../../foundation/commerce/persistence.ts";
import type { PaymentAttemptState, PaymentState } from "../../foundation/commerce/core.ts";
import type { PayPalConfiguration } from "./configuration.ts";
import { decodePayPalCorrelation, type PayPalGateway } from "./gateway.ts";
import { PAYPAL_CANONICAL_MODULE_ID } from "./module.ts";

type JsonRecord = Record<string, unknown>;

export class PayPalWebhookError extends Error {
  constructor(readonly code:
    | "INVALID_SIGNATURE"
    | "MALFORMED_EVENT"
    | "INVALID_CORRELATION"
    | "PAYLOAD_TOO_LARGE") {
    super(code);
    this.name = "PayPalWebhookError";
  }
}

export type PayPalWebhookHeaders = Readonly<{
  transmissionId: string | null;
  transmissionTime: string | null;
  certUrl: string | null;
  authAlgorithm: string | null;
  transmissionSignature: string | null;
}>;

export type NormalizedPayPalEvent = Readonly<{
  provider: "paypal";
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

const record = (value: unknown): JsonRecord | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : undefined;

const nonEmpty = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

const required = (value: unknown): string => {
  const result = nonEmpty(value);
  if (!result) throw new PayPalWebhookError("MALFORMED_EVENT");
  return result;
};

const requiredHeader = (value: string | null, maximum: number): string => {
  const normalized = value?.trim();
  if (!normalized || normalized.length > maximum) throw new PayPalWebhookError("INVALID_SIGNATURE");
  return normalized;
};

const parseEvent = (payload: string): JsonRecord => {
  if (Buffer.byteLength(payload, "utf8") > 256 * 1024) {
    throw new PayPalWebhookError("PAYLOAD_TOO_LARGE");
  }
  try {
    const event = record(JSON.parse(payload));
    if (!event) throw new Error("event must be an object");
    return event;
  } catch {
    throw new PayPalWebhookError("MALFORMED_EVENT");
  }
};

const PAYPAL_CERTIFICATE_HOSTS = Object.freeze({
  SANDBOX: Object.freeze(["api-m.sandbox.paypal.com", "api.sandbox.paypal.com"]),
  LIVE: Object.freeze(["api-m.paypal.com", "api.paypal.com"]),
} as const);

export async function verifyPayPalWebhook(
  gateway: Pick<PayPalGateway, "verifyWebhookSignature">,
  payload: string,
  headers: PayPalWebhookHeaders,
  configuration: Pick<PayPalConfiguration, "mode" | "webhookId">,
): Promise<JsonRecord> {
  const event = parseEvent(payload);
  const certUrl = requiredHeader(headers.certUrl, 500);
  try {
    const parsed = new URL(certUrl);
    const hostname = parsed.hostname.toLowerCase();
    if (
      parsed.protocol !== "https:"
      || !PAYPAL_CERTIFICATE_HOSTS[configuration.mode].includes(hostname as never)
    ) {
      throw new Error("unexpected certificate host");
    }
  } catch {
    throw new PayPalWebhookError("INVALID_SIGNATURE");
  }
  const verified = await gateway.verifyWebhookSignature({
    transmissionId: requiredHeader(headers.transmissionId, 50),
    transmissionTime: requiredHeader(headers.transmissionTime, 100),
    certUrl,
    authAlgorithm: requiredHeader(headers.authAlgorithm, 100),
    transmissionSignature: requiredHeader(headers.transmissionSignature, 500),
    webhookId: configuration.webhookId,
    event,
  });
  if (!verified) throw new PayPalWebhookError("INVALID_SIGNATURE");
  return event;
}

const EVENT_MAPPING: Readonly<Record<
  string,
  readonly [PaymentAttemptState | undefined, PaymentState | "UNKNOWN" | undefined]
>> = {
  "PAYMENT.AUTHORIZATION.CREATED": ["AUTHORIZED", "AUTHORIZED"],
  "PAYMENT.AUTHORIZATION.VOIDED": ["CANCELLED", "CANCELLED"],
  "PAYMENT.CAPTURE.PENDING": ["CAPTURE_REQUESTED", undefined],
  "PAYMENT.CAPTURE.COMPLETED": ["CAPTURED", "CAPTURED"],
  "PAYMENT.CAPTURE.DECLINED": ["DECLINED", "FAILED"],
};

export function normalizePayPalWebhook(event: JsonRecord): NormalizedPayPalEvent {
  try {
    const providerEventId = required(event.id);
    const eventType = required(event.event_type).toUpperCase();
    const resource = record(event.resource);
    if (!resource) throw new PayPalWebhookError("MALFORMED_EVENT");
    const customId = required(resource.custom_id);
    const correlation = decodePayPalCorrelation(customId);
    const relatedIds = record(record(resource.supplementary_data)?.related_ids);
    const providerObjectId = eventType.startsWith("PAYMENT.AUTHORIZATION.")
      ? required(resource.id)
      : required(relatedIds?.authorization_id);
    const occurredAt = required(event.create_time);
    const occurredAtMs = Date.parse(occurredAt);
    if (!Number.isFinite(occurredAtMs)) throw new PayPalWebhookError("MALFORMED_EVENT");
    const target = EVENT_MAPPING[eventType];
    const statusDetails = record(resource.status_details);
    const reason = nonEmpty(statusDetails?.reason);
    return Object.freeze({
      provider: "paypal",
      providerEventId,
      providerObjectId,
      eventType,
      tenantId: correlation.tenantId,
      paymentId: correlation.paymentId,
      attemptId: correlation.paymentAttemptId,
      checkoutId: correlation.checkoutId,
      orderId: correlation.orderId,
      targetAttemptState: target?.[0],
      targetPaymentState: target?.[1],
      providerOccurredAt: new Date(occurredAtMs).toISOString(),
      sequence: Math.floor(occurredAtMs / 1000),
      diagnostic: reason ? Object.freeze({ failureCode: reason.slice(0, 80) }) : undefined,
    });
  } catch (error) {
    if (error instanceof PayPalWebhookError) throw error;
    throw new PayPalWebhookError("INVALID_CORRELATION");
  }
}

export function paypalCanonicalEvent(input: NormalizedPayPalEvent): PersistedEvent {
  const transactionId = input.orderId ?? input.paymentId;
  const envelope = createPlatformEvent({
    eventId: `paypal:${input.providerEventId}`,
    eventType: "commerce.payment.provider_evidence",
    eventVersion: 1,
    occurredAt: input.providerOccurredAt,
    sourceModule: PAYPAL_CANONICAL_MODULE_ID,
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
