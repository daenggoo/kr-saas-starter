"use client";

import { authClient } from "@/lib/auth-client";

export function KakaoLoginButton() {
  return (
    <button
      type="button"
      onClick={() =>
        authClient.signIn.social({ provider: "kakao", callbackURL: "/dashboard" })
      }
    >
      카카오로 로그인
    </button>
  );
}
