"use server";
// Komisi actions (UX-16; T-087): Buka Batch, Ajukan Persetujuan, Tandai Dibayar, Putuskan Piutang Staf (piutang/[id]); Aturan Komisi: Siapkan Aturan,
// Ubah Nilai (a new version), Berlakukan / Batalkan Draf / Akhiri Aturan; the simulator; Koreksi Pelaksana. Each refuses a form rendered in another context first (HYG-009 B2-1), carries the
// form's idempotency key where the command is keyed (rotated after a database answer, kept after an unknown outcome or a refusal before
// the database call: n) and lets the database decide authority and money
// (DEC-099). Setujui Batch happens in Persetujuan (commission_batch; the approver is never the requester).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { keep, str, UUID, wholeOf } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import {
  type ContributionType, correctPerformer, createRule, DEBT_METHODS, type DebtMethod, decideRuleVersion, decideStaffDebt, markBatchPaid, newRuleVersion, openBatch, type RuleValue, type Simulation,
  answerQuestion, askQuestion, CommissionError, correctTax, listRules, sameScope, sendBatch, simulateRule, TAX_METHODS, type TaxMethod,
} from "../../../modules/commission/commission";
import { rolePays } from "../../../modules/commission/kinds";
import { isCalendarDate } from "../../../modules/accounting/ledger/ledger";
import { CATEGORIES as SERVICE_CATEGORIES } from "../../../modules/catalog/service/floor";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { parseWhole } from "../../../modules/settings/spec";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { known } from "../kasir/retry";

