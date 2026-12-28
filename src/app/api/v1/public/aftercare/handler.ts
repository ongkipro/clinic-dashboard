// Public aftercare OTP request & verification handler (PR-70, ARCH-3, DEC-117 Rows 1/7), and the commands of the Halaman Pasien (VF-3, 0507): each checks
// the session of its own link again in the database.
// Separated from route.ts so Next.js route exports remain strictly HTTP methods while tests
// exercise the real handler with injected pool/env/port.
import type pg from "pg";
import { NextResponse, type NextRequest } from "next/server";
import { isSameBookingOrigin } from "../../../../../lib/public-origin";
import { sendAftercareOtp, sessionCookie, TOKEN, verifyAftercareOtp } from "../../../../../modules/crm/aftercare/aftercare";
import { configuredInboxPort } from "../../../../../modules/messaging/cloud/cloud";
import type { InboxPort } from "../../../../../modules/messaging/inbox/port";
import { askClinic, askProducts, cancelVisit, confirmVisit, freeTimes, leavePage, moveVisit, PatientPageError, payDeposit, practicePaid, sendAnswers, type Answers, type Ask } from "../../../../../modules/crm/patient-page/page";
import { logFailure } from "../../../../../lib/log";
import type { OtpState, PageAnswer } from "../../../../(public)/aftercare/[token]/labels";
import { FORM_MAX, limitedBody } from "../../../../../lib/limited-body";

const SEC_HEADERS = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
  "x-content-type-options": "nosniff",
} as const;

const SEND_COPY: Record<string, { error: string; blocked?: boolean }> = {
  not_found: { error: "Tautan ini tidak dikenali. Minta tautan baru ke klinik.", blocked: true },
  link_expired: { error: "Tautan ini sudah kedaluwarsa. Minta tautan baru ke klinik.", blocked: true },
  ended: { error: "Tautan ini sudah tidak berlaku. Minta tautan baru ke klinik.", blocked: true },
  otp_locked: { error: "Terlalu banyak percobaan. Coba lagi dalam 15 menit atau hubungi klinik.", blocked: true },
  rate_limited: { error: "Kode sudah dikirim beberapa kali. Tunggu beberapa menit, lalu coba lagi." },
  number_not_sending: { error: "Kode tidak dapat dikirim saat ini. Minta kode baru ke klinik.", blocked: true },
  send_failed: { error: "Kode belum terkirim. Coba lagi." },
};

const VERIFY_COPY: Record<string, { error: string; blocked?: boolean }> = {
  not_found: SEND_COPY.not_found,
  link_expired: SEND_COPY.link_expired,
  ended: SEND_COPY.ended,
  otp_locked: SEND_COPY.otp_locked,
  otp_expired: { error: "Kode sudah kedaluwarsa atau sudah dipakai. Minta kode baru." },
  otp_invalid: { error: "Kode salah." },
};

