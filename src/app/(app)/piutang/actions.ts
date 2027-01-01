"use server";
// Piutang & Refund actions (UX-14; T-078; P02, P05): Ajukan Refund, Batalkan Item, Cairkan Saldo, Tarik Refund, Bayar Refund, Jadikan Piutang,
// Terima Pembayaran, Ajukan Hapus Buku and Hapus Buku. Each refuses a form rendered in another context first (HYG-009),
// carries the form's idempotency key (rotated after every answer: n), and lets the database decide authority and money.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID, wholeOf } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { cancelApproval } from "../../../modules/approvals/approvals";
import {
  type Collection, collectReceivable, convertToReceivable, payRefund, ReceivableError, refundPicks, type RefundPick, requestRefund, requestWriteOff, writeOffAsOwner,
  type RefundAccount, type RefundCause,
} from "../../../modules/cashier/receivables/receivables";
import { takenOnMachines } from "../../../modules/cashier/machines/machines";
import { machineOf } from "../../../modules/cashier/machines/model";
import type { ColleagueDrawer } from "../../../modules/accounting/cash/cash";
import { refundList, type RefundListRow, requestPayout, takeOffLine, withdrawRefund } from "../../../modules/cashier/refunds/refunds";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { cardDetails, PAYLATER_REF, referenceDetails } from "../../../modules/cashier/kasir/tender";
import { parseWhole } from "../../../modules/settings/spec";
import { DRAWER_SHORT, rp, TENDER_REASON } from "../kasir/labels";
import { askDrawer, type Door, drawerAnswer, type DrawerState, paidInto, rememberDrawer } from "../kasir/drawer";
import { nAfter } from "../kasir/retry";

