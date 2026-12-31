-- App tables. Better Auth creates its own tables (user, session, account, verification).
-- Apply with: npm run db:schema (safe to run again).

CREATE TABLE IF NOT EXISTS billing_customer (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  customer_key text NOT NULL UNIQUE,
  billing_key text, -- encrypted with BILLING_KEY_SECRET, see src/lib/encrypt.ts
  card_company text,
  card_number text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Payment records are kept when a user is deleted (no cascade).
CREATE TABLE IF NOT EXISTS payment (
  order_id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES "user"(id),
  amount integer NOT NULL,
  order_name text NOT NULL,
  status text NOT NULL, -- PENDING, DONE or FAILED
  payment_key text,
  failure_code text,
  failure_message text,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payment_user_created_idx ON payment (user_id, created_at DESC);

-- The result of a PENDING payment is not known yet. Only one per user: it blocks the next charge.
CREATE UNIQUE INDEX IF NOT EXISTS payment_one_pending_idx ON payment (user_id) WHERE status = 'PENDING';

-- One row per user. past_due means retries are running; Pro access is kept.
-- canceled keeps Pro access until current_period_end.
CREATE TABLE IF NOT EXISTS subscription (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('active', 'past_due', 'canceled')),
  current_period_end timestamptz NOT NULL,
  next_charge_at timestamptz,
  failed_attempts integer NOT NULL DEFAULT 0,
  billing_day integer NOT NULL, -- day of the month in Korea; 31 means the last day of every month
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS subscription_due_idx ON subscription (next_charge_at)
  WHERE status IN ('active', 'past_due');
