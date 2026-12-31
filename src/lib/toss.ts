const API = "https://api.tosspayments.com/v1";

// unknown: Toss gave no clear answer, so the request may or may not have gone through.
export type TossResult<T> =
  | { ok: true; data: T }
  | { ok: false; unknown: boolean; error: { code: string; message: string } };

export type TossPayment = { paymentKey: string; status: string; approvedAt: string };

async function call<T>(path: string, body?: object, idempotencyKey?: string): Promise<TossResult<T>> {
  const key = process.env.TOSS_SECRET_KEY ?? "";
  // Toss answers a client key with INVALID_BILL_KEY_REQUEST, which would count as a refused card.
  if (!/^(test|live)_sk_/.test(key)) {
    const message = "TOSS_SECRET_KEY가 시크릿 키(test_sk_, live_sk_)가 아니에요.";
    return { ok: false, unknown: false, error: { code: "WRONG_SECRET_KEY", message } };
  }
  try {
    const res = await fetch(API + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Basic " + Buffer.from(key + ":").toString("base64"),
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: body && JSON.stringify(body),
      // Toss asks for at least 60 seconds on charges. A lookup changes nothing, so it can give up sooner.
      signal: AbortSignal.timeout(body ? 65_000 : 10_000),
    });
    const json = await res.json();
    if (res.ok) return { ok: true, data: json };
    // With these statuses Toss refused the request. After any other one the charge may still have gone through.
    return { ok: false, unknown: ![400, 401, 403, 404, 429].includes(res.status), error: json };
  } catch (error) {
    console.error("no answer from Toss", error);
    return {
      ok: false,
      unknown: true,
      error: { code: "NO_RESPONSE", message: "토스페이먼츠 응답을 받지 못했어요." },
    };
  }
}

// Since API version 2024-06-01 the card details come only in the `card` object.
export type IssuedCard = { billingKey: string; card: { issuerCode: string; number: string } };

export function issueBillingKey(authKey: string, customerKey: string) {
  return call<IssuedCard>("/billing/authorizations/issue", { authKey, customerKey });
}

export function chargeBilling(
  billingKey: string,
  order: { customerKey: string; amount: number; orderId: string; orderName: string },
) {
  return call<TossPayment>(`/billing/${billingKey}`, order, order.orderId);
}

export function findPayment(orderId: string) {
  return call<TossPayment>(`/payments/orders/${orderId}`);
}

// The card itself was refused. Toss also refuses because of our own mistakes (wrong key, wrong amount, no contract),
// and those must never cost a user the subscription. Codes: https://docs.tosspayments.com/reference/error-codes
export function isCardRefusal(code: string): boolean {
  return /CARD|REJECT|EXCEED|BILL_KEY|KYC|FDS/.test(code);
}

// Card issuer codes from https://docs.tosspayments.com/codes/org-codes. An unknown code is shown as-is.
const CARD_COMPANIES: Record<string, string> = {
  "3K": "기업 BC",
  "46": "광주은행",
  "71": "롯데카드",
  "30": "한국산업은행",
  "31": "BC카드",
  "51": "삼성카드",
  "38": "새마을금고",
  "41": "신한카드",
  "62": "신협",
  "36": "씨티카드",
  "33": "우리BC카드",
  "W1": "우리카드",
  "37": "우체국예금보험",
  "39": "저축은행중앙회",
  "35": "전북은행",
  "42": "제주은행",
  "15": "카카오뱅크",
  "3A": "케이뱅크",
  "24": "토스뱅크",
  "21": "하나카드",
  "61": "현대카드",
  "11": "KB국민카드",
  "91": "NH농협카드",
  "34": "Sh수협은행",
  "6D": "다이너스 클럽",
  "4M": "마스터카드",
  "3C": "유니온페이",
  "7A": "아메리칸 익스프레스",
  "4J": "JCB",
  "4V": "VISA",
};

export function cardCompanyName(issuerCode: string): string {
  return CARD_COMPANIES[issuerCode] ?? issuerCode;
}
