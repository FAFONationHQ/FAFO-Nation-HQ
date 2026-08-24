import { getCommerceRuntime } from "../../../../lib/commerce-runtime.ts";
import {
  StripeConfigurationError,
  StripeWebhookError,
} from "../../../../lib/integrations/stripe/index.ts";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    const commerce = getCommerceRuntime();
    const rawBody = await request.text();
    const disposition = await commerce.ingestStripeWebhook(
      rawBody,
      request.headers.get("stripe-signature"),
    );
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
