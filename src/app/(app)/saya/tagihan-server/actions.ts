"use server";
// Saya › Tagihan Server actions (UX-49; T-103; 0331): Bayar, and "Kami potong PPh 23" with its slip. Bayar first. Refuses a form rendered in another context first (HYG-009 B2-1); the
// database decides the role, the invoice, the gates (fee bearer, one open attempt) and the amount. The provider call runs between begin and
// the token-fenced finish (addendum a2-1); the finish token never leaves this server process. No live AutoLaris: the port is the local mock or
// absent (then the page never offers Bayar and this action refuses).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { clinicClosed } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { workerPool } from "../../../../modules/payments/worker-pool";
import { bayar, cancelWithholding, chooseWithholding, sendSlip } from "../../../../modules/vendor/billing/billing";
import { billingPort } from "../../../../modules/vendor/billing/server-port";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import type pg from "pg";
import { nAfter } from "../../kasir/retry";

// channel: the method the refused form chose; the remounted form shows it again.
export type BayarState = { error?: string; n?: number; channel?: string };
const COPY: Record<string, string> = {
  fee_policy_pending: "Pembayaran belum tersedia. Hubungi KlinikMu.",
  fee_policy_unsupported: "Pembayaran belum tersedia.",
  attempt_open: "Masih ada pembayaran yang menunggu kepastian. Gunakan instruksi yang sudah ada. Bila batas bayarnya sudah lewat, bayar lewat transfer bank atau hubungi KlinikMu.",
  invoice_closed: "Tagihan ini sudah selesai. Muat ulang halaman.",
  nothing_payable: "Tidak ada sisa yang perlu dibayar.",
  payable_changed: "Jumlah yang harus dibayar berubah. Muat ulang halaman untuk melihat nominal terbaru, lalu coba lagi.",
  channel_unavailable: "Metode bayar ini sedang tidak tersedia. Pilih metode lain.",
};
const CODE: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner dan Keuangan yang bisa membayar atau mengubah tagihan server.",
  ERR_NOT_FOUND: "Tagihan tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali pilihan metode bayar.",
  ERR_VERSION_CONFLICT: "Tagihan ini sudah berubah. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: clinicClosed("Belum bisa dibayar"),
  ERR_IDEMPOTENCY_CONFLICT: "Pembayaran ini sudah pernah dikirim untuk tagihan atau metode lain. Muat ulang halaman untuk melihat statusnya.",
};
const next = (p: BayarState, s: BayarState): BayarState => ({ ...s, n: (p.n ?? 0) + 1 });
// A refusal before the database keeps n, so the form keeps its key: it may be the one of an unknown outcome (HYG-AUDIT-96). Only a malformed key rotates.
const stay = (p: BayarState, s: BayarState): BayarState => ({ ...s, n: p.n ?? 0 });

export async function bayarAction(p: BayarState, f: FormData): Promise<BayarState> {
  const key = str(f, "key");
  const invoice = str(f, "invoice");
  const channel = str(f, "channel");
  if (!UUID.test(key)) return next(p, { channel, error: CODE.ERR_VERSION_CONFLICT });
  if (!UUID.test(invoice) || !/^[A-Z0-9_]{2,20}$/.test(channel)) return stay(p, { channel, error: "Pilih metode bayar." });
  const seenRaw = str(f, "seen");
  const seen = f.has("seen") ? (/^\d{1,13}$/.test(seenRaw) ? Number(seenRaw) : NaN) : undefined;
  if (seen !== undefined && !Number.isSafeInteger(seen)) return stay(p, { channel, error: CODE.ERR_VERSION_CONFLICT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { channel, error: CODE.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { channel, error: STALE_CONTEXT });
  const port = billingPort();
  if (!port) return stay(p, { channel, error: "Pembayaran belum tersedia." });
  let state: string;
  try {
    // the provider's customer is the tenant (legal entity) — from the bound context, never from the form; no patient data
    const payer = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      const t = (await db.query<{ n: string }>(`select legal_name n from tenants`)).rows[0]?.n ?? "Klinik";
      return { id: rc.active.context.tenantId.replace(/-/g, "").slice(0, 20), name: t.slice(0, 80), phone: "", email: "" };
    });
    const r = await bayar(await appPool(), await workerPool(), rc.active.context, port, { key, invoiceId: invoice, channel, payer, seen });
    state = r.state;
  } catch (e) {
    if (e instanceof CommandError) {
      const reason = (e as { reason?: string }).reason;
      if (reason === "payable_changed") revalidatePath("/saya/tagihan-server");
      return { channel, error: (reason && COPY[reason]) || CODE[e.code] || CODE.ERR_FORBIDDEN, n: nAfter(p, e) };
    }
    return { channel, error: unsure("tagihan-server bayar", e, "Pembayaran belum pasti dibuat. Tekan sekali lagi, atau muat ulang untuk melihat statusnya."), n: nAfter(p, e) }; // the same key asks for the same payment
  }
  revalidatePath("/saya/tagihan-server");
  redirect(`/saya/tagihan-server?ok=${state === "pending" ? "dibuat" : state === "failed" ? "gagal" : "menunggu"}`);
}