// What a refusal says on the page. A reason that is not here falls to its code.
const REFUSED: Record<string, string> = {
  session: "Halaman ini sudah tertutup. Buka lagi dengan kode baru.",
  not_scheduled: "Jadwal ini sudah berubah. Lihat keadaan terbarunya di halaman ini.",
  ask_deposit: "Jadwal ini memakai DP, jadi klinik yang mengubahnya. Kirim permintaan ke klinik.",
  ask_late: "Batas mengubah sendiri sudah lewat. Kirim permintaan ke klinik.",
  hold_expired: "Batas membayar DP sudah lewat, jamnya sudah dilepas. Buat janji lagi atau hubungi klinik.",
  pay_off: "DP belum bisa dibayar di halaman ini. Hubungi klinik.",
  slot_taken: "Jam itu baru saja terisi. Pilih jam lain.",
  patient_overlap: "Anda sudah punya jadwal lain di jam itu. Pilih jam lain.",
  service_gone: "Layanan ini sedang tidak dibuka. Kirim permintaan ke klinik.",
  start: "Jam itu tidak bisa dipilih. Pilih jam lain.",
  asked_already: "Permintaan untuk jadwal ini sudah terkirim. Klinik akan menghubungi Anda.",
  too_many: "Sudah ada beberapa pesan Anda yang menunggu. Untuk hal mendesak, telepon klinik.",
  sent_before: "Yang Anda kirim tadi sudah masuk, tetapi perubahan ini belum. Periksa isiannya, lalu kirim sekali lagi.",
  no_appointment: "Pertanyaan ini diisi saat ada jadwal berikutnya.",
  note: "Tulis dulu pesan Anda, paling sedikit 3 huruf.",
  wish_on: "Tanggal itu tidak bisa dipilih.",
  items: "Pilih dulu produknya, masing-masing 1 sampai 5 buah.",
  product_gone: "Ada produk yang sudah tidak bisa diminta di cabang itu. Lihat daftar terbarunya di halaman ini.",
  product_waiting: "Permintaan produk Anda sebelumnya masih menunggu klinik.",
};
const refusal = (e: PatientPageError) =>
  REFUSED[e.reason ?? ""] ?? (e.code === "ERR_NOT_FOUND" ? "Jadwal ini tidak ditemukan. Muat ulang halaman." : e.code === "ERR_INVALID_INPUT" ? "Isian belum lengkap. Periksa lagi." : "Klinik sedang tidak menerima perubahan lewat halaman ini. Hubungi klinik.");

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A day of the calendar: 2026-02-31 is none (JavaScript would read it as 3 March, the database refuses it). */
const isDay = (s: string) => /^2\d{3}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const text = (x: unknown) => (typeof x === "string" ? x.trim() : "");
/** The command a request asks for; null: not one of these, or not in its form. */
function command(db: pg.Pool, who: { token: string; session: string | null }, action: string, b: Record<string, unknown>): null | (() => Promise<Partial<PageAnswer>>) {
  const id = text(b.appointment), key = text(b.key);
  const mine = ID.test(id), keyed = ID.test(key);
  if (b.date !== undefined && b.date !== null && b.date !== "" && !isDay(text(b.date))) return null; // a day that is typed and is none is refused, never left out
  if (action === "confirm" && mine) return async () => { await confirmVisit(db, who, id); return {}; };
  if (action === "cancel" && mine) return async () => { await cancelVisit(db, who, id); return {}; };
  if (action === "pay" && mine) return async () => { await payDeposit(db, who, id); return {}; };
  if (action === "practice_paid" && ID.test(text(b.charge))) return async () => { await practicePaid(db, who, text(b.charge)); return {}; };
  if (action === "slots" && mine && isDay(text(b.date))) return async () => ({ slots: await freeTimes(db, who, id, text(b.date)) });
  if (action === "move" && mine && !Number.isNaN(Date.parse(text(b.start)))) return async () => { await moveVisit(db, who, id, text(b.start)); return {}; };
  if (action === "ask" && keyed && ["pindah", "batal", "tanya", "keluhan"].includes(text(b.kind))) {
    const ask = { kind: text(b.kind) as Ask["kind"], ...(mine ? { appointment_id: id } : {}), ...(text(b.date) ? { wish_on: text(b.date) } : {}), ...(["pagi", "siang", "sore"].includes(text(b.part)) ? { wish_part: text(b.part) } : {}), ...(text(b.note) ? { note: text(b.note) } : {}) };
    return async () => { await askClinic(db, who, key, ask); return {}; };
  }
  if (action === "products" && keyed && ID.test(text(b.branch)) && Array.isArray(b.items) && b.items.length <= 10) {
    const items = b.items.map((x: unknown) => { const i = (x ?? {}) as Record<string, unknown>; return { item_id: text(i.item), quantity: i.quantity as number }; });
    if (items.some((i) => !ID.test(i.item_id) || !Number.isInteger(i.quantity))) return null;
    const ask = { branch_id: text(b.branch), items, ...(text(b.date) ? { wish_on: text(b.date) } : {}), ...(text(b.note) ? { note: text(b.note) } : {}) };
    return async () => { await askProducts(db, who, key, ask); return {}; };
  }
  if (action === "answers" && keyed && b.answers && typeof b.answers === "object" && !Array.isArray(b.answers)) return async () => { await sendAnswers(db, who, key, b.answers as Answers); return {}; };
  return null;
}

