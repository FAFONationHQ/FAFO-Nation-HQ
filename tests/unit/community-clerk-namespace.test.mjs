
import { describe, it, expect } from "vitest";
import { productionClerkProvider } from "../../lib/foundation/community-clerk-namespace.ts";

describe("persistent Clerk issuer namespace", () => {
  it("preserves deterministic issuer scope", () => {
    expect(productionClerkProvider("https://clerk.example.invalid"))
      .toBe("clerk.issuer.a0732f552722eb101216bf75f1c5d219f012527be419a0b66a19dc1b3d8fd40e");
  });

  it("separates distinct issuers and legacy development identities", () => {
    const a = productionClerkProvider("https://clerk.example.invalid");
    const b = productionClerkProvider("https://other.example.invalid");
    expect(a).not.toBe(b);
    expect(a).not.toBe("clerk");
    expect(b).not.toBe("clerk");
  });

  it.each([
    "", "http://clerk.example.invalid",
    "https://clerk.example.invalid/",
    "https://clerk.example.invalid/path",
    "https://user@clerk.example.invalid",
    "https://clerk.example.invalid:444"
  ])("rejects invalid issuer %s", issuer => {
    expect(() => productionClerkProvider(issuer)).toThrow();
  });
});
