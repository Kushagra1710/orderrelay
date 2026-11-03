import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import type { OrderStore } from "./orders.ts";
import { parseNewOrder } from "./orders.ts";

const maxBodyBytes = 8 * 1024;

function json(response: ServerResponse, status: number, payload: object): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      request.resume();
      throw new Error("Request body exceeds 8 KB.");
    }
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("Request body must be valid JSON.");
  }
}

export function createOrderServer(store: OrderStore) {
  return createServer(async (request, response) => {
    try {
      const path = request.url?.split("?", 1)[0];
      const method = request.method;

      if (method === "GET" && path === "/health") {
        json(response, 200, { ok: true });
        return;
      }

      if (method === "POST" && path === "/orders") {
        let input;
        try {
          input = parseNewOrder(await readJson(request));
        } catch (error) {
          const message = error instanceof Error ? error.message : "Invalid order.";
          json(response, 400, { error: message });
          return;
        }
        json(response, 201, await store.create(input));
        return;
      }

      const paymentPath = path?.match(/^\/orders\/([a-z0-9-]+)\/pay$/);
      if (method === 'POST' && paymentPath && store.pay) {
        const order = await store.pay(paymentPath[1]);
        json(response, order ? 200 : 404, order ?? { error: 'Order not found.' });
        return;
      }
      const orderPath = path?.match(/^\/orders\/([a-z0-9-]+)$/);
      if (method === "GET" && orderPath) {
        const order = await store.get(orderPath[1]);
        if (order) {
          json(response, 200, order);
        } else {
          json(response, 404, { error: "Order not found." });
        }
        return;
      }

      json(response, 404, { error: "Route not found." });
    } catch (error) {
      console.error(error);
      json(response, 500, { error: "Internal server error." });
    }
  });
}
