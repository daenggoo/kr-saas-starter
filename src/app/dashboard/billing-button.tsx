"use client";

import { loadTossPayments } from "@tosspayments/tosspayments-sdk";
import { useState } from "react";

export function BillingButton({ customerKey, label }: { customerKey: string; label: string }) {
  const [failed, setFailed] = useState(false);

  async function openCardWindow() {
    setFailed(false);
    try {
      const tossPayments = await loadTossPayments(process.env.NEXT_PUBLIC_TOSS_CLIENT_KEY as string);
      await tossPayments.payment({ customerKey }).requestBillingAuth({
        method: "CARD",
        successUrl: window.location.origin + "/billing/success",
        failUrl: window.location.origin + "/billing/fail",
      });
    } catch (error) {
      if ((error as { code?: string }).code === "USER_CANCEL") return; // the user closed the window
      console.error(error);
      setFailed(true);
    }
  }

  return (
    <>
      <button type="button" onClick={openCardWindow}>
        {label}
      </button>
      {failed && <p role="alert">카드 등록 창을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.</p>}
    </>
  );
}
