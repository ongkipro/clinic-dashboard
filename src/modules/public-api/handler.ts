// The public API of a clinic (CLINIC-SITE.md 9, src/modules/public-api/openapi.json): what the clinic published, free times, and a booking that goes through the steps of
// our own form. It has no tables of clinic data: reads come from the published snapshot (public_site_by_slug and its live overlay), doctors from their
// consents, times and bookings from public_booking_* (0137). The key alone names the clinic (0431 public_api_open); a clinic named in a query or a
// body is refused. Every answer is built field by field here, so a new field of the snapshot is not published by accident.
import { isIP } from "node:net";
import type pg from "pg";
import { ipQuotaKey, publicClientIp, verifyTurnstile } from "../../lib/turnstile";
import { addDays, birthDate as birthDateOf, isDate, isSlot, todayJakarta } from "../public-site/booking/model";
import {
  bookingReference, configuredPublicBookingOtpPort, getPublicBookingCatalog, getPublicBookingSlots, hmacHex, maskBookingPhone, type PublicBookingOtpPort,
  requestPublicBookingOtp, resendPublicBookingOtp, sha256Hex, verifyPublicBookingOtpAndBook,
} from "../public-site/booking/db";
import { resolvePublicSiteBySlug } from "../public-site/db";
import { type PublicDoctorDto, resolvePublicDoctorsBySlug } from "../public-site/doctors/db";
import { type HostName, siteUrl, turnstileKeys } from "../public-site/hosts";
import type { Tariff } from "../public-site/rules/rules";
import type { PublicBranchDto, PublicSiteDto, PublicTreatmentDto } from "../public-site/snapshot";
import { KEY_RE, keySha } from "./keys";
import type { KeyKind, Scope } from "./labels";
import openapi from "./openapi.json";

type Env = Partial<Record<string, string | undefined>>;
type Deps = { env?: Env; otpPort?: PublicBookingOtpPort };
type Json = Record<string, unknown>;
type Opened =
  | { state: "unknown" | "off" }
  | { state: "ok"; id: string; kind: KeyKind; scopes: Scope[]; origins: string[]; slug: string; main: HostName; humanSlot: number | null };
type Key = Extract<Opened, { state: "ok" }>;

export const MAX_BODY = 8 * 1024;
// Calls in one minute (CLINIC-SITE.md 9.5): per key, and for a browser key also per visitor's address. Our own values, to be tuned after use.
type Class = "read" | "slots" | "bookings";
const LIMITS: Record<KeyKind, Record<Class, { key: number; visitor?: number }>> = {
  browser: { read: { key: 600, visitor: 60 }, slots: { key: 200, visitor: 20 }, bookings: { key: 600, visitor: 60 } }, // a browser key never writes; its tries are counted
  server: { read: { key: 300 }, slots: { key: 60 }, bookings: { key: 20 } },
};
const REFUSED_LIMIT = 30; // refused calls of one address in one minute

const TITLES: Record<string, [number, string]> = {
  ERR_INVALID_INPUT: [400, "Isian tidak benar"],
  ERR_UNAUTHENTICATED: [401, "Kunci tidak berlaku"],
  ERR_FORBIDDEN: [403, "Tidak diizinkan"],
  ERR_NOT_FOUND: [404, "Tidak ditemukan"],
  ERR_VERSION_CONFLICT: [409, "Keadaan sudah berubah"],
  ERR_IDEMPOTENCY_CONFLICT: [409, "Idempotency-Key sudah dipakai"],
  ERR_EXPIRED: [410, "Sudah berakhir"],
  ERR_OTP_MISMATCH: [422, "Kode salah"],
  ERR_RATE_LIMITED: [429, "Terlalu banyak permintaan"],
  ERR_UNAVAILABLE: [503, "Belum tersedia"],
};
type FieldNote = { name: string; message: string };
class Refusal extends Error {
  constructor(readonly code: keyof typeof TITLES, readonly detail: string, readonly more: { fields?: FieldNote[]; attempts_remaining?: number; retry?: number } = {}) {
    super(code);
  }
}
const NOT_FOUND = () => new Refusal("ERR_NOT_FOUND", "Data ini tidak ada atau tidak sedang diterbitkan.");
const wrong = (name: string, message: string) => new Refusal("ERR_INVALID_INPUT", message, { fields: [{ name, message }] });

const BASE_HEADERS = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  vary: "Origin",
};
const toMinuteEnd = () => 60 - new Date().getSeconds();

