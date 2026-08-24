import { PrismaCommerceAdapter } from "../../../../lib/commerce-prisma-adapter.ts";
import { prisma } from "../../../../lib/prisma.ts";
import {
  loadPayPalSandboxConfiguration,
  normalizePayPalWebhook,
  paypalCanonicalEvent,
  PayPalConfigurationError,
  PayPalGatewayError,
  PayPalSdkGateway,
  PayPalWebhookError,
  verifyPayPalWebhook,
} from "../../../../lib/integrations/paypal/index.ts";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    const configuration = loadPayPalSandboxConfiguration();
    const gateway = new PayPalSdkGateway(configuration.clientId, configuration.clientSecret);
    const rawBody = await request.text();
    const verified = await verifyPayPalWebhook(
      gateway,
      rawBody,
      {
        transmissionId: request.headers.get("paypal-transmission-id"),
        transmissionTime: request.headers.get("paypal-transmission-time"),
        certUrl: request.headers.get("paypal-cert-url"),
        authAlgorithm: request.headers.get("paypal-auth-algo"),
        transmissionSignature: request.headers.get("paypal-transmission-sig"),
      },
      configuration.webhookId,
    );
    const normalized = normalizePayPalWebhook(verified);
    const commerce = new PrismaCommerceAdapter(prisma);
    const disposition = await commerce.applyProviderPaymentEvent({
      ...normalized,
      providerOccurredAt: new Date(normalized.providerOccurredAt),
      canonicalEvent: paypalCanonicalEvent(normalized),
    });
    return Response.json({ received: true, disposition });
  } catch (error) {
    if (error instanceof PayPalWebhookError) {
      return Response.json({ received: false, error: error.code }, { status: 400 });
    }
    if (error instanceof PayPalConfigurationError) {
      return Response.json({ received: false, error: "PAYPAL_UNAVAILABLE" }, { status: 503 });
    }
    if (error instanceof PayPalGatewayError) {
      return Response.json({ received: false, error: "PAYPAL_VERIFICATION_UNAVAILABLE" }, { status: 503 });
    }
    return Response.json({ received: false, error: "WEBHOOK_PROCESSING_FAILED" }, { status: 500 });
  }
}
