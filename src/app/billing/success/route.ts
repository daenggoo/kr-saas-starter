import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { charge, getOrCreateCustomerKey, saveCard } from "@/lib/billing";
import { issueBillingKey } from "@/lib/toss";

function fail(request: NextRequest, code: string) {
  const url = new URL("/billing/fail", request.url);
  url.searchParams.set("code", code);
  return NextResponse.redirect(url);
}

// Toss sends the user here after the card window.
export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.redirect(new URL("/", request.url));

  const userId = session.user.id;
  const authKey = request.nextUrl.searchParams.get("authKey");
  const customerKey = request.nextUrl.searchParams.get("customerKey");
  // The customerKey in the URL must be this user's own key.
  if (!authKey || !customerKey || customerKey !== (await getOrCreateCustomerKey(userId))) {
    return fail(request, "INVALID_REQUEST");
  }

  const issued = await issueBillingKey(authKey, customerKey);
  if (!issued.ok) return fail(request, issued.error.code);
  await saveCard(userId, issued.data);

  // For an active subscription this only changes the card.
  const result = await charge(userId, new Date(), "user");
  if ("error" in result) return fail(request, result.error.code);
  return NextResponse.redirect(new URL("/dashboard", request.url));
}
