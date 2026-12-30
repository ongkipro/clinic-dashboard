"use server";
// Pesan actions (UX-17; T-090): Balas, Pilih Templat, Tugaskan, Ambil, Arahkan ke Cabang, Cocokkan Pasien (POST search, PR-76), Selesai /
// Buka Lagi; Templat: Simpan Draf, Sinkronkan dari Meta. Each refuses a
// form rendered in another context first (HYG-009 B2-1), carries the form's idempotency key where the command is keyed (rotated after a
// database answer, kept after an unknown outcome or a refusal before the database call: n) and lets the database decide authority, the 24 h
// window and consent (DEC-102, DEC-103).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { keep, str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { configuredInboxPort } from "../../../modules/messaging/cloud/cloud";
import { type InTx, type MatchReason, saveTemplate, sendInboxMessage, type SendResult, syncTemplates, updateConversation } from "../../../modules/messaging/inbox/inbox";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { searchPatients } from "../../../modules/patients/search/search";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { known } from "../kasir/retry";
import { withStopLine } from "../../../modules/public-site/rules/promotion";

// needsReason (P27): the chat's number is not on the picked patient, so the form asks why
// unanswered: the error is WhatsApp's missing answer; the message is stored, so the form offers a reload instead of another press
export type PesanState = { error?: string; ok?: string; n?: number; values?: Record<string, string>; unanswered?: true; needsReason?: true };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan aksi ini.",
  ERR_NOT_FOUND: "Percakapan tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah diubah orang lain. Muat ulang lalu coba lagi.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_NOT_AVAILABLE: "WhatsApp belum terhubung, jadi ini belum bisa dilakukan. Hubungi KlinikMu.",
};
const REASON: Record<string, string> = {
  window_closed: "Pesan terakhir pasien sudah lewat 24 jam, jadi WhatsApp hanya menerima templat. Pilih templat.",
  template_not_approved: "Templat ini belum disetujui Meta.",
  promo_not_allowed: "Promo tidak dapat dikirim ke nomor ini.",
  review_template: "Ajakan ulasan dikirim otomatis, sama untuk semua pasien. Tidak dapat dikirim satu per satu.",
  code_template: "Templat kode hanya dikirim oleh sistem. Pilih templat lain.",
  promo_hours: "Promo hanya dapat dikirim pukul 07.00 sampai 21.00 waktu cabang.",
  campaign_sending: "Kirim promo belum diaktifkan Owner di Kepatuhan. Balasan biasa tetap dapat dikirim.",
  match_reason_required: "Nomor chat ini tidak tercatat pada pasien itu. Pilih alasannya, lalu tekan Pilih lagi.",
  number_not_sending: "Nomor WhatsApp ini sedang tidak dapat mengirim.",
  new_message: "Pasien mengirim pesan baru. Muat ulang halaman, lalu baca dulu pesannya.",
  nothing_to_answer: "Percakapan ini tidak menunggu balasan. Muat ulang halaman.",
  already_routed: "Percakapan ini sudah diarahkan ke cabang.",
  "branch not found": "Cabang tidak ditemukan.",
  "staff not found": "Staf tidak ditemukan atau tidak melayani cabang ini.",
  "patient not found": "Pasien tidak ditemukan.",
  clinical_content: "Templat tidak boleh berisi diagnosis, tindakan, obat atau foto.",
  template_name_taken: "Nama templat sudah dipakai.",
  no_waba: "Hubungkan WhatsApp Business terlebih dahulu.",
  body: "Tulis pesan (maksimal 4.096 karakter).",
  contact_cleared: "Data orang ini sudah dihapus, jadi chat ini tidak dapat dipakai lagi.",
  "message not found": "Pesan tidak ditemukan. Muat ulang halaman.",
};
const next = (p: PesanState, s: PesanState): PesanState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-118 (the HYG-AUDIT-95 rule): a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep after
// an unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: PesanState, s: PesanState): PesanState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  // never the body or the error text: they may carry message content (W-10)
  return unsure("pesan", e);
};
const UNANSWERED = "WhatsApp belum menjawab. Pesan mungkin sudah terkirim. Muat ulang halaman sebelum menulis pesan baru.";
// The message is stored as failed and surely did not go out: the next press is a new message under a fresh key.
const NOT_SENT: Record<NonNullable<SendResult["failure"]> | "replayed", string> = {
  refused: "WhatsApp menolak pesan ini. Pesan tidak terkirim.",
  not_sent: "Pesan tidak terkirim karena WhatsApp sedang tidak dapat dihubungi. Coba kirim lagi.",
  replayed: "Pesan ini tidak terkirim. Coba kirim lagi.",
};
async function run(p: PesanState, f: FormData, fn: (tx: InTx, key: string) => Promise<unknown>, ok: string, keyed: boolean, path: string, go?: string): Promise<PesanState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN, values: keep(f) });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT, values: keep(f) });
  const key = str(f, "key");
  if (keyed && !UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  let r: unknown;
  try {
    const pool = await appPool();
    r = await fn((g) => withTenantContext(pool, rc.active.context, g), key);
  } catch (e) {
    // Unknown outcome: keep n (and so the form's key), so pressing Kirim again replays a message that was stored.
    return (known(e) ? next : stay)(p, { error: message(e), values: keep(f) });
  }
  revalidatePath(path);
  // WhatsApp did not answer: the message is stored as such and the kept key only replays it (sendInboxMessage), so it is not sent twice
  const sent = r as Partial<SendResult> | null | undefined;
  if (sent?.status === "unknown") return stay(p, { error: UNANSWERED, unanswered: true, values: keep(f) });
  if (sent?.status === "failed") return next(p, { error: NOT_SENT[sent.failure ?? "replayed"], values: keep(f) });
  // a form that disappears on success (Ambil, Arahkan) cannot show its own notice: the page shows it from the flag
  if (go) redirect(go);
  return next(p, { ok });
}

