"use server";
// Piutang & Refund actions (UX-14; T-078; P02, P05): Ajukan Refund, Batalkan Item, Cairkan Saldo, Tarik Refund, Bayar Refund, Jadikan Piutang,
// Terima Pembayaran, Ajukan Hapus Buku and Hapus Buku. Each refuses a form rendered in another context first (HYG-009),
// carries the form's idempotency key (rotated after every answer: n), and lets the database decide authority and money.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { unsure } from "../../../lib/unsure";
import {
  collectReceivable, convertToReceivable, payRefund, refundPicks, type RefundPick, requestRefund, requestWriteOff, writeOffAsOwner,
  type RefundAccount, type RefundCause,
} from "../../../modules/cashier/receivables/receivables";
import { requestPayout, takeOffLine, withdrawRefund } from "../../../modules/cashier/refunds/refunds";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { cardDetails, PAYLATER_REF } from "../../../modules/cashier/kasir/tender";
import { parseWhole } from "../../../modules/settings/spec";
import { rp } from "../kasir/labels";
import { nAfter } from "../kasir/retry";

// go: a server redirect, never returned; fields: the refused input's name -> its message (FormNotice and Field; the same refusal, located)
export type PiutangState = { error?: string; ok?: string; n?: number; go?: string; /** a payment that leaves something open: its receipt, to print from the answer */ receipt?: string; fields?: Record<string, string> };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk ini. Minta kasir atau manajer cabang.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah diubah orang lain. Muat ulang halaman, lalu ulangi.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: "Belum bisa disimpan: klinik belum dibuka atau sedang ditangguhkan. Hubungi Owner.",
  ERR_IDEMPOTENCY_CONFLICT: "Formulir ini sudah dikirim dengan isi lain. Muat ulang halaman, lalu periksa hasilnya.",
  ERR_NOT_AVAILABLE: "Metode ini dimatikan di Pengaturan › Uang & Kasir.",
  ERR_APPROVER_IS_REQUESTER: "Anda yang mengajukan, jadi orang lain yang harus menyetujui.",
  ERR_BALANCE_INSUFFICIENT: "Saldo pasien tidak cukup.",
};
const REASON: Record<string, string> = {
  "an approval for this subject is already pending or granted": "Ini sudah diajukan. Tunggu keputusannya di Persetujuan.",
  refund_above_paid: "Jumlah refund melebihi yang masih dapat direfund. Muat ulang untuk melihat refund lain di item ini.",
  refund_moved: "Refund untuk item ini baru saja dicatat di layar lain, jadi yang ini belum dicatat. Muat ulang, lalu cocokkan sisanya dulu.",
  line_unpaid: "Item ini masih punya sisa tagihan. Batalkan itemnya di tagihan.",
  package_line: "Batalkan paket di Paket & Saldo untuk mengembalikan nilai paket.",
  line_on_receivable: "Sisa tagihan item ini sudah menjadi piutang.",
  invoice_without_patient: "Penjualan tanpa nama pasien tidak dapat direfund ke saldo.",
  nothing_to_convert: "Tidak ada sisa tagihan yang sudah diberikan untuk dijadikan piutang.",
  unbilled_addition: "Tindakan tambahan yang sudah dikerjakan belum ditagih. Terbitkan tagihannya dulu.",
  void_pending: "Ada pengajuan pembatalan tagihan yang belum diputuskan.",
  write_off_pending_or_settled: "Hapus buku sudah diajukan atau piutang sudah selesai.",
  receivable_settled: "Piutang sudah selesai.",
  overpayment: "Jumlah melebihi sisa piutang.",
  method_disabled: "Metode ini dimatikan di Pengaturan › Uang & Kasir.",
  returned_quantity: "Jumlah barang kembali melebihi yang diserahkan.",
  // 0249 (P02, P05)
  patient_agreed: "Tanyakan dulu ke pasien. Centang Pasien setuju ke saldo, atau pilih Uang.",
  account: "Isi bank, nama pemilik dan nomor rekening (5 sampai 30 angka).",
  paid_from_balance: "Bagian ini dibayar dari saldo, jadi kembalinya ke saldo.",
  not_paid_in_cash: "Pembayarannya bukan tunai, jadi tidak bisa dikembalikan tunai. Pilih Transfer.",
  cash_part_only: "Hanya sebagian yang dulu dibayar tunai. Pilih Tunai dan transfer.",
  no_split: "Refund ini tidak perlu dibagi. Pilih Tunai atau Transfer.",
  refund_absorbed_by_fee: "Refund ini habis untuk biaya konsultasi, jadi tidak ada uang yang dibayarkan. Ajukan ulang ke saldo.",
  // q-market-3, 4 (tender_details)
  card_instalment: "Cicilan kartu hanya untuk kartu kredit di mesin EDC: 3, 6 atau 12 bulan.",
  paylater_not_to_balance: "Item ini dibayar dengan paylater. Uangnya kembali lewat penyedianya, jadi pilih Uang, bukan saldo.",
  paylater_saldo_first: "Sebagian saldo ini berasal dari paylater. Cairkan dulu bagian itu, paling banyak sebesar yang tertulis. Sisanya diajukan sendiri sesudahnya.",
  paylater_first: "Kembalikan dulu bagian yang dibayar dengan paylater, paling banyak sebesar bagian itu. Sisanya diajukan sendiri sesudahnya.",
  paylater_take_off: "Sebagian item ini dibayar dengan paylater dan melebihi sisa tagihan. Terima dulu sisa tagihannya, lalu pakai Ajukan Refund.",
  paylater_back: "Refund ini kembali lewat penyedia paylater. Muat ulang halaman, lalu isi nomor referensi pengembaliannya.",
  not_paid_by_paylater: "Item ini tidak dibayar dengan paylater. Pilih Tunai atau Transfer.",
  paylater_reference: "Isi nomor referensi pengembalian dari penyedia paylater, 4 sampai 60 huruf atau angka.",
  above_balance: "Jumlah melebihi saldo yang bisa dicairkan.",
  owner_payout: "Owner menyetujui pencairan. Staf lain yang mengajukan.",
  quantity_left: "Jumlahnya melebihi yang belum diberikan.",
  invoice_not_issued: "Tagihan ini tidak aktif.", consultation_line: "Biaya konsultasi tidak dibatalkan di sini.",
  discount_pending: "Diskon item ini masih menunggu persetujuan.", charge_pending: "Ada pembayaran online yang belum selesai. Batalkan dulu di tagihan.",
  refund_pending: "Item ini punya refund yang belum selesai.", line_paid: "Item ini sudah lunas. Gunakan Ajukan Refund.",
  delivered: "Item ini sudah diberikan ke pasien.", treatment_running: "Tindakannya sedang berjalan.",
  reason: "Tulis alasan (3 sampai 500 huruf).",
};
const CAUSE = new Set(["clinic", "doctor", "patient"]);
const PICK_CAUSE = "Pilih penyebabnya: klinik, dokter atau pasien.";
const PICK_DEST = "Pilih dikembalikan ke saldo pasien atau uang.";
const PAY_WAYS = ["cash", "transfer", "split", "paylater"] as const;
const money = (s: string) => { const v = parseWhole(s.replace(/^Rp\s*/i, ""), true); return typeof v === "number" ? v : NaN; }; // "12.50" is refused, never 1250
const okMoney = (n: number) => Number.isInteger(n) && n >= 1 && n <= 1_000_000_000_000;
const next = (p: PiutangState, s: PiutangState): PiutangState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-95: a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep after an
// unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: PiutangState, s: PiutangState): PiutangState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) {
    const r = (e as { reason?: string }).reason ?? "";
    if (/owner refunds to balance/.test(r)) return "Owner mengembalikan ke saldo. Pengembalian uang diajukan staf lain.";
    if (/only the owner/.test(r)) return "Hanya Owner yang dapat menghapus buku piutang.";
    if (/reason of at least 10/.test(r)) return "Tulis alasan minimal 10 huruf.";
    if (/^complaint not found/.test(r)) return "Keluhan ini belum dinilai dokter atau bukan milik pasien ini.";
    return REASON[r.split(" ")[0]] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  }
  return unsure("piutang", e);
};
async function run<R>(p: PiutangState, f: FormData, fn: (db: Db, key: string) => Promise<R>, done: (r: R) => PiutangState): Promise<PiutangState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    // An unknown outcome keeps n (the form keeps its key, a retry replays); a refusal rotates it (kasir/retry.ts).
    return { error: message(e), n: nAfter(p, e) };
  }
  revalidatePath("/piutang", "layout");
  revalidatePath("/kasir", "layout"); // the balance and the bill change with a refund
  const out = done(r);
  // A write that opens its result page redirects on the server: the form that sent it may unmount on revalidation
  // (the last refundable line, the converted visit), so a client-side push would be lost.
  if (out.go) redirect(out.go);
  return next(p, out);
}

