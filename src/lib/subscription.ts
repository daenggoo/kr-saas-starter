export type Subscription = {
  status: "active" | "past_due" | "canceled";
  current_period_end: Date;
  next_charge_at: Date | null;
  failed_attempts: number;
  billing_day: number;
};

// Days to wait after the 1st, 2nd and 3rd failed charge. The 4th failure cancels.
export const RETRY_DAYS = [1, 3, 5];

const KST = 9 * 60 * 60 * 1000; // Korea has no daylight saving time

export function dayInKorea(date: Date): number {
  return new Date(date.getTime() + KST).getUTCDate();
}

// One month later at the same time in Korea, on billingDay or on the last day of a shorter month.
export function nextMonth(from: Date, billingDay: number): Date {
  const d = new Date(from.getTime() + KST);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0)).getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + 1, Math.min(billingDay, lastDay));
  return new Date(d.getTime() - KST);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

// After a successful charge. An on-time renewal keeps the billing day; otherwise a new period starts now.
export function renewed(sub: Subscription | null, now: Date): Subscription {
  if (sub?.status === "active") {
    const end = nextMonth(sub.current_period_end, sub.billing_day);
    // Not after a long gap: that would bill the missed months in a row.
    if (end > now) return { ...sub, current_period_end: end, next_charge_at: end, failed_attempts: 0 };
  }
  const billing_day = dayInKorea(now);
  const end = nextMonth(now, billing_day);
  return { status: "active", current_period_end: end, next_charge_at: end, failed_attempts: 0, billing_day };
}

// After a failed renewal charge.
export function failed(sub: Subscription, now: Date): Subscription {
  const attempts = sub.failed_attempts + 1;
  if (attempts > RETRY_DAYS.length) {
    return { ...sub, status: "canceled", next_charge_at: null, failed_attempts: attempts };
  }
  return {
    ...sub,
    status: "past_due",
    next_charge_at: addDays(now, RETRY_DAYS[attempts - 1]),
    failed_attempts: attempts,
  };
}

// The daily job charges this subscription now.
export function isDue(sub: Subscription | null, now: Date): boolean {
  return sub !== null && sub.next_charge_at !== null && sub.next_charge_at <= now;
}

// After the card window: pay at once to start, to restart, or to end the retries. For an active subscription only the
// card changes, and the daily job charges it when it is due.
export function paysNow(sub: Subscription | null, now: Date): boolean {
  return sub === null || sub.status === "past_due" || (sub.status === "canceled" && sub.current_period_end <= now);
}

// Pro features stay on while retries run, and after a cancellation until the paid period ends.
export function hasAccess(sub: Subscription | null, now: Date): boolean {
  return sub !== null && (sub.status !== "canceled" || sub.current_period_end > now);
}
