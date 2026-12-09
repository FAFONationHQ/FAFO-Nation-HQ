import assert from "node:assert/strict";
import { test, vi } from "vitest";

import {
  createClerkSdkTransport,
} from "../../lib/foundation/clerk-sdk-transport.ts";

const config = {
  issuer: "https://synthetic.clerk.accounts.dev",
  jwtKey: "synthetic-public-key",
  authorizedParties: ["http://localhost:4319"],
};

function credential(changes = {}) {
  const header = {
    alg: "RS256",
    typ: "JWT",
    cat: "cl_B7d4PD111AAA",
    ...changes,
  };

  return Buffer.from(
    JSON.stringify(header),
  ).toString("base64url") + ".e30.c2ln";
}

function fixture() {
  const configuration = {
    ...config,
    authorizedParties: [...config.authorizedParties],
  };

  const claims = {
    iss: configuration.issuer,
    azp: configuration.authorizedParties[0],
    sub: "user_synthetic",
    sid: "sess_synthetic",
  };

  const sdk = {
    verifyToken: vi.fn(async () => claims),
  };

  const sessions = {
    getSession: vi.fn(async id => ({
      id,
      userId: claims.sub,
      status: "active",
      actor: null,
      unrelated: "not-retained",
    })),
  };

  const transport = createClerkSdkTransport(
    sdk,
    sessions,
    configuration,
  );

  return {
    configuration,
    claims,
    sdk,
    sessions,
    transport,
  };
}

test("session category requires SDK verification", async () => {
  const f = fixture();
  const token = credential();

  const result = await f.transport.verifyToken(token);

  assert.equal(result.status, "VERIFIED");

  assert.deepEqual(f.sdk.verifyToken.mock.calls, [[
    token,
    {
      jwtKey: config.jwtKey,
      issuer: config.issuer,
      authorizedParties: config.authorizedParties,
      clockSkewInMs: 0,
    },
  ]]);

  assert.equal(f.sessions.getSession.mock.calls.length, 0);
  assert.notEqual(result.claims, f.claims);
});

for (const [label, changes] of [
  ["missing category", { cat: undefined }],
  ["template category", { cat: "cl_B7d4PD222AAA" }],
  ["machine category", { cat: "cl_B7d4PD333AAA" }],
  ["incorrect algorithm", { alg: "none" }],
  ["incorrect header type", { typ: "other" }],
]) {
  test(`${label} cannot reach SDK verification`, async () => {
    const f = fixture();

    assert.equal(
      (await f.transport.verifyToken(
        credential(changes),
      )).status,
      "DENIED",
    );

    assert.equal(f.sdk.verifyToken.mock.calls.length, 0);
  });
}

test("malformed credential fails closed", async () => {
  const f = fixture();

  assert.equal(
    (await f.transport.verifyToken("invalid")).status,
    "DENIED",
  );

  assert.equal(f.sdk.verifyToken.mock.calls.length, 0);
});

test("invalid signature remains denied", async () => {
  const f = fixture();

  f.sdk.verifyToken.mockRejectedValue({
    reason: "token-invalid-signature",
  });

  assert.equal(
    (await f.transport.verifyToken(credential())).status,
    "DENIED",
  );
});

test("unexpected verification failure remains unavailable", async () => {
  const f = fixture();

  f.sdk.verifyToken.mockRejectedValue(
    new Error("Synthetic SDK failure"),
  );

  assert.equal(
    (await f.transport.verifyToken(credential())).status,
    "UNAVAILABLE",
  );
});

test("unexpected wrapped SDK response cannot establish evidence", async () => {
  const f = fixture();

  f.sdk.verifyToken.mockResolvedValue({
    data: f.claims,
  });

  assert.equal(
    (await f.transport.verifyToken(credential())).status,
    "DENIED",
  );
});

test("trusted configuration is preserved against mutation", async () => {
  const f = fixture();

  f.configuration.issuer = "https://other.example";
  f.configuration.authorizedParties[0] = "https://other.example";

  const result = await f.transport.verifyToken(
    credential(),
  );

  assert.equal(result.status, "VERIFIED");

  assert.equal(
    f.sdk.verifyToken.mock.calls[0][1].issuer,
    config.issuer,
  );
});

test("each session lookup reaches provider reader without cached fallback", async () => {
  const f = fixture();

  const first = await f.transport.readSession(
    "sess_synthetic",
  );

  f.sessions.getSession.mockResolvedValue({
    id: "sess_synthetic",
    userId: "user_synthetic",
    status: "revoked",
    actor: null,
  });

  const second = await f.transport.readSession(
    "sess_synthetic",
  );

  assert.equal(first.status, "active");
  assert.equal(second.status, "revoked");
  assert.equal(first.unrelated, undefined);
  assert.equal(f.sessions.getSession.mock.calls.length, 2);
});

test("session provider outage cannot return preserved authority", async () => {
  const f = fixture();

  await f.transport.readSession("sess_synthetic");

  f.sessions.getSession.mockRejectedValue(
    new Error("Synthetic provider outage"),
  );

  await assert.rejects(
    f.transport.readSession("sess_synthetic"),
  );
});

test("missing transport configuration fails closed", async () => {
  const f = fixture();

  const transport = createClerkSdkTransport(
    f.sdk,
    f.sessions,
  );

  assert.equal(
    (await transport.verifyToken(credential())).status,
    "UNAVAILABLE",
  );

  await assert.rejects(
    transport.readSession("sess_synthetic"),
  );

  assert.equal(f.sdk.verifyToken.mock.calls.length, 0);
  assert.equal(f.sessions.getSession.mock.calls.length, 0);
});