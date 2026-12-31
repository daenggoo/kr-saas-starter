import assert from "node:assert/strict";
import { test } from "node:test";
import { failed, hasAccess, isDue, nextMonth, paysNow, renewed, type Subscription } from "./subscription";

const now = new Date("2027-03-10T00:00:00Z");
const day = 24 * 60 * 60 * 1000;

function sub(over: Partial<Subscription>): Subscription {
  return {
    status: "active",
    current_period_end: now,
    next_charge_at: now,
    failed_attempts: 0,
    billing_day: 10,
    ...over,
  };
}

test("a subscription started on the 31st is billed on the last day of every month", () => {
  let end = new Date("2027-12-31T12:00:00+09:00");
  const ends = ["2028-01-31", "2028-02-29", "2028-03-31", "2028-04-30", "2028-05-31"];
  for (const day of ends) {
    end = nextMonth(end, 31);
    assert.equal(end.toISOString(), new Date(`${day}T12:00:00+09:00`).toISOString());
  }
});

test("the billing day is counted in Korea, not in UTC", () => {
  const s = renewed(null, new Date("2027-02-01T03:00:00+09:00")); // still January 31 in UTC
  assert.equal(s.billing_day, 1);
  assert.equal(s.current_period_end.toISOString(), new Date("2027-03-01T03:00:00+09:00").toISOString());
});

test("first payment starts a one-month period", () => {
  const s = renewed(null, now);
  assert.equal(s.status, "active");
  assert.equal(s.current_period_end.toISOString(), "2027-04-10T00:00:00.000Z");
  assert.equal(s.next_charge_at?.toISOString(), "2027-04-10T00:00:00.000Z");
  assert.equal(s.failed_attempts, 0);
});

test("on-time renewal keeps the billing day", () => {
  const s = renewed(sub({ current_period_end: new Date("2027-03-09T00:00:00Z"), billing_day: 9 }), now);
  assert.equal(s.current_period_end.toISOString(), "2027-04-09T00:00:00.000Z");
});

test("renewal never bills missed months in a row", () => {
  const s = renewed(sub({ current_period_end: new Date(now.getTime() - 40 * day) }), now);
  assert.equal(s.current_period_end.toISOString(), "2027-04-10T00:00:00.000Z");
});

test("recovery from past_due starts a new period now", () => {
  const s = renewed(sub({ status: "past_due", failed_attempts: 2 }), now);
  assert.equal(s.status, "active");
  assert.equal(s.failed_attempts, 0);
  assert.equal(s.current_period_end.toISOString(), "2027-04-10T00:00:00.000Z");
});

test("failed charges retry after 1, 3 and 5 days, then cancel", () => {
  let s = sub({});
  for (const days of [1, 3, 5]) {
    s = failed(s, now);
    assert.equal(s.status, "past_due");
    assert.equal(s.next_charge_at?.getTime(), now.getTime() + days * day);
  }
  s = failed(s, now);
  assert.equal(s.status, "canceled");
  assert.equal(s.next_charge_at, null);
  assert.equal(s.failed_attempts, 4);
});

test("access stays on during retries and until a canceled period ends", () => {
  const later = new Date(now.getTime() + day);
  assert.equal(hasAccess(sub({ status: "active" }), now), true);
  assert.equal(hasAccess(sub({ status: "past_due" }), now), true);
  assert.equal(hasAccess(sub({ status: "canceled", current_period_end: later }), now), true);
  assert.equal(hasAccess(sub({ status: "canceled", current_period_end: now }), now), false);
  assert.equal(hasAccess(null, now), false);
});

test("the daily job waits for next_charge_at; the card window pays unless a subscription is running", () => {
  const later = new Date(now.getTime() + day);
  assert.equal(isDue(sub({ next_charge_at: now }), now), true);
  assert.equal(isDue(sub({ status: "past_due", next_charge_at: later }), now), false);
  assert.equal(isDue(sub({ status: "canceled", next_charge_at: null }), now), false);
  assert.equal(isDue(null, now), false);
  assert.equal(paysNow(null, now), true);
  assert.equal(paysNow(sub({ status: "past_due", next_charge_at: later }), now), true);
  assert.equal(paysNow(sub({ status: "past_due", current_period_end: later }), now), true);
  assert.equal(paysNow(sub({ status: "canceled", current_period_end: now }), now), true);
  assert.equal(paysNow(sub({ status: "canceled", current_period_end: later }), now), false);
  assert.equal(paysNow(sub({ status: "active", current_period_end: now }), now), false);
});
