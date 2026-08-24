export class StripeConfigurationError extends Error {
  constructor(readonly code: "MISSING" | "AMBIGUOUS" | "LIVE_CREDENTIAL") {
    super(code);
    this.name = "StripeConfigurationError";
  }
}

export type StripeTestConfiguration = Readonly<{
  mode: "TEST";
  secretKey: string;
  webhookSecret: string;
}>;

/** Fails closed unless the runtime explicitly declares test mode and test credentials. */
export function loadStripeTestConfiguration(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): StripeTestConfiguration {
  const mode = environment.STRIPE_MODE?.trim().toUpperCase();
  const secretKey = environment.STRIPE_SECRET_KEY?.trim();
  const webhookSecret = environment.STRIPE_WEBHOOK_SECRET?.trim();
  if (!mode || !secretKey || !webhookSecret) {
    throw new StripeConfigurationError("MISSING");
  }
  if (mode !== "TEST") {
    throw new StripeConfigurationError(mode === "LIVE" ? "LIVE_CREDENTIAL" : "AMBIGUOUS");
  }
  if (/^(?:sk|rk)_live_/i.test(secretKey)) {
    throw new StripeConfigurationError("LIVE_CREDENTIAL");
  }
  if (!/^(?:sk|rk)_test_/i.test(secretKey) || !/^whsec_/i.test(webhookSecret)) {
    throw new StripeConfigurationError("AMBIGUOUS");
  }
  return Object.freeze({ mode: "TEST", secretKey, webhookSecret });
}
