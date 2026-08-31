import { PrismaCommerceAdapter, type ProviderEventDisposition } from "./commerce-prisma-adapter.ts";
import type { PrismaClient } from "@prisma/client";
import {
  PaymentOrchestrationService,
  PaymentProviderRegistry,
} from "./foundation/commerce/payment-runtime.ts";
import { tenantScope } from "./foundation/scope.ts";
import {
  createStripeOperationalEvent,
  loadStripeTestConfiguration,
  normalizeStripeWebhook,
  stripeCanonicalEvent,
  stripeModuleManifest,
  StripePaymentAdapter,
  StripeSdkGateway,
  verifyStripeWebhook,
} from "./integrations/stripe/index.ts";
import {
  createPayPalOperationalEvent,
  loadPayPalSandboxConfiguration,
  loadPayPalSandboxCredentials,
  normalizePayPalWebhook,
  paypalCanonicalEvent,
  paypalModuleManifest,
  PayPalConfigurationError,
  PayPalPaymentAdapter,
  PayPalSdkGateway,
  type PayPalApplicationGateway,
  type PayPalOrderCreationCommand,
  type PayPalOrderPreparation,
  type PayPalWebhookHeaders,
  verifyPayPalWebhook,
} from "./integrations/paypal/index.ts";
import { PrismaModuleHealthRepository, PrismaOpsEventIngestion } from "./platform-prisma-runtime.ts";
import { prisma } from "./prisma.ts";

export type CommerceRuntime = Readonly<{
  commerce: PrismaCommerceAdapter;
  health: PrismaModuleHealthRepository;
  ops: PrismaOpsEventIngestion;
  providers: PaymentProviderRegistry;
  payments: PaymentOrchestrationService;
  stripe: Readonly<{
    gateway: StripeSdkGateway;
  }>;
  paypal?: Readonly<{
    gateway: PayPalApplicationGateway;
  }>;
  preparePayPalOrder(input: PayPalOrderCreationCommand): Promise<PayPalOrderPreparation>;
  ingestStripeWebhook(rawBody: string, signature: string | null): Promise<ProviderEventDisposition>;
  ingestPayPalWebhook(rawBody: string, headers: PayPalWebhookHeaders): Promise<ProviderEventDisposition>;
}>;

export type CommerceRuntimeOptions = Readonly<{
  paypalGateway?: PayPalApplicationGateway;
}>;

/**
 * The single server-only Commerce composition root. It is intentionally lazy so
 * unrelated routes and builds do not claim that provider credentials are usable.
 */
