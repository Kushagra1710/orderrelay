CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY,
  "amountMinor" bigint NOT NULL CHECK ("amountMinor" > 0 AND "amountMinor" <= 9007199254740991),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS received_events (
  event_id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fulfillment (
  order_id uuid PRIMARY KEY,
  updates integer NOT NULL DEFAULT 1
);