export async function handlePublicApi(request: Request, path: readonly string[], db: pg.Pool | null, deps: Deps = {}): Promise<Response> {
  const t0 = Date.now();
  const id = crypto.randomUUID();
  const headers = new Headers({ ...BASE_HEADERS, "x-request-id": id });
  if (request.method === "OPTIONS") {
    // The browser asks before it sends the key, so nothing can be decided here: only reading, and only the header of the key. Never cookies.
    const origin = request.headers.get("origin");
    if (origin) headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-methods", "GET");
    headers.set("access-control-allow-headers", "x-klinik-key");
    headers.set("access-control-max-age", "600");
    return new Response(null, { status: 204, headers });
  }
  let key: Key | undefined;
  let status = 200;
  let route = "unknown"; // the shape of the path, never a value somebody typed
  try {
    if (request.method === "GET" && path.length === 1 && path[0] === "openapi.json") {
      route = "openapi";
      return Response.json(openapi, { headers });
    }
    if (!db) throw new Refusal("ERR_UNAVAILABLE", "Layanan sedang tidak dapat dihubungi. Coba lagi sebentar lagi.");
    const env = deps.env ?? process.env;
    const at = OPERATIONS.find((o) => o.method === request.method && o.path.length === path.length && o.path.every((p, i) => p === "*" || p === path[i]));
    if (at) route = `/${at.path.join("/")}`;
    const ip = publicClientIp(request.headers, env);
    if (!ip) throw new Refusal("ERR_UNAVAILABLE", "Layanan sedang tidak dapat dihubungi. Coba lagi sebentar lagi.");
    key = await openKey(request, db, ip, env, headers);
    await limit(db, key, at?.cls ?? "read", ip, env, headers);
    if (!at) throw NOT_FOUND();
    if (at.scope === "bookings:write" && key.kind === "browser") throw new Refusal("ERR_FORBIDDEN", "Membuat janji hanya bisa dari server dengan kunci server.");
    if (!key.scopes.includes(at.scope)) throw new Refusal("ERR_FORBIDDEN", "Kunci ini tidak diberi hak untuk permintaan ini.");
    const site = await resolvePublicSiteBySlug(key.slug, db);
    if (site.state !== "published") throw NOT_FOUND();
    const c: Call = { db, key, site: site.dto, env, request, params: path.filter((_, i) => at.path[i] === "*"), query: new URL(request.url).searchParams, deps, url: (p) => siteUrl(key!.main, p, env) };
    for (const name of c.query.keys()) {
      if (!(at.query ?? []).includes(name)) throw wrong(name.slice(0, 40), "Parameter ini tidak dikenal. Klinik ditentukan oleh kunci, bukan oleh isian.");
      if (c.query.getAll(name).length > 1) throw wrong(name, "Isi parameter ini satu kali saja.");
    }
    const out = await at.run(c);
    status = at.ok ?? 200;
    return Response.json(out, { status, headers });
  } catch (e) {
    let r: Refusal;
    if (e instanceof Refusal) r = e;
    else {
      console.error("public_api_failed", route, e instanceof Error ? e.name : "unknown", (e as { code?: string }).code ?? "");
      r = new Refusal("ERR_UNAVAILABLE", "Layanan sedang tidak dapat dihubungi. Coba lagi sebentar lagi.");
    }
    const [http, title] = TITLES[r.code];
    status = http;
    const { retry, ...more } = r.more;
    if (retry) headers.set("retry-after", String(retry));
    headers.set("content-type", "application/problem+json");
    return new Response(JSON.stringify({ type: "about:blank", title, status: http, code: r.code, detail: r.detail, request_id: id, ...more }), { status: http, headers });
  } finally {
    // Route, status, key and time; never a name, a number, a code, a token, an address or the body.
    console.log(JSON.stringify({ event: "public_api", id, method: request.method, route, status, key: key?.id ?? null, ms: Date.now() - t0 }));
  }
}