export async function replyAction(p: PesanState, f: FormData): Promise<PesanState> {
  const c = str(f, "conversation");
  const body = str(f, "body");
  if (!UUID.test(c)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!body || body.length > 4096) return stay(p, { error: REASON.body, values: keep(f) });
  return run(p, f, (tx, key) => sendInboxMessage(tx, key, c, { kind: "text", body }, { port: configuredInboxPort() }), "Pesan terkirim.", true, `/pesan/${c}`);
}
export async function templateSendAction(p: PesanState, f: FormData): Promise<PesanState> {
  const c = str(f, "conversation");
  const t = str(f, "template");
  const params = f.getAll("param").map((v) => (typeof v === "string" ? v.trim() : ""));
  if (!UUID.test(c) || !UUID.test(t)) return stay(p, { error: "Pilih templat." });
  if (params.some((x) => !x || x.length > 200)) return stay(p, { error: "Isi semua bagian templat.", values: keep(f) });
  return run(p, f, (tx, key) => sendInboxMessage(tx, key, c, { kind: "template", templateId: t, params }, { port: configuredInboxPort() }), "Templat terkirim.", true, `/pesan/${c}`);
}
export async function conversationAction(p: PesanState, f: FormData): Promise<PesanState> {
  const c = str(f, "conversation");
  const action = str(f, "action");
  const target = str(f, "target");
  if (!UUID.test(c)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const a =
    action === "assign" && UUID.test(target) ? { action: "assign" as const, staffId: target }
    : action === "unassign" ? { action: "unassign" as const }
    : action === "route" && UUID.test(target) ? { action: "route" as const, branchId: target }
    : action === "match" && UUID.test(target) ? { action: "match" as const, patientId: target, ...(str(f, "reason") ? { reason: str(f, "reason") as MatchReason } : {}) }
    : action === "close" ? { action: "close" as const }
    : action === "reopen" ? { action: "reopen" as const }
    : action === "answered" && str(f, "seen") ? { action: "answered" as const, seenAt: str(f, "seen") }
    : null;
  if (!a) return stay(p, { error: action === "route" ? "Pilih cabang." : COPY.ERR_INVALID_INPUT });
  const s = await run(p, f, (tx) => tx((db) => updateConversation(db, c, a)), "", false, `/pesan/${c}`, `/pesan/${c}?ok=${a.action}`);
  return s.error === REASON.match_reason_required ? { ...s, needsReason: true } : s;
}

// Cocokkan Pasien: the query travels in the POST body only (PR-76); patient_search decides roles and the rate limit.
export type FindRow = { id: string; mrn: string; fullName: string; birthYear: number; maskedPhone: string | null };
export type FindState = { error?: string; rows?: FindRow[]; q?: string; n?: number };
export async function findPatientAction(p: FindState, f: FormData): Promise<FindState> {
  const n = (p.n ?? 0) + 1;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, n };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n };
  const q = str(f, "q");
  if (q.length < 2 || q.length > 80) return { error: "Ketik nama, No. RM, atau nomor HP, 2 sampai 80 huruf.", q, n };
  try {
    const page = await withTenantContext(await appPool(), rc.active.context, (db) => searchPatients(db, q));
    if (!page.ok) return { error: "Terlalu banyak pencarian. Coba lagi sebentar lagi.", q, n };
    return { rows: page.rows.slice(0, 8).map((r) => ({ id: r.id, mrn: r.mrn, fullName: r.fullName, birthYear: r.birthYear, maskedPhone: r.maskedPhone })), q, n };
  } catch (e) {
    return { error: message(e), q, n };
  }
}

export async function saveTemplateAction(p: PesanState, f: FormData): Promise<PesanState> {
  const name = str(f, "name");
  const category = str(f, "category");
  const typed = str(f, "body");
  const body = category === "marketing" && typed ? withStopLine(typed) : typed; // every promo message ends with the way out (q-privacy-7)
  const params = (body.match(/\{\{\d+\}\}/g) ?? []).length;
  if (!/^[a-z][a-z0-9_]{1,127}$/.test(name)) return stay(p, { error: "Nama: huruf kecil, angka dan garis bawah (contoh: pengingat_janji).", values: keep(f) });
  if (!["utility", "marketing", "authentication"].includes(category)) return stay(p, { error: "Pilih kategori.", values: keep(f) });
  if (!body || body.length > 1024) return stay(p, { error: `Tulis isi templat (maksimal 1.024 karakter${category === "marketing" ? ", termasuk baris BERHENTI" : ""}).`, values: keep(f) });
  return run(p, f, (tx, key) => tx((db) => saveTemplate(db, key, { name, category, body, paramCount: params })), "Draf templat disimpan.", true, "/pesan/templat");
}
export async function syncTemplatesAction(p: PesanState, f: FormData): Promise<PesanState> {
  return run(p, f, (tx) => tx((db) => syncTemplates(db, { port: configuredInboxPort() })), "Templat disinkronkan dari Meta.", false, "/pesan/templat");
}
