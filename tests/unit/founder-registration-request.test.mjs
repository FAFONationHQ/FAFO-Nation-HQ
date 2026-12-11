import { describe, expect, it, vi } from "vitest";

import {
  createFounderRegistrationRequestHandler,
} from "../../lib/foundation/founder-registration-request.ts";

const origin = "https://founder.example.invalid";
const credential = "header.payload.signature";

const input = {
  callsign: "founder-test",
  birthDate: "1980-01-01",
};

function request(options = {}) {
  const {
    headers = {},
    body = JSON.stringify(input),
    method = "POST",
  } = options;

  return new Request(origin + "/register", {
    method,
    headers: {
      origin,
      authorization: "Bearer " + credential,
      "content-type": "application/json",
      ...headers,
    },
    ...(method === "POST" ? { body } : {}),
  });
}

function fixture() {
  const service = {
    register: vi.fn(async () => ({
      status: "REGISTERED",
      memberNumber: "1",
    })),
  };

  const admission = {
    admit: vi.fn(async () => "ALLOW"),
  };

  const handler = createFounderRegistrationRequestHandler(
    service, admission, origin,
  );

  return { service, admission, handler };
}

describe("founder registration request boundary", () => {
  it("connects admitted request to founder service", async () => {
    const f = fixture();
    const response = await f.handler(request());

    expect(response.status).toBe(201);

    expect(await response.json()).toEqual({
      status: "REGISTERED",
      memberNumber: "000001",
    });

    expect(response.headers.get("cache-control"))
      .toBe("no-store");

    expect(f.admission.admit).toHaveBeenCalledOnce();

    expect(f.service.register)
      .toHaveBeenCalledExactlyOnceWith(credential, input);
  });

  it("preserves idempotent founder registration", async () => {
    const f = fixture();

    f.service.register.mockResolvedValue({
      status: "ALREADY_REGISTERED",
      memberNumber: "1",
    });

    const response = await f.handler(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ALREADY_REGISTERED",
      memberNumber: "000001",
    });
  });

  it.each([
    "",
    "null",
    "https://other.example.invalid",
    "http://founder.example.invalid",
    origin + ":444",
    origin + "/",
  ])("denies unauthorized origin %s", async value => {
    const f = fixture();

    const response = await f.handler(
      request({ headers: { origin: value } }),
    );

    expect(response.status).toBe(403);
    expect(f.admission.admit).not.toHaveBeenCalled();
    expect(f.service.register).not.toHaveBeenCalled();
  });

  it("rejects missing Origin", async () => {
    const f = fixture();

    const r = request();
    r.headers.delete("origin");

    expect((await f.handler(r)).status).toBe(403);
    expect(f.service.register).not.toHaveBeenCalled();
  });

  it.each(["cross-site", "same-site", "none"])(
    "denies incompatible fetch origin %s",
    async value => {
      const f = fixture();

      expect((await f.handler(request({
        headers: { "sec-fetch-site": value },
      }))).status).toBe(403);

      expect(f.service.register).not.toHaveBeenCalled();
    },
  );

  it("rejects non-POST methods", async () => {
    const f = fixture();

    expect((await f.handler(
      request({ method: "GET" }),
    )).status).toBe(405);

    expect(f.service.register).not.toHaveBeenCalled();
  });

  it("rejects non-JSON content", async () => {
    const f = fixture();

    expect((await f.handler(request({
      headers: { "content-type": "text/plain" },
    }))).status).toBe(415);

    expect(f.service.register).not.toHaveBeenCalled();
  });

  it.each([
    ["LIMIT", 429],
    ["UNAVAILABLE", 503],
    ["UNKNOWN", 503],
  ])("enforces admission decision %s", async (decision, code) => {
    const f = fixture();

    f.admission.admit.mockResolvedValue(decision);

    expect((await f.handler(request())).status).toBe(code);
    expect(f.service.register).not.toHaveBeenCalled();
  });

  it("fails closed if admission throws", async () => {
    const f = fixture();

    f.admission.admit.mockRejectedValue(
      new Error("private information"),
    );

    const response = await f.handler(request());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      status: "UNAVAILABLE",
    });

    expect(f.service.register).not.toHaveBeenCalled();
  });

  it.each([
    "",
    "Basic abc",
    "Bearer malformed",
    "Bearer a.b.c,d.e.f",
  ])("rejects invalid authorization", async authorization => {
    const f = fixture();

    expect((await f.handler(request({
      headers: { authorization },
    }))).status).toBe(401);

    expect(f.service.register).not.toHaveBeenCalled();
  });

  it("does not accept cookie-only credentials", async () => {
    const f = fixture();

    expect((await f.handler(request({
      headers: {
        authorization: "",
        cookie: "__session=" + credential,
      },
    }))).status).toBe(401);

    expect(f.service.register).not.toHaveBeenCalled();
  });

  it("rejects oversized announced body", async () => {
    const f = fixture();

    expect((await f.handler(request({
      headers: { "content-length": "4097" },
    }))).status).toBe(413);

    expect(f.service.register).not.toHaveBeenCalled();
  });

  it("enforces actual byte limit without content length", async () => {
    const f = fixture();

    expect((await f.handler(request({
      body: JSON.stringify({ callsign: "x".repeat(5000) }),
    }))).status).toBe(413);

    expect(f.service.register).not.toHaveBeenCalled();
  });

  it("rejects inconsistent content length", async () => {
    const f = fixture();

    expect((await f.handler(request({
      headers: { "content-length": "1" },
    }))).status).toBe(400);

    expect(f.service.register).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const f = fixture();

    expect((await f.handler(
      request({ body: "{" }),
    )).status).toBe(400);

    expect(f.service.register).not.toHaveBeenCalled();
  });

  it.each([
    ["DENIED", 403],
    ["CONFLICT", 409],
    ["UNAVAILABLE", 503],
  ])("preserves safe outcome %s", async (status, code) => {
    const f = fixture();

    f.service.register.mockResolvedValue({
      status,
      reason: "private-internal-information",
    });

    const response = await f.handler(request());

    expect(response.status).toBe(code);
    expect(await response.json()).toEqual({ status });
  });

  it("does not present an unexpected founder number", async () => {
    const f = fixture();

    f.service.register.mockResolvedValue({
      status: "REGISTERED",
      memberNumber: "2",
    });

    const response = await f.handler(request());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      status: "UNAVAILABLE",
    });
  });

  it("contains unexpected service exceptions", async () => {
    const f = fixture();

    f.service.register.mockRejectedValue(
      new Error("private information"),
    );

    const response = await f.handler(request());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      status: "UNAVAILABLE",
    });
  });

  it("requires trusted admission dependency", async () => {
    const f = fixture();

    const handler = createFounderRegistrationRequestHandler(
      f.service, undefined, origin,
    );

    expect((await handler(request())).status).toBe(503);
    expect(f.service.register).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    "http://example.invalid",
    origin + "/path",
    origin + "/",
  ])("rejects invalid configured origin", async value => {
    const f = fixture();

    const handler = createFounderRegistrationRequestHandler(
      f.service, f.admission, value,
    );

    expect((await handler(request())).status).toBe(503);
    expect(f.service.register).not.toHaveBeenCalled();
  });
});