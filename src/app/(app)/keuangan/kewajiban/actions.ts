"use server";
// Piutang & Kewajiban Layanan actions (UX-22 ▸ Kewajiban; T-104, owner D-A1): Catat PPN Masukan and Catat Setoran PPN, and Catat Setoran
// QRIS/EDC (HYG-AUDIT-37, migration 0174). Each refuses a form
// rendered in another context first (HYG-009 B2-1), carries the form's idempotency key (rotated after every answer: n) and lets the database
// decide authority (finance), PKP status and the period total.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { keep, str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { isCalendarDate, recordGatewaySettlement, recordVatInputCredit, recordVatPayment, reverseGatewaySettlement, SETTLEMENT_METHODS, type SettlementMethod } from "../../../../modules/accounting/subledgers/subledgers";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { parseWhole } from "../../../../modules/settings/spec";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";

export type VatState = { error?: string; ok?: string; n?: number; values?: Record<string, string> };
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Keuangan yang dapat mencatat PPN.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_NOT_AVAILABLE: "Klinik tidak berstatus PKP pada masa pajak ini.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const REASON: Record<string, string> = {
  below_zero: "Koreksi ini membuat total masa pajak di bawah nol.",
  period: "Masa pajak tidak boleh setelah bulan ini, dan tanggal harus di dalam atau setelah masa pajak tanpa melewati hari ini.",
  reason: "Koreksi (jumlah negatif) wajib diberi alasan 10 sampai 500 huruf.",
  amount: "Isi jumlah selain nol.",
  not_pkp: COPY.ERR_NOT_AVAILABLE,
};
const money = (s: string) => { const v = parseWhole(s.replace(/^Rp\s*/i, ""), true); return typeof v === "number" ? v : NaN; }; // "12.50" is refused, never 1250
const next = (p: VatState, s: VatState): VatState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-95: a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep after an
// unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: VatState, s: VatState): VatState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) {
    const r = (e as { reason?: string }).reason ?? "";
    return REASON[r] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  }
  return unsure("kewajiban", e);
};

async function save(p: VatState, f: FormData, kind: "input" | "paid"): Promise<VatState> {
  const period = str(f, "period");
  const amount = money(str(f, "amount"));
  const date = str(f, "date");
  const reference = str(f, "reference");
  const reason = str(f, "reason");
  const bad = (error: string) => stay(p, { error, values: keep(f) });
  if (!PERIOD.test(period)) return bad("Pilih masa pajak.");
  if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 1_000_000_000_000) return bad(REASON.amount);
  if (!isCalendarDate(date)) return bad("Isi tanggal yang benar.");
  if (reference.length < 1 || reference.length > (kind === "input" ? 80 : 40)) return bad(kind === "input" ? "Isi referensi faktur masukan (maksimal 80 karakter)." : "Isi NTPN (maksimal 40 karakter).");
  if (amount < 0 && (reason.length < 10 || reason.length > 500)) return bad(REASON.reason);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  const fact = { taxPeriod: period, amount, date, reference, reason: amount < 0 ? reason : null };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => (kind === "input" ? recordVatInputCredit(db, key, fact) : recordVatPayment(db, key, fact)));
  } catch (e) {
    // An unknown outcome keeps n (the form keeps its key, a retry replays); a refusal rotates it (kasir/retry.ts).
    return { error: message(e), values: keep(f), n: nAfter(p, e) };
  }
  revalidatePath("/keuangan/kewajiban");
  return next(p, { ok: kind === "input" ? "PPN masukan dicatat." : "Setoran PPN dicatat." });
}
export async function inputCreditAction(p: VatState, f: FormData): Promise<VatState> {
  return save(p, f, "input");
}
export async function vatPaidAction(p: VatState, f: FormData): Promise<VatState> {
  return save(p, f, "paid");
}

