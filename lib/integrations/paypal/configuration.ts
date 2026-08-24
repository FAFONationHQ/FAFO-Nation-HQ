export class PayPalConfigurationError extends Error {
  constructor(readonly code: "MISSING" | "AMBIGUOUS" | "LIVE_CREDENTIAL") {
    super(code);
    this.name = "PayPalConfigurationError";
  }
}

export type PayPalSandboxConfiguration = Readonly<{
  mode: "SANDBOX";
  clientId: string;
  clientSecret: string;
  webhookId: string;
}>;

/** Fails closed unless every credential belongs to an explicitly sandbox-only runtime. */
export function loadPayPalSandboxConfiguration(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): PayPalSandboxConfiguration {
  const mode = environment.PAYPAL_MODE?.trim().toUpperCase();
  const clientId = environment.PAYPAL_CLIENT_ID?.trim();
  const clientSecret = environment.PAYPAL_CLIENT_SECRET?.trim();
  const webhookId = environment.PAYPAL_WEBHOOK_ID?.trim();
  if (!mode || !clientId || !clientSecret || !webhookId) {
    throw new PayPalConfigurationError("MISSING");
  }
  if (mode !== "SANDBOX") {
    throw new PayPalConfigurationError(mode === "LIVE" ? "LIVE_CREDENTIAL" : "AMBIGUOUS");
  }
  if (
    clientId.length < 8
    || clientSecret.length < 8
    || !/^[A-Za-z0-9_-]+$/.test(webhookId)
  ) {
    throw new PayPalConfigurationError("AMBIGUOUS");
  }
  return Object.freeze({ mode: "SANDBOX", clientId, clientSecret, webhookId });
}
