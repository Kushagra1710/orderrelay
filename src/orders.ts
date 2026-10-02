import { randomUUID } from "node:crypto";

export type NewOrder = Readonly<{
  amountMinor: number;
  currency: string;
}>;

export type Order = Readonly<
  NewOrder & {
    id: string;
    status: "pending" | "paid";
    createdAt: string;
  }
>;

export function parseNewOrder(body: unknown): NewOrder {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new Error("Expected a JSON object.");
  }

  const { amountMinor, currency } = body as Record<string, unknown>;
  if (
    typeof amountMinor !== "number" ||
    !Number.isSafeInteger(amountMinor) ||
    amountMinor <= 0
  ) {
    throw new Error("amountMinor must be a positive integer.");
  }
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
    throw new Error("currency must be a three-letter uppercase code.");
  }

  return { amountMinor, currency };
}

export interface OrderStore {
  create(input: NewOrder): Order | Promise<Order>;
  get(id: string): Order | undefined | Promise<Order | undefined>;
  pay?(id: string): Promise<Order | undefined>;
}

export class MemoryOrderStore {
  private readonly orders = new Map<string, Order>();

  create(input: NewOrder): Order {
    const order = Object.freeze({
      id: randomUUID(),
      ...input,
      status: "pending" as const,
      createdAt: new Date().toISOString(),
    });
    this.orders.set(order.id, order);
    return order;
  }

  get(id: string): Order | undefined {
    return this.orders.get(id);
  }
}
