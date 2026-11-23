import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";

import { MemoryOrderStore } from "../src/orders.ts";
import { createOrderServer } from "../src/server.ts";

async function startServer() {
  const server = createOrderServer(new MemoryOrderStore());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");

  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

function createOrder(url: string, data: object) {
  return fetch(`${url}/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

test("reports healthy status", async (context) => {
  const server = await startServer();
  context.after(server.close);
  const response = await fetch(`${server.url}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test("creates a pending order and retrieves it", async (context) => {
  const server = await startServer();
  context.after(server.close);

  const created = await createOrder(server.url, { amountMinor: 2500, currency: "INR" });
  assert.equal(created.status, 201);
  const order = await created.json();
  assert.equal(order.status, "pending");
  assert.equal(order.amountMinor, 2500);
  assert.equal(order.currency, "INR");

  const fetched = await fetch(`${server.url}/orders/${order.id}`);
  assert.equal(fetched.status, 200);
  assert.deepEqual(await fetched.json(), order);
});

test("rejects invalid orders and returns 404 for a missing order", async (context) => {
  const server = await startServer();
  context.after(server.close);

  const invalid = await createOrder(server.url, { amountMinor: -1, currency: "INR" });
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { error: "amountMinor must be a positive integer." });

  const missing = await fetch(`${server.url}/orders/unknown`);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "Order not found." });
});
