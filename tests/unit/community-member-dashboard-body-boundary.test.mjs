import { describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import {
  createMemberDashboardRequestHandler,
} from "../../lib/foundation/community-member-dashboard-request.ts";

const require = createRequire(import.meta.url);
const { NextRequestAdapter } = require(
  "next/dist/server/web/spec-extension/adapters/next-request"
);

const origin = "https://www.fafonationhq.com";

function fixture() {
  const admission = { admit: vi.fn(async () => "ALLOW") };
  const reader = {
    read: vi.fn(async () => ({ status: "DENIED" })),
  };

  return {
    admission,
    reader,
    handler: createMemberDashboardRequestHandler(
      reader, admission, origin,
    ),
  };
}

function frameworkRequest(payload, headers = {}, suffix = "") {
  const stream = new ReadableStream({
    start(controller) {
      if (payload.length) {
        controller.enqueue(new TextEncoder().encode(payload));
      }
      controller.close();
    },
  });

  return NextRequestAdapter.fromNodeNextRequest({
    method: "POST",
    url: origin + "/api/community/dashboard" + suffix,
    headers: {
      origin,
      "sec-fetch-site": "same-origin",
      ...headers,
    },
    body: stream,
  }, new AbortController().signal);
}

describe("framework dashboard body boundary", () => {
  it("accepts a framework empty POST up to authentication", async () => {
    const f = fixture();
    const request = frameworkRequest("");

    expect(request.body).not.toBeNull();

    const response = await f.handler(request);

    expect(response.status).toBe(401);
    expect(f.admission.admit).toHaveBeenCalledOnce();
    expect(f.reader.read).not.toHaveBeenCalled();
  });

  it("rejects an actual payload before admission", async () => {
    const f = fixture();
    const response = await f.handler(frameworkRequest("{}"));

    expect(response.status).toBe(400);
    expect(f.admission.admit).not.toHaveBeenCalled();
    expect(f.reader.read).not.toHaveBeenCalled();
  });

  it("rejects foreign origins before admission", async () => {
    const f = fixture();
    const response = await f.handler(
      frameworkRequest("", { origin: "https://invalid.example" }),
    );

    expect(response.status).toBe(403);
    expect(f.admission.admit).not.toHaveBeenCalled();
  });

  it("rejects query parameters before admission", async () => {
    const f = fixture();
    const response = await f.handler(
      frameworkRequest("", {}, "?member=1"),
    );

    expect(response.status).toBe(400);
    expect(f.admission.admit).not.toHaveBeenCalled();
  });

  it("preserves the authentication decision", async () => {
    const f = fixture();
    const response = await f.handler(
      frameworkRequest("", {
        authorization: "Bearer synthetic.test.token",
      }),
    );

    expect(response.status).toBe(403);
    expect(f.reader.read).toHaveBeenCalledOnce();
  });
});

describe("dashboard request stream safety", () => {
  it("rejects a stalled body before admission", async () => {
    const f = fixture();
    let cancelled = false;

    const request = new Request(
      origin + "/api/community/dashboard",
      {
        method: "POST",
        headers: { origin },
        body: new ReadableStream({
          start() {},
          cancel() { cancelled = true; },
        }),
        duplex: "half",
      }
    );

    const response = await f.handler(request);

    expect(response.status).toBe(400);
    expect(cancelled).toBe(true);
    expect(f.admission.admit).not.toHaveBeenCalled();
    expect(f.reader.read).not.toHaveBeenCalled();
  }, 5000);

  it("rejects an aborted request before admission", async () => {
    const f = fixture();
    const controller = new AbortController();
    controller.abort();

    const response = await f.handler(new Request(
      origin + "/api/community/dashboard",
      {
        method: "POST",
        headers: { origin },
        signal: controller.signal,
      }
    ));

    expect(response.status).toBe(400);
    expect(f.admission.admit).not.toHaveBeenCalled();
    expect(f.reader.read).not.toHaveBeenCalled();
  });
});
