"use server";
// Rekap Bayaran actions (PF-2, 0500): the rate of uang duduk, typed lines, Ajukan ke Owner, Tandai Dibayar. Each refuses a form rendered in another context first
// (HYG-009 B2-1), carries the form's idempotency key (rotated after an answer: n) and lets the database decide authority and money. The owner approves in Persetujuan.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { addItem, ITEM_KINDS, type ItemKind, paySheet, sendSheet, setRate, voidItem } from "../../../../modules/pay/pay";
import { parseWhole } from "../../../../modules/settings/spec";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";
import { MONTH } from "./labels";

export type PayState = { error?: string; ok?: string; n?: number; fields?: Record<string, string> };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Bayaran diisi dan dibayar oleh Keuangan, dan disetujui oleh Owner.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const REASON: Record<string, [string, string?]> = {
  rate: ["Isi nominal per kehadiran, 0 sampai Rp100.000.000.", "amount"],
  rate_from: ["Tanggal mulai paling awal 92 hari yang lalu dan paling jauh satu tahun lagi.", "from"],
  item: ["Isi nominal lebih dari 0, paling banyak Rp1.000.000.000.", "amount"],
  reason: ["Tulis alasan, 3 sampai 500 huruf.", "reason"],
  month: ["Bulan ini tidak bisa diisi lagi. Pilih bulan lain."],
  not_draft: ["Rekap ini sudah diajukan, jadi isinya terkunci. Tambahkan di bulan berikutnya, atau minta Owner menolaknya dulu."],
  period_open: ["Bulan ini belum selesai. Ajukan setelah tanggal tutupnya lewat."],
  earlier_sheet_open: ["Rekap bulan sebelumnya masih menunggu keputusan Owner."],
  commission_open: ["Komisi bulan ini belum masuk batch. Buat batchnya di Rekap Komisi dulu."],
  commission_not_approved: ["Batch komisi bulan ini belum disetujui Owner."],
  amounts_changed: ["Angkanya berubah sejak halaman ini dibuka. Periksa angka terbaru, lalu ajukan lagi."],
  pay_below_zero: ["Ada orang yang hasil akhirnya di bawah nol karena potongan. Kecilkan potongannya dulu."],
  pay_empty: ["Belum ada uang duduk, bonus, atau potongan bulan ini. Komisi saja dibayar dari Rekap Komisi."],
  not_approved: ["Rekap ini belum disetujui Owner."],
  already_paid: ["Rekap ini sudah ditandai dibayar dengan cara lain. Muat ulang halaman."],
  tax_missing: ["Isi pajak untuk setiap orang. Isi 0 bila tidak ada pajak yang dipotong."],
  tax_amount: ["Pajak harus angka bulat tanpa desimal."],
  tax_above_pay: ["Pajak melebihi komisi yang dibayarkan ke orang itu. Isi paling banyak sebesar komisinya."],
  tax_base: ["Jasa dokter yang dibayar pasien tidak boleh lebih kecil dari komisinya."],
  tax_off: ["Pencatatan pajak tidak aktif lagi. Muat ulang halaman, lalu tandai dibayar."],
};
const said = ([error, field]: [string, string?]): PayState => ({ error, ...(field ? { fields: { [field]: error } } : {}) });
// A refusal before the database and an unknown outcome keep n, so the same key is sent again (HYG-AUDIT-95).
const stay = (p: PayState, why: [string, string?]): PayState => ({ ...said(why), n: p.n ?? 0 });
const refusal = (e: unknown): PayState => {
  if (e instanceof GoLiveBlockedError) return { error: "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu." };
  if (e instanceof CommandError) return said(REASON[(e as { reason?: string }).reason ?? ""] ?? [COPY[e.code] ?? COPY.ERR_FORBIDDEN]);
  return { error: unsure("bayaran", e) };
};
const money = (s: string) => { const v = parseWhole(s.replace(/^Rp\s*/i, ""), true); return typeof v === "number" ? v : NaN; };

async function run(p: PayState, f: FormData, fn: (db: Db, key: string) => Promise<unknown>, ok: string): Promise<PayState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: COPY.ERR_INVALID_INPUT, n: (p.n ?? 0) + 1 };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, [COPY.ERR_FORBIDDEN]);
  if (staleContext(f, rc.active.context)) return stay(p, [STALE_CONTEXT]);
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    if (e instanceof CommandError) revalidatePath("/staf/bayaran", "layout"); // the page beside the answer shows the figures of now
    return { ...refusal(e), n: nAfter(p, e) };
  }
  revalidatePath("/staf/bayaran", "layout");
  revalidatePath("/komisi", "layout");
  return { ok, n: (p.n ?? 0) + 1 };
}

