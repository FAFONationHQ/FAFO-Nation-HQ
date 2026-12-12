import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";

import {
  resolveFounderProductionBinding,
} from "../../lib/foundation/founder-registration-binding.ts";

const issuer = "https://clerk.example.invalid";
const applicationOrigin = "https://example.invalid";

function publishable(domain) {
  return "pk_live_" + Buffer.from(
    domain + "$",
  ).toString("base64");
}

function fixture() {
  return {
    environment: "production",
    registrationPhase: "FOUNDER_ONLY",
    issuer,
    applicationOrigin,
    publishableKey: publishable("clerk.example.invalid"),
    secretKey: "sk_live_SYNTHETIC_TEST_ONLY",
    tenantId: "fafo",
    founderProviderSubject: "user_synthetic_founder",
  };
}

describe("production founder configuration binding", () => {
  it("binds one production issuer and founder subject", () => {
    expect(resolveFounderProductionBinding(fixture()))
      .toEqual({
        status: "BOUND",
        binding: {
          environment: "production",
          issuer,
          applicationOrigin,
          authorizedParties: [applicationOrigin],
          maximumTokenLifetimeSeconds: 120,
          policy: {
            tenantId: "fafo",
            phase: "FOUNDER_ONLY",
            founderProvider: "clerk.issuer.a0732f552722eb101216bf75f1c5d219f012527be419a0b66a19dc1b3d8fd40e",
            founderProviderSubject: "user_synthetic_founder",
          },
        },
      });
  });

  it("does not expose credentials in the result", () => {
    const config = fixture();
    const result = resolveFounderProductionBinding(config);
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain(config.secretKey);
    expect(serialized).not.toContain(config.publishableKey);
    expect(serialized).not.toContain("secretKey");
    expect(serialized).not.toContain("publishableKey");
  });

  it("fails closed without configuration", () => {
    expect(resolveFounderProductionBinding())
      .toEqual({ status: "UNAVAILABLE" });
  });

  it.each([
    ["environment", "development"],
    ["environment", "test"],
    ["registrationPhase", "PUBLIC_OPEN"],
    ["registrationPhase", "CLOSED"],
    ["secretKey", "sk_test_example"],
    ["secretKey", ""],
    ["secretKey", " sk_live_example"],
    ["publishableKey", "pk_test_example"],
    ["publishableKey", "pk_live_invalid"],
    ["publishableKey", "pk_live_"],
    ["founderProviderSubject", ""],
    ["founderProviderSubject", "sess_example"],
    ["founderProviderSubject", "person@example.invalid"],
    ["founderProviderSubject", " user_example"],
    ["founderProviderSubject", "user_"],
    ["issuer", "https://other.example.invalid"],
  ])("rejects invalid configuration field %s", (key, value) => {
    expect(resolveFounderProductionBinding({
      ...fixture(),
      [key]: value,
    })).toEqual({ status: "UNAVAILABLE" });
  });

  it.each([
    "http://example.invalid",
    "http://localhost:4319",
    "https://localhost",
    "https://127.0.0.1",
    "https://[::1]",
    "https://app.local",
    "https://app.internal",
    "https://app.clerk.accounts.dev",
    "https://clerk.accounts.dev",
    "https://example.invalid/",
    "https://example.invalid/path",
    "https://example.invalid:444",
    "https://example.invalid.",
    "https://user@example.invalid",
    "https://example.invalid?query=1",
  ])("rejects non-production application origin %s", value => {
    expect(resolveFounderProductionBinding({
      ...fixture(),
      applicationOrigin: value,
    })).toEqual({ status: "UNAVAILABLE" });
  });

  it.each([
    "test-instance.clerk.accounts.dev",
    "clerk.accounts.dev",
    "localhost",
    "127.0.0.1",
    "app.local",
    "app.internal",
    "clerk.example.invalid.",
  ])("rejects matching but prohibited issuer %s", domain => {
    expect(resolveFounderProductionBinding({
      ...fixture(),
      issuer: "https://" + domain,
      publishableKey: publishable(domain),
    })).toEqual({ status: "UNAVAILABLE" });
  });

  it("rejects publishable key from a different instance", () => {
    expect(resolveFounderProductionBinding({
      ...fixture(),
      publishableKey: publishable("other.example.invalid"),
    })).toEqual({ status: "UNAVAILABLE" });
  });

  it("rejects key without required domain terminator", () => {
    expect(resolveFounderProductionBinding({
      ...fixture(),
      publishableKey: "pk_live_" + Buffer.from(
        "clerk.example.invalid",
      ).toString("base64"),
    })).toEqual({ status: "UNAVAILABLE" });
  });

  it("rejects malformed domain payloads", () => {
    expect(resolveFounderProductionBinding({
      ...fixture(),
      publishableKey: publishable(
        "clerk.example.invalid/path",
      ),
    })).toEqual({ status: "UNAVAILABLE" });
  });

  it("captures immutable founder policy", () => {
    const config = fixture();
    const result = resolveFounderProductionBinding(config);

    config.founderProviderSubject = "user_other";
    config.registrationPhase = "PUBLIC_OPEN";

    expect(result.status).toBe("BOUND");
    expect(result.binding.policy.founderProviderSubject)
      .toBe("user_synthetic_founder");
    expect(result.binding.policy.phase)
      .toBe("FOUNDER_ONLY");

    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.binding)).toBe(true);
    expect(Object.isFrozen(result.binding.policy)).toBe(true);
    expect(Object.isFrozen(
      result.binding.authorizedParties,
    )).toBe(true);
  });

  it("never assigns a member number or administrator role", () => {
    const result = resolveFounderProductionBinding(fixture());
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain("memberNumber");
    expect(serialized).not.toContain("administrator");
    expect(serialized).not.toContain("permissions");
  });
});