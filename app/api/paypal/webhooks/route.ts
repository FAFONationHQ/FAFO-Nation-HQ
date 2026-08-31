import { getCommerceRuntime } from "../../../../lib/commerce-runtime.ts";
import { PersistenceConflictError } from "../../../../lib/foundation/commerce/persistence.ts";
import {
  PayPalConfigurationError,
  PayPalGatewayError,
  PayPalWebhookError,
} from "../../../../lib/integrations/paypal/index.ts";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    const commerce = getCommerceRuntime();
    const rawBody = await request.text();
    const disposition = await commerce.ingestPayPalWebhook(
      rawBody,
      {
        transmissionId: request.headers.get("paypal-transmission-id"),
        transmissionTime: request.headers.get("paypal-transmission-time"),
        certUrl: request.headers.get("paypal-cert-url"),
        authAlgorithm: request.headers.get("paypal-auth-algo"),
        transmissionSignature: request.headers.get("paypal-transmission-sig"),
      },
    );
    return Response.json({ received: true, disposition });
  } catch (error) {
    if (error instanceof PersistenceConflictError && error.code === "TENANT_SCOPE_MISMATCH") {
      return Response.json({ received: false, error: "UNRESOLVABLE_CORRELATION" });
    }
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