async function openKey(request: Request, db: pg.Pool, ip: string, env: Env, headers: Headers): Promise<Key> {
  const browser = request.headers.get("x-klinik-key");
  const bearer = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
  const origin = request.headers.get("origin");
  // A refused call counts for its address only: a good key goes on working beside the broken site of another clinic on the same hosting address.
  const refuse = async (name: string[], code: "ERR_UNAUTHENTICATED" | "ERR_FORBIDDEN", detail: string): Promise<never> => {
    if ((await count(db, bucket(env, ...name, ipQuotaKey(ip)))) > REFUSED_LIMIT) throw new Refusal("ERR_RATE_LIMITED", "Terlalu banyak panggilan yang ditolak. Periksa kunci dan alamat situs.", { retry: toMinuteEnd() });
    throw new Refusal(code, detail);
  };
  const [kind, raw]: [KeyKind, string] | [null, null] = browser && !bearer && KEY_RE.browser.test(browser) ? ["browser", browser] : bearer && !browser && KEY_RE.server.test(bearer) ? ["server", bearer] : [null, null];
  const { rows } = kind ? await db.query<{ r: Opened }>(`select public.public_api_open($1) as r`, [keySha(raw)]) : { rows: [] };
  const k = rows[0]?.r;
  // One answer for no key, an unknown, an ended and a withdrawn one.
  if (!k || !raw || k.state === "unknown" || (k.state === "ok" && k.kind !== kind)) {
    return refuse(["unknown"], "ERR_UNAUTHENTICATED", "Kunci tidak ada, tidak dikenal, sudah berakhir, atau sudah dicabut.");
  }
  const mine = ["refused", keySha(raw)];
  if (k.state !== "ok") return refuse(mine, "ERR_FORBIDDEN", "Sambungan API klinik ini sedang tidak aktif.");
  if (k.kind === "server") {
    // Only a browser sends Origin: this key stands in a web page and is known to everybody who opens it.
    if (origin !== null) return refuse(mine, "ERR_FORBIDDEN", "Kunci server tidak boleh dipakai di halaman web. Cabut kunci ini dan buat yang baru.");
    return k;
  }
  if (origin === null || !k.origins.includes(origin)) return refuse(mine, "ERR_FORBIDDEN", "Alamat situs ini tidak ada di daftar alamat kunci.");
  headers.set("access-control-allow-origin", origin);
  headers.set("access-control-expose-headers", "RateLimit-Limit, RateLimit-Remaining, Retry-After, X-Request-Id");
  return k;
}

const bucket = (env: Env, ...parts: string[]) => hmacHex(`api-count:${parts.join(":")}`, env);
const count = async (db: pg.Pool, name: string) => (await db.query<{ n: number }>(`select public.public_api_count($1, 1) as n`, [name])).rows[0].n;

