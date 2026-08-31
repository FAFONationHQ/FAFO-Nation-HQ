import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

import { PAYPAL_API_BASE_URLS, type PayPalCredentials } from "./configuration.ts";

export const PAYPAL_SANDBOX_BASE_URL = PAYPAL_API_BASE_URLS.SANDBOX;
export const PAYPAL_LIVE_BASE_URL = PAYPAL_API_BASE_URLS.LIVE;

type JsonRecord = Record<string, unknown>;
type Fetcher = typeof fetch;

export type PayPalCorrelation = Readonly<{
  tenantId: string;
  paymentId: string;
  paymentAttemptId: string;
  checkoutId: string;
  orderId?: string;
}>;

export type PayPalAuthorizationCommand = Readonly<{
  paypalOrderId: string;
  amountMinor: number;
  currency: string;
  idempotencyKey: string;
  correlation: PayPalCorrelation;
}>;

export type PayPalOrderCreationCommand = Readonly<{
  amountMinor: number;
  currency: string;
  idempotencyKey: string;
  correlation: PayPalCorrelation;
  returnUrl: string;
  cancelUrl: string;
}>;

export type PayPalOrderPreparation = Readonly<{
  orderId: string;
  status: string;
  payerActionUrl?: string;
}>;

export type PayPalPaymentEvidence = Readonly<{
  id: string;
  kind: "ORDER" | "AUTHORIZATION" | "CAPTURE";
  status: string;
  failureCode?: string;
}>;

export type PayPalWebhookVerification = Readonly<{
  transmissionId: string;
  transmissionTime: string;
  certUrl: string;
  authAlgorithm: string;
  transmissionSignature: string;
  webhookId: string;
  event: JsonRecord;
}>;

export class PayPalGatewayError extends Error {
  constructor(
    readonly code: string,
    readonly statusCode: number,
    readonly outcomeUncertain: boolean,
  ) {
    super(code);
    this.name = "PayPalGatewayError";
  }
}

export interface PayPalGateway {
  authorize(command: PayPalAuthorizationCommand): Promise<PayPalPaymentEvidence>;
  capture(authorizationId: string, idempotencyKey: string): Promise<PayPalPaymentEvidence>;
  retrieveAuthorization(authorizationId: string): Promise<PayPalPaymentEvidence>;
  verifyWebhookSignature(input: PayPalWebhookVerification): Promise<boolean>;
}

export interface PayPalApplicationGateway extends PayPalGateway {
  createOrder(command: PayPalOrderCreationCommand): Promise<PayPalOrderPreparation>;
}

const record = (value: unknown): JsonRecord | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : undefined;

const nonEmpty = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

const errorCode = (payload: JsonRecord | undefined): string => {
  const firstDetail = record(array(payload?.details)[0]);
  return nonEmpty(firstDetail?.issue) ?? nonEmpty(payload?.name) ?? "PAYPAL_API_ERROR";
};

const failureCode = (payload: JsonRecord): string | undefined => {
  const details = record(payload.status_details);
  return nonEmpty(details?.reason) ?? nonEmpty(payload.reason);
};

const ZERO_DIGIT_CURRENCIES = new Set(["HUF", "JPY", "TWD"]);

export function paypalAmount(minorUnits: number, currency: string): string {
  if (!Number.isSafeInteger(minorUnits) || minorUnits < 1) {
    throw new PayPalGatewayError("INVALID_AMOUNT", 0, false);
  }
  const normalized = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalized)) {
    throw new PayPalGatewayError("INVALID_CURRENCY", 0, false);
  }
  if (ZERO_DIGIT_CURRENCIES.has(normalized)) return String(minorUnits);
  return `${Math.floor(minorUnits / 100)}.${String(minorUnits % 100).padStart(2, "0")}`;
}

