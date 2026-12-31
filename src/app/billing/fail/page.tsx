import Link from "next/link";

export const instant = false;

// Fixed texts only: a text taken from the URL would let anyone show their own words on this site.
const MESSAGES: Record<string, string> = {
  PAY_PROCESS_CANCELED: "카드 등록을 취소했어요.",
  PAY_PROCESS_ABORTED: "카드 등록이 중단됐어요. 다시 시도해 주세요.",
  INVALID_REQUEST: "잘못된 카드 등록 요청이에요. 대시보드에서 다시 시도해 주세요.",
  NO_RESPONSE: "토스페이먼츠 응답을 받지 못했어요. 잠시 뒤 다시 시도해 주세요.",
  REJECT_CARD_PAYMENT: "한도가 넘었거나 잔액이 부족해서 결제하지 못했어요.",
  REJECT_CARD_COMPANY: "카드사가 결제를 거절했어요. 카드사에 문의하거나 다른 카드를 써 주세요.",
  INVALID_STOPPED_CARD: "정지된 카드예요. 다른 카드를 써 주세요.",
  INVALID_CARD_EXPIRATION: "카드 유효기간을 다시 확인해 주세요.",
};

export default async function BillingFail({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const { code } = await searchParams;
  const known = typeof code === "string" && /^[A-Z_]{1,60}$/.test(code) ? code : null;
  return (
    <main>
      <h1>카드 등록 또는 결제에 실패했어요</h1>
      <p>{(known && MESSAGES[known]) || "잠시 뒤 다시 시도하거나 다른 카드를 써 주세요."}</p>
      {known && <p>오류 코드: {known}</p>}
      <Link href="/dashboard">대시보드로 돌아가기</Link>
    </main>
  );
}