// PPh 23 (0331): the clinic's own tax person decides; the app computes the amount from the rate KlinikMu published and keeps the slip.
export type PotongState = { error?: string; ok?: string; fields?: Record<string, string>; values?: Record<string, string>; n?: number };
const POTONG: Record<string, string> = {
  income_tax_pending: "Tarif PPh 23 belum diisi KlinikMu. Hubungi KlinikMu.",
  withholding_active: "Potongan PPh 23 untuk tagihan ini sudah dicatat. Muat ulang halaman.",
  attempt_open: "Masih ada pembayaran QRIS atau VA yang menunggu. Selesaikan dulu. Bila batas bayarnya sudah lewat, hubungi KlinikMu.",
  slip_sent: "Bukti potong sudah dikirim dan sedang diperiksa.",
  slip_number_used: "Nomor bukti potong ini sudah dipakai untuk tagihan lain.",
  invoice_closed: "Tagihan ini sudah selesai. Muat ulang halaman.",
  slip_date: "Tanggal bukti potong tidak boleh sebelum tagihan terbit atau sesudah hari ini.",
  slip_amount: "Nominal bukti potong harus lebih dari Rp0 dan tidak melebihi PPh 23 tagihan ini.",
};
const POTONG_CODE: Record<string, string> = {
  ERR_FORBIDDEN: CODE.ERR_FORBIDDEN, ERR_NOT_FOUND: "Potongan atau tagihan ini tidak ditemukan. Muat ulang halaman.", ERR_INVALID_INPUT: "Periksa kembali isian bukti potong.",
  ERR_INVALID_FILE: "Pakai berkas PDF, PNG atau JPEG, paling besar 5 MB.", ERR_IDEMPOTENCY_CONFLICT: "Kiriman ini sudah tercatat dengan isi berbeda. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Tagihan ini sudah berubah. Muat ulang halaman.",
};
async function potong(p: PotongState, f: FormData, ok: string, fn: (db: pg.ClientBase) => Promise<unknown>, values?: Record<string, string>): Promise<PotongState> {
  const n = (p.n ?? 0) + 1;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: CODE.ERR_FORBIDDEN, values, n: p.n ?? 0 }; // before the database: the key may be the one of an unknown outcome
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, values, n: p.n ?? 0 };
  try {
    await withTenantContext(await appPool(), rc.active.context, fn);
  } catch (e) {
    if (e instanceof CommandError) {
      const reason = (e as { reason?: string }).reason;
      return { error: (reason && POTONG[reason]) || POTONG_CODE[e.code] || POTONG_CODE.ERR_VERSION_CONFLICT, values, n: nAfter(p, e) };
    }
    // unknown outcome: n stays, so the same key is sent again and nothing is recorded twice
    return { error: unsure("tagihan-server potong", e, "Belum pasti tersimpan. Tekan sekali lagi atau muat ulang halaman."), values, n: nAfter(p, e) };
  }
  revalidatePath("/saya/tagihan-server");
  return { ok, n };
}
export async function potongAction(p: PotongState, f: FormData): Promise<PotongState> {
  const key = str(f, "key");
  const invoice = str(f, "invoice");
  if (!UUID.test(key)) return { error: POTONG_CODE.ERR_VERSION_CONFLICT, n: (p.n ?? 0) + 1 };
  if (!UUID.test(invoice)) return { error: POTONG_CODE.ERR_NOT_FOUND, n: p.n ?? 0 };
  return potong(p, f, "Potongan PPh 23 dicatat.", (db) => chooseWithholding(db, key, invoice));
}
export async function batalPotongAction(p: PotongState, f: FormData): Promise<PotongState> {
  const invoice = str(f, "invoice");
  const shown = str(f, "withholding"); // the one on the page: a colleague's newer one is never taken back unseen
  if (!UUID.test(invoice) || !UUID.test(shown)) return { error: POTONG_CODE.ERR_NOT_FOUND, n: (p.n ?? 0) + 1 };
  return potong(p, f, "Potongan PPh 23 dibatalkan.", (db) => cancelWithholding(db, invoice, shown));
}
const MAX_BYTES = 5 * 1024 * 1024;
export async function buktiPotongAction(p: PotongState, f: FormData): Promise<PotongState> {
  const key = str(f, "key");
  const invoice = str(f, "invoice");
  const values = { number: str(f, "number"), date: str(f, "date"), amount: str(f, "amount") };
  const file = f.get("file");
  const bad = (error: string, field: string): PotongState => ({ error, fields: { [field]: error }, values, n: p.n ?? 0 });
  if (!UUID.test(key) || !UUID.test(invoice)) return { error: POTONG_CODE.ERR_NOT_FOUND, values, n: (p.n ?? 0) + 1 };
  if (!/^[A-Za-z0-9./-]{4,60}$/.test(values.number)) return bad("Tulis nomor bukti potong (4 sampai 60 huruf atau angka).", "number");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date)) return bad("Isi tanggal bukti potong.", "date");
  const amount = /^\d{1,10}$/.test(values.amount) ? Number(values.amount) : NaN;
  if (!(amount <= 2_147_483_647)) return bad("Isi nominal PPh yang dipotong.", "amount");
  if (!(file instanceof File) || file.size === 0) return bad("Pilih berkas bukti potong.", "file");
  if (file.size > MAX_BYTES) return bad("Berkas lebih dari 5 MB.", "file");
  const content = Buffer.from(await file.arrayBuffer());
  return potong(p, f, "Bukti potong dikirim. KlinikMu akan memeriksanya.",
    (db) => sendSlip(db, { key, invoiceId: invoice, number: values.number, date: values.date, amount, fileName: file.name.replace(/[/\\]/g, "_").slice(0, 200), content }), values);
}
