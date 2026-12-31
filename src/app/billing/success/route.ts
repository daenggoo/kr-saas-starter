import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { charge, getOrCreateCustomerKey, saveCard } from "@/lib/billing";
import { issueBillingKey } from "@/lib/toss";

// Every redirect here is relative: on your own server, request.url says localhost and not the address of your site.
function fail(code: string) {
  return redirect(`/billing/fail?${new URLSearchParams({ code })}`);
}

// Toss sends the user here after the card window.
export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return redirect("/");

  const userId = session.user.id;
  const authKey = request.nextUrl.searchParams.get("authKey");
  const customerKey = request.nextUrl.searchParams.get("customerKey");
  // The customerKey in the URL must be this user's own key.
  if (!authKey || !customerKey || customerKey !== (await getOrCreateCustomerKey(userId))) {
    return fail("INVALID_REQUEST");
  }

  const issued = await issueBillingKey(authKey, customerKey);
  if (!issued.ok) return fail(issued.error.code);
  await saveCard(userId, issued.data);

  // For an active subscription this only changes the card.
  const result = await charge(userId, new Date(), "user");
  if ("error" in result) return fail(result.error.code);
  return redirect("/dashboard");
}
