// Cek Kondisi Online of the Halaman Pasien (VF-4, 0518): answers with up to four photos, so a form and not JSON. Same origin and same session as the page itself.
// The exported function takes the pool, so the tests run the real one.
import type pg from "pg";
import { NextResponse, type NextRequest } from "next/server";
import { logFailure } from "../../../../../../lib/log";
import { isSameBookingOrigin } from "../../../../../../lib/public-origin";
import { sendCheck } from "../../../../../../modules/clinical/online/checks";
import { FEEL, type Feel, RED } from "../../../../../../modules/clinical/online/words";
import { sessionCookie, TOKEN } from "../../../../../../modules/crm/aftercare/aftercare";
import { PatientPageError } from "../../../../../../modules/crm/patient-page/page";
import type { PageAnswer } from "../../../../../(public)/aftercare/[token]/labels";

const HEAD = { "cache-control": "private, no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow", "x-content-type-options": "nosniff" } as const;
const MAX_BODY = 9_500_000; // four photos of the page (2048 px) with room
const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REFUSED: Record<string, string> = {
  session: "Halaman ini sudah tertutup. Buka lagi dengan kode baru.",
  check_off: "Klinik sedang tidak menerima Cek Kondisi Online. Hubungi klinik.",
  check_unknown: "Cek ini untuk pasien yang sudah pernah diperiksa dokter klinik. Buat jadwal dulu.",
  check_age: "Untuk pasien di bawah 18 tahun, wali menghubungi klinik langsung.",
  check_waiting: "Cek Anda yang sebelumnya masih ditangani klinik. Bila makin parah, telepon klinik sekarang.",
  check_week: "Sudah tiga kali dalam seminggu. Hubungi klinik supaya diperiksa langsung.",
  sent_before: "Yang Anda kirim tadi sudah masuk, tetapi perubahan ini belum. Bila ada tanda bahaya, kirim sekali lagi dan telepon klinik sekarang.",
  check_consent: "Centang persetujuan dulu.",
  check_photos: "Lampirkan 1 sampai 4 foto wajah.",
  photo_cut: "Foto tidak terkirim utuh. Tekan Kirim ke Dokter sekali lagi. Bila tetap begitu, ambil ulang fotonya.",
  photo_type: "Foto tidak bisa dibaca. Ambil ulang atau pilih foto lain.",
};
const say = (body: PageAnswer & { red?: boolean }, status = 200) => NextResponse.json(body, { status, headers: HEAD });

export async function handleCheckPost(request: NextRequest, db: pg.Pool, env: Record<string, string | undefined> = process.env): Promise<NextResponse> {
  if (!isSameBookingOrigin(request, env)) return new NextResponse(null, { status: 403, headers: HEAD });
  const size = Number(request.headers.get("content-length") ?? 0);
  if (!(size > 0 && size <= MAX_BODY)) return say({ ok: false, error: "Foto terlalu besar. Kirim lebih sedikit foto." }, 413);
  const f = await request.formData().catch(() => null);
  const text = (k: string) => { const v = f?.get(k); return typeof v === "string" ? v.trim() : ""; };
  const token = text("token"), key = text("key"), rasa = text("rasa");
  const red = (f?.getAll("tanda") ?? []).filter((x): x is string => typeof x === "string");
  const files = (f?.getAll("foto") ?? []).filter((x): x is File => x instanceof File && x.size > 0);
  if (!f || !TOKEN.test(token) || !KEY.test(key)) return say({ ok: false, error: "Halaman ini perlu dimuat ulang. Muat ulang, lalu coba lagi." }, 400);
  if (!(rasa in FEEL) || !text("keluhan") || !text("sejak") || red.some((x) => !(x in RED))) return say({ ok: false, error: "Isian belum lengkap. Periksa lagi." });
  if (files.length > 4) return say({ ok: false, error: REFUSED.check_photos });
  try {
    const photos = await Promise.all(files.map(async (x) => Buffer.from(await x.arrayBuffer())));
    const isRed = await sendCheck(db, { token, session: request.cookies.get(sessionCookie(token))?.value ?? null }, key.toLowerCase(),
      { keluhan: text("keluhan"), sejak: text("sejak"), rasa: rasa as Feel, ...(text("produk") ? { produk: text("produk") } : {}), setuju: text("setuju") as "ya" }, red, photos);
    return say({ ok: true, red: isRed });
  } catch (e) {
    if (!(e instanceof PatientPageError)) {
      logFailure("patient_page: online check failed", e);
      return say({ ok: false, unsure: true, error: "Belum pasti terkirim. Coba lagi. Bila mendesak, telepon klinik." }, 500);
    }
    return say({ ok: false, error: REFUSED[e.reason ?? ""] ?? (e.code === "ERR_INVALID_INPUT" ? "Isian belum lengkap. Periksa lagi." : "Klinik sedang tidak menerima Cek Kondisi Online. Hubungi klinik."), again: e.code === "ERR_FORBIDDEN" || e.code === "ERR_VERSION_CONFLICT" && e.reason !== "sent_before" }); // sent_before: the form stays open with what she changed
  }
}
