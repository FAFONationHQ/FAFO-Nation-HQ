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
  ingestStripeWebhook(rawBody: string, signature: string | null): Promise<ProviderEventDisposition>;
}>;

/**
 * The single server-only Commerce composition root. It is intentionally lazy so
 * unrelated routes and builds do not claim that provider credentials are usable.
 */
export function createCommerceRuntime(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  client: PrismaClient = prisma,
): CommerceRuntime {
  const configuration = loadStripeTestConfiguration(environment);
  const gateway = new StripeSdkGateway(configuration.secretKey);
  const commerce = new PrismaCommerceAdapter(client);
  const health = new PrismaModuleHealthRepository(client);
  const ops = new PrismaOpsEventIngestion(client);
  const providers = new PaymentProviderRegistry([{
    manifest: stripeModuleManifest,
    adapter: new StripePaymentAdapter(gateway),
  }]);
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

  return Object.freeze({
    commerce,
    health,
    ops,
    providers,
    payments,
    stripe: Object.freeze({ gateway }),
    ingestStripeWebhook,
  });
}

let runtimeSingleton: CommerceRuntime | undefined;

export function getCommerceRuntime(): CommerceRuntime {
  runtimeSingleton ??= createCommerceRuntime();
  return runtimeSingleton;
}