export type KomisiState = { error?: string; ok?: string; n?: number; values?: Record<string, string>; go?: string; sim?: Simulation };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const TYPES = ["closing_bc", "guiding_bc", "new_patient", "performer", "assistant"];
// The service categories a rule may scope (the pure copy of SERVICE_CATEGORIES, kept equal by tests/catalog/service.test.ts).
const CATEGORIES: readonly string[] = SERVICE_CATEGORIES;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat melakukan aksi ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah diubah orang lain. Muat ulang lalu coba lagi.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const REASON: Record<string, string> = {
  "an approval for this subject is already pending or granted": "Ini sudah diajukan. Tunggu keputusannya di Persetujuan.",
  period_open: "Bulan ini belum selesai. Batch diajukan setelah tanggal tutup.",
  earlier_batch_open: "Batch bulan sebelumnya belum diajukan atau disetujui.",
  later_batch_exists: "Batch bulan sesudahnya sudah diajukan dan memuat komisi bulan ini.",
  start_past: "Tanggal mulai tidak boleh sebelum hari ini. Komisi yang sudah tercatat tidak berubah.",
  not_active: "Aturan ini sudah berakhir. Muat ulang halaman.",
  same_scope: "Sudah ada aturan lain untuk staf, item, dan prioritas yang sama. Pakai Ubah Nilai di aturan itu, atau beri prioritas lain.",
  question: "Tulis pertanyaannya, 3 sampai 500 huruf.",
  answer: "Tulis jawabannya, 3 sampai 500 huruf.",
  already_asked: "Ini sudah Anda tanyakan. Tunggu jawabannya di Komisi Saya.",
  too_many_questions: "Masih ada 20 pertanyaan Anda yang belum dijawab. Tunggu jawabannya dulu.",
  already_answered: "Pertanyaan ini sudah dijawab. Muat ulang halaman untuk membacanya.",
  own_question: "Ini pertanyaan Anda sendiri. Orang lain yang menjawab.",
  not_draft: "Batch atau draf ini sudah diproses.",
  not_approved: "Batch belum disetujui Owner.",
  in_pay_sheet: "Batch ini masuk Rekap Bayaran bulan yang sama. Tandai dibayar dari sana, supaya orangnya dibayar sekali.",
  already_paid: "Batch ini sudah ditandai dibayar. Buka batchnya untuk melihat pajak yang tercatat.",
  amounts_changed: "Angka batch berubah sejak halaman ini dibuka. Periksa angka terbaru di bawah, lalu ajukan lagi.",
  pay_date: "Tanggal bayar di luar batas yang boleh dipilih.",
  pay_date_missing: "Isi tanggal bayar.",
  tax_missing: "Isi pajak untuk setiap orang. Isi 0 bila tidak ada pajak yang dipotong.",
  tax_amount: "Pajak harus angka bulat tanpa desimal.",
  tax_above_pay: "Pajak melebihi uang yang dibayarkan ke orang itu. Isi paling banyak sebesar uangnya, tandai dibayar, lalu catat sisanya di Koreksi Pajak setelah orang itu mengembalikannya.",
  tax_base: "Jasa dokter yang dibayar pasien tidak boleh lebih kecil dari komisinya.",
  tax_right: "Pajak yang benar harus berbeda dari yang tercatat dan tidak melebihi jumlah bruto orang itu.",
  tax_method: "Pilih penyelesaian selisihnya.",
  tax_reason: "Tulis alasan (3 sampai 300 huruf).",
  tax_changed: "Pajak orang ini baru saja dikoreksi. Periksa angka terbaru, lalu isi lagi.",
  tax_not_paid: "Batch ini belum dibayar. Pajaknya diisi saat pembayaran dicatat.",
  tax_never: "Batch ini dibayar sebelum pajak dicatat di aplikasi, jadi tidak ada pajak yang dapat dikoreksi.",
  tax_off: "Pencatatan pajak belum aktif. Muat ulang halaman lalu tandai dibayar tanpa pajak.",
  period: "Pilih bulan.",
  period_in_future: "Bulan ini belum bisa dibuka.",
  decided: "Piutang ini sudah diputuskan. Muat ulang halaman.",
  debt_changed: "Sisa utang staf ini baru saja berubah di layar lain. Periksa sisa terbaru sebelum mencatat keputusan lagi.",
  debt_amounts: "Isi nominal yang diterima, yang dihapuskan, atau keduanya.",
  debt_method: "Pilih cara uang diterima.",
  debt_reference: "Isi nomor bukti: huruf, angka, titik, garis miring atau strip, paling banyak 40 karakter.",
  debt_date: "Tanggal terima tidak boleh sesudah hari ini atau sebelum bulan utangnya.",
  above_debt: "Jumlahnya melebihi sisa utang. Muat ulang untuk melihat sisa terbaru.",
  rest_open: "Diterima dan dihapuskan harus sama dengan sisa utang. Sisa hanya boleh ditunda bila staf ini masih bisa mendapat komisi dari tagihan yang dicicil.",
  batch_waiting: "Batch komisi staf ini belum dibayar. Putuskan setelah batch itu dibayar atau ditolak.",
  decision: "Tulis alasan (3 sampai 500 huruf).",
  record_differs: "Rekam medis menyebut pelaksana lain. Muat ulang halaman.",
  pending: "Permintaan untuk tindakan ini sudah menunggu persetujuan.",
  same_performer: "Komisi tindakan ini sudah tercatat untuk staf itu.",
  not_counted: "Tindakan ini tidak dihitung, jadi tidak ada komisi yang dipindahkan.",
  reason: "Tulis alasan (3 sampai 500 huruf).",
  rule: "Periksa jenis, nilai dan tanggal berlaku aturan.",
  simulation: "Pilih item dan isi harga.",
  "item not found": "Item tidak ditemukan atau belum aktif.",
  "staff not found": "Staf tidak ditemukan.",
};
const money = (s: string) => { const v = parseWhole(s.replace(/^Rp\s*/i, ""), true); return typeof v === "number" ? v : NaN; }; // "12.50" and "Rp" are refused, never 1250 or 0
const next = (p: KomisiState, s: KomisiState): KomisiState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-96 (the HYG-AUDIT-95 rule): a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep
// after an unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: KomisiState, s: KomisiState): KomisiState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) {
    const r = (e as { reason?: string }).reason ?? "";
    return REASON[r] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  }
  return unsure("komisi", e);
};
async function run<R>(p: KomisiState, f: FormData, fn: (db: Db, key: string) => Promise<R>, done: (r: R) => KomisiState, keyed = true): Promise<KomisiState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  const key = str(f, "key");
  if (keyed && !UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    // Unknown outcome: keep n (and so the form's key) so a retry replays (HYG-AUDIT-2 review MINOR-4).
    if (!known(e)) return { ...p, error: message(e), ok: undefined, values: keep(f), n: p.n ?? 0 };
    // the page shows the new amounts, or the days that may be picked today, beside the answer
    if (["amounts_changed", "pay_date", "tax_changed", "debt_changed"].includes((e as { reason?: string }).reason ?? "")) revalidatePath("/komisi", "layout");
    return next(p, { error: message(e), values: keep(f) });
  }
  revalidatePath("/komisi", "layout");
  const out = done(r);
  if (out.go) redirect(out.go);
  return next(p, out);
}

