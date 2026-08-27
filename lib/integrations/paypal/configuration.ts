export class PayPalConfigurationError extends Error {
  constructor(readonly code: "MISSING" | "AMBIGUOUS" | "LIVE_CREDENTIAL") {
    super(code);
    this.name = "PayPalConfigurationError";
  }
}

export type PayPalSandboxCredentials = Readonly<{
  mode: "SANDBOX";
  clientId: string;
  clientSecret: string;
}>;

export type PayPalSandboxConfiguration = PayPalSandboxCredentials & Readonly<{
  webhookId: string;
}>;

/** The provider endpoint is sandbox-only; any explicit non-sandbox mode fails closed. */
export function loadPayPalSandboxCredentials(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): PayPalSandboxCredentials {
  const mode = environment.PAYPAL_MODE?.trim().toUpperCase();
  const clientId = environment.PAYPAL_CLIENT_ID?.trim();
  const clientSecret = environment.PAYPAL_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new PayPalConfigurationError("MISSING");
  }
  if (mode && mode !== "SANDBOX") {
    throw new PayPalConfigurationError(mode === "LIVE" ? "LIVE_CREDENTIAL" : "AMBIGUOUS");
  }
  if (clientId.length < 8 || clientSecret.length < 8) {
    throw new PayPalConfigurationError("AMBIGUOUS");
  }
  return Object.freeze({ mode: "SANDBOX", clientId, clientSecret });
}

/** Webhook verification additionally requires the provider-issued Sandbox webhook identity. */
export function loadPayPalSandboxConfiguration(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): PayPalSandboxConfiguration {
  const credentials = loadPayPalSandboxCredentials(environment);
  const webhookId = environment.PAYPAL_WEBHOOK_ID?.trim();
  if (!webhookId) throw new PayPalConfigurationError("MISSING");
  if (!/^[A-Za-z0-9_-]+$/.test(webhookId)) {
    throw new PayPalConfigurationError("AMBIGUOUS");
  }
  return Object.freeze({ ...credentials, webhookId });
}
