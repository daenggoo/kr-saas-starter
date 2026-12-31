import { NextRequest, NextResponse } from "next/server";
import { runDueCharges } from "@/lib/billing";

// Call once a day with the header: Authorization: Bearer <CRON_SECRET>
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const results = await runDueCharges(new Date());
  // "error" needs a look at the log, so answer 500: most schedulers then warn you.
  const status = results.some((r) => r.status === "error") ? 500 : 200;
  return NextResponse.json({ paid: results.filter((r) => r.status === "paid").length, results }, { status });
}
