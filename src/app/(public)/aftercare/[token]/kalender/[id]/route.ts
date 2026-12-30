// GET /aftercare/[token]/kalender/[id] on BOOKING_HOST (PRIV-15, PR-70). See handler.ts.
import type { NextRequest } from "next/server";
import { appPool } from "../../../../../../modules/org/context/store";
import { handlePatientCalendarGet } from "./handler";

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string; id: string }> }) {
  return handlePatientCalendarGet(request, await appPool(), await params);
}
