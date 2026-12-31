import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "KR SaaS Starter",
  description: "카카오 로그인과 토스페이먼츠 정기결제가 붙은 Next.js 스타터 킷",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
