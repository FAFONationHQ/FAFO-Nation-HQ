import type {
  PaymentProviderAdapter,
  ProviderAuthorizationRequest,
  ProviderCaptureRequest,
  ProviderPaymentEvidence,
} from "../../foundation/commerce/core.ts";
import type { ModuleHealthSnapshot } from "../../foundation/modules.ts";
import {
  PayPalGatewayError,
  type PayPalAuthorizationCommand,
  type PayPalGateway,
  type PayPalPaymentEvidence,
} from "./gateway.ts";
import { PAYPAL_MODULE_ID, paypalModuleAcceptsEconomicWork } from "./module.ts";

const normalized = (
  evidence: PayPalPaymentEvidence,
  phase: "AUTHORIZE" | "CAPTURE",
  stableReference?: string,
): ProviderPaymentEvidence => {
  const providerReference = evidence.kind === "ORDER" ? undefined : stableReference ?? evidence.id;
  const base = { providerReference, failureCode: evidence.failureCode };
  switch (evidence.status) {
    case "CREATED":
      return evidence.kind === "AUTHORIZATION" && phase === "AUTHORIZE"
        ? Object.freeze({ ...base, state: "AUTHORIZED", reconciliation: "FINAL" })
        : Object.freeze({
          ...base,
          state: phase === "CAPTURE" ? "CAPTURE_REQUESTED" : "ATTEMPTED",
          reconciliation: "REQUIRED",
        });
    case "COMPLETED":
    case "CAPTURED":
      return Object.freeze({ ...base, state: "CAPTURED", reconciliation: "FINAL" });
    case "PAYER_ACTION_REQUIRED":
      return Object.freeze({ ...base, state: "REQUIRES_ACTION", reconciliation: "FINAL" });
    case "PENDING":
      return Object.freeze({
        ...base,
        state: phase === "CAPTURE" ? "CAPTURE_REQUESTED" : "ATTEMPTED",
        reconciliation: "REQUIRED",
      });
    case "DECLINED":
    case "DENIED":
      return Object.freeze({ ...base, state: "DECLINED", reconciliation: "FINAL" });
    case "FAILED":
      return Object.freeze({ ...base, state: "TECHNICAL_FAILURE", reconciliation: "FINAL" });
    case "VOIDED":
    case "EXPIRED":
      return Object.freeze({ ...base, state: "CANCELLED", reconciliation: "FINAL" });
    default:
      return Object.freeze({ ...base, state: "UNKNOWN", reconciliation: "REQUIRED" });
  }
};

const DECLINE_CODES = new Set([
  "PAYMENT_DENIED",
  "PAYER_CANNOT_PAY",
  "TRANSACTION_REFUSED",
  "TRANSACTION_LIMIT_EXCEEDED",
  "TRANSACTION_RECEIVING_LIMIT_EXCEEDED",
]);

const safeFailureCode = (error: unknown): string => {
  const candidate = error as { code?: unknown; name?: unknown };
  if (typeof candidate.code === "string") return candidate.code.slice(0, 80);
  if (typeof candidate.name === "string") return candidate.name.slice(0, 80);
  return "PROVIDER_ERROR";
};

const failureEvidence = (error: unknown): ProviderPaymentEvidence => {
  const code = safeFailureCode(error);
  if (error instanceof PayPalGatewayError && error.outcomeUncertain) {
    return Object.freeze({ state: "UNKNOWN", reconciliation: "REQUIRED", failureCode: code });
  }
  if (DECLINE_CODES.has(code)) {
    return Object.freeze({ state: "DECLINED", reconciliation: "FINAL", failureCode: code });
  }
  return Object.freeze({ state: "TECHNICAL_FAILURE", reconciliation: "FINAL", failureCode: code });
};

export class PayPalPaymentAdapter implements PaymentProviderAdapter {
  readonly provider = "paypal";

  constructor(
    private readonly gateway: PayPalGateway,
    private readonly health: () => ModuleHealthSnapshot = () => ({
      moduleId: PAYPAL_MODULE_ID,
      state: "ACTIVE",
      initiatedBy: "SYSTEM",
      changedAt: new Date(0).toISOString(),
    }),
  ) {}

  private command(input: ProviderAuthorizationRequest): PayPalAuthorizationCommand {
    return Object.freeze({
      paypalOrderId: input.paymentMethodReference,
      amountMinor: input.amount.minorUnits,
      currency: input.amount.currency,
      idempotencyKey: input.idempotencyKey,
      correlation: Object.freeze({
        tenantId: input.tenantId,
        paymentId: input.paymentId,
        paymentAttemptId: input.paymentAttemptId,
        checkoutId: input.checkoutId,
        orderId: input.orderId,
      }),
    });
  }

  private available(): ProviderPaymentEvidence | null {
    return paypalModuleAcceptsEconomicWork(this.health()) ? null : Object.freeze({
      state: "TECHNICAL_FAILURE",
      reconciliation: "FINAL",
      failureCode: "MODULE_UNAVAILABLE",
    });
  }

  async authorize(input: ProviderAuthorizationRequest): Promise<ProviderPaymentEvidence> {
    const unavailable = this.available();
    if (unavailable) return unavailable;
    try {
      return normalized(await this.gateway.authorize(this.command(input)), "AUTHORIZE");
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
        input.providerReference,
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
      const providerEvidence = input.providerReference
        ? await this.gateway.retrieveAuthorization(input.providerReference)
        : await this.gateway.authorize(this.command(input));
      return normalized(providerEvidence, "AUTHORIZE", input.providerReference);
    } catch (error) {
      return failureEvidence(error);
    }
  }

  async reconcileCapture(input: ProviderCaptureRequest): Promise<ProviderPaymentEvidence> {
    const unavailable = this.available();
    if (unavailable) return unavailable;
    try {
      return normalized(
        await this.gateway.retrieveAuthorization(input.providerReference),
        "CAPTURE",
        input.providerReference,
      );
    } catch (error) {
      return failureEvidence(error);
    }
  }
}
