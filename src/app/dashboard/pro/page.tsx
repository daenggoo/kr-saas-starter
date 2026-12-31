import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getSubscription } from "@/lib/billing";
import { hasAccess } from "@/lib/subscription";

export const instant = false;

export default async function Pro() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/");
  if (!hasAccess(await getSubscription(session.user.id), new Date())) redirect("/dashboard");

  return (
    <main>
      <h1>Pro 기능</h1>
      <p>구독 중인 사용자만 볼 수 있어요.</p>
      <Link href="/dashboard">대시보드로 돌아가기</Link>
    </main>
  );
}