// The account a refund is transferred to: all three or none. null: something is missing or wrong.
function account(f: FormData): RefundAccount | undefined | null {
  const [bank, holder, number] = [str(f, "acc_bank"), str(f, "acc_holder"), str(f, "acc_number").replace(/[\s-]/g, "")];
  if (!bank && !holder && !number) return undefined;
  return bank.length >= 2 && holder.length >= 2 && /^\d{5,30}$/.test(number) ? { bank, holder, number } : null;
}
const badAccount = (f: FormData) => {
  const at = str(f, "acc_bank").length < 2 ? "acc_bank" : str(f, "acc_holder").length < 2 ? "acc_holder" : "acc_number";
  return { error: REASON.account, fields: { [at]: REASON.account } };
};
type Asked = { cause: RefundCause; destination: "balance" | "cash"; patientAgreed?: boolean; account?: RefundAccount };
/** Cause, destination, agreement and account, as the three request forms send them; else the refusal. */
function asked(f: FormData): Asked | PiutangState {
  const cause = str(f, "cause") as RefundCause;
  const destination = str(f, "destination");
  if (!CAUSE.has(cause)) return { error: PICK_CAUSE, fields: { cause: PICK_CAUSE } };
  if (destination !== "cash" && destination !== "balance") return { error: PICK_DEST, fields: { destination: PICK_DEST } };
  const patientAgreed = str(f, "agreed") === "on";
  if (destination === "balance" && cause !== "patient" && !patientAgreed) return { error: REASON.patient_agreed, fields: { destination: REASON.patient_agreed } };
  const acc = destination === "cash" ? account(f) : undefined;
  if (acc === null) return badAccount(f);
  return { cause, destination, ...(destination === "balance" && cause !== "patient" ? { patientAgreed } : {}), ...(acc ? { account: acc } : {}) };
}
const refused = (a: Asked | PiutangState): a is PiutangState => !("cause" in a);

