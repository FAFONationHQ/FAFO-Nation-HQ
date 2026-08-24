import Stripe from "stripe";

export type StripeIntentEvidence = Readonly<{
  id: string;
  status: Stripe.PaymentIntent.Status;
  failureCode?: string;
}>;

export type StripeAuthorizationCommand = Readonly<{
  amountMinor: number;
  currency: string;
  paymentMethodReference: string;
  idempotencyKey: string;
  metadata: Readonly<{
    tenantId: string;
    paymentId: string;
    paymentAttemptId: string;
    checkoutId: string;
    orderId?: string;
  }>;
}>;

export interface StripeGateway {
  createAndConfirm(command: StripeAuthorizationCommand): Promise<StripeIntentEvidence>;
  capture(providerReference: string, idempotencyKey: string): Promise<StripeIntentEvidence>;
  retrieve(providerReference: string): Promise<StripeIntentEvidence>;
}

const evidence = (intent: Stripe.PaymentIntent): StripeIntentEvidence => Object.freeze({
  id: intent.id,
  status: intent.status,
  failureCode: intent.last_payment_error?.decline_code
    ?? intent.last_payment_error?.code
    ?? undefined,
});

const paymentIntentFromError = (error: unknown): Stripe.PaymentIntent | undefined => {
  const candidate = error as {
    payment_intent?: unknown;
    raw?: Readonly<{ payment_intent?: unknown }>;
  };
  const value = candidate?.payment_intent ?? candidate?.raw?.payment_intent;
  if (!value || typeof value !== "object") return undefined;
  const intent = value as Partial<Stripe.PaymentIntent>;
  return intent.object === "payment_intent"
    && typeof intent.id === "string"
    && typeof intent.status === "string"
    ? value as Stripe.PaymentIntent
    : undefined;
};

export class StripeSdkGateway implements StripeGateway {
  readonly client: Stripe;

  constructor(secretKey: string) {
    this.client = new Stripe(secretKey, { maxNetworkRetries: 0 });
  }

  async createAndConfirm(command: StripeAuthorizationCommand): Promise<StripeIntentEvidence> {
    try {
      const intent = await this.client.paymentIntents.create({
        amount: command.amountMinor,
        currency: command.currency.toLowerCase(),
        payment_method: command.paymentMethodReference,
        payment_method_types: ["card"],
        capture_method: "manual",
        confirmation_method: "automatic",
        confirm: true,
        metadata: {
          nrdc_tenant_id: command.metadata.tenantId,
          nrdc_payment_id: command.metadata.paymentId,
          nrdc_attempt_id: command.metadata.paymentAttemptId,
          nrdc_checkout_id: command.metadata.checkoutId,
          ...(command.metadata.orderId ? { nrdc_order_id: command.metadata.orderId } : {}),
        },
      }, { idempotencyKey: command.idempotencyKey });
      return evidence(intent);
    } catch (error) {
      const intent = paymentIntentFromError(error);
      if (intent) return evidence(intent);
      throw error;
    }
  }

  async capture(providerReference: string, idempotencyKey: string): Promise<StripeIntentEvidence> {
    return evidence(await this.client.paymentIntents.capture(
      providerReference,
      {},
      { idempotencyKey },
    ));
  }

  async retrieve(providerReference: string): Promise<StripeIntentEvidence> {
    return evidence(await this.client.paymentIntents.retrieve(providerReference));
  }
}
