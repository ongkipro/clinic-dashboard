"use server";
// Pajak actions (0261, rulebook 95 and 97; 0339). Finance only: a bill that got its own tax invoice from the accountant, taking that mark back, and the
// turnover of this book year from before the clinic used this software. Owner or finance: the VAT of a balance used for something exempt. The database decides who, which bill, and once.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { recordTaxDocument, removeTaxDocument } from "../../../../modules/accounting/coretax/coretax";
import { isCalendarDate } from "../../../../modules/accounting/ledger/ledger";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { parseWhole } from "../../../../modules/settings/spec";
import { decideBalanceVat } from "../../../../modules/tax/balance-vat";
import { recordTurnoverOpening } from "../../../../modules/tax/tax";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";

export type FormState = { error?: string; ok?: string; n?: number };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Keuangan yang dapat mencatat ini.", ERR_INVALID_INPUT: "Periksa kembali isian.", ERR_NOT_FOUND: "Data itu tidak ditemukan. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const REASON: Record<string, string> = {
  invoice: "Nomor tagihan itu tidak ada, atau tagihannya belum terbit.", no_vat_bill: "Tagihan itu tidak memuat PPN, jadi tidak ikut berkas digunggung.",
  document_exists: "Tagihan itu sudah punya faktur pajak di daftar.", tax_document: "Nomor faktur pajak berisi 16 atau 17 angka, dan tanggalnya tidak sebelum tagihan terbit.",
  already_decided: "Baris itu sudah diputuskan. Muat ulang halaman.",
  turnover: "Isi jumlah dalam rupiah bulat dan sumbernya, 10 sampai 500 huruf.",
};
const stay = (p: FormState, error: string): FormState => ({ error, n: p.n ?? 0 });

async function run(p: FormState, f: FormData, fn: (db: Db, key: string) => Promise<string>): Promise<FormState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: COPY.ERR_INVALID_INPUT, n: (p.n ?? 0) + 1 };
  let ok: string;
  try {
    ok = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return { error: "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.", n: nAfter(p, e) };
    if (e instanceof CommandError) return { error: REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, n: nAfter(p, e) };
    return { error: unsure("pajak", e), n: nAfter(p, e) };
  }
  revalidatePath("/keuangan/pajak");
  return { ok, n: (p.n ?? 0) + 1 };
}

export async function markAction(p: FormState, f: FormData): Promise<FormState> {
  const [invoice, number, issuedOn] = [str(f, "invoice"), str(f, "number").replace(/[.\-\s]/g, ""), str(f, "issued_on")];
  if (!invoice) return stay(p, "Isi nomor tagihan.");
  if (!number) return stay(p, "Isi nomor faktur pajak.");
  if (!isCalendarDate(issuedOn)) return stay(p, "Isi tanggal faktur pajak.");
  return run(p, f, async (db, key) => {
    const r = await recordTaxDocument(db, key, { invoice, number, issuedOn });
    return r.exported ? "Faktur dicatat. Berkas masa itu sudah pernah diekspor, jadi ekspor dan unggah lagi." : "Faktur dicatat. Tagihan ini tidak ikut berkas digunggung.";
  });
}
export async function unmarkAction(p: FormState, f: FormData): Promise<FormState> {
  const [id, reason] = [str(f, "id"), str(f, "reason")];
  if (!UUID.test(id)) return stay(p, COPY.ERR_NOT_FOUND);
  if (reason.length < 10 || reason.length > 500) return stay(p, "Tulis alasan, 10 sampai 500 huruf.");
  return run(p, f, async (db, key) => { await removeTaxDocument(db, key, id, reason); return "Catatan faktur dibatalkan. Tagihannya kembali ikut berkas digunggung."; });
}
export async function turnoverAction(p: FormState, f: FormData): Promise<FormState> {
  const [amount, source] = [parseWhole(str(f, "amount").replace(/^Rp\s*/i, ""), true), str(f, "source")]; // "12.50" is refused, never 1250
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0) return stay(p, "Isi omzet dalam rupiah bulat.");
  if (source.length < 10 || source.length > 500) return stay(p, "Tulis sumber angkanya, 10 sampai 500 huruf.");
  return run(p, f, async (db, key) => { await recordTurnoverOpening(db, key, { amount, source }); return "Omzet sebelum aplikasi disimpan."; });
}
// T8 (0339): the VAT of a balance that paid for something exempt
export async function balanceVatAction(p: FormState, f: FormData): Promise<FormState> {
  const [id, decision, reason] = [str(f, "id"), str(f, "decision"), str(f, "reason")];
  if (!UUID.test(id)) return stay(p, COPY.ERR_NOT_FOUND);
  if (decision !== "lowered" && decision !== "cost") return stay(p, "Pilih salah satu keputusan.");
  if (reason.length < 3 || reason.length > 300) return stay(p, "Tulis alasan, 3 sampai 300 huruf.");
  return run(p, f, async (db, key) => {
    await decideBalanceVat(db, key, id, decision, reason);
    return decision === "lowered" ? "Dicatat. PPN keluaran turun bulan ini; masukkan ke SPT." : "Dicatat sebagai biaya. PPN keluaran tetap.";
  });
}
