import { PrismaCommerceAdapter } from "../../../../lib/commerce-prisma-adapter.ts";
import { prisma } from "../../../../lib/prisma.ts";
import {
  loadStripeTestConfiguration,
  normalizeStripeWebhook,
  stripeCanonicalEvent,
  StripeConfigurationError,
  StripeSdkGateway,
  StripeWebhookError,
  verifyStripeWebhook,
} from "../../../../lib/integrations/stripe/index.ts";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    const configuration = loadStripeTestConfiguration();
    const gateway = new StripeSdkGateway(configuration.secretKey);
    const rawBody = await request.text();
    const verified = verifyStripeWebhook(
      gateway,
      rawBody,
      request.headers.get("stripe-signature"),
      configuration.webhookSecret,
    );
    const normalized = normalizeStripeWebhook(verified);
    const commerce = new PrismaCommerceAdapter(prisma);
    const disposition = await commerce.applyProviderPaymentEvent({
      ...normalized,
      providerOccurredAt: new Date(normalized.providerOccurredAt),
      canonicalEvent: stripeCanonicalEvent(normalized),
    });
    return Response.json({ received: true, disposition });
  } catch (error) {
    if (error instanceof StripeWebhookError) {
      return Response.json({ received: false, error: error.code }, { status: 400 });
    }
    if (error instanceof StripeConfigurationError) {
      return Response.json({ received: false, error: "STRIPE_UNAVAILABLE" }, { status: 503 });
    }
    return Response.json({ received: false, error: "WEBHOOK_PROCESSING_FAILED" }, { status: 500 });
  }
}