// go: a server redirect, never returned; fields: the refused input's name -> its message (FormNotice and Field; the same refusal, located)
export type PiutangState = DrawerState & { error?: string; ok?: string; n?: number; go?: string; /** a payment that leaves something open: its receipt, to print from the answer */ receipt?: string; fields?: Record<string, string> };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk ini. Minta kasir atau manajer cabang.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah diubah orang lain. Muat ulang halaman, lalu ulangi.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_NOT_AVAILABLE: "Metode ini dimatikan di Pengaturan › Uang & Kasir.",
  ERR_APPROVER_IS_REQUESTER: "Anda yang mengajukan, jadi orang lain yang harus menyetujui.",
  ERR_BALANCE_INSUFFICIENT: "Saldo pasien tidak cukup.",
  ERR_GATE_CLOSED: "PPN belum bisa dihitung karena aturannya belum disetujui. Minta Owner atau Keuangan menyelesaikannya di Kepatuhan.",
};
const REASON: Record<string, string> = {
  "an approval for this subject is already pending or granted": "Ini sudah diajukan. Tunggu keputusannya di Persetujuan.",
  refund_above_paid: "Jumlah refund melebihi yang masih dapat direfund. Muat ulang untuk melihat refund lain di item ini.",
  conversion_moved: "Sisa tagihan berubah. Muat ulang dan periksa jumlahnya sebelum menjadikannya piutang.",
  receivable_moved: "Sisa piutang berubah. Muat ulang dan periksa pembayarannya dulu.",
  line_moved: "Item tagihan ini baru saja berubah di layar lain, jadi belum dibatalkan. Periksa lagi jumlah dan uangnya.",
  take_off_moved: "Tagihan ini baru saja berubah, jadi item belum dibatalkan. Periksa lagi berapa uang yang kembali ke pasien, lalu kirim lagi.",
  payout_moved: "Saldo yang bisa dicairkan berubah. Muat ulang dan periksa pengajuan sebelumnya.",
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
  consultation_item: "Layanan konsultasi tidak ada di Katalog, jadi biaya konsultasi belum bisa ditagih. Minta Owner menambahkannya di Katalog.",
  returned_quantity: "Jumlah barang kembali melebihi yang diserahkan.",
  // 0249 (P02, P05)
  patient_agreed: "Tanyakan dulu ke pasien. Centang Pasien setuju ke saldo, atau pilih Uang.",
  account: "Isi bank, nama pemilik dan nomor rekening (5 sampai 30 angka).",
  paid_from_balance: "Bagian ini dibayar dari saldo, jadi kembalinya ke saldo.",
  correction_pending: "Koreksi metode pembayaran ini belum diputuskan. Tunggu keputusannya di Persetujuan, lalu kembalikan uangnya.",
  not_paid_in_cash: "Pembayarannya bukan tunai, jadi tidak bisa dikembalikan tunai. Pilih Transfer.",
  drawer_short: DRAWER_SHORT,
  cash_part_only: "Hanya sebagian yang dulu dibayar tunai. Pilih Tunai dan transfer.",
  no_split: "Refund ini tidak perlu dibagi. Pilih Tunai atau Transfer.",
  refund_absorbed_by_fee: "Refund ini habis untuk biaya konsultasi, jadi tidak ada uang yang dibayarkan. Ajukan ulang ke saldo.",
  // q-market-3, 4 (tender_details)
  ...TENDER_REASON,
  card_instalment: "Cicilan kartu hanya untuk kartu kredit di mesin EDC: 3, 6 atau 12 bulan.",
  paylater_not_to_balance: "Item ini dibayar dengan paylater atau voucher platform. Uangnya kembali lewat penyedianya, jadi pilih Uang, bukan saldo.",
  paylater_saldo_first: "Sebagian saldo ini berasal dari paylater atau voucher platform. Cairkan dulu bagian itu, paling banyak sebesar yang tertulis. Sisanya diajukan sendiri sesudahnya.",
  paylater_other_branch: "Sebagian saldo ini dibayar dengan paylater atau voucher platform di cabang lain. Bagian itu dicairkan oleh cabang yang menerima pembayarannya. Sesudah itu sisanya bisa diajukan di sini.",
  paylater_first: "Kembalikan dulu bagian yang dibayar dengan paylater atau voucher platform, paling banyak sebesar bagian itu. Sisanya diajukan sendiri sesudahnya.",
  paylater_take_off: "Sebagian item ini dibayar dengan paylater atau voucher platform dan melebihi sisa tagihan. Terima dulu sisa tagihannya, lalu pakai Ajukan Refund.",
  paylater_back: "Refund ini kembali lewat penyedianya. Muat ulang halaman, lalu isi nomor referensi pengembaliannya.",
  not_paid_by_paylater: "Item ini tidak dibayar dengan paylater atau voucher platform. Pilih Tunai atau Transfer.",
  paylater_reference: "Isi nomor referensi pengembalian dari penyedianya, 4 sampai 60 huruf atau angka.",
  above_balance: "Jumlah melebihi saldo yang bisa dicairkan.",
  owner_payout: "Owner menyetujui pencairan. Staf lain yang mengajukan.",
  ask_destination: "Tagihannya baru saja berubah, jadi item belum dibatalkan. Sekarang ada uang yang kembali ke pasien. Tanyakan pasien, pilih saldo atau uang, lalu kirim lagi.",
  quantity_left: "Jumlahnya melebihi yang belum diberikan.",
  invoice_not_issued: "Tagihan ini tidak aktif.", consultation_line: "Biaya konsultasi tidak dibatalkan di sini.",
  discount_pending: "Diskon item ini masih menunggu persetujuan.", charge_pending: "Ada pembayaran online yang belum selesai. Batalkan dulu di tagihan.",
  // 0634
  refund_first: "Layanan atau produk ini masih punya refund yang belum selesai. Selesaikan atau tarik refund itu dulu di Piutang & Refund, lalu ajukan yang ini.",
  refund_bill_open: "Tagihan lain untuk layanan atau produk ini di kunjungan yang sama belum lunas. Terima pembayarannya atau batalkan tagihan itu dulu, lalu ulangi.",
  refund_other_line: "Baris ini tidak punya cukup sesi yang belum diberikan. Uangnya ada di baris lain layanan yang sama dengan harga berbeda: ajukan refund di baris itu, lalu sisanya di sini. Kalau refund ini karena keluhan atas tindakan yang sudah diberikan, pilih keluhannya. Refund yang terlanjur diajukan di baris ini ditarik dulu.",
  refund_under_way: "Tindakannya sedang berjalan dan memakai uang ini. Tunggu tindakannya selesai atau dihentikan, lalu ulangi. Yang belum berjalan bisa direfund sekarang dengan jumlah lebih kecil.",
  refund_given_since: "Sesi paketnya sudah diberikan sejak refund ini diajukan. Tarik refund ini, lalu ajukan lagi.",
  refund_pending: "Item ini punya refund yang belum selesai.", line_paid: "Item ini sudah lunas. Gunakan Ajukan Refund.",
  delivered: "Item ini sudah diberikan ke pasien.", treatment_running: "Tindakannya sedang berjalan.",
  reason: "Tulis alasan (3 sampai 500 huruf).",
};
const CAUSE = new Set(["clinic", "doctor", "patient"]);
const PICK_CAUSE = "Pilih penyebabnya: klinik, dokter atau pasien.";
const PICK_DEST = "Pilih dikembalikan ke saldo pasien atau uang.";
const PAY_WAYS = ["cash", "transfer", "split", "paylater", "voucher"] as const;
const money = (s: string) => { const v = parseWhole(s.replace(/^Rp\s*/i, ""), true); return typeof v === "number" ? v : NaN; }; // "12.50" is refused, never 1250
const optSeen = (f: FormData) => (f.has("seen") ? wholeOf(str(f, "seen")) : undefined);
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
async function run<R>(p: PiutangState, f: FormData, fn: (db: Db, key: string) => Promise<R>, done: (r: R) => PiutangState, door?: Door): Promise<PiutangState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  let r: R;
  let into: ColleagueDrawer | null = null;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      if (door) await askDrawer(db, f, door);
      const x = await fn(db, key);
      into = door ? await paidInto(db, key, door) : null;
      return x;
    });
  } catch (e) {
    const asked = door && await drawerAnswer(e, rc.active.context, door);
    if (asked) return asked.answered ? next(p, asked.state) : stay(p, asked.state); // a question uses no key up
    // An unknown outcome keeps n (the form keeps its key, a retry replays); a refusal rotates it (kasir/retry.ts).
    if (["ask_destination", "line_moved", "take_off_moved"].includes((e as { reason?: string }).reason ?? "")) revalidatePath("/kasir", "layout"); // the form then shows the choice
    return { error: message(e), n: nAfter(p, e) };
  }
  revalidatePath("/piutang", "layout");
  revalidatePath("/kasir", "layout"); // the balance and the bill change with a refund
  const out = { ...done(r), ...(door ? await rememberDrawer(rc.active.context, into, door) : {}) };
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
  const qty = returned ? wholeOf(str(f, "qty") || "1") : undefined;
  const complaint = str(f, "complaint");
  if (!UUID.test(line)) return stay(p, { error: "Pilih item di tagihan." });
  const a = asked(f);
  if (refused(a)) return stay(p, a);
  if (!okMoney(amount)) return stay(p, { error: "Isi jumlah refund.", fields: { amount: str(f, "amount") ? "Tulis jumlah dalam rupiah bulat, lebih dari Rp0. Contoh: 150.000." : "Isi jumlah refund." } });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.reason, fields: { reason: REASON.reason } });
  if (qty !== undefined && (!Number.isInteger(qty) || qty < 1 || qty > 10000)) return stay(p, { error: "Isi jumlah barang kembali.", fields: { qty: "Isi jumlah barang kembali." } });
  if (complaint && !UUID.test(complaint)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const s = await run(p, f, (db, key) => requestRefund(db, key, line, { amount, reason, ...a, returnedQuantity: qty, ...(returned ? { goodsLeft: str(f, "goods") !== "inside" } : {}), ...(complaint ? { complaintId: complaint } : {}) }, UUID.test(str(f, "invoice")) && /^\d{1,12}$/.test(str(f, "room")) ? { invoiceId: str(f, "invoice"), room: Number(str(f, "room")) } : undefined),
    (r) => r.state === "paid"
      ? { ok: `Refund ${rp(amount)} masuk ke saldo pasien.`, go: `/piutang/refund/${r.refund_id}` }
      : { ok: "Refund diajukan. Menunggu persetujuan.", go: `/piutang/refund/${r.refund_id}` });
  return s.error === REASON.refund_above_paid ? { ...s, fields: { amount: s.error } } : s;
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
  const quantity = wholeOf(str(f, "qty") || "1");
  const reason = str(f, "reason");
  if (!UUID.test(line)) return stay(p, { error: "Pilih item yang dibatalkan." });
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) return stay(p, { error: "Isi jumlah yang dibatalkan.", fields: { qty: "Isi jumlah yang dibatalkan." } });
  // Nothing is left to give back: the server covers the other items or only cancels, so there is no choice to ask for.
  const a = f.has("destination") ? asked(f) : CAUSE.has(str(f, "cause")) ? { cause: str(f, "cause") as RefundCause, destination: "balance" as const } : { error: PICK_CAUSE, fields: { cause: PICK_CAUSE } };
  if (refused(a)) return stay(p, a);
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.reason, fields: { reason: REASON.reason } });
  // The bill may have changed since the form was drawn: when money is left now and nobody asked the patient, everything is taken back and the form asks.
  const seen = f.has("invoice") ? { invoiceId: str(f, "invoice"), units: wholeOf(str(f, "units")), paid: wholeOf(str(f, "paid")), cancelled: wholeOf(str(f, "cancelled")), moved: wholeOf(str(f, "moved")), total: wholeOf(str(f, "total")), owed: wholeOf(str(f, "owed")) } : undefined;
  if (seen && !UUID.test(seen.invoiceId)) return stay(p, { error: REASON.line_moved });
  const unasked = () => new ReceivableError("ERR_VERSION_CONFLICT", "ask_destination");
  return run(p, f, async (db, key) => {
    if (f.has("destination")) return takeOffLine(db, key, line, { quantity, reason, ...a }, seen);
    const r = await takeOffLine(db, key, line, { quantity, reason, ...a }, seen).catch((e) => { throw (e as { reason?: string }).reason === "patient_agreed" ? unasked() : e; });
    if (r.moved > r.covered) throw unasked();
    return r;
  }, (r) => {
    const rest = r.moved - r.covered;
    return {
      ok: ["Item dibatalkan.", r.cancelled > 0 && `${rp(r.cancelled)} tidak ditagih lagi.`, r.covered > 0 && `${rp(r.covered)} dipakai membayar item lain di tagihan ini.`,
        rest > 0 && (r.payout_id ? `${rp(rest)} diajukan untuk dikembalikan. Menunggu persetujuan.` : `${rp(rest)} masuk saldo pasien.`)].filter(Boolean).join(" "),
      ...(r.payout_id ? { go: `/piutang/refund/${r.payout_id}` } : {}),
    };
  });
}
/** Cari refund (AU-money-14). A POST, so no name lands in a URL; the database keeps a manager and an FO/cashier to their branch (refund_list). */
export type RefundsFound = { error?: string; q?: string; found?: { total: number; rows: RefundListRow[] } };
export async function findRefundsAction(_: RefundsFound, f: FormData): Promise<RefundsFound> {
  const q = f.has("clear") ? "" : str(f, "q").slice(0, 80);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, q };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, q };
  if (!q) return {}; // an emptied field: the page's own list again
  if (q.length < 2) return { error: "Ketik minimal 2 huruf atau angka.", q };
  try {
    const { total, rows } = await withTenantContext(await appPool(), rc.active.context, (db) => refundList(db, { query: q }));
    return { found: { total, rows }, q };
  } catch (e) {
    return { error: message(e), q };
  }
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
  return run(p, f, (db, key) => requestPayout(db, key, patient, branch || null, { amount, cause, reason, ...(acc ? { account: acc } : {}) }, optSeen(f)),
    (r) => ({ ok: `Pencairan ${rp(amount)} diajukan. Menunggu persetujuan.`, go: `/piutang/refund/${r.refund_id}` }));
}
export async function withdrawRefundAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const refund = str(f, "refund");
  if (!UUID.test(refund)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const approval = str(f, "approval"); // nobody decided it yet: the one who asked takes the request back
  if (approval && !UUID.test(approval)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, async (db, key) => { if (approval) await cancelApproval(db, approval); else await withdrawRefund(db, key, refund); }, () => ({ ok: "Refund ditarik. Tidak ada uang yang keluar." }));
}
export async function payRefundAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const refund = str(f, "refund");
  const method = PAY_WAYS.find((x) => x === str(f, "method")); // an unknown way is refused, never paid in cash
  const bank = str(f, "bank");
  const reference = str(f, "reference");
  if (!UUID.test(refund)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!method) return stay(p, { error: "Pilih cara bayar.", fields: { method: "Pilih cara bayar." } });
  const provider = method === "paylater" || method === "voucher";
  if (provider && !PAYLATER_REF.test(reference)) return stay(p, { error: REASON.paylater_reference, fields: { reference: REASON.paylater_reference } });
  if (method !== "cash" && !provider && (!bank || !reference)) return stay(p, { error: "Isi bank dan nomor referensi transfer.", fields: { [bank ? "reference" : "bank"]: "Isi bank dan nomor referensi transfer." } });
  return run(p, f, (db, key) => payRefund(db, key, refund, method, method === "cash" ? undefined : provider ? { reference } : { bank, reference }), () => ({ ok: "Refund dibayar." }));
}
export async function convertAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const visit = str(f, "visit");
  if (!UUID.test(visit)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => convertToReceivable(db, key, visit, optSeen(f)),
    (r) => ({ ok: "Sisa tagihan dijadikan piutang. Kunjungan dapat ditutup.", go: `/piutang/${r.receivable_id}` }));
}
export async function collectAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const receivable = str(f, "receivable");
  const method = str(f, "method");
  const amount = money(str(f, "amount"));
  const refuse = (error: string, field: string | null) => stay(p, { error, ...(field ? { fields: { [field]: error } } : {}) });
  if (!UUID.test(receivable) || !["cash", "edc", "transfer", "balance", "qris_manual", "paylater"].includes(method)) return refuse("Pilih metode bayar.", UUID.test(receivable) ? "method" : null);
  if (!okMoney(amount)) return refuse("Isi jumlah pembayaran.", "amount");
  const tendered = method === "cash" ? money(str(f, "tendered") || String(amount)) : undefined;
  if (tendered !== undefined && (!okMoney(tendered) || tendered < amount)) return refuse("Uang diterima kurang dari jumlah.", "tendered");
  const byRef = referenceDetails(method, str(f, "provider"), str(f, "reference"));
  if (byRef && "refusal" in byRef) return refuse(TENDER_REASON[byRef.refusal], byRef.refusal === "paylater_provider" ? "provider" : "reference");
  const details = byRef ? byRef.details : cardDetails(method, str(f, "card_type"), str(f, "instalment_months"));
  return run(p, f, async (db, key) => {
    const r = await collectReceivable(db, key, receivable, { method: method as Collection["method"], amount, cashTendered: tendered, ...(Object.keys(details).length ? { details } : {}) }, optSeen(f));
    await takenOnMachines(db, r, [{ seq: 1, machine: machineOf(f, method) }]); // MF-7
    return r;
  },
    // Paid in full: the form leaves the page with its answer, so the receipt opens (amount and change, to print).
    (r) => ({ ok: `Pembayaran piutang diterima. Struk ${r.number}.${r.change > 0 ? ` Kembalian ${rp(r.change)}.` : ""}`, ...(r.open === 0 ? { go: `/kasir/struk/${r.receipt_id}?dari=${receivable}` } : { receipt: r.receipt_id }) }),
    { command: "receivable_collect", cash: method === "cash", kind: "receivable", id: receivable });
}
export async function requestWriteOffAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const receivable = str(f, "receivable");
  const reason = str(f, "reason");
  if (!UUID.test(receivable)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.reason });
  return run(p, f, (db, key) => requestWriteOff(db, key, receivable, reason, optSeen(f)), () => ({ ok: "Hapus buku diajukan. Menunggu keputusan Owner di Persetujuan." }));
}
export async function writeOffAction(p: PiutangState, f: FormData): Promise<PiutangState> {
  const receivable = str(f, "receivable");
  const reason = str(f, "reason");
  if (!UUID.test(receivable)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (reason.length < 10 || reason.length > 500) return stay(p, { error: "Tulis alasan minimal 10 huruf." });
  return run(p, f, (db, key) => writeOffAsOwner(db, key, receivable, reason, optSeen(f)), () => ({ ok: "Piutang dihapus buku." }));
}
