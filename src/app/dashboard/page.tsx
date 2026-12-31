import Link from "next/link";
import { refresh } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/lib/auth";
import {
  cancelSubscription,
  getBillingSummary,
  getOrCreateCustomerKey,
  getSubscription,
  PLAN,
  resolvePending,
  resumeSubscription,
} from "@/lib/billing";
import { hasAccess } from "@/lib/subscription";
import { BillingButton } from "./billing-button";
import { SignOutButton } from "./sign-out-button";

export const instant = false;

const price = `${PLAN.amount.toLocaleString("ko-KR")}원`;
const PAYMENT_STATUS: Record<string, string> = { DONE: "완료", FAILED: "실패", PENDING: "확인 중" };

function day(date: Date) {
  return date.toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" });
}

async function requireUser() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/");
  return session.user;
}

async function cancel() {
  "use server";
  await cancelSubscription((await requireUser()).id);
  refresh();
}

async function resume() {
  "use server";
  await resumeSubscription((await requireUser()).id, new Date());
  refresh();
}

export default async function Dashboard() {
  await connection(); // resolvePending calls Toss, so never run this page as a prefetch
  const user = await requireUser();
  const now = new Date();
  await resolvePending(now, user.id);

  const customerKey = await getOrCreateCustomerKey(user.id);
  const { card, lastPayment } = await getBillingSummary(user.id);
  const sub = await getSubscription(user.id);
  const access = hasAccess(sub, now);
  const pending = lastPayment?.status === "PENDING";

  return (
    <main>
      <h1>대시보드</h1>
      <p>{user.name}님, 로그인됐어요.</p>
      {card && (
        <p>
          등록된 카드: {card.card_company} {card.card_number}
        </p>
      )}

      {sub?.status === "active" && sub.next_charge_at && <p>구독 중 · 다음 결제일 {day(sub.next_charge_at)}</p>}
      {sub?.status === "past_due" && sub.next_charge_at && (
        <p>
          결제 실패 {sub.failed_attempts}회 · 다음 재시도 {day(sub.next_charge_at)} · 재시도 중에도 Pro 기능을
          쓸 수 있어요
        </p>
      )}
      {sub?.status === "canceled" &&
        (access ? (
          <p>구독을 해지했어요 · {day(sub.current_period_end)}까지 Pro 기능을 쓸 수 있어요</p>
        ) : (
          <p>구독이 끝났어요.</p>
        ))}
      {access && <Link href="/dashboard/pro">Pro 기능 열기</Link>}

      {pending ? (
        <p>결제 결과를 확인하고 있어요. 10분쯤 뒤에 새로 고쳐 주세요. 그동안 다시 결제되지 않아요.</p>
      ) : (
        <>
          {!access && <BillingButton customerKey={customerKey} label={`카드 등록하고 월 ${price} 결제`} />}
          {sub?.status === "active" && <BillingButton customerKey={customerKey} label="카드 변경" />}
          {sub?.status === "past_due" && (
            <BillingButton customerKey={customerKey} label={`카드 바꾸고 지금 ${price} 결제`} />
          )}
          {access && (
            <form action={sub?.status === "canceled" ? resume : cancel}>
              <button type="submit">
                {sub?.status === "canceled" && "해지 취소"}
                {sub?.status === "active" && "구독 해지"}
                {sub?.status === "past_due" && "구독 해지 (Pro 기능이 바로 닫혀요)"}
              </button>
            </form>
          )}
        </>
      )}

      {lastPayment && (
        <p>
          최근 결제: {lastPayment.amount.toLocaleString("ko-KR")}원 · {PAYMENT_STATUS[lastPayment.status]}
          {lastPayment.failure_message ? ` (${lastPayment.failure_message})` : ""}
        </p>
      )}
      <SignOutButton />
    </main>
  );
}