// Setoran QRIS/EDC: finance only (the database decides), keyed like the PPN facts; a refusal names what to fix.
const SETTLE_COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Keuangan yang dapat mencatat setoran QRIS/EDC.",
  ERR_NOT_FOUND: "Cabang tidak ditemukan.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: COPY.ERR_IDEMPOTENCY_CONFLICT,
  ERR_INVALID_INPUT: COPY.ERR_INVALID_INPUT,
};
const SETTLE_REASON: Record<string, string> = {
  above_open_clearing: "Jumlahnya melebihi uang yang masih menunggu cair untuk cabang dan metode ini pada tanggal tersebut.",
  machine_above_open: "Jumlahnya melebihi uang yang masih menunggu cair di mesin atau penyedia ini. Periksa mesinnya, atau pilih Tidak disebut bila pencairannya untuk beberapa mesin sekaligus.",
  "machine not found": "Mesin atau penyedianya tidak ditemukan untuk cabang dan metode ini. Muat ulang halaman.",
  duplicate_reference: "Referensi ini sudah pernah dicatat.",
  received_above_gross: "Jumlah masuk rekening tidak boleh lebih besar dari jumlah dicairkan.",
  date: "Tanggal setoran tidak boleh setelah hari ini.",
  amount: "Isi jumlah dalam rupiah bulat lebih dari nol.",
  settlement_reversed: "Setoran ini sudah dibatalkan. Muat ulang halaman.",
  settlement_month_locked: "Bulan setoran ini sudah dikunci, jadi tidak bisa dibatalkan lagi. Catat koreksinya lewat jurnal di Buku Besar.",
  reason: "Tulis alasan (3 sampai 300 huruf).",
  "settlement not found": "Setoran tidak ditemukan. Muat ulang halaman.",
};
export async function settlementAction(p: VatState, f: FormData): Promise<VatState> {
  const branchId = str(f, "branch");
  const method = str(f, "method") as SettlementMethod;
  const settledOn = str(f, "date");
  const gross = money(str(f, "gross"));
  const received = money(str(f, "received"));
  const reference = str(f, "reference");
  const machine = str(f, "machine");
  const bad = (error: string) => stay(p, { error, values: keep(f) });
  if (!UUID.test(branchId)) return bad("Pilih cabang.");
  if (!(SETTLEMENT_METHODS as readonly string[]).includes(method)) return bad("Pilih metode.");
  if (!isCalendarDate(settledOn)) return bad("Isi tanggal yang benar.");
  if (![gross, received].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 1_000_000_000_000)) return bad(SETTLE_REASON.amount);
  if (received > gross) return bad(SETTLE_REASON.received_above_gross);
  if (reference.length < 3 || reference.length > 80) return bad("Isi nomor referensi dari rekening koran (3 sampai 80 karakter).");
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: SETTLE_COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => recordGatewaySettlement(db, key, { branchId, method, settledOn, gross, received, reference, machineId: UUID.test(machine) ? machine : null }));
  } catch (e) {
    let error: string;
    if (e instanceof GoLiveBlockedError) error = message(e);
    else if (e instanceof CommandError) error = SETTLE_REASON[(e as { reason?: string }).reason ?? ""] ?? SETTLE_COPY[e.code] ?? SETTLE_COPY.ERR_FORBIDDEN;
    else error = message(e);
    // An unknown outcome keeps n (the form keeps its key, a retry replays); a refusal rotates it (kasir/retry.ts).
    return { error, values: keep(f), n: nAfter(p, e) };
  }
  revalidatePath("/keuangan/kewajiban");
  revalidatePath("/keuangan/mutasi");
  return next(p, { ok: `Setoran dicatat: Rp${new Intl.NumberFormat("id-ID").format(gross)} dicairkan, biaya MDR Rp${new Intl.NumberFormat("id-ID").format(gross - received)}.` });
}
// Batalkan Setoran (on Mutasi Pembayaran): the wrong payout is taken back whole; the right one is recorded again with Catat Setoran.
export async function settlementReverseAction(p: VatState, f: FormData): Promise<VatState> {
  const id = str(f, "settlement");
  const reason = str(f, "reason");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  if (reason.length < 3 || reason.length > 300) return stay(p, { error: SETTLE_REASON.reason, values: keep(f) });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: SETTLE_COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => reverseGatewaySettlement(db, key, id, reason));
  } catch (e) {
    const error = e instanceof CommandError && !(e instanceof GoLiveBlockedError)
      ? SETTLE_REASON[(e as { reason?: string }).reason ?? ""] ?? (e.code === "ERR_NOT_FOUND" ? SETTLE_REASON["settlement not found"] : SETTLE_COPY[e.code] ?? SETTLE_COPY.ERR_FORBIDDEN) : message(e);
    return { error, values: keep(f), n: nAfter(p, e) };
  }
  revalidatePath("/keuangan/kewajiban");
  revalidatePath("/keuangan/mutasi");
  return next(p, { ok: "Setoran dibatalkan. Catat lagi dengan angka yang benar." });
}
