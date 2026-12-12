import { describe, expect, it } from "vitest";
import { readFounderDeployment } from "../../lib/foundation/founder-deployment.ts";

const valid = {
  NODE_ENV: "production",
  VERCEL_ENV: "production",
  NRDC_FOUNDER_COMMISSIONING: "FOUNDER_ONLY",
  NRDC_FOUNDER_DATABASE_URL:
    "postgresql://fafo_founder_runtime:synthetic@ep-snowy-haze-att2xcla.c-9.us-east-1.aws.neon.tech/neondb?schema=public&sslmode=require&sslaccept=strict&channel_binding=require",
  NRDC_FOUNDER_SUBJECT: "user_synthetic_founder",
  NRDC_FOUNDER_CLERK_PUBLIC_KEY:
    "pk_live_" + Buffer.from("clerk.fafonationhq.com$").toString("base64"),
  NRDC_FOUNDER_CLERK_SECRET_KEY: "sk_live_SYNTHETIC_ONLY",
};

describe("founder deployment", () => {
  it("accepts the qualified production configuration", () => {
    expect(readFounderDeployment(valid)?.configuration)
      .toMatchObject({
        registrationPhase: "FOUNDER_ONLY",
        tenantId: "fafo-nation",
      });
  });

  it.each([
    ["NODE_ENV", "development"],
    ["VERCEL_ENV", "preview"],
    ["NRDC_FOUNDER_COMMISSIONING", "CLOSED"],
    ["NRDC_FOUNDER_COMMISSIONING", "PUBLIC_OPEN"],
    ["NRDC_FOUNDER_SUBJECT", ""],
    ["NRDC_FOUNDER_CLERK_PUBLIC_KEY", "pk_test_invalid"],
    ["NRDC_FOUNDER_CLERK_SECRET_KEY", "sk_test_invalid"],
    ["NRDC_FOUNDER_DATABASE_URL", ""],
  ])("rejects invalid %s", (key, value) => {
    expect(readFounderDeployment({
      ...valid, [key]: value,
    })).toBeNull();
  });

  it.each([
    ["fafo_founder_runtime", "neondb_owner"],
    ["ep-snowy-haze-att2xcla", "ep-other-database"],
    ["sslmode=require", "sslmode=disable"],
    ["sslaccept=strict", "sslaccept=accept_invalid_certs"],
    ["channel_binding=require", "channel_binding=disable"],
    ["/neondb?", "/otherdb?"],
  ])("rejects altered database authority: %s", (from, to) => {
    expect(readFounderDeployment({
      ...valid,
      NRDC_FOUNDER_DATABASE_URL:
        valid.NRDC_FOUNDER_DATABASE_URL.replace(from, to),
    })).toBeNull();
  });

  it("never falls back to the general database connection", () => {
    expect(readFounderDeployment({
      ...valid,
      NRDC_FOUNDER_DATABASE_URL: "",
      DATABASE_URL: valid.NRDC_FOUNDER_DATABASE_URL,
    })).toBeNull();
  });
});