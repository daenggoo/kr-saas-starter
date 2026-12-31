import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { dayInKorea, nextMonth } from "./subscription";

// Needs Postgres (docker compose up -d --wait db). Uses its own schema, kss_test, and a fake Toss.
const url = new URL(process.env.DATABASE_URL ?? "postgres://kss:kss@127.0.0.1:54329/kss");
url.searchParams.set("options", "-c search_path=kss_test");
process.env.DATABASE_URL = url.href;
process.env.BILLING_KEY_SECRET = "ab".repeat(32);
process.env.TOSS_SECRET_KEY = "test_sk_fake";

let billing: typeof import("./billing");
let pool: typeof import("./db").pool;

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const fromNow = (ms: number) => new Date(Date.now() + ms);

// The fake Toss. `approved` holds the orders that really cost the user money.
let toss:
  | "approves"
  | "approves, answer lost"
  | "approves, answers HTTP 500"
  | "declines"
  | "never reached"
  | "wrong secret key"
  | "wrong amount";
const approved = new Map<string, { paymentKey: string; status: string; approvedAt: string }>();

globalThis.fetch = async (input, init) => {
  await sleep(30); // long enough for a second request to race with this one
  const path = new URL(String(input)).pathname;
  if (path.startsWith("/v1/payments/orders/")) {
    const payment = approved.get(path.split("/").at(-1) ?? "");
    return payment
      ? Response.json(payment)
      : Response.json({ code: "NOT_FOUND_PAYMENT", message: "없는 결제" }, { status: 404 });
  }
  assert.equal(path, "/v1/billing/plain-billing-key"); // the stored key was decrypted
  if (toss === "never reached") throw new TypeError("fetch failed");
  if (toss === "declines") return Response.json({ code: "REJECT_CARD_PAYMENT", message: "거절" }, { status: 403 });
  if (toss === "wrong secret key") return Response.json({ code: "UNAUTHORIZED_KEY", message: "키" }, { status: 401 });
  if (toss === "wrong amount") return Response.json({ code: "BELOW_MINIMUM_AMOUNT", message: "금액" }, { status: 400 });
  const { orderId } = JSON.parse(String(init?.body));
  const payment = { paymentKey: `pay-${orderId}`, status: "DONE", approvedAt: new Date().toISOString() };
  approved.set(orderId, payment);
  if (toss === "approves, answer lost") throw new DOMException("timed out", "TimeoutError");
  if (toss === "approves, answers HTTP 500") return Response.json({ code: "FAILED_DB_PROCESSING" }, { status: 500 });
  return Response.json(payment);
};

async function userWithCard(id = "u1") {
  await pool.query('INSERT INTO "user" (id) VALUES ($1)', [id]);
  await billing.getOrCreateCustomerKey(id);
  await billing.saveCard(id, { billingKey: "plain-billing-key", card: { issuerCode: "11", number: "1234****" } });
  return id;
}

