import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "./db";
import { decrypt, encrypt } from "./encrypt";
import { failed, isDue, paysNow, renewed, type Subscription } from "./subscription";
import {
  cardCompanyName,
  chargeBilling,
  findPayment,
  isCardRefusal,
  type IssuedCard,
  type TossPayment,
  type TossResult,
} from "./toss";

export const PLAN = { name: "KR SaaS Starter Pro 월 구독", amount: 9900 };

// A PENDING payment older than this is looked up at Toss. Keep it well above the charge timeout in toss.ts.
const PENDING_MS = 10 * 60 * 1000;

type Db = Pick<PoolClient, "query">;

// Runs fn in a transaction that holds this user's billing_customer row, so charges, results and cancellations of
// one user never overlap. Never call Toss inside fn: the row would stay locked while Toss answers.
async function withUserLock<T>(
  userId: string,
  fn: (db: Db, customer?: { customer_key: string; billing_key: string | null }) => Promise<T>,
): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const { rows } = await db.query(
      "SELECT customer_key, billing_key FROM billing_customer WHERE user_id = $1 FOR UPDATE",
      [userId],
    );
    const result = await fn(db, rows[0]);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

export async function getOrCreateCustomerKey(userId: string): Promise<string> {
  await pool.query(
    "INSERT INTO billing_customer (user_id, customer_key) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING",
    [userId, randomUUID()],
  );
  const { rows } = await pool.query(
    "SELECT customer_key FROM billing_customer WHERE user_id = $1",
    [userId],
  );
  return rows[0].customer_key;
}

export async function saveCard(userId: string, issued: IssuedCard) {
  await pool.query(
    "UPDATE billing_customer SET billing_key = $2, card_company = $3, card_number = $4 WHERE user_id = $1",
    [userId, encrypt(issued.billingKey), cardCompanyName(issued.card.issuerCode), issued.card.number],
  );
}

export async function getBillingSummary(userId: string) {
  const card = await pool.query(
    "SELECT card_company, card_number FROM billing_customer WHERE user_id = $1 AND billing_key IS NOT NULL",
    [userId],
  );
  const payment = await pool.query(
    "SELECT amount, status, failure_message FROM payment WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1",
    [userId],
  );
  return { card: card.rows[0] ?? null, lastPayment: payment.rows[0] ?? null };
}

export async function getSubscription(userId: string, db: Db = pool): Promise<Subscription | null> {
  const { rows } = await db.query(
    `SELECT status, current_period_end, next_charge_at, failed_attempts, billing_day
     FROM subscription WHERE user_id = $1`,
    [userId],
  );
  return rows[0] ?? null;
}

async function saveSubscription(db: Db, userId: string, sub: Subscription) {
  await db.query(
    `INSERT INTO subscription (user_id, status, current_period_end, next_charge_at, failed_attempts, billing_day)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (user_id) DO UPDATE SET status = $2, current_period_end = $3, next_charge_at = $4,
       failed_attempts = $5, billing_day = $6, updated_at = now()`,
    [userId, sub.status, sub.current_period_end, sub.next_charge_at, sub.failed_attempts, sub.billing_day],
  );
}

export type ChargeResult =
  | { status: "paid" }
  | { status: "skipped" } // nothing to pay now, or another payment is still PENDING
  | { status: "unknown" } // no clear answer from Toss: stays PENDING until resolvePending
  | { status: "declined"; error: { code: string; message: string } } // the card was refused
  | { status: "error"; error: { code: string; message: string } }; // refused for another reason, see the log

// Charges PLAN.amount once, if the user owes it now. The PENDING row is saved before Toss is called and blocks every
// other charge until the result is known, so two tabs, a retry or a crash never charge twice.
// "user" (after the card window) pays only to start, restart or end the retries, and a decline changes nothing.
// "cron" (the daily job) waits for next_charge_at, and a decline counts toward the cancellation.
export async function charge(userId: string, now: Date, by: "user" | "cron"): Promise<ChargeResult> {
  const order = await withUserLock(userId, async (db, customer) => {
    const sub = await getSubscription(userId, db);
    if (!customer?.billing_key || !(by === "cron" ? isDue(sub, now) : paysNow(sub, now))) return null;
    const billingKey = decrypt(customer.billing_key);
    const orderId = randomUUID();
    const { rowCount } = await db.query(
      `INSERT INTO payment (order_id, user_id, amount, order_name, status) VALUES ($1, $2, $3, $4, 'PENDING')
       ON CONFLICT DO NOTHING`,
      [orderId, userId, PLAN.amount, PLAN.name],
    );
    return rowCount ? { orderId, billingKey, customerKey: customer.customer_key } : null;
  });
  if (!order) return { status: "skipped" };

  const result = await chargeBilling(order.billingKey, {
    customerKey: order.customerKey,
    amount: PLAN.amount,
    orderId: order.orderId,
    orderName: PLAN.name,
  });
  if (result.ok ? result.data.status !== "DONE" : result.unknown) return { status: "unknown" };
  const declined = !result.ok && isCardRefusal(result.error.code);
  await settle(userId, order.orderId, result, now, by === "cron" && declined);
  if (result.ok) return { status: "paid" };
  if (!declined) console.error("Toss refused a charge, but not because of the card", result.error);
  return { status: declined ? "declined" : "error", error: result.error };
}