export function encodePayPalCorrelation(input: PayPalCorrelation): string {
  const fields = [input.tenantId, input.paymentId, input.paymentAttemptId, input.checkoutId];
  if (fields.some((value) => !value.trim()) || (input.orderId !== undefined && !input.orderId.trim())) {
    throw new PayPalGatewayError("INVALID_CORRELATION", 0, false);
  }
  const encoded = `nrdc1.${Buffer.from(JSON.stringify({
    t: input.tenantId,
    p: input.paymentId,
    a: input.paymentAttemptId,
    c: input.checkoutId,
    ...(input.orderId ? { o: input.orderId } : {}),
  }), "utf8").toString("base64url")}`;
  if (encoded.length > 255) throw new PayPalGatewayError("CORRELATION_TOO_LARGE", 0, false);
  return encoded;
}

export function decodePayPalCorrelation(value: string): PayPalCorrelation {
  if (!value.startsWith("nrdc1.")) throw new PayPalGatewayError("INVALID_CORRELATION", 0, false);
  try {
    const decoded = record(JSON.parse(Buffer.from(value.slice(6), "base64url").toString("utf8")));
    const tenantId = nonEmpty(decoded?.t);
    const paymentId = nonEmpty(decoded?.p);
    const paymentAttemptId = nonEmpty(decoded?.a);
    const checkoutId = nonEmpty(decoded?.c);
    const orderId = decoded?.o === undefined ? undefined : nonEmpty(decoded.o);
    if (!tenantId || !paymentId || !paymentAttemptId || !checkoutId || (decoded?.o !== undefined && !orderId)) {
      throw new Error("invalid correlation");
    }
    return Object.freeze({
      tenantId,
      paymentId,
      paymentAttemptId,
      checkoutId,
      ...(orderId ? { orderId } : {}),
    });
  } catch (error) {
    if (error instanceof PayPalGatewayError) throw error;
    throw new PayPalGatewayError("INVALID_CORRELATION", 0, false);
  }
}

const stableRequestId = (operation: string, key: string): string =>
  `${operation.slice(0, 4)}-${createHash("sha256").update(`${operation}:${key}`).digest("hex").slice(0, 32)}`;

const evidence = (payload: JsonRecord, kind: PayPalPaymentEvidence["kind"]): PayPalPaymentEvidence => {
  const id = nonEmpty(payload.id);
  const status = nonEmpty(payload.status);
  if (!id || !status) throw new PayPalGatewayError("MALFORMED_RESPONSE", 200, kind !== "ORDER");
  return Object.freeze({ id, kind, status: status.toUpperCase(), failureCode: failureCode(payload) });
};

const paymentFromOrder = (order: JsonRecord): PayPalPaymentEvidence | undefined => {
  const purchaseUnits = array(order.purchase_units);
  if (purchaseUnits.length !== 1) return undefined;
  const payments = record(record(purchaseUnits[0])?.payments);
  const authorization = record(array(payments?.authorizations)[0]);
  if (authorization) return evidence(authorization, "AUTHORIZATION");
  const capture = record(array(payments?.captures)[0]);
  return capture ? evidence(capture, "CAPTURE") : undefined;
};

const assertSafeReturnUrl = (value: string) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new PayPalGatewayError("INVALID_RETURN_URL", 0, false);
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "localhost")) {
    throw new PayPalGatewayError("INVALID_RETURN_URL", 0, false);
  }
};

export class PayPalSdkGateway implements PayPalApplicationGateway {
  private token?: Readonly<{ value: string; expiresAt: number }>;
  private tokenRequest?: Promise<string>;