async function subscribe(id: string, status: string, end: Date, next: Date | null, attempts = 0) {
  await pool.query(
    `INSERT INTO subscription (user_id, status, current_period_end, next_charge_at, failed_attempts, billing_day)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, status, end, next, attempts, dayInKorea(end)],
  );
}

async function paymentStatuses(id: string) {
  const { rows } = await pool.query("SELECT status FROM payment WHERE user_id = $1 ORDER BY created_at", [id]);
  return rows.map((row) => row.status);
}

function stop(reason: string): never {
  console.log(reason);
  process.exit(1);
}

before(async () => {
  console.error = () => {}; // the lost answers below are logged on purpose
  ({ pool } = await import("./db"));
  billing = await import("./billing");
  await pool
    .query("DROP SCHEMA IF EXISTS kss_test CASCADE; CREATE SCHEMA kss_test")
    .catch((error) => stop(`No database (start it with: docker compose up -d --wait db). ${error.message}`));
  const { rows } = await pool.query("SELECT current_schema() AS name");
  if (rows[0].name !== "kss_test") stop("DATABASE_URL ignores search_path. Stopped before touching your tables.");
  await pool.query('CREATE TABLE "user" (id text PRIMARY KEY)');
  await pool.query(readFileSync("db/schema.sql", "utf8"));
});

beforeEach(async () => {
  toss = "approves";
  approved.clear();
  await pool.query('TRUNCATE kss_test."user" CASCADE');
});

after(async () => {
  await pool.query("DROP SCHEMA kss_test CASCADE");
  await pool.end();
});

test("the billing key is stored encrypted", async () => {
  await userWithCard();
  const { rows } = await pool.query("SELECT billing_key FROM billing_customer");
  assert.ok(!rows[0].billing_key.includes("plain"));
});

test("two tabs finishing at the same time pay once", async () => {
  const id = await userWithCard();
  const results = await Promise.all([1, 2].map(() => billing.charge(id, new Date(), "user")));
  assert.deepEqual(results.map((r) => r.status).sort(), ["paid", "skipped"]);
  assert.equal(approved.size, 1);
  assert.equal((await billing.getSubscription(id))?.status, "active");
});

test("a tab that starts while another one records its payment waits and pays nothing", async () => {
  const id = await userWithCard();
  const other = await pool.connect();
  try {
    await other.query("BEGIN");
    await other.query("SELECT 1 FROM billing_customer WHERE user_id = $1 FOR UPDATE", [id]);
    const second = billing.charge(id, new Date(), "user");
    await sleep(100);
    await other.query(
      `INSERT INTO subscription (user_id, status, current_period_end, next_charge_at, billing_day)
       VALUES ($1, 'active', $2, $2, 1)`,
      [id, fromNow(30 * DAY)],
    );
    await other.query("COMMIT");
    assert.equal((await second).status, "skipped");
    assert.equal(approved.size, 0);
  } finally {
    other.release(true); // closes the connection, so a failed test never leaves the row locked
  }
});

test("changing the card of an active subscription never charges, not even on the billing day", async () => {
  const id = await userWithCard();
  await subscribe(id, "active", fromNow(DAY), fromNow(DAY));
  assert.equal((await billing.charge(id, new Date(), "user")).status, "skipped");
  assert.equal((await billing.charge(id, fromNow(DAY + MINUTE), "user")).status, "skipped");
  assert.equal(approved.size, 0);
});

test("a declined first payment starts nothing, and the user can try again", async () => {
  const id = await userWithCard();
  toss = "declines";
  assert.equal((await billing.charge(id, new Date(), "user")).status, "declined");
  assert.equal(await billing.getSubscription(id), null);
  toss = "approves";
  assert.equal((await billing.charge(id, new Date(), "user")).status, "paid");
});

for (const trouble of ["approves, answer lost", "approves, answers HTTP 500"] as const) {
  test(`a first payment without a clear answer is found later and never paid twice (${trouble})`, async () => {
    const id = await userWithCard();
    toss = trouble;
    assert.equal((await billing.charge(id, new Date(), "user")).status, "unknown");
    toss = "approves";
    assert.equal((await billing.charge(id, new Date(), "user")).status, "skipped");
    await billing.resolvePending(fromNow(5 * MINUTE), id); // too early to ask
    assert.deepEqual(await paymentStatuses(id), ["PENDING"]);
    await billing.resolvePending(fromNow(11 * MINUTE), id);
    assert.deepEqual(await paymentStatuses(id), ["DONE"]);
    assert.equal((await billing.getSubscription(id))?.status, "active");
    assert.equal(approved.size, 1);
  });
}

test("a first payment that never reached Toss can be paid again after the check", async () => {
  const id = await userWithCard();
  toss = "never reached";
  await billing.charge(id, new Date(), "user");
  await billing.resolvePending(fromNow(11 * MINUTE), id);
  assert.deepEqual(await paymentStatuses(id), ["FAILED"]);
  toss = "approves";
  assert.equal((await billing.charge(id, new Date(), "user")).status, "paid");
});

test("a network error in the daily job does not stop the subscription", async () => {
  const id = await userWithCard();
  const end = fromNow(-MINUTE);
  await subscribe(id, "active", end, end);
  toss = "never reached";
  assert.deepEqual(await billing.runDueCharges(new Date()), [{ userId: id, status: "unknown" }]);
  assert.deepEqual(await billing.getSubscription(id), {
    status: "active",
    current_period_end: end,
    next_charge_at: end,
    failed_attempts: 0,
    billing_day: dayInKorea(end),
  });
  toss = "approves";
  assert.deepEqual(await billing.runDueCharges(fromNow(DAY)), [{ userId: id, status: "paid" }]);
  assert.equal(approved.size, 1);
});

test("a renewal whose answer was lost is recorded once, even by two daily jobs, and not charged again", async () => {
  const id = await userWithCard();
  const end = fromNow(-MINUTE);
  await subscribe(id, "active", end, end);
  toss = "approves, answer lost";
  await billing.runDueCharges(new Date());
  toss = "approves";
  const runs = await Promise.all([billing.runDueCharges(fromNow(DAY)), billing.runDueCharges(fromNow(DAY))]);
  assert.deepEqual(runs, [[], []]);
  assert.deepEqual(await paymentStatuses(id), ["DONE"]);
  assert.deepEqual((await billing.getSubscription(id))?.current_period_end, nextMonth(end, dayInKorea(end)));
  assert.equal(approved.size, 1);
});

test("two daily jobs at the same time charge once", async () => {
  const id = await userWithCard();
  await subscribe(id, "active", fromNow(-MINUTE), fromNow(-MINUTE));
  await Promise.all([billing.runDueCharges(new Date()), billing.runDueCharges(new Date())]);
  assert.equal(approved.size, 1);
});

test("a payment refunded in the Toss console before its answer arrived is not charged again", async () => {
  const id = await userWithCard();
  await subscribe(id, "active", fromNow(-MINUTE), fromNow(-MINUTE));
  toss = "approves, answer lost";
  await billing.runDueCharges(new Date());
  for (const payment of approved.values()) payment.status = "CANCELED";
  toss = "approves";
  assert.deepEqual(await billing.runDueCharges(fromNow(DAY)), []);
  assert.equal(approved.size, 1);
});

test("a refused card counts as a decline, our own mistakes do not", async () => {
  const id = await userWithCard();
  await subscribe(id, "active", fromNow(-MINUTE), fromNow(-MINUTE));
  toss = "wrong secret key";
  assert.deepEqual(await billing.runDueCharges(new Date()), [
    { userId: id, status: "error", code: "UNAUTHORIZED_KEY" },
  ]);
  toss = "wrong amount";
  assert.deepEqual(await billing.runDueCharges(new Date()), [
    { userId: id, status: "error", code: "BELOW_MINIMUM_AMOUNT" },
  ]);
  process.env.TOSS_SECRET_KEY = "test_ck_the_client_key";
  const swapped = await billing.runDueCharges(new Date());
  process.env.TOSS_SECRET_KEY = "test_sk_fake";
  assert.deepEqual(swapped, [{ userId: id, status: "error", code: "WRONG_SECRET_KEY" }]);
  assert.equal((await billing.getSubscription(id))?.failed_attempts, 0);
  toss = "declines";
  assert.deepEqual(await billing.runDueCharges(new Date()), [
    { userId: id, status: "declined", code: "REJECT_CARD_PAYMENT" },
  ]);
  const sub = await billing.getSubscription(id);
  assert.equal(sub?.status, "past_due");
  assert.equal(sub?.failed_attempts, 1);
});

test("a new card pays an overdue subscription at once, even while the daily job runs", async () => {
  const id = await userWithCard();
  await subscribe(id, "past_due", fromNow(-2 * DAY), fromNow(-MINUTE), 1);
  await Promise.all([billing.charge(id, new Date(), "user"), billing.runDueCharges(new Date())]);
  assert.equal(approved.size, 1);
  assert.equal((await billing.getSubscription(id))?.status, "active");
});

test("a canceled subscription is not charged, and can be resumed before the period ends", async () => {
  const id = await userWithCard();
  const end = fromNow(DAY);
  await subscribe(id, "active", end, end);
  await billing.cancelSubscription(id);
  assert.deepEqual(await billing.runDueCharges(fromNow(2 * DAY)), []);
  assert.equal((await billing.charge(id, fromNow(2 * DAY), "cron")).status, "skipped"); // canceled during a daily job
  await billing.resumeSubscription(id, fromNow(2 * DAY)); // too late
  assert.equal((await billing.getSubscription(id))?.status, "canceled");
  await billing.resumeSubscription(id, new Date());
  assert.deepEqual(await billing.getSubscription(id), {
    status: "active",
    current_period_end: end,
    next_charge_at: end,
    failed_attempts: 0,
    billing_day: dayInKorea(end),
  });
  assert.equal(approved.size, 0);
});

test("a subscription cannot be canceled while a payment result is not known", async () => {
  const id = await userWithCard();
  await subscribe(id, "active", fromNow(-MINUTE), fromNow(-MINUTE));
  toss = "approves, answer lost";
  await billing.runDueCharges(new Date());
  await billing.cancelSubscription(id);
  assert.equal((await billing.getSubscription(id))?.status, "active");
});
