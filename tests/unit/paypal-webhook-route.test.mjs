import { afterEach, assert, test, vi } from "vitest";

import { PersistenceConflictError } from "../../lib/foundation/commerce/persistence.ts";

const runtime = vi.hoisted(() => ({
  ingestPayPalWebhook: vi.fn(),
}));

vi.mock("../../lib/commerce-runtime.ts", () => ({
  getCommerceRuntime: () => runtime,
}));

import { POST } from "../../app/api/paypal/webhooks/route.ts";

afterEach(() => vi.clearAllMocks());

test("acknowledges an authentic webhook whose Commerce correlation cannot resolve", async () => {
  runtime.ingestPayPalWebhook.mockRejectedValueOnce(
    new PersistenceConflictError("TENANT_SCOPE_MISMATCH"),
  );

  const response = await POST(new Request("http://localhost/api/paypal/webhooks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ event_type: "PAYMENT.AUTHORIZATION.CREATED" }),
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    received: false,
    error: "UNRESOLVABLE_CORRELATION",
  });
  assert.equal(runtime.ingestPayPalWebhook.mock.calls.length, 1);
});