  constructor(
    private readonly configuration: PayPalCredentials,
    private readonly fetcher: Fetcher = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > this.now() + 30_000) return this.token.value;
    if (this.tokenRequest) return this.tokenRequest;
    this.tokenRequest = (async () => {
      let response: Response;
      try {
        response = await this.fetcher(`${this.configuration.apiBaseUrl}/v1/oauth2/token`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${Buffer.from(
              `${this.configuration.clientId}:${this.configuration.clientSecret}`,
              "utf8",
            ).toString("base64")}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: "grant_type=client_credentials",
          cache: "no-store",
        });
      } catch {
        throw new PayPalGatewayError("OAUTH_UNAVAILABLE", 0, false);
      }
      const payload = await this.parse(response, false);
      if (!response.ok) throw new PayPalGatewayError(errorCode(payload), response.status, false);
      const value = nonEmpty(payload?.access_token);
      const expiresIn = typeof payload?.expires_in === "number" ? payload.expires_in : 0;
      if (!value || expiresIn < 1) throw new PayPalGatewayError("MALFORMED_OAUTH_RESPONSE", response.status, false);
      this.token = Object.freeze({ value, expiresAt: this.now() + expiresIn * 1000 });
      return value;
    })();
    try {
      return await this.tokenRequest;
    } finally {
      this.tokenRequest = undefined;
    }
  }

  private async parse(response: Response, economic: boolean): Promise<JsonRecord | undefined> {
    const body = await response.text();
    if (!body) return undefined;
    try {
      return record(JSON.parse(body));
    } catch {
      throw new PayPalGatewayError("MALFORMED_RESPONSE", response.status, economic);
    }
  }

  private async request(
    path: string,
    input: Readonly<{ method?: "GET" | "POST"; body?: JsonRecord; requestId?: string; economic?: boolean }> = {},
  ): Promise<JsonRecord> {
    const token = await this.accessToken();
    const economic = input.economic ?? false;
    let response: Response;
    try {
      response = await this.fetcher(`${this.configuration.apiBaseUrl}${path}`, {
        method: input.method ?? "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
          ...(input.requestId ? { "PayPal-Request-Id": input.requestId } : {}),
        },
        body: input.body ? JSON.stringify(input.body) : undefined,
        cache: "no-store",
      });
    } catch {
      throw new PayPalGatewayError("NETWORK_ERROR", 0, economic);
    }
    const payload = await this.parse(response, economic);
    if (!response.ok) {
      const code = errorCode(payload);
      const uncertain = economic && (
        response.status === 408
        || response.status === 429
        || response.status >= 500
        || code === "PREVIOUS_REQUEST_IN_PROGRESS"
        || code === "ORDER_ALREADY_AUTHORIZED"
        || code === "ORDER_ALREADY_CAPTURED"
        || code === "AUTHORIZATION_ALREADY_CAPTURED"
        || code === "PREVIOUSLY_CAPTURED"
      );
      throw new PayPalGatewayError(code, response.status, uncertain);
    }
    if (!payload) throw new PayPalGatewayError("MALFORMED_RESPONSE", response.status, economic);
    return payload;
  }

  private assertOrder(command: PayPalAuthorizationCommand, order: JsonRecord): void {
    if (nonEmpty(order.intent)?.toUpperCase() !== "AUTHORIZE") {
      throw new PayPalGatewayError("ORDER_INTENT_MISMATCH", 0, false);
    }
    const purchaseUnits = array(order.purchase_units);
    const purchaseUnit = purchaseUnits.length === 1 ? record(purchaseUnits[0]) : undefined;
    const amount = record(purchaseUnit?.amount);
    if (
      !purchaseUnit
      || nonEmpty(amount?.currency_code)?.toUpperCase() !== command.currency.toUpperCase()
      || nonEmpty(amount?.value) !== paypalAmount(command.amountMinor, command.currency)
    ) {
      throw new PayPalGatewayError("ORDER_AMOUNT_MISMATCH", 0, false);
    }
    const encoded = nonEmpty(purchaseUnit.custom_id);
    if (!encoded || encodePayPalCorrelation(command.correlation) !== encoded) {
      throw new PayPalGatewayError("ORDER_CORRELATION_MISMATCH", 0, false);
    }
  }

  async createOrder(command: PayPalOrderCreationCommand): Promise<PayPalOrderPreparation> {
    assertSafeReturnUrl(command.returnUrl);
    assertSafeReturnUrl(command.cancelUrl);
    const payload = await this.request("/v2/checkout/orders", {
      method: "POST",
      requestId: stableRequestId("create-order", command.idempotencyKey),
      economic: true,
      body: {
        intent: "AUTHORIZE",
        purchase_units: [{
          reference_id: "default",
          invoice_id: command.correlation.paymentId,
          custom_id: encodePayPalCorrelation(command.correlation),
          amount: {
            currency_code: command.currency.toUpperCase(),
            value: paypalAmount(command.amountMinor, command.currency),
          },
        }],
        application_context: { return_url: command.returnUrl, cancel_url: command.cancelUrl },
      },
    });
    const order = evidence(payload, "ORDER");
    const payerAction = array(payload.links)
      .map(record)
      .find((link) => ["payer-action", "approve"].includes(nonEmpty(link?.rel) ?? ""));
    return Object.freeze({
      orderId: order.id,
      status: order.status,
      payerActionUrl: nonEmpty(payerAction?.href),
    });
  }

  async authorize(command: PayPalAuthorizationCommand): Promise<PayPalPaymentEvidence> {
    const order = await this.request(`/v2/checkout/orders/${encodeURIComponent(command.paypalOrderId)}`);
    this.assertOrder(command, order);
    const existing = paymentFromOrder(order);
    if (existing) return existing;
    const status = nonEmpty(order.status)?.toUpperCase();
    if (status === "CREATED" || status === "SAVED" || status === "PAYER_ACTION_REQUIRED") {
      return Object.freeze({ id: command.paypalOrderId, kind: "ORDER", status: "PAYER_ACTION_REQUIRED" });
    }
    if (status === "VOIDED") {
      return Object.freeze({ id: command.paypalOrderId, kind: "ORDER", status });
    }
    if (status !== "APPROVED") throw new PayPalGatewayError("ORDER_NOT_AUTHORIZABLE", 0, false);
    let authorized: JsonRecord;
    try {
      authorized = await this.request(
        `/v2/checkout/orders/${encodeURIComponent(command.paypalOrderId)}/authorize`,
        {
          method: "POST",
          requestId: stableRequestId("authorize", command.idempotencyKey),
          economic: true,
          body: {},
        },
      );
    } catch (error) {
      if (
        error instanceof PayPalGatewayError
        && ["ORDER_ALREADY_AUTHORIZED", "PREVIOUS_REQUEST_IN_PROGRESS"].includes(error.code)
      ) {
        const readback = await this.request(
          `/v2/checkout/orders/${encodeURIComponent(command.paypalOrderId)}`,
        );
        this.assertOrder(command, readback);
        const existingAuthorization = paymentFromOrder(readback);
        if (existingAuthorization) return existingAuthorization;
      }
      throw error;
    }
    const result = paymentFromOrder(authorized);
    if (!result) throw new PayPalGatewayError("MALFORMED_RESPONSE", 200, true);
    return result;
  }

  async capture(authorizationId: string, idempotencyKey: string): Promise<PayPalPaymentEvidence> {
    try {
      const payload = await this.request(
        `/v2/payments/authorizations/${encodeURIComponent(authorizationId)}/capture`,
        {
          method: "POST",
          requestId: stableRequestId("capture", idempotencyKey),
          economic: true,
          body: { final_capture: true },
        },
      );
      return evidence(payload, "CAPTURE");
    } catch (error) {
      if (
        error instanceof PayPalGatewayError
        && [
          "AUTHORIZATION_ALREADY_CAPTURED",
          "ORDER_ALREADY_CAPTURED",
          "PREVIOUSLY_CAPTURED",
          "PREVIOUS_REQUEST_IN_PROGRESS",
        ].includes(error.code)
      ) {
        const existingAuthorization = await this.retrieveAuthorization(authorizationId);
        if (existingAuthorization.status === "CAPTURED") return existingAuthorization;
      }
      throw error;
    }
  }

  async retrieveAuthorization(authorizationId: string): Promise<PayPalPaymentEvidence> {
    return evidence(
      await this.request(`/v2/payments/authorizations/${encodeURIComponent(authorizationId)}`),
      "AUTHORIZATION",
    );
  }

  async verifyWebhookSignature(input: PayPalWebhookVerification): Promise<boolean> {
    const payload = await this.request("/v1/notifications/verify-webhook-signature", {
      method: "POST",
      body: {
        transmission_id: input.transmissionId,
        transmission_time: input.transmissionTime,
        cert_url: input.certUrl,
        auth_algo: input.authAlgorithm,
        transmission_sig: input.transmissionSignature,
        webhook_id: input.webhookId,
        webhook_event: input.event,
      },
    });
    return nonEmpty(payload.verification_status)?.toUpperCase() === "SUCCESS";
  }
}