export async function rateAction(p: PayState, f: FormData): Promise<PayState> {
  const staff = [...new Set(f.getAll("staff").filter((x): x is string => typeof x === "string" && UUID.test(x)))];
  const [amount, basis, from] = [money(str(f, "amount")), str(f, "basis"), str(f, "from")];
  if (staff.length === 0) return stay(p, ["Pilih paling sedikit satu orang.", "staff"]);
  if (!Number.isSafeInteger(amount) || amount < 0) return stay(p, REASON.rate);
  if (basis !== "plus" && basis !== "higher") return stay(p, ["Pilih cara menghitungnya.", "basis"]);
  if (!DAY.test(from)) return stay(p, ["Isi tanggal mulai.", "from"]);
  return run(p, f, (db, key) => setRate(db, key, { staffIds: staff, amount, basis, from }), staff.length === 1 ? "Uang duduk disimpan." : `Uang duduk ${staff.length} orang disimpan.`);
}
export async function itemAction(p: PayState, f: FormData): Promise<PayState> {
  const [period, staffId, branchId, kind, reason] = ["period", "staff", "branch", "kind", "reason"].map((k) => str(f, k));
  const amount = money(str(f, "amount"));
  if (!MONTH.test(period)) return stay(p, REASON.month);
  if (!UUID.test(staffId)) return stay(p, ["Pilih staf.", "staff"]);
  if (!(ITEM_KINDS as readonly string[]).includes(kind)) return stay(p, ["Pilih jenisnya.", "kind"]);
  if (!Number.isSafeInteger(amount) || amount <= 0) return stay(p, REASON.item);
  if (!UUID.test(branchId)) return stay(p, ["Pilih cabang.", "branch"]);
  if (reason.length < 3 || reason.length > 500) return stay(p, REASON.reason);
  return run(p, f, (db, key) => addItem(db, key, { period, staffId, branchId, kind: kind as ItemKind, amount, reason }), "Baris ditambahkan.");
}
export async function voidItemAction(p: PayState, f: FormData): Promise<PayState> {
  const item = str(f, "item");
  if (!UUID.test(item)) return stay(p, [COPY.ERR_NOT_FOUND]);
  return run(p, f, (db, key) => voidItem(db, key, item), "Baris dihapus.");
}
export async function sendAction(p: PayState, f: FormData): Promise<PayState> {
  const [period, seen] = [str(f, "period"), str(f, "seen")];
  if (!MONTH.test(period) || !seen) return stay(p, [COPY.ERR_INVALID_INPUT]);
  return run(p, f, (db, key) => sendSheet(db, key, period, seen), "Rekap diajukan. Owner menyetujuinya di Persetujuan.");
}
export async function payAction(p: PayState, f: FormData): Promise<PayState> {
  const [sheet, method, period] = [str(f, "sheet"), str(f, "method"), str(f, "period")];
  if (!UUID.test(sheet) || !MONTH.test(period)) return stay(p, [COPY.ERR_INVALID_INPUT]);
  if (method !== "cash" && method !== "transfer") return stay(p, ["Pilih cara bayar."]);
  // the fields of the tax page: one per person who gets commission (an empty one is asked for, never read as 0), and the gross where one is typed
  const [taxes, bases]: [Record<string, number>, Record<string, number>] = [{}, {}];
  for (const [k, v] of f.entries()) {
    if (typeof v !== "string" || !k.startsWith("tax_") && !k.startsWith("base_")) continue;
    const tax = k.startsWith("tax_");
    if (!v.trim()) { if (tax) return stay(p, REASON.tax_missing); continue; }
    const n = money(v.trim());
    if (!Number.isSafeInteger(n) || n < 0) return stay(p, tax ? REASON.tax_amount : REASON.tax_base);
    (tax ? taxes : bases)[k.slice(tax ? 4 : 5)] = n;
  }
  const typed = Object.keys(taxes).length > 0;
  const out = await run(p, f, (db, key) => paySheet(db, key, sheet, method, typed ? taxes : undefined, Object.keys(bases).length > 0 ? bases : undefined), "Rekap ditandai dibayar. Setiap orang bisa membuka slipnya di Bayaran Saya.");
  // the tax rule was switched on while the short form was open: nothing was paid, and the page with the tax fields asks for the rest
  if (!typed && out.error === REASON.tax_missing[0]) redirect(`/staf/bayaran/bayar?bulan=${period}`);
  if (typed && out.ok) redirect(`/staf/bayaran?bulan=${period}&dibayar=1`);
  return out;
}