async function limit(db: pg.Pool, key: Key, cls: Class, ip: string, env: Env, headers: Headers): Promise<void> {
  const max = LIMITS[key.kind][cls];
  // The visitor's own count first: a flood from one address must not use up the count that all visitors of the page share.
  const checks: [string, number][] = [...(max.visitor ? [[bucket(env, key.id, cls, ipQuotaKey(ip)), max.visitor] as [string, number]] : []), [bucket(env, key.id, cls), max.key]];
  let left = Infinity;
  for (const [name, top] of checks) {
    const rest = top - (await count(db, name));
    if (rest < left) {
      left = rest;
      headers.set("ratelimit-limit", String(top));
      headers.set("ratelimit-remaining", String(Math.max(0, rest)));
    }
    if (rest < 0) throw new Refusal("ERR_RATE_LIMITED", "Batas permintaan per menit tercapai. Coba lagi sebentar lagi.", { retry: toMinuteEnd() });
  }
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
type Call = { db: pg.Pool; key: Key; site: PublicSiteDto; env: Env; request: Request; params: string[]; query: URLSearchParams; deps: Deps; url: (path: string) => string };
type Operation = { method: "GET" | "POST"; path: string[]; scope: Scope; cls: Class; query?: string[]; ok?: number; run: (c: Call) => Promise<unknown> | unknown };

const HANDLE = /^[a-z0-9][a-z0-9-]{0,127}$/;
const bySlug = <T extends { slug: string }>(list: readonly T[], slug: string): T => {
  const x = HANDLE.test(slug) ? list.find((r) => r.slug === slug) : undefined;
  if (!x) throw NOT_FOUND();
  return x;
};
const priceOf = (t: Tariff) => (t.kind === "amount" ? { type: "amount", amount: t.amount, currency: "IDR", text: t.text, note: t.note } : { type: "consultation", text: t.text });
const booking = (c: Call, q: Record<string, string>) => c.url(`/booking?${new URLSearchParams({ ...q, sumber: "web" })}`);

const branchOut = (c: Call, b: PublicBranchDto) => ({
  slug: b.slug, name: b.name, city: b.city, address: b.address, timezone: b.timezone, map_url: b.mapUrl, whatsapp: b.whatsapp,
  hours: b.hours.map((h) => ({ weekday: h.weekday, opens: h.opens, closes: h.closes })),
  closures: b.closures.map((x) => ({ date: x.date, opens: x.opens, closes: x.closes })),
  url: c.url(`/cabang/${b.slug}`), booking_url: booking(c, { cabang: b.slug }),
});
const treatmentOut = (c: Call, t: PublicTreatmentDto) => ({
  slug: t.slug, name: t.name, category: t.category, purpose: t.purpose, performed_by: t.performedBy, duration: t.duration, downtime: t.downtime, sessions: t.sessions,
  contraindications: t.contraindications, photo_url: t.heroPhoto && c.url(t.heroPhoto), photo_alt: t.heroAlt, caption: t.caption, price: priceOf(t.tariff),
  branches: t.branchTariffs.map((b) => ({ slug: b.branchSlug, price: priceOf(b.tariff) })), bookable: t.bookable,
  url: c.url(`/perawatan/${t.slug}`), booking_url: t.bookable ? booking(c, { layanan: t.slug }) : null,
});
const doctorOut = (c: Call, d: PublicDoctorDto) => ({
  slug: d.slug, name: d.name, title: d.title, schedule: d.scheduleSummary, focus_areas: d.focusAreas, photo_url: d.photoUrl && c.url(d.photoUrl), branches: d.branchSlugs,
  licences: d.sipNumbers.map((s) => ({ branch: s.branchSlug, number: s.sip })), url: c.url(`/dokter/${d.slug}`), booking_url: booking(c, { dokter: d.slug }),
});
const section = <T,>(on: boolean, list: T): T => {
  if (!on) throw NOT_FOUND(); // as the page of a section that the clinic does not show
  return list;
};
const treatments = (c: Call) => section(c.site.sections.treatments, c.site.treatments);
const doctors = async (c: Call) => section(c.site.sections.doctors, c.site.sections.doctors ? await resolvePublicDoctorsBySlug(c.key.slug, c.db) : []);
const branches = (c: Call) => section(c.site.sections.branches, c.site.branches);

const need = (c: Call, name: string, message: string): string => {
  const v = c.query.get(name);
  if (!v || !HANDLE.test(v)) throw wrong(name, message);
  return v;
};
async function catalogue(c: Call) {
  const cat = await getPublicBookingCatalog(c.db, c.key.slug);
  if (cat.state !== "open") throw NOT_FOUND();
  const t = bySlug(cat.treatments, need(c, "treatment", "Isi dengan slug perawatan."));
  const b = bySlug(cat.branches, need(c, "branch", "Isi dengan slug cabang."));
  if (!t.branchSlugs.includes(b.slug)) throw NOT_FOUND();
  return { t, b };
}
const privacyVersion = (c: Call) => c.site.legalPages["kebijakan-privasi"].version;

async function slots(c: Call) {
  const { t, b } = await catalogue(c);
  const from = c.query.get("date") ?? "";
  if (!isDate(from) || from < "2000" || from > "2200") throw wrong("date", "Isi dengan tanggal berbentuk 2027-01-31.");
  const days = c.query.get("days") ?? "1";
  if (!/^[1-7]$/.test(days)) throw wrong("days", "Isi dengan angka 1 sampai 7.");
  const doctor = c.query.has("doctor") ? need(c, "doctor", "Isi dengan slug dokter.") : null;
  const out = [];
  for (let i = 0; i < Number(days); i++) {
    const date = addDays(from, i);
    const r = await getPublicBookingSlots(c.db, { slug: c.key.slug, treatmentSlug: t.slug, branchSlug: b.slug, date, doctorSlug: doctor });
    if (r.state !== "open") throw NOT_FOUND();
    out.push({ date, slots: r.slots.map((s) => ({ starts_at: s.startsAt, local_time: s.localTime })) });
  }
  return { treatment: t.slug, branch: b.slug, doctor, timezone: b.timezone, days: out };
}

async function terms(c: Call) {
  const { t, b } = await catalogue(c);
  const deposit = t.dpRequired && b.dpBooking && t.dpAmount && b.dpTerms ? { amount: t.dpAmount, currency: "IDR", new_patients_only: t.dpNewOnly === true, terms: b.dpTerms.replace("{jumlah}", new Intl.NumberFormat("id-ID").format(t.dpAmount)) } : null;
  return {
    treatment: t.slug, branch: b.slug, duration_minutes: t.durationMin, deposit,
    privacy: { version: privacyVersion(c), url: c.url("/kebijakan-privasi") }, cancellation_url: c.url("/kebijakan-pembatalan"), terms_url: c.url("/syarat-ketentuan"),
    code: { digits: 6, valid_minutes: 5, attempts: 5, resend_after_seconds: 60 },
    human_check_site_key: c.key.humanSlot === null ? null : turnstileKeys(c.key.humanSlot, c.env).siteKey,
  };
}

// ── Booking: the same three steps as our form, one Idempotency-Key per step ──────────────────────────────────────────────────────────
async function readBody(c: Call, allowed: readonly string[]): Promise<Json> {
  if (!/^application\/json\s*(;\s*charset=utf-8\s*)?$/i.test(c.request.headers.get("content-type") ?? "")) throw new Refusal("ERR_INVALID_INPUT", "Kirim isi sebagai application/json.");
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of (c.request.body ?? []) as AsyncIterable<Uint8Array>) {
    if ((size += part.byteLength) > MAX_BODY) throw new Refusal("ERR_INVALID_INPUT", "Isi permintaan lebih dari 8 KB.");
    parts.push(part);
  }
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)));
  } catch {
    throw new Refusal("ERR_INVALID_INPUT", "Isi permintaan bukan JSON yang benar.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Refusal("ERR_INVALID_INPUT", "Isi permintaan harus satu objek JSON.");
  const extra = Object.keys(body).filter((k) => !allowed.includes(k));
  if (extra.length > 0) {
    throw new Refusal("ERR_INVALID_INPUT", "Ada isian yang tidak dikenal. Klinik ditentukan oleh kunci, bukan oleh isian.", { fields: extra.slice(0, 10).map((k) => ({ name: k.slice(0, 40), message: "Isian ini tidak dikenal." })) });
  }
  return body as Json;
}

type Claim = { id: string } | { answer: Json };
const BUSY = () => new Refusal("ERR_IDEMPOTENCY_CONFLICT", "Permintaan yang sama sedang diproses. Kirim lagi dengan Idempotency-Key yang sama setelah 5 detik. Pakai yang baru hanya bila setelah satu menit masih begini.", { retry: 5 });
async function claim(c: Call, call: "request" | "code" | "confirm", body: Json, intentOf: (idem: string) => string, version: number | null): Promise<Claim & { token: string; idem: string }> {
  const idem = c.request.headers.get("idempotency-key") ?? "";
  if (!/^[\x21-\x7e]{16,128}$/.test(idem)) throw wrong("Idempotency-Key", "Kirim header Idempotency-Key berisi 16 sampai 128 huruf atau angka, baru untuk tiap langkah.");
  const token = intentOf(idem);
  const sorted = JSON.stringify(Object.entries(body).sort(([a], [b]) => (a < b ? -1 : 1)));
  const ask = async () => (await c.db.query<{ r: { state: "new"; id: string } | { state: "busy"; id: string; stale: boolean } | { state: "done"; answer: Json } | { state: "conflict" | "gone" } }>(
    `select public.public_api_claim($1, $2, $3, $4, $5, $6) as r`, [c.key.id, call, sha256Hex(`idem:${idem}`), hmacHex(`api-body:${call}:${sorted}`, c.env), sha256Hex(`intent:${token}`), version])).rows[0].r;
  let r = await ask();
  // The same step sent twice at once: the second waits for the answer of the first and never runs beside it.
  for (let i = 0; i < 10 && r.state === "busy" && !r.stale; i++) {
    await new Promise((done) => setTimeout(done, 300));
    r = await ask();
  }
  switch (r.state) {
    case "new": return { id: r.id, token, idem };
    case "busy":
      // A run that died left no answer. Only the confirmation may be done again: the database repeats a finished booking and never makes a second.
      if (call !== "confirm" || !r.stale) throw BUSY();
      return { id: r.id, token, idem };
    case "done": return { answer: r.answer, token, idem };
    case "conflict": throw new Refusal("ERR_IDEMPOTENCY_CONFLICT", "Idempotency-Key ini sudah dipakai untuk isian lain. Pakai yang baru.");
    case "gone": throw GONE();
  }
}
const GONE = () => new Refusal("ERR_EXPIRED", "Permintaan janji ini sudah berakhir. Mulai lagi dari memilih waktu.");
const SEND_FAILED = () => new Refusal("ERR_UNAVAILABLE", "Kode belum bisa dikirim. Coba lagi dengan Idempotency-Key baru, atau minta pasien menghubungi klinik.");
const remember = (c: Call, id: string, answer: Json | null) => c.db.query(`select public.public_api_answer($1, $2::jsonb)`, [id, answer && JSON.stringify(answer)]);

/** Runs the first call of an Idempotency-Key. A refusal that left nothing behind gives the key back, so the same call may be tried again. */
async function first(c: Call, id: string, fn: () => Promise<Json>): Promise<Json> {
  let answer: Json;
  try {
    answer = await fn();
  } catch (e) {
    await remember(c, id, null).catch(() => {});
    throw e instanceof Refusal ? e : refusalOf(e);
  }
  await remember(c, id, answer);
  return answer;
}
const FIELD_OF: Record<string, [string, string]> = {
  doctor_unavailable: ["doctor", "Dokter ini tidak bisa dipilih di cabang ini."], online_window: ["starts_at", "Waktu ini di luar masa booking online."],
  invalid_name: ["name", "Isi nama 2 sampai 120 huruf."], invalid_birth_date: ["birth_date", "Isi tanggal lahir yang benar."],
  invalid_sex: ["sex", "Isi female atau male."], invalid_phone: ["whatsapp", "Isi nomor WhatsApp Indonesia yang benar."],
};
// The stable words that public_booking_* raise ("ERR_CODE: reason").
function refusalOf(e: unknown): unknown {
  const [, code, reason] = /^(ERR_[A-Z_]+)(?:: (\w+))?/.exec((e as { message?: string })?.message ?? "") ?? [];
  if (code === "ERR_RATE_LIMITED") {
    return reason === "resend_cooldown" ? new Refusal("ERR_RATE_LIMITED", "Kode baru bisa diminta 60 detik setelah kode terakhir.", { retry: 60 })
      : new Refusal("ERR_RATE_LIMITED", "Terlalu banyak permintaan kode. Coba lagi nanti.", { retry: 900 });
  }
  if (code === "ERR_VERSION_CONFLICT") {
    return new Refusal("ERR_VERSION_CONFLICT", reason === "hold_exists" ? "Nomor ini masih punya janji yang menunggu uang muka."
      : reason === "intent_already_used" ? "Permintaan janji ini sudah selesai." : "Waktu ini sudah terisi. Pilih waktu lain.");
  }
  if (code === "ERR_NOT_FOUND") return NOT_FOUND(); // the treatment or the doctor left the site between code and confirmation
  if (code === "ERR_INVALID_INPUT") return reason && FIELD_OF[reason] ? wrong(...FIELD_OF[reason]) : new Refusal("ERR_INVALID_INPUT", "Periksa lagi isiannya.");
  if (code === "ERR_GATE_CLOSED" || (e as { message?: string })?.message?.includes("real_patient_gate")) return new Refusal("ERR_UNAVAILABLE", "Klinik ini belum menerima janji online.");
  return e;
}

const REQUEST_FIELDS = ["treatment", "branch", "starts_at", "doctor", "name", "whatsapp", "birth_date", "sex", "privacy_version", "human_check", "visitor_ip", "promo_wish"] as const;
async function requestBooking(c: Call) {
  const slot = c.key.humanSlot;
  if (slot === null) throw new Refusal("ERR_FORBIDDEN", "Pemeriksaan manusia untuk alamat situs ini belum disiapkan KlinikMu.");
  const b = await readBody(c, REQUEST_FIELDS);
  const fields: FieldNote[] = [];
  const check = (name: string, ok: boolean, message: string) => void (ok || fields.push({ name, message }));
  const text = (k: string) => (typeof b[k] === "string" ? (b[k] as string).trim() : "");
  const phone = /^(?:\+?62|0)(8\d{7,12})$/.exec(text("whatsapp").replace(/[\s().-]/g, ""));
  const born = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text("birth_date"));
  const birth = born && birthDateOf(born[3], born[2], born[1], todayJakarta());
  const sex = text("sex");
  check("treatment", HANDLE.test(text("treatment")), "Isi dengan slug perawatan.");
  check("branch", HANDLE.test(text("branch")), "Isi dengan slug cabang.");
  check("doctor", b.doctor === undefined || b.doctor === null || HANDLE.test(text("doctor")), "Isi dengan slug dokter, atau kosongkan.");
  check("starts_at", isSlot(text("starts_at")), "Isi dengan starts_at dari daftar jam kosong.");
  check("name", !/\p{Cc}/u.test(text("name")) && text("name").length >= 2 && text("name").length <= 120, FIELD_OF.invalid_name[1]);
  check("whatsapp", phone !== null, FIELD_OF.invalid_phone[1]);
  check("birth_date", Boolean(birth), FIELD_OF.invalid_birth_date[1]);
  check("sex", sex === "female" || sex === "male", FIELD_OF.invalid_sex[1]);
  check("privacy_version", Number.isSafeInteger(b.privacy_version) && (b.privacy_version as number) > 0 && (b.privacy_version as number) <= 2_147_483_647, "Isi dengan versi kebijakan privasi yang dibaca pasien.");
  check("human_check", typeof b.human_check === "string" && b.human_check.length <= 2048, "Isi dengan token pemeriksaan manusia dari halaman Anda.");
  check("visitor_ip", isIP(text("visitor_ip")) !== 0, "Isi dengan alamat IP pengunjung.");
  check("promo_wish", b.promo_wish === undefined || typeof b.promo_wish === "boolean", "Isi true atau false.");
  if (fields.length > 0 || !phone || !birth || (sex !== "female" && sex !== "male")) throw new Refusal("ERR_INVALID_INPUT", "Periksa lagi isian yang ditandai.", { fields });
  const phoneE164 = `+62${phone[1]}`;
  // The handle of this request is made of our secret, the key and the Idempotency-Key: a repeat finds the same request and sends no second code.
  const got = await claim(c, "request", b, (idem) => hmacHex(`api-intent:${c.key.id}:${idem}`, c.env), b.privacy_version as number);
  const answer = "answer" in got ? got.answer : await first(c, got.id, async () => {
    if (b.privacy_version !== privacyVersion(c)) throw new Refusal("ERR_VERSION_CONFLICT", "Kebijakan privasi klinik sudah diperbarui. Tampilkan versi yang baru, lalu minta persetujuan lagi.");
    const hosts = c.key.origins.map((o) => new URL(o).hostname);
    if (!(await verifyTurnstile(b.human_check as string, text("visitor_ip"), hosts, c.env, turnstileKeys(slot, c.env).secret))) throw wrong("human_check", "Pemeriksaan manusia gagal atau sudah lewat. Ulangi di halaman Anda.");
    const r = await requestPublicBookingOtp(c.db, {
      slug: c.key.slug, treatmentSlug: text("treatment"), branchSlug: text("branch"), slotStartIso: text("starts_at"), doctorSlug: text("doctor") || null, sourceTag: "situs-web", phoneE164,
      patientName: text("name"), birthDate: birth, sex, otpCode: sixDigits(), intentToken: got.token,
      // The address is what this clinic's server says, so it counts for this clinic alone: nobody can use up the count of a visitor elsewhere.
      clientIp: `${ipQuotaKey(text("visitor_ip"))} api:${c.key.slug}`, promoWish: b.promo_wish === true,
    }, c.env as Partial<Record<string, string>>, port(c));
    if (r.state === "not_found") throw NOT_FOUND();
    return r.state === "otp_sent" ? { state: r.state, expiresAt: r.expiresAt } : { state: r.state };
  });
  if (answer.state !== "otp_sent") throw SEND_FAILED();
  return { booking_token: got.token, code_expires_at: answer.expiresAt, sent_to: maskBookingPhone(phoneE164) };
}
const sixDigits = () => String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
const port = (c: Call) => c.deps.otpPort ?? configuredPublicBookingOtpPort(c.env as Partial<Record<string, string>>);

