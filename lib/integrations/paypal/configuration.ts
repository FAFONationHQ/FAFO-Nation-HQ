export class PayPalConfigurationError extends Error {
  constructor(readonly code: "MISSING" | "AMBIGUOUS" | "LIVE_CREDENTIAL") {
    super(code);
    this.name = "PayPalConfigurationError";
  }
}

export const PAYPAL_API_BASE_URLS = Object.freeze({
  SANDBOX: "https://api-m.sandbox.paypal.com",
  LIVE: "https://api-m.paypal.com",
} as const);

export type PayPalEnvironment = keyof typeof PAYPAL_API_BASE_URLS;

export type PayPalCredentials = Readonly<{
  mode: PayPalEnvironment;
  clientId: string;
  clientSecret: string;
  apiBaseUrl: typeof PAYPAL_API_BASE_URLS[PayPalEnvironment];
}>;

export type PayPalConfiguration = PayPalCredentials & Readonly<{
  webhookId: string;
}>;

export type PayPalSandboxCredentials = PayPalCredentials & Readonly<{ mode: "SANDBOX" }>;
export type PayPalSandboxConfiguration = PayPalConfiguration & Readonly<{ mode: "SANDBOX" }>;

type CredentialIdentity = Readonly<{
  clientId: string | undefined;
  clientSecret: string | undefined;
  configured: boolean;
}>;

const value = (environment: Readonly<Record<string, string | undefined>>, name: string): string | undefined =>
  environment[name]?.trim() || undefined;

export function resolvePayPalEnvironment(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): PayPalEnvironment {
  const mode = value(environment, "PAYPAL_MODE")?.toUpperCase();
  if (!mode) return "SANDBOX";
  if (mode === "SANDBOX" || mode === "LIVE") return mode;
  throw new PayPalConfigurationError("AMBIGUOUS");
}

const sandboxCredentialIdentity = (
  environment: Readonly<Record<string, string | undefined>>,
): CredentialIdentity => {
  const explicitClientId = value(environment, "PAYPAL_SANDBOX_CLIENT_ID");
  const explicitClientSecret = value(environment, "PAYPAL_SANDBOX_CLIENT_SECRET");
  const legacyClientId = value(environment, "PAYPAL_CLIENT_ID");
  const legacyClientSecret = value(environment, "PAYPAL_CLIENT_SECRET");
  const explicit = Boolean(explicitClientId || explicitClientSecret);
  const legacy = Boolean(legacyClientId || legacyClientSecret);
  if (explicit && legacy) throw new PayPalConfigurationError("AMBIGUOUS");
  return Object.freeze({
    clientId: explicit ? explicitClientId : legacyClientId,
    clientSecret: explicit ? explicitClientSecret : legacyClientSecret,
    configured: explicit || legacy,
  });
};

const credentialIdentity = (
  environment: Readonly<Record<string, string | undefined>>,
  mode: PayPalEnvironment,
): CredentialIdentity => mode === "LIVE"
  ? Object.freeze({
      clientId: value(environment, "PAYPAL_LIVE_CLIENT_ID"),
      clientSecret: value(environment, "PAYPAL_LIVE_CLIENT_SECRET"),
      configured: Boolean(
        value(environment, "PAYPAL_LIVE_CLIENT_ID")
        || value(environment, "PAYPAL_LIVE_CLIENT_SECRET"),
      ),
    })
  : sandboxCredentialIdentity(environment);

const requireCredentials = (
  identity: CredentialIdentity,
  mode: PayPalEnvironment,
): PayPalCredentials => {
  if (!identity.clientId || !identity.clientSecret) {
    throw new PayPalConfigurationError("MISSING");
  }
  if (identity.clientId.length < 8 || identity.clientSecret.length < 8) {
    throw new PayPalConfigurationError("AMBIGUOUS");
  }
  return Object.freeze({
    mode,
    clientId: identity.clientId,
    clientSecret: identity.clientSecret,
    apiBaseUrl: PAYPAL_API_BASE_URLS[mode],
  });
}

export function loadPayPalCredentials(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): PayPalCredentials {
  const mode = resolvePayPalEnvironment(environment);
  return requireCredentials(credentialIdentity(environment, mode), mode);
}

export function loadOptionalPayPalCredentials(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): PayPalCredentials | undefined {
  const mode = resolvePayPalEnvironment(environment);
  const identity = credentialIdentity(environment, mode);
  if (!identity.configured) {
    if (mode === "LIVE") throw new PayPalConfigurationError("MISSING");
    return undefined;
  }
  return requireCredentials(identity, mode);
}

const sandboxWebhookId = (
  environment: Readonly<Record<string, string | undefined>>,
): string | undefined => {
  const explicit = value(environment, "PAYPAL_SANDBOX_WEBHOOK_ID");
  const legacy = value(environment, "PAYPAL_WEBHOOK_ID");
  if (explicit && legacy) throw new PayPalConfigurationError("AMBIGUOUS");
  return explicit ?? legacy;
};

export function loadPayPalConfiguration(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): PayPalConfiguration {
  const credentials = loadPayPalCredentials(environment);
  const webhookId = credentials.mode === "LIVE"
    ? value(environment, "PAYPAL_LIVE_WEBHOOK_ID")
    : sandboxWebhookId(environment);
  if (!webhookId) throw new PayPalConfigurationError("MISSING");
  if (!/^[A-Za-z0-9_-]+$/.test(webhookId)) {
    throw new PayPalConfigurationError("AMBIGUOUS");
  }
  return Object.freeze({ ...credentials, webhookId });
}

/** Backward-compatible Sandbox loader; it never accepts LIVE configuration. */
export function loadPayPalSandboxCredentials(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): PayPalSandboxCredentials {
  if (resolvePayPalEnvironment(environment) === "LIVE") {
    throw new PayPalConfigurationError("LIVE_CREDENTIAL");
  }
  return loadPayPalCredentials(environment) as PayPalSandboxCredentials;
}

/** Backward-compatible Sandbox webhook loader; it never accepts LIVE configuration. */
export function loadPayPalSandboxConfiguration(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): PayPalSandboxConfiguration {
  if (resolvePayPalEnvironment(environment) === "LIVE") {
    throw new PayPalConfigurationError("LIVE_CREDENTIAL");
  }
  return loadPayPalConfiguration(environment) as PayPalSandboxConfiguration;
}