// Records the result of a PENDING payment and updates the subscription with it, in one transaction.
async function settle(
  userId: string,
  orderId: string,
  result: TossResult<TossPayment>,
  now: Date,
  countDecline: boolean,
) {
  await withUserLock(userId, async (db) => {
    const { rowCount } = await db.query(
      `UPDATE payment SET status = $2, payment_key = $3, approved_at = $4, failure_code = $5, failure_message = $6
       WHERE order_id = $1 AND status = 'PENDING'`,
      result.ok
        ? [orderId, "DONE", result.data.paymentKey, result.data.approvedAt, null, null]
        : [orderId, "FAILED", null, null, result.error.code, result.error.message],
    );
    if (!rowCount) return; // another request recorded it first
    const sub = await getSubscription(userId, db);
    if (result.ok) await saveSubscription(db, userId, renewed(sub, new Date(result.data.approvedAt)));
    else if (countDecline && sub) await saveSubscription(db, userId, failed(sub, now));
  });
}

// Asks Toss about payments whose result never arrived (network error, timeout, crash) and records the answer.
// A payment that was never approved does not count as a decline; the next daily job charges again.
export async function resolvePending(now: Date, userId?: string) {
  const { rows } = await pool.query(
    `SELECT order_id, user_id FROM payment
     WHERE status = 'PENDING' AND created_at < $1 AND ($2::text IS NULL OR user_id = $2)`,
    [new Date(now.getTime() - PENDING_MS), userId ?? null],
  );
  for (const row of rows) {
    try {
      const found = await findPayment(row.order_id);
      const code = found.ok ? found.data.status : found.error.code;
      // CANCELED: approved, then refunded in the Toss console. It counts as paid, or the refund would be charged again.
      if (found.ok && ["DONE", "CANCELED", "PARTIAL_CANCELED"].includes(code)) {
        await settle(row.user_id, row.order_id, found, now, false);
      } else if (["NOT_FOUND_PAYMENT", "ABORTED", "EXPIRED"].includes(code)) {
        const error = { code, message: "결제가 승인되지 않았어요." };
        await settle(row.user_id, row.order_id, { ok: false, unknown: false, error }, now, false);
      }
    } catch (error) {
      console.error("could not record the payment result", row.order_id, error);
    }
  }
}

// The daily job: records late results first, then charges every due subscription. One error never stops the rest.
export async function runDueCharges(now: Date) {
  await resolvePending(now);
  const { rows } = await pool.query(
    `SELECT user_id FROM subscription
     WHERE status IN ('active', 'past_due') AND next_charge_at <= $1 ORDER BY next_charge_at`,
    [now],
  );
  const results: { userId: string; status: ChargeResult["status"]; code?: string }[] = [];
  for (const { user_id: userId } of rows) {
    try {
      const result = await charge(userId, now, "cron");
      results.push({ userId, status: result.status, ...("error" in result && { code: result.error.code }) });
    } catch (error) {
      console.error("charge failed with an exception", userId, error);
      results.push({ userId, status: "error", code: "EXCEPTION" });
    }
  }
  return results;
}

// Stops the renewals. Access stays until the paid period ends. Refused while a payment result is not known.
export async function cancelSubscription(userId: string) {
  await withUserLock(userId, (db) =>
    db.query(
      `UPDATE subscription SET status = 'canceled', next_charge_at = NULL, updated_at = now()
       WHERE user_id = $1 AND status IN ('active', 'past_due')
         AND NOT EXISTS (SELECT 1 FROM payment WHERE user_id = $1 AND status = 'PENDING')`,
      [userId],
    ),
  );
}

// Undoes a cancellation before the paid period ends. The next charge is at the end of that period.
export async function resumeSubscription(userId: string, now: Date) {
  await pool.query(
    `UPDATE subscription SET status = 'active', next_charge_at = current_period_end, updated_at = now()
     WHERE user_id = $1 AND status = 'canceled' AND current_period_end > $2`,
    [userId, now],
  );
}