export async function refundAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const line = str(f, "line");
  const amount = money(str(f, "amount"));
  const reason = str(f, "reason");
  const returned = str(f, "returned") === "on";
  const qty = returned ? Number(str(f, "qty") || "1") : undefined;
  const complaint = str(f, "complaint");
  if (!UUID.test(line)) return stay(p, { error: "Pilih item di tagihan." });
  const a = asked(f);
  if (refused(a)) return stay(p, a);
  if (!okMoney(amount)) return stay(p, { error: "Isi jumlah refund.", fields: { amount: "Isi jumlah refund." } });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.reason, fields: { reason: REASON.reason } });
  if (qty !== undefined && (!Number.isInteger(qty) || qty < 1 || qty > 10000)) return stay(p, { error: "Isi jumlah barang kembali.", fields: { qty: "Isi jumlah barang kembali." } });
  if (complaint && !UUID.test(complaint)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => requestRefund(db, key, line, { amount, reason, ...a, returnedQuantity: qty, ...(returned ? { goodsLeft: str(f, "goods") !== "inside" } : {}), ...(complaint ? { complaintId: complaint } : {}) }, UUID.test(str(f, "invoice")) && /^\d{1,12}$/.test(str(f, "room")) ? { invoiceId: str(f, "invoice"), room: Number(str(f, "room")) } : undefined),
    (r) => r.state === "paid"
      ? { ok: `Refund ${rp(amount)} masuk ke saldo pasien.`, go: `/piutang/refund/${r.refund_id}` }
      : { ok: "Refund diajukan. Menunggu persetujuan.", go: `/piutang/refund/${r.refund_id}` });
}
/** Batalkan Item: an undelivered item leaves an issued, part-paid bill. */
// The bill to refund, by name, No. RM or bill number: a POST, so no name lands in a URL.
export type RefundFindState = { error?: string; hits?: RefundPick[]; q?: string; n?: number };
export async function findRefundAction(p: RefundFindState, f: FormData): Promise<RefundFindState> {
  const q = str(f, "q").slice(0, 80);
  const done = (s: RefundFindState): RefundFindState => ({ ...s, q, n: (p.n ?? 0) + 1 });
  if (!q) return done({}); // an emptied field: the newest again
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || rc.active.context.actingRole === "auditor") return done({ error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return done({ error: STALE_CONTEXT });
  try {
    return done({ hits: await withTenantContext(await appPool(), rc.active.context, (db) => refundPicks(db, q)) });
  } catch (e) {
    return done({ error: message(e) });
  }
}

export async function takeOffAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const line = str(f, "line");
  const quantity = Number(str(f, "qty") || "1");
  const reason = str(f, "reason");
  if (!UUID.test(line)) return stay(p, { error: "Pilih item yang dibatalkan." });
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) return stay(p, { error: "Isi jumlah yang dibatalkan.", fields: { qty: "Isi jumlah yang dibatalkan." } });
  // Nothing is left to give back: the server covers the other items or only cancels, so there is no choice to ask for.
  const a = f.has("destination") ? asked(f) : CAUSE.has(str(f, "cause")) ? { cause: str(f, "cause") as RefundCause, destination: "balance" as const } : { error: PICK_CAUSE, fields: { cause: PICK_CAUSE } };
  if (refused(a)) return stay(p, a);
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.reason, fields: { reason: REASON.reason } });
  return run(p, f, (db, key) => takeOffLine(db, key, line, { quantity, reason, ...a }), (r) => {
    const rest = r.moved - r.covered;
    return {
      ok: ["Item dibatalkan.", r.cancelled > 0 && `${rp(r.cancelled)} tidak ditagih lagi.`, r.covered > 0 && `${rp(r.covered)} dipakai membayar item lain di tagihan ini.`,
        rest > 0 && (r.payout_id ? `${rp(rest)} diajukan untuk dikembalikan. Menunggu persetujuan.` : `${rp(rest)} masuk saldo pasien.`)].filter(Boolean).join(" "),
      ...(r.payout_id ? { go: `/piutang/refund/${r.payout_id}` } : {}),
    };
  });
}
/** Cairkan Saldo: asked here, approved by another person, paid on the refund's page. */
export async function payoutAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const patient = str(f, "patient");
  const branch = str(f, "branch");
  const amount = money(str(f, "amount"));
  const cause = str(f, "cause") as RefundCause;
  const reason = str(f, "reason");
  if (!UUID.test(patient) || (branch && !UUID.test(branch))) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!okMoney(amount)) return stay(p, { error: "Isi jumlah yang dicairkan.", fields: { amount: "Isi jumlah yang dicairkan." } });
  if (!CAUSE.has(cause)) return stay(p, { error: PICK_CAUSE, fields: { cause: PICK_CAUSE } });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.reason, fields: { reason: REASON.reason } });
  const acc = account(f);
  if (acc === null) return stay(p, badAccount(f));
  return run(p, f, (db, key) => requestPayout(db, key, patient, branch || null, { amount, cause, reason, ...(acc ? { account: acc } : {}) }),
    (r) => ({ ok: `Pencairan ${rp(amount)} diajukan. Menunggu persetujuan.`, go: `/piutang/refund/${r.refund_id}` }));
}
export async function withdrawRefundAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const refund = str(f, "refund");
  if (!UUID.test(refund)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => withdrawRefund(db, key, refund), () => ({ ok: "Refund ditarik. Tidak ada uang yang keluar." }));
}
export async function payRefundAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const refund = str(f, "refund");
  const method = PAY_WAYS.find((x) => x === str(f, "method")); // an unknown way is refused, never paid in cash
  const bank = str(f, "bank");
  const reference = str(f, "reference");
  if (!UUID.test(refund)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!method) return stay(p, { error: "Pilih cara bayar.", fields: { method: "Pilih cara bayar." } });
  if (method === "paylater" && !PAYLATER_REF.test(reference)) return stay(p, { error: REASON.paylater_reference, fields: { reference: REASON.paylater_reference } });
  if (method !== "cash" && method !== "paylater" && (!bank || !reference)) return stay(p, { error: "Isi bank dan nomor referensi transfer.", fields: { [bank ? "reference" : "bank"]: "Isi bank dan nomor referensi transfer." } });
  return run(p, f, (db, key) => payRefund(db, key, refund, method, method === "cash" ? undefined : method === "paylater" ? { reference } : { bank, reference }), () => ({ ok: "Refund dibayar." }));
}
export async function convertAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const visit = str(f, "visit");
  if (!UUID.test(visit)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => convertToReceivable(db, key, visit),
    (r) => ({ ok: "Sisa tagihan dijadikan piutang. Kunjungan dapat ditutup.", go: `/piutang/${r.receivable_id}` }));
}
export async function collectAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const receivable = str(f, "receivable");
  const method = str(f, "method");
  const amount = money(str(f, "amount"));
  const refuse = (error: string, field: string | null) => stay(p, { error, ...(field ? { fields: { [field]: error } } : {}) });
  if (!UUID.test(receivable) || !["cash", "edc", "transfer", "balance"].includes(method)) return refuse("Pilih metode bayar.", UUID.test(receivable) ? "method" : null);
  if (!okMoney(amount)) return refuse("Isi jumlah pembayaran.", "amount");
  const tendered = method === "cash" ? money(str(f, "tendered") || String(amount)) : undefined;
  if (tendered !== undefined && (!okMoney(tendered) || tendered < amount)) return refuse("Uang diterima kurang dari jumlah.", "tendered");
  const details = cardDetails(method, str(f, "card_type"), str(f, "instalment_months"));
  return run(p, f, (db, key) => collectReceivable(db, key, receivable, { method: method as "cash" | "edc" | "transfer" | "balance", amount, cashTendered: tendered, ...(Object.keys(details).length ? { details } : {}) }),
    // Paid in full: the form leaves the page with its answer, so the receipt opens (amount and change, to print).
    (r) => ({ ok: `Pembayaran piutang diterima. Struk ${r.number}.${r.change > 0 ? ` Kembalian ${rp(r.change)}.` : ""}`, ...(r.open === 0 ? { go: `/kasir/struk/${r.receipt_id}?dari=${receivable}` } : { receipt: r.receipt_id }) }));
}
export async function requestWriteOffAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const receivable = str(f, "receivable");
  const reason = str(f, "reason");
  if (!UUID.test(receivable)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.reason });
  return run(p, f, (db, key) => requestWriteOff(db, key, receivable, reason), () => ({ ok: "Hapus buku diajukan. Menunggu keputusan Owner di Persetujuan." }));
}
export async function writeOffAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const receivable = str(f, "receivable");
  const reason = str(f, "reason");
  if (!UUID.test(receivable)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (reason.length < 10 || reason.length > 500) return stay(p, { error: "Tulis alasan minimal 10 huruf." });
  return run(p, f, (db, key) => writeOffAsOwner(db, key, receivable, reason), () => ({ ok: "Piutang dihapus buku." }));
}