const TOKEN = /^[0-9a-f]{64}$/;
const tokenOf = (b: Json): string => {
  if (typeof b.booking_token !== "string" || !TOKEN.test(b.booking_token)) throw wrong("booking_token", "Isi dengan booking_token dari langkah pertama.");
  return b.booking_token;
};

async function sendAgain(c: Call) {
  const b = await readBody(c, ["booking_token"]);
  const token = tokenOf(b);
  const got = await claim(c, "code", b, () => token, null);
  const answer = "answer" in got ? got.answer : await first(c, got.id, async () => {
    const r = await resendPublicBookingOtp(c.db, { slug: c.key.slug, intentToken: token, newOtpCode: sixDigits(), clientIp: "" }, c.env as Partial<Record<string, string>>, port(c));
    return r.state === "otp_sent" ? { state: r.state, expiresAt: r.expiresAt } : { state: r.state };
  });
  if (answer.state === "send_failed") throw SEND_FAILED();
  if (answer.state !== "otp_sent") throw GONE();
  return { code_expires_at: answer.expiresAt };
}

async function confirmBooking(c: Call) {
  const b = await readBody(c, ["booking_token", "code"]);
  const token = tokenOf(b);
  if (typeof b.code !== "string" || !/^[0-9]{6}$/.test(b.code)) throw wrong("code", "Isi dengan 6 angka kode dari WhatsApp.");
  const got = await claim(c, "confirm", b, () => token, null);
  // The database repeats a finished booking by this command key (0137), so an answer that got lost on the way is found again without a second booking.
  const commandKey = `pubapi:${sha256Hex(`${c.key.id}:${token}:${got.idem}`).slice(0, 32)}`;
  const answer = "answer" in got ? got.answer : await first(c, got.id, async () => {
    const r = await verifyPublicBookingOtpAndBook(c.db, { slug: c.key.slug, intentToken: token, otpCode: b.code as string, commandKey }, c.env as Partial<Record<string, string>>);
    if (r.state === "not_found") throw NOT_FOUND();
    if (r.state === "otp_mismatch") return { state: r.state, attemptsRemaining: r.attemptsRemaining };
    if (r.state === "confirmed" || r.state === "held") return { state: r.state, startsAt: r.startsAt, endsAt: r.endsAt, holdUntil: r.holdUntil, reference: bookingReference(c.key.slug, r.startsAt, commandKey) };
    return { state: r.state };
  });
  if (answer.state === "otp_mismatch") throw new Refusal("ERR_OTP_MISMATCH", "Kode belum cocok. Periksa lagi kode dari WhatsApp.", { attempts_remaining: answer.attemptsRemaining as number });
  if (answer.state !== "confirmed" && answer.state !== "held") throw GONE();
  return { status: answer.state, reference: answer.reference, starts_at: answer.startsAt, ends_at: answer.endsAt, hold_until: answer.state === "held" ? answer.holdUntil : null };
}