// ── Rekap Komisi & Batch ──
export async function openBatchAction(p: KomisiState, f: FormData): Promise<KomisiState> {
  const period = str(f, "period");
  if (!MONTH.test(period)) return stay(p, { error: REASON.period });
  return run(p, f, (db, key) => openBatch(db, key, period), (r) => ({ ok: "Batch dibuka.", go: `/komisi/batch/${r.batchId}` }));
}
export async function submitBatchAction(p: KomisiState, f: FormData): Promise<KomisiState> {
  const batch = str(f, "batch");
  const [seen, payOn] = [str(f, "seen"), str(f, "pay_on")];
  if (!UUID.test(batch) || !seen) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  if (payOn ? !isCalendarDate(payOn) : f.has("pay_on")) return stay(p, { error: REASON.pay_date_missing, values: keep(f) });
  return run(p, f, (db, key) => sendBatch(db, key, batch, { payOn: payOn || null, seen }), () => ({ go: `/komisi/batch/${batch}?diajukan=1` }));
}
export async function markPaidAction(p: KomisiState, f: FormData): Promise<KomisiState> {
  const batch = str(f, "batch");
  const method = str(f, "method");
  if (!UUID.test(batch)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (method !== "cash" && method !== "transfer") return stay(p, { error: "Pilih cara bayar.", values: keep(f) });
  // 0278: one field per person on /komisi/batch/[id]/bayar; an empty one is asked for, never read as 0
  const taxes: Record<string, number> = {};
  for (const [k, v] of f.entries()) {
    if (!k.startsWith("tax_")) continue;
    if (typeof v !== "string" || !v.trim()) return stay(p, { error: REASON.tax_missing, values: keep(f) });
    const n = money(v.trim());
    if (!Number.isSafeInteger(n) || n < 0) return stay(p, { error: REASON.tax_amount, values: keep(f) });
    taxes[k.slice(4)] = n;
  }
  // 0349: the gross for the tax of somebody who is not an employee; left empty it is the commission
  const bases: Record<string, number> = {};
  for (const [k, v] of f.entries()) {
    if (!k.startsWith("base_") || typeof v !== "string" || !v.trim()) continue;
    const n = money(v.trim());
    if (!Number.isSafeInteger(n) || n < 0) return stay(p, { error: REASON.tax_base, values: keep(f) });
    bases[k.slice(5)] = n;
  }
  const typed = Object.keys(taxes).length > 0;
  const out = await run(p, f, (db, key) => markBatchPaid(db, key, batch, method, typed ? taxes : undefined, Object.keys(bases).length > 0 ? bases : undefined), () => ({ go: `/komisi/batch/${batch}?dibayar=1` }));
  // the tax rule was switched on while the short form was open: nothing was paid, and the page with the tax fields asks for the rest
  if (!typed && out.error === REASON.tax_missing) redirect(`/komisi/batch/${batch}/bayar`);
  return out;
}
// Koreksi pajak (0349): the right amount, how the difference was settled, and why.
export async function correctTaxAction(p: KomisiState, f: FormData): Promise<KomisiState> {
  const [batch, staffId, method, reason] = ["batch", "staff_id", "method", "reason"].map((k) => str(f, k));
  if (!UUID.test(batch) || !UUID.test(staffId)) return stay(p, { error: "Pilih orangnya.", values: keep(f) });
  const [withheld, seen] = [money(str(f, "withheld")), Number(str(f, "seen"))];
  if (!Number.isSafeInteger(withheld) || withheld < 0 || !Number.isSafeInteger(seen)) return stay(p, { error: REASON.tax_right, values: keep(f) });
  if (!TAX_METHODS.includes(method as TaxMethod)) return stay(p, { error: REASON.tax_method, values: keep(f) });
  if (reason.length < 3 || reason.length > 300) return stay(p, { error: REASON.tax_reason, values: keep(f) });
  return run(p, f, (db, key) => correctTax(db, key, batch, { staffId, withheld, seen, method: method as TaxMethod, reason }), () => ({ go: `/komisi/batch/${batch}?koreksi=1` }));
}
// Piutang staf (0269): what was received and what is waived; the database checks both against the debt of this moment.
export async function decideDebtAction(p: KomisiState, f: FormData): Promise<KomisiState> {
  const [id, method, receivedOn, reference, reason] = ["receivable", "method", "received_on", "reference", "reason"].map((k) => str(f, k));
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  const [collected, waived] = ["collected", "waived"].map((k) => money(str(f, k) || "0"));
  if (![collected, waived].every((n) => Number.isSafeInteger(n) && n >= 0) || collected + waived === 0) return stay(p, { error: REASON.debt_amounts, values: keep(f) });
  if (collected > 0 && !(DEBT_METHODS as readonly string[]).includes(method)) return stay(p, { error: REASON.debt_method, values: keep(f) });
  if (collected > 0 && !isCalendarDate(receivedOn)) return stay(p, { error: "Isi tanggal terima.", values: keep(f) });
  if (collected > 0 && !reference) return stay(p, { error: REASON.debt_reference, values: keep(f) });
  if ((waived > 0 || reason) && (reason.length < 3 || reason.length > 500)) return stay(p, { error: "Tulis alasan (3 sampai 500 huruf).", values: keep(f) });
  const seen = f.has("seen") ? wholeOf(str(f, "seen")) : undefined;
  if (seen !== undefined && !Number.isSafeInteger(seen)) return stay(p, { error: COPY.ERR_VERSION_CONFLICT, values: keep(f) });
  return run(p, f, (db, key) => decideStaffDebt(db, key, id, { collected, waived, method: method as DebtMethod, receivedOn, reference, reason }, seen), () => ({ go: `/komisi/piutang/${id}?diputuskan=1` }));
}

// ── Koreksi Pelaksana (0255) ──
// MF-4: a question about the own commission, and its one answer.
export async function askQuestionAction(p: KomisiState, f: FormData): Promise<KomisiState> {
  const [month, body, execution, line] = ["month", "body", "execution", "line"].map((k) => str(f, k));
  if (!MONTH.test(month) || (execution && !UUID.test(execution)) || (line && !UUID.test(line))) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  if (body.length < 3 || body.length > 500) return stay(p, { error: REASON.question, values: keep(f) });
  return run(p, f, (db, key) => askQuestion(db, key, { month, body, ...(execution ? { executionId: execution } : {}), ...(line ? { entitlementId: line } : {}) }), () => ({ go: `/saya/komisi?bulan=${month}#pertanyaan` }));
}
export async function answerQuestionAction(p: KomisiState, f: FormData): Promise<KomisiState> {
  const [question, answer] = [str(f, "question"), str(f, "answer")];
  if (!UUID.test(question)) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  if (answer.length < 3 || answer.length > 500) return stay(p, { error: REASON.answer, values: keep(f) });
  return run(p, f, (db) => answerQuestion(db, question, answer), () => ({ ok: "Jawaban terkirim." }), false);
}
export async function correctPerformerAction(p: KomisiState, f: FormData): Promise<KomisiState> {
  const [execution, staff, reason] = ["execution", "staff", "reason"].map((k) => str(f, k));
  if (!UUID.test(execution) || !UUID.test(staff)) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.reason, values: keep(f) });
  return run(p, f, (db, key) => correctPerformer(db, key, execution, staff, reason), () => ({ ok: "Diajukan. Komisi pindah setelah disetujui di Persetujuan." }));
}

