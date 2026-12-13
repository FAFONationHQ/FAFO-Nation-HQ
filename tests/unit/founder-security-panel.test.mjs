import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FounderSecurityPanel } from "../../components/community/FounderSecurityPanel.tsx";

vi.stubGlobal("React", React);

const session = {
  sessionKey: "synthetic-session",
  getToken: async () => null,
};

describe("founder security enrollment visibility", () => {
  it.each([undefined, false])(
    "hides enrollment when not explicitly enabled: %s",
    enrollmentEnabled => {
      const html = renderToStaticMarkup(
        React.createElement(FounderSecurityPanel, {
          session,
          enrollmentEnabled,
        })
      );

      expect(html).not.toContain("Private enrollment code");
      expect(html).not.toContain("Enroll Secure Device");
      expect(html).toContain("Verify Secure Device");
    }
  );

  it("retains authorized enrollment functionality", () => {
    const html = renderToStaticMarkup(
      React.createElement(FounderSecurityPanel, {
        session,
        enrollmentEnabled: true,
      })
    );

    expect(html).toContain("Private enrollment code");
    expect(html).toContain("Enroll Secure Device");
    expect(html).toContain("Verify Secure Device");
  });
});