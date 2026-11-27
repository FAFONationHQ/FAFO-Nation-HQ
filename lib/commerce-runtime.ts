import { PrismaCommerceAdapter, type ProviderEventDisposition } from "./commerce-prisma-adapter.ts";
import type { PrismaClient } from "@prisma/client";
import { defineControlPlaneAuthoritySubject } from "./foundation/control-plane-authorization.ts";
import {
  PaymentOrchestrationService,
  PaymentProviderAdmissionError,
  PaymentProviderRegistry,
  type PaymentProviderAdmissionRequest,
} from "./foundation/commerce/payment-runtime.ts";
import { paypalProviderManifest, stripeProviderManifest } from "./foundation/fafo-composition.ts";
import { tenantScope } from "./foundation/scope.ts";
import {
  createStripeOperationalEvent,
  loadStripeTestConfiguration,
  normalizeStripeWebhook,
  stripeCanonicalEvent,
  stripeModuleManifest,
  StripePaymentAdapter,
  StripeSdkGateway,
  stripeCapabilityIsAdmittedFromDurable,
  verifyStripeWebhook,
} from "./integrations/stripe/index.ts";
import {
  createPayPalOperationalEvent,
  loadOptionalPayPalCredentials,
  loadPayPalConfiguration,
  normalizePayPalWebhook,
  paypalCapabilityIsAdmittedFromDurable,
  paypalEconomicCapabilityIsAdmittedFromDurable,
  paypalCanonicalEvent,
  paypalModuleManifest,
  PayPalConfigurationError,
  PayPalPaymentAdapter,
  PayPalSdkGateway,
  type PayPalApplicationGateway,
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
  const paypalCredentials = loadOptionalPayPalCredentials(environment);
  const paypalGateway = options.paypalGateway ?? (paypalCredentials
    ? new PayPalSdkGateway(paypalCredentials)
    : undefined);
  const commerce = new PrismaCommerceAdapter(client);
  const health = new PrismaModuleHealthRepository(client);
  const ops = new PrismaOpsEventIngestion(client);
  const stripeAdmission = (
    tenantId: string,
    capability: "commerce.payment-authorization" | "commerce.payment-capture" | "commerce.payment-reconciliation" | "provider-event-ingestion",
  ) => stripeCapabilityIsAdmittedFromDurable(
    health,
    tenantId,
    capability,
    { registered: true, configured: true },
  );
  const paypalAdmission = (
    tenantId: string,
    capability: "commerce.payment-authorization" | "commerce.payment-capture" | "commerce.payment-reconciliation",
  ) => paypalEconomicCapabilityIsAdmittedFromDurable(
    health,
    tenantId,
    capability,
    { registered: Boolean(paypalGateway), configured: Boolean(paypalGateway) },
  );
  const providers = new PaymentProviderRegistry([
    {
      manifest: stripeModuleManifest,
      adapter: new StripePaymentAdapter(gateway),
      admission: ({ tenantId, capability }) => stripeAdmission(tenantId, capability),
    },
    ...(paypalGateway ? [{
      manifest: paypalModuleManifest,
      adapter: new PayPalPaymentAdapter(paypalGateway),
      admission: ({ tenantId, capability }: PaymentProviderAdmissionRequest) => paypalAdmission(tenantId, capability),
    }] : []),
  ]);
  const payments = new PaymentOrchestrationService(
    providers,
    commerce,
    health,
    ops,
    (target) => defineControlPlaneAuthoritySubject({
      subjectId: "service:commerce-payment-orchestration-containment",
      actorKind: "SERVICE",
      grants: [{
        action: "quarantine",
        actorKind: "SERVICE",
        scope: "TENANT",
        tenantId: target.tenantId,
        canonicalModuleId: target.canonicalModuleId,
        capabilityId: target.capabilityId,
      }],
    }),
  );

  const ingestStripeWebhook = async (
    rawBody: string,
    signature: string | null,
  ): Promise<ProviderEventDisposition> => {
    const verified = verifyStripeWebhook(gateway, rawBody, signature, configuration.webhookSecret);
    const normalized = normalizeStripeWebhook(verified);
    if (!await stripeAdmission(normalized.tenantId, "provider-event-ingestion")) {
      throw new PaymentProviderAdmissionError(
        "stripe",
        normalized.tenantId,
        "provider-event-ingestion",
      );
    }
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
      const current = await health.currentIfPresent(
        stripeProviderManifest.id,
        normalized.tenantId,
        "provider-event-ingestion",
      );
      if (current && !["CONTAINED", "QUARANTINED", "DISABLED"].includes(current.state)) {
        await health.transition({
          ...current,
          moduleId: stripeProviderManifest.id,
          canonicalModuleId: stripeProviderManifest.id,
          capabilityId: "provider-event-ingestion",
          state: "QUARANTINED",
          reasonCode: "IMPOSSIBLE_PROVIDER_TRANSITION",
          initiatedBy: "SYSTEM",
          changedAt: occurredAt,
        }, {
          authority: defineControlPlaneAuthoritySubject({
            subjectId: "service:stripe-provider-event-containment",
            actorKind: "SERVICE",
            grants: [{
              action: "quarantine",
              actorKind: "SERVICE",
              scope: "TENANT",
              tenantId: normalized.tenantId,
              canonicalModuleId: stripeProviderManifest.id,
              capabilityId: "provider-event-ingestion",
            }],
          }),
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

  const ingestPayPalWebhook = async (
    rawBody: string,
    headers: PayPalWebhookHeaders,
  ): Promise<ProviderEventDisposition> => {
    const paypalConfiguration = loadPayPalConfiguration(environment);
    const verified = await verifyPayPalWebhook(
      requirePayPalGateway(),
      rawBody,
      headers,
      paypalConfiguration,
    );
    const normalized = normalizePayPalWebhook(verified);
    if (!await paypalCapabilityIsAdmittedFromDurable(
      health,
      normalized.tenantId,
      "provider-event-ingestion",
      { registered: Boolean(paypalGateway), configured: Boolean(paypalGateway) },
    )) {
      throw new PaymentProviderAdmissionError(
        "paypal",
        normalized.tenantId,
        "provider-event-ingestion",
      );
    }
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
      const current = await health.currentIfPresent(
        paypalProviderManifest.id,
        normalized.tenantId,
        "provider-event-ingestion",
      );
      if (current && !["CONTAINED", "QUARANTINED", "DISABLED"].includes(current.state)) {
        await health.transition({
          ...current,
          moduleId: paypalProviderManifest.id,
          canonicalModuleId: paypalProviderManifest.id,
          capabilityId: "provider-event-ingestion",
          state: "QUARANTINED",
          reasonCode: "IMPOSSIBLE_PROVIDER_TRANSITION",
          initiatedBy: "SYSTEM",
          changedAt: occurredAt,
        }, {
          authority: defineControlPlaneAuthoritySubject({
            subjectId: "service:paypal-provider-event-containment",
            actorKind: "SERVICE",
            grants: [{
              action: "quarantine",
              actorKind: "SERVICE",
              scope: "TENANT",
              tenantId: normalized.tenantId,
              canonicalModuleId: paypalProviderManifest.id,
              capabilityId: "provider-event-ingestion",
            }],
          }),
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
    ingestStripeWebhook,
    ingestPayPalWebhook,
  });
}

let runtimeSingleton: CommerceRuntime | undefined;

export function getCommerceRuntime(): CommerceRuntime {
  runtimeSingleton ??= createCommerceRuntime();
  return runtimeSingleton;
}
