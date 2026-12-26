// The answer to the one question on the receipt (0597): same origin, the word of the address and a number from 1 to 5, nothing else.
// The exported function takes the pool, so the tests run the real one.
import type pg from "pg";
import { NextResponse, type NextRequest } from "next/server";
import { CommandError } from "../../../../../../lib/command";
import { logFailure } from "../../../../../../lib/log";
import { isSameBookingOrigin } from "../../../../../../lib/public-origin";
import { answerSurvey, type SurveyScore } from "../../../../../../modules/crm/surveys/surveys";
import { limitedBody } from "../../../../../../lib/limited-body";

const HEAD = { "cache-control": "private, no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow", "x-content-type-options": "nosniff" } as const;
const say = (body: { ok: boolean; error?: string }, status = 200) => NextResponse.json(body, { status, headers: HEAD });
const REFUSED: Record<string, string> = {
  not_found: "Tautan ini tidak dikenali. Pindai lagi kode di struk Anda.",
  over: "Waktu memberi nilai untuk kunjungan ini sudah lewat.",
  early: "Nilai bisa diberikan setelah perawatan Anda selesai. Buka lagi tautan ini nanti.",
};

export async function handleScorePost(request: NextRequest, db: pg.Pool, env: Record<string, string | undefined> = process.env): Promise<NextResponse> {
  if (!isSameBookingOrigin(request, env)) return new NextResponse(null, { status: 403, headers: HEAD });
  const sent = await limitedBody(request, 1024);
  if (!sent) return new NextResponse(null, { status: 413, headers: HEAD });
  const b = (await sent.json().catch(() => null)) as { token?: unknown; score?: unknown } | null;
  if (typeof b?.token !== "string" || !Number.isInteger(b.score) || (b.score as number) < 1 || (b.score as number) > 5) return say({ ok: false, error: "Pilih dulu nilainya, 1 sampai 5." }, 400);
  try {
    const state = await answerSurvey(db, b.token, b.score as SurveyScore);
    return state === "answered" ? say({ ok: true }) : say({ ok: false, error: REFUSED[state] ?? REFUSED.not_found });
  } catch (e) {
    if (e instanceof CommandError) return say({ ok: false, error: "Klinik sedang tidak menerima nilai lewat halaman ini." });
    logFailure("survey: answer by link failed", e);
    return say({ ok: false, error: "Belum pasti terkirim. Coba lagi sebentar lagi." }, 500);
  }
}