export function createCommerceRuntime(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  client: PrismaClient = prisma,
  options: CommerceRuntimeOptions = {},
): CommerceRuntime {
  const configuration = loadStripeTestConfiguration(environment);
  const gateway = new StripeSdkGateway(configuration.secretKey);
  const paypalCredentials = environment.PAYPAL_CLIENT_ID?.trim()
    && environment.PAYPAL_CLIENT_SECRET?.trim()
    ? loadPayPalSandboxCredentials(environment)
    : undefined;
  const paypalGateway = options.paypalGateway ?? (paypalCredentials
    ? new PayPalSdkGateway(paypalCredentials.clientId, paypalCredentials.clientSecret)
    : undefined);
  const commerce = new PrismaCommerceAdapter(client);
  const health = new PrismaModuleHealthRepository(client);
  const ops = new PrismaOpsEventIngestion(client);
  const providers = new PaymentProviderRegistry([
    {
      manifest: stripeModuleManifest,
      adapter: new StripePaymentAdapter(gateway),
    },
    ...(paypalGateway ? [{
      manifest: paypalModuleManifest,
      adapter: new PayPalPaymentAdapter(paypalGateway),
    }] : []),
  ]);
  const payments = new PaymentOrchestrationService(providers, commerce, health, ops);

  const ingestStripeWebhook = async (
    rawBody: string,
    signature: string | null,
  ): Promise<ProviderEventDisposition> => {
    const verified = verifyStripeWebhook(gateway, rawBody, signature, configuration.webhookSecret);
    const normalized = normalizeStripeWebhook(verified);
    const disposition = await commerce.applyProviderPaymentEvent({
      ...normalized,
      providerOccurredAt: new Date(normalized.providerOccurredAt),
      canonicalEvent: stripeCanonicalEvent(normalized),
    });
    const requiresContainment = disposition === "FLAGGED_IMPOSSIBLE"
      || disposition === "DUPLICATE" && (await commerce.providerEvents(
        normalized.tenantId,
        normalized.attemptId,
      )).some((event) => event.providerEventId === normalized.providerEventId
        && event.disposition === "FLAGGED_IMPOSSIBLE");
    if (requiresContainment) {
      const occurredAt = new Date().toISOString();
      const current = await health.current(stripeModuleManifest.id, normalized.tenantId);
      if (!["CONTAINED", "QUARANTINED", "DISABLED"].includes(current.state)) {
        await health.transition({
          moduleId: stripeModuleManifest.id,
          tenantId: normalized.tenantId,
          state: "CONTAINED",
          reasonCode: "IMPOSSIBLE_PROVIDER_TRANSITION",
          initiatedBy: "SYSTEM",
          changedAt: occurredAt,
        });
      }
      await ops.ingest(createStripeOperationalEvent({
        eventId: `stripe:${normalized.providerEventId}:impossible-transition`,
        condition: "SYSTEMIC_FAILURE",
        occurredAt,
        scope: tenantScope(normalized.tenantId),
        attemptId: normalized.attemptId,
        correlationId: normalized.paymentId,
        failureCode: "IMPOSSIBLE_PROVIDER_TRANSITION",
      }));
    }
    return disposition;
  };

  const requirePayPalGateway = (): PayPalApplicationGateway => {
    if (!paypalGateway) throw new PayPalConfigurationError("MISSING");
    return paypalGateway;
  };

  const preparePayPalOrder = (input: PayPalOrderCreationCommand): Promise<PayPalOrderPreparation> =>
    requirePayPalGateway().createOrder(input);

  const ingestPayPalWebhook = async (
    rawBody: string,
    headers: PayPalWebhookHeaders,
  ): Promise<ProviderEventDisposition> => {
    const paypalConfiguration = loadPayPalSandboxConfiguration(environment);
    const verified = await verifyPayPalWebhook(
      requirePayPalGateway(),
      rawBody,
      headers,
      paypalConfiguration.webhookId,
    );
    const normalized = normalizePayPalWebhook(verified);
    const disposition = await commerce.applyProviderPaymentEvent({
      ...normalized,
      providerOccurredAt: new Date(normalized.providerOccurredAt),
      canonicalEvent: paypalCanonicalEvent(normalized),
    });
    const duplicateImpossible = disposition === "DUPLICATE" && (await commerce.providerEvents(
      normalized.tenantId,
      normalized.attemptId,
    )).some((event) => event.providerEventId === normalized.providerEventId
      && event.disposition === "FLAGGED_IMPOSSIBLE");
    const recoveredIncident = duplicateImpossible
      ? await ops.currentCase({
          sourceEventId: `paypal:${normalized.providerEventId}:impossible-transition`,
          sourceModule: paypalModuleManifest.id,
          scope: tenantScope(normalized.tenantId),
        })
      : null;
    const requiresContainment = disposition === "FLAGGED_IMPOSSIBLE"
      || duplicateImpossible && recoveredIncident?.state !== "RESTORED";
    if (requiresContainment) {
      const occurredAt = new Date().toISOString();
      const current = await health.current(paypalModuleManifest.id, normalized.tenantId);
      if (!["CONTAINED", "QUARANTINED", "DISABLED"].includes(current.state)) {
        await health.transition({
          moduleId: paypalModuleManifest.id,
          tenantId: normalized.tenantId,
          state: "CONTAINED",
          reasonCode: "IMPOSSIBLE_PROVIDER_TRANSITION",
          initiatedBy: "SYSTEM",
          changedAt: occurredAt,
        });
      }
      await ops.ingest(createPayPalOperationalEvent({
        eventId: `paypal:${normalized.providerEventId}:impossible-transition`,
        condition: "SYSTEMIC_FAILURE",
        occurredAt,
        scope: tenantScope(normalized.tenantId),
        attemptId: normalized.attemptId,
        correlationId: normalized.paymentId,
        failureCode: "IMPOSSIBLE_PROVIDER_TRANSITION",
      }));
    }
    return disposition;
  };

  return Object.freeze({
    commerce,
    health,
    ops,
    providers,
    payments,
    stripe: Object.freeze({ gateway }),
    ...(paypalGateway ? { paypal: Object.freeze({ gateway: paypalGateway }) } : {}),
    preparePayPalOrder,
    ingestStripeWebhook,
    ingestPayPalWebhook,
  });
}

let runtimeSingleton: CommerceRuntime | undefined;

export function getCommerceRuntime(): CommerceRuntime {
  runtimeSingleton ??= createCommerceRuntime();
  return runtimeSingleton;
}