const read = (path: string[], run: Operation["run"]): Operation => ({ method: "GET", path, scope: "site:read", cls: "read", run });
const write = (path: string[], ok: number, run: Operation["run"]): Operation => ({ method: "POST", path, scope: "bookings:write", cls: "bookings", ok, run });
export const OPERATIONS: readonly Operation[] = [
  read(["site"], (c) => ({
    name: c.site.brand, tagline: c.site.oneLine, logo_url: c.site.logo ? c.url(c.site.logo) : null, cover_url: c.site.heroPhoto && c.url(c.site.heroPhoto),
    url: c.url("/"), booking_url: booking(c, {}), sections: { treatments: c.site.sections.treatments, branches: c.site.sections.branches, doctors: c.site.sections.doctors },
    legal: Object.values(c.site.legalPages).map((p) => ({ kind: p.kind, version: p.version, url: c.url(`/${p.kind}`) })), published_at: c.site.builtAt,
  })),
  read(["branches"], (c) => ({ data: branches(c).map((b) => branchOut(c, b)) })),
  read(["branches", "*"], (c) => branchOut(c, bySlug(branches(c), c.params[0]))),
  read(["treatments"], (c) => ({ data: treatments(c).map((t) => treatmentOut(c, t)) })),
  read(["treatments", "*"], (c) => treatmentOut(c, bySlug(treatments(c), c.params[0]))),
  read(["doctors"], async (c) => ({ data: (await doctors(c)).map((d) => doctorOut(c, d)) })),
  read(["doctors", "*"], async (c) => doctorOut(c, bySlug(await doctors(c), c.params[0]))),
  { method: "GET", path: ["slots"], scope: "slots:read", cls: "slots", query: ["treatment", "branch", "date", "days", "doctor"], run: slots },
  { method: "GET", path: ["booking-terms"], scope: "slots:read", cls: "slots", query: ["treatment", "branch"], run: terms },
  write(["bookings"], 202, requestBooking),
  write(["bookings", "code"], 202, sendAgain),
  write(["bookings", "confirm"], 201, confirmBooking),
];
