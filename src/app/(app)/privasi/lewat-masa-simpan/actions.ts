"use server";
// Lewat Masa Simpan (ACCESS-12, -13; 0264, 0334). Three commands of a privacy officer: the clinic's own keeping period, the notice to one person
// (told, unreachable, or keep), and the clearing at least 3x24 hours later. The database checks the period, open complaints and requests again.
// Context first, then the form's own key (HYG-AUDIT-95/96).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type pg from "pg";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID, wibTime } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { clearExpired, noticeContact, type NoticeOutcome, setClearingRule } from "../../../../modules/privacy/contacts/contacts";
import { nAfter } from "../../kasir/retry";
import { CONTACTS } from "../calon-pasien/labels";
import { EXPIRED, NOTICE, NOTICE_CHANNEL } from "./labels";
import { logFailure } from "../../../../lib/log";

export type ExpireState = { error?: string; ok?: string; values?: Record<string, string>; n?: number; done?: { phone: string | null; at: string }; unrecorded?: boolean }; // unrecorded: the clinic wrote to this person after the last notice
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner dan petugas pelindungan data yang dapat mengubah ini.",
  ERR_NOT_FOUND: "Data ini tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data ini sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_GATE_CLOSED: "Penghapusan berkala belum aktif, jadi tidak ada yang dihapus.",
  contact_is_patient: "Nomor ini sekarang milik pasien atau wali pasien, jadi datanya tetap disimpan.",
  contact_cleared: "Data orang ini sudah dihapus.",
  contact_complaint: "Masih ada keluhan dari chat ini yang belum selesai. Selesaikan dulu.",
  contact_processing: "Masih ada pesan nomor ini yang sedang masuk atau dikirim. Coba lagi beberapa menit lagi.",
  contact_asked: "Orang ini punya permintaan yang belum dijawab. Jawab dulu di Permintaan Data.",
  contact_recent: "Orang ini baru saja menghubungi klinik lagi, jadi datanya tetap disimpan.",
  contact_unrecorded: "Klinik mengirim pesan ke orang ini dalam 7 hari terakhir. Catat dulu hasilnya di bawah ini, dengan tanggal dan jam pesan itu.",
  contact_not_told: "Orang ini belum dikabari. Kabari dulu, lalu catat di halaman ini.",
  contact_told_recently: "Belum lewat 3 x 24 jam sejak orangnya dikabari. Coba lagi setelah waktunya.",
  contact_told_already: "Pemberitahuannya sudah dicatat. Muat ulang halaman.",
  told_at: "Periksa kapan orangnya dikabari: tidak boleh di masa depan, lebih dari 30 hari lalu, atau sebelum kontak terakhirnya.",
  from: "Tanggal mulai tidak boleh sebelum hari ini.",
  responsible_on: "Tanggal keputusan tidak boleh di masa depan.",
};

async function run<T>(p: ExpireState, f: FormData, values: Record<string, string>, fn: (db: pg.ClientBase, key: string) => Promise<T>, unsure: string): Promise<{ stay: ExpireState } | { v: T }> {
  const stay = (error: string, n = p.n ?? 0) => ({ stay: { error, values, n } });
  const key = str(f, "key");
  if (!UUID.test(key)) return stay("Tekan tombolnya sekali lagi.", (p.n ?? 0) + 1);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(STALE_CONTEXT);
  try {
    return { v: await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key)) };
  } catch (e) {
    if (e instanceof CommandError) return stay(COPY[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, nAfter(p, e));
    logFailure("privasi: clearing by time failed", e);
    return stay(unsure);
  }
}
const typed = (f: FormData, names: string[]) => Object.fromEntries(names.map((k) => [k, str(f, k)]));
function who(f: FormData) {
  const lead = str(f, "lead");
  const conversation = str(f, "conversation");
  return UUID.test(lead) === UUID.test(conversation) ? null : UUID.test(lead) ? { leadId: lead } : { conversationId: conversation };
}

export async function ruleAction(p: ExpireState, f: FormData): Promise<ExpireState> {
  const v = typed(f, ["mode", "months", "from", "responsible", "responsible_on"]);
  const stay = (error: string): ExpireState => ({ error, values: v, n: p.n ?? 0 });
  const months = v.mode === "off" ? null : Number(v.months);
  if (v.mode !== "on" && v.mode !== "off") return stay("Pilih aktif atau tidak aktif.");
  if (months !== null && (!Number.isInteger(months) || months < 1 || months > 120)) return stay("Isi lama simpan 1 sampai 120 bulan.");
  if (!DATE.test(v.from) || !DATE.test(v.responsible_on)) return stay("Isi kedua tanggalnya.");
  if (v.responsible.length < 3 || v.responsible.length > 120) return stay("Tulis nama yang memutuskan, minimal 3 huruf.");
  const r = await run(p, f, v, (db, key) => setClearingRule(db, key, { months, from: v.from, responsible: v.responsible, responsibleOn: v.responsible_on }), "Belum pasti tersimpan. Tekan lagi untuk memastikan.");
  if ("stay" in r) return r.stay;
  revalidatePath(EXPIRED.href);
  return { ok: months === null ? "Penghapusan berkala dimatikan." : `Lama simpan ${months} bulan tersimpan.`, n: (p.n ?? 0) + 1 };
}

export async function noticeAction(p: ExpireState, f: FormData): Promise<ExpireState> {
  const v = typed(f, ["outcome", "channel", "told_on", "told_time"]);
  const stay = (error: string): ExpireState => ({ error, values: v, n: p.n ?? 0 });
  const c = who(f);
  if (!c) return stay(COPY.ERR_NOT_FOUND);
  if (!Object.hasOwn(NOTICE, v.outcome)) return stay("Pilih hasilnya dulu.");
  if (!Object.hasOwn(NOTICE_CHANNEL, v.channel)) return stay("Pilih lewat apa.");
  const at = wibTime(`${v.told_on}T${v.told_time}`);
  if (!at) return stay("Isi tanggal dan jamnya.");
  const r = await run(p, f, v, (db, key) => noticeContact(db, key, { ...c, outcome: v.outcome as NoticeOutcome, channel: v.channel, toldAt: at }), "Belum pasti tercatat. Tekan lagi untuk memastikan.");
  if ("stay" in r) return r.stay;
  revalidatePath(EXPIRED.href);
  if (v.outcome === "keep") redirect(`${EXPIRED.href}?ok=simpan`);
  return { ok: v.outcome === "unreachable" ? "Tercatat." : "Tercatat. Datanya baru bisa dihapus setelah 3 x 24 jam.", n: (p.n ?? 0) + 1 };
}

export async function expireAction(p: ExpireState, f: FormData): Promise<ExpireState> {
  const v = { nothing_open: f.get("nothing_open") === "on" ? "on" : "" };
  const c = who(f);
  if (!c) return { error: COPY.ERR_NOT_FOUND, values: v, n: p.n ?? 0 };
  if (!v.nothing_open) return { error: "Pastikan dulu tidak ada pembayaran, keluhan, atau sengketa yang belum selesai.", values: v, n: p.n ?? 0 };
  const r = await run(p, f, v, (db, key) => clearExpired(db, key, { ...c, nothingOpen: true }), "Belum pasti terhapus. Tekan lagi untuk memastikan.");
  if ("stay" in r) return { ...r.stay, unrecorded: r.stay.error === COPY.contact_unrecorded };
  for (const path of [EXPIRED.href, CONTACTS.href, "/privasi/permintaan", "/pesan", "/lead"]) revalidatePath(path);
  // The number was read just before the clearing and is shown this once, for the message that follows; it is stored nowhere.
  return { done: { phone: r.v.phone, at: new Date().toISOString() }, n: (p.n ?? 0) + 1 };
}
