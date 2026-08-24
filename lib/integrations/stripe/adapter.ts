import type {
  PaymentProviderAdapter,
  ProviderAuthorizationRequest,
  ProviderCaptureRequest,
  ProviderPaymentEvidence,
} from "../../foundation/commerce/core.ts";
import type { ModuleHealthSnapshot } from "../../foundation/modules.ts";
import type {
  StripeAuthorizationCommand,
  StripeGateway,
  StripeIntentEvidence,
} from "./gateway.ts";
import { STRIPE_MODULE_ID, stripeModuleAcceptsEconomicWork } from "./module.ts";

const normalized = (
  intent: StripeIntentEvidence,
  phase: "AUTHORIZE" | "CAPTURE",
): ProviderPaymentEvidence => {
  const base = { providerReference: intent.id, failureCode: intent.failureCode };
  switch (intent.status) {
    case "requires_capture": return Object.freeze({ ...base, state: "AUTHORIZED", reconciliation: "FINAL" });
    case "succeeded": return Object.freeze({ ...base, state: "CAPTURED", reconciliation: "FINAL" });
    case "requires_action": return Object.freeze({ ...base, state: "REQUIRES_ACTION", reconciliation: "FINAL" });
    case "requires_payment_method": return Object.freeze({ ...base, state: "DECLINED", reconciliation: "FINAL" });
    case "canceled": return Object.freeze({ ...base, state: "CANCELLED", reconciliation: "FINAL" });
    case "processing": return Object.freeze({
      ...base,
      state: phase === "CAPTURE" ? "CAPTURE_REQUESTED" : "ATTEMPTED",
      reconciliation: "REQUIRED",
    });
    default: return Object.freeze({ ...base, state: "ATTEMPTED", reconciliation: "REQUIRED" });
  }
};

const safeFailureCode = (error: unknown): string => {
  const candidate = error as { code?: unknown; type?: unknown };
  if (typeof candidate.code === "string") return candidate.code.slice(0, 80);
  if (typeof candidate.type === "string") return candidate.type.slice(0, 80);
  return "PROVIDER_ERROR";
};

const uncertain = (error: unknown): boolean => {
  const candidate = error as { type?: unknown; statusCode?: unknown };
  return candidate.type === "StripeConnectionError"
    || candidate.type === "StripeAPIError"
    || (typeof candidate.statusCode === "number" && candidate.statusCode >= 500);
};

const failureEvidence = (error: unknown): ProviderPaymentEvidence => Object.freeze({
  state: uncertain(error) ? "UNKNOWN" : "TECHNICAL_FAILURE",
  reconciliation: uncertain(error) ? "REQUIRED" : "FINAL",
  failureCode: safeFailureCode(error),
});

export class StripePaymentAdapter implements PaymentProviderAdapter {
  readonly provider = "stripe";

  constructor(
    private readonly gateway: StripeGateway,
    private readonly health: () => ModuleHealthSnapshot = () => ({
      moduleId: STRIPE_MODULE_ID,
      state: "ACTIVE",
      initiatedBy: "SYSTEM",
      changedAt: new Date(0).toISOString(),
    }),
  ) {}

  private command(input: ProviderAuthorizationRequest): StripeAuthorizationCommand {
    return Object.freeze({
      amountMinor: input.amount.minorUnits,
      currency: input.amount.currency,
      paymentMethodReference: input.paymentMethodReference,
      idempotencyKey: input.idempotencyKey,
      metadata: Object.freeze({
        tenantId: input.tenantId,
        paymentId: input.paymentId,
        paymentAttemptId: input.paymentAttemptId,
        checkoutId: input.checkoutId,
        orderId: input.orderId,
      }),
    });
  }

  private available(): ProviderPaymentEvidence | null {
    return stripeModuleAcceptsEconomicWork(this.health()) ? null : Object.freeze({
      state: "TECHNICAL_FAILURE",
      reconciliation: "FINAL",
      failureCode: "MODULE_UNAVAILABLE",
    });
  }

  async authorize(input: ProviderAuthorizationRequest): Promise<ProviderPaymentEvidence> {
    const unavailable = this.available();
    if (unavailable) return unavailable;
    try {
      return normalized(await this.gateway.createAndConfirm(this.command(input)), "AUTHORIZE");
    } catch (error) {
      return failureEvidence(error);
    }
  }

  async capture(input: ProviderCaptureRequest): Promise<ProviderPaymentEvidence> {
    const unavailable = this.available();
    if (unavailable) return unavailable;
    try {
      return normalized(
        await this.gateway.capture(input.providerReference, input.idempotencyKey),
        "CAPTURE",
      );
    } catch (error) {
      return failureEvidence(error);
    }
  }

  async reconcileAuthorization(
    input: ProviderAuthorizationRequest & Readonly<{ providerReference?: string }>,
  ): Promise<ProviderPaymentEvidence> {
    const unavailable = this.available();
    if (unavailable) return unavailable;
    try {
      const intent = input.providerReference
        ? await this.gateway.retrieve(input.providerReference)
        : await this.gateway.createAndConfirm(this.command(input));
      return normalized(intent, "AUTHORIZE");
    } catch (error) {
      return failureEvidence(error);
    }
  }

  async reconcileCapture(input: ProviderCaptureRequest): Promise<ProviderPaymentEvidence> {
    const unavailable = this.available();
    if (unavailable) return unavailable;
    try {
      return normalized(await this.gateway.retrieve(input.providerReference), "CAPTURE");
    } catch (error) {
      return failureEvidence(error);
    }
  }
}