// ── Aturan Komisi ──
function ruleValue(f: FormData): (RuleValue & { effectiveFrom: string | null }) | string {
  const kind = str(f, "kind");
  const from = str(f, "effective_from");
  if (from && !isCalendarDate(from)) return "Isi tanggal berlaku.";
  // the date is a WIB calendar day: from 00:00 Asia/Jakarta
  const effectiveFrom = from ? `${from}T00:00:00+07:00` : null;
  if (kind === "percent") {
    const pct = Number(str(f, "percent").replace(",", "."));
    const bps = Math.round(pct * 100);
    if (!Number.isFinite(pct) || bps < 1 || bps > 10_000 || Math.abs(pct * 100 - bps) > 1e-9) return "Isi persen 0,01–100 (maksimal dua desimal).";
    return { kind, basisPoints: bps, effectiveFrom };
  }
  if (kind === "fixed") {
    const amount = money(str(f, "amount"));
    if (!Number.isInteger(amount) || amount < 1 || amount > 1_000_000_000_000) return "Isi nominal rupiah.";
    return { kind, fixedAmount: amount, effectiveFrom };
  }
  return "Pilih bentuk nilai (persen atau nominal).";
}
export async function createRuleAction(p: KomisiState, f: FormData): Promise<KomisiState> {
  const type = str(f, "contribution_type");
  const name = str(f, "name");
  const role = str(f, "role");
  const staff = str(f, "staff");
  const item = str(f, "item");
  const category = str(f, "category");
  const priority = str(f, "priority");
  const bad = (error: string) => stay(p, { error, values: keep(f) });
  if (!TYPES.includes(type)) return bad("Pilih jenis kontribusi.");
  if (name.length < 2 || name.length > 80) return bad("Tulis nama aturan (2 sampai 80 huruf).");
  if (!rolePays(type, role)) return bad("Pelaksana dan asisten adalah dokter, perawat, atau terapis. Pilih salah satunya atau Semua peran.");
  if ((staff && !UUID.test(staff)) || (item && !UUID.test(item))) return bad(COPY.ERR_INVALID_INPUT);
  // A rule scopes an item or a category, never both (DEC-099 (1) precedence item > category > rule-wide; SQL check).
  if (category && !CATEGORIES.includes(category)) return bad("Pilih kategori layanan.");
  if (category && item) return bad("Pilih item atau kategori, tidak keduanya.");
  if (priority && (!/^-?\d{1,3}$/.test(priority) || Math.abs(Number(priority)) > 100)) return bad("Prioritas -100 sampai 100.");
  const v = ruleValue(f);
  if (typeof v === "string") return bad(v);
  return run(p, f, async (db, key) => {
    const made = await createRule(db, key, { ...v, contributionType: type as ContributionType, name, role: role || null, staffId: staff || null,
    catalogItemId: item || null, category: category || null, priority: priority ? Number(priority) : undefined });
    // after the write, so a repeated key finds its own rule; the refusal takes the write back
    if (sameScope((await listRules(db)).rules, made.ruleId)) throw new CommissionError("ERR_VERSION_CONFLICT", "same_scope");
    return made;
  }, () => ({ go: "/komisi/aturan?tersimpan=1" }));
}
export async function newVersionAction(p: KomisiState, f: FormData): Promise<KomisiState> {
  const rule = str(f, "rule");
  if (!UUID.test(rule)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const v = ruleValue(f);
  if (typeof v === "string") return stay(p, { error: v, values: keep(f) });
  return run(p, f, (db, key) => newRuleVersion(db, key, rule, v), () => ({ ok: "Draf nilai baru disimpan. Owner memberlakukannya." }));
}
export async function decideVersionAction(p: KomisiState, f: FormData): Promise<KomisiState> {
  const version = str(f, "version");
  const action = str(f, "action");
  if (!UUID.test(version) || (action !== "activate" && action !== "cancel" && action !== "end")) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  // the decided draft leaves the page (its form unmounts), so the answer is shown by the page itself
  return run(p, f, (db, key) => decideRuleVersion(db, key, version, action), () => ({ go: `/komisi/aturan?${action === "activate" ? "diberlakukan" : action === "end" ? "diakhiri" : "dibatalkan"}=1` }));
}
export async function simulateAction(p: KomisiState, f: FormData): Promise<KomisiState> {
  const item = str(f, "item");
  const price = money(str(f, "price"));
  const at = str(f, "at");
  const quantity = wholeOf(str(f, "quantity") || "1");
  if (!UUID.test(item)) return next(p, { error: REASON.simulation, values: keep(f) });
  if (!Number.isInteger(price) || price < 1 || price > 1_000_000_000_000) return next(p, { error: REASON.simulation, values: keep(f) });
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10_000) return next(p, { error: "Isi jumlah unit 1 sampai 10.000.", values: keep(f) });
  if (at && !isCalendarDate(at)) return next(p, { error: "Isi tanggal penjualan.", values: keep(f) });
  const id = (k: string) => (UUID.test(str(f, k)) ? str(f, k) : null);
  // read-only: no revalidation needed, but run() revalidates harmlessly; keep the values so the form shows what was simulated
  return run(p, f, (db) => simulateRule(db, { itemId: item, price, quantity, at: at ? `${at}T12:00:00+07:00` : null, closingBcId: id("closing"), guidingBcId: id("guiding"),
    registrarId: id("registrar"), performerId: id("performer"), assistantId: id("assistant") }), (sim) => ({ sim, values: keep(f) }), false);
}
