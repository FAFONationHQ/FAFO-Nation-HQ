import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  FounderAccountPanel,
} from "../../components/community/FounderAccountPanel.tsx";

function render(session) {
  return renderToStaticMarkup(
    React.createElement(FounderAccountPanel, { session }),
  );
}

describe("founder account presentation", () => {
  it("does not expose registration without a session", () => {
    const html = render(null);

    expect(html).toContain("An authenticated session is required.");
    expect(html).not.toContain('name="birthDate"');
    expect(html).not.toContain('name="callsign"');
    expect(html).not.toContain("Open Member Headquarters");
    expect(html).not.toContain("#000001");
  });

  it("rejects a missing session identifier", () => {
    const getToken = vi.fn();

    const html = render({
      sessionKey: " ",
      getToken,
    });

    expect(html).toContain("An authenticated session is required.");
    expect(getToken).not.toHaveBeenCalled();
  });

  it("renders the founder registration interface", () => {
    const html = render({
      sessionKey: "synthetic-session",
      getToken: vi.fn(),
    });

    expect(html).toContain("Founder Registration");
    expect(html).toContain('name="callsign"');
    expect(html).toContain('name="birthDate"');
    expect(html).toContain('type="date"');
    expect(html).toContain("Confirm Founder Registration");
    expect(html).toContain("Open Member Headquarters");
  });

  it("does not request credentials during rendering", () => {
    const getToken = vi.fn();

    const html = render({
      sessionKey: "synthetic-private-session",
      getToken,
    });

    expect(getToken).not.toHaveBeenCalled();
    expect(html).not.toContain("synthetic-private-session");
  });

  it("does not fabricate membership before server confirmation", () => {
    const html = render({
      sessionKey: "synthetic-session",
      getToken: vi.fn(),
    });

    expect(html).not.toContain("#000001");
    expect(html).not.toContain("Membership verified.");
    expect(html).not.toContain("Founder membership confirmed.");
  });

  it("does not expose authority selection controls", () => {
    const html = render({
      sessionKey: "synthetic-session",
      getToken: vi.fn(),
    });

    for (const field of [
      "role",
      "tenantId",
      "memberNumber",
      "providerSubject",
      "email",
      "password",
    ]) {
      expect(html).not.toContain(`name="${field}"`);
    }
  });

  it("includes accessible account status and form controls", () => {
    const html = render({
      sessionKey: "synthetic-session",
      getToken: vi.fn(),
    });

    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Callsign");
    expect(html).toContain("Date of birth");
    expect(html).toContain("required");
  });
});