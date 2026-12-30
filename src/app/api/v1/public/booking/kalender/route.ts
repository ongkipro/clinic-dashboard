// GET /api/v1/public/booking/kalender on the clinic's own main host (PRIV-15, DOM-1). See handler.ts.
import { connection, NextResponse, type NextRequest } from "next/server";
import { appPool } from "../../../../../../modules/org/context/store";
import { handleBookingCalendarGet } from "./handler";

export async function GET(request: NextRequest) {
  await connection(); // nothing else marks this address as one per request: without it the build runs it, with no database
  const db = await appPool().catch(() => null);
  if (!db) return new NextResponse(null, { status: 503, headers: { "cache-control": "private, no-store" } });
  return handleBookingCalendarGet(request, db);
}