export async function handleAftercarePost(
  request: NextRequest,
  db: pg.Pool,
  opts: { env?: Record<string, string | undefined>; port?: InboxPort } = {},
): Promise<NextResponse> {
  const env = opts.env ?? process.env;
  if (!isSameBookingOrigin(request, env)) {
    return new NextResponse(null, { status: 403, headers: SEC_HEADERS });
  }
  const mediaType = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (mediaType !== "application/json") {
    return NextResponse.json({ step: "send", error: "Halaman ini perlu dimuat ulang. Muat ulang, lalu coba lagi." } satisfies OtpState, {
      status: 415,
      headers: SEC_HEADERS,
    });
  }
  const sent = await limitedBody(request, FORM_MAX);
  if (!sent) return new NextResponse(null, { status: 413, headers: SEC_HEADERS });
  const body = (await sent.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ step: "send", error: "Halaman ini perlu dimuat ulang. Muat ulang, lalu coba lagi." } satisfies OtpState, {
      status: 400,
      headers: SEC_HEADERS,
    });
  }
  const action = typeof body.action === "string" ? body.action : "";
  const token = typeof body.token === "string" ? body.token : "";
  if (!TOKEN.test(token)) {
    return NextResponse.json({ step: "send", ...SEND_COPY.not_found } satisfies OtpState, { headers: SEC_HEADERS });
  }

  // path "/": the page and this address both read it; the host serves nothing else that does
  const cookie = { httpOnly: true, sameSite: "lax", path: "/", secure: env.APP_URL?.startsWith("https://") ?? env.NODE_ENV === "production" } as const;

  if (action === "send") {
    const name = (env.TRUSTED_IP_HEADER ?? "x-real-ip").toLowerCase();
    const ip = (/^[a-z0-9-]{1,64}$/.test(name) ? request.headers.get(name) : null) ?? "unknown";
    const r = await sendAftercareOtp(db, token, ip, { port: opts.port ?? configuredInboxPort() });
    const out: OtpState = r.ok ? { step: "code", message: "Kode verifikasi dikirim." } : { step: "send", ...SEND_COPY[r.reason] };
    return NextResponse.json(out, { headers: SEC_HEADERS });
  }

  if (action === "verify") {
    const code = String(body.code ?? "").replace(/\s+/g, "");
    if (!/^[0-9]{6}$/.test(code)) {
      return NextResponse.json({ step: "code", error: "Masukkan 6 angka kode verifikasi." } satisfies OtpState, {
        headers: SEC_HEADERS,
      });
    }
    const r = await verifyAftercareOtp(db, token, code);
    if (!r.ok) {
      const c = VERIFY_COPY[r.reason];
      const left = r.reason === "otp_invalid" && r.attempts_remaining != null ? ` Sisa ${r.attempts_remaining} percobaan.` : "";
      return NextResponse.json(
        { step: r.reason === "otp_expired" ? "send" : "code", error: c.error + left, blocked: c.blocked } satisfies OtpState,
        { headers: SEC_HEADERS },
      );
    }
    const res = NextResponse.json({ step: "done", message: "Identitas terverifikasi." } satisfies OtpState, {
      headers: SEC_HEADERS,
    });
    res.cookies.set(sessionCookie(token), r.sessionToken, { ...cookie, maxAge: r.seconds });
    return res;
  }

  if (action === "leave") {
    await leavePage(db, { token, session: request.cookies.get(sessionCookie(token))?.value ?? null }).catch((e) => { if (!(e instanceof PatientPageError)) logFailure("patient_page: leave failed", e); });
    const res = NextResponse.json({ ok: true } satisfies PageAnswer, { headers: SEC_HEADERS });
    res.cookies.set(sessionCookie(token), "", { ...cookie, maxAge: 0 });
    return res;
  }
  const run = command(db, { token, session: request.cookies.get(sessionCookie(token))?.value ?? null }, action, body);
  if (run) {
    try {
      return NextResponse.json({ ok: true, ...(await run()) } satisfies PageAnswer, { headers: SEC_HEADERS });
    } catch (e) {
      if (!(e instanceof PatientPageError)) {
        logFailure("patient_page: command failed", e);
        return NextResponse.json({ ok: false, unsure: true, error: "Belum pasti tersimpan. Coba lagi sebentar lagi." } satisfies PageAnswer, { status: 500, headers: SEC_HEADERS });
      }
      return NextResponse.json({ ok: false, error: refusal(e), again: e.code === "ERR_FORBIDDEN" || e.code === "ERR_VERSION_CONFLICT" } satisfies PageAnswer, { headers: SEC_HEADERS });
    }
  }

  return NextResponse.json({ step: "send", error: "Aksi tidak dikenali." } satisfies OtpState, {
    status: 400,
    headers: SEC_HEADERS,
  });
}
