"use server";
// Saldo Bank actions (P13): add or close an account, type the closing balance of a month. Finance only (the database decides); a refusal keeps what was typed.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { closeBankAccount, saveBankAccount, saveBankBalance } from "../../../../../modules/accounting/cash/bank";
import { STALE_CONTEXT, staleContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { parseWhole } from "../../../../../modules/settings/spec";
import { GoLiveBlockedError } from "../../../../../modules/vendor/profile/profile";
import { nAfter } from "../../../kasir/retry";

export type BankState = { error?: string; ok?: string; n?: number; values?: Record<string, string>; fields?: Record<string, string> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Keuangan yang dapat mengisi saldo bank.",
  ERR_NOT_FOUND: "Rekening tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah diubah orang lain. Muat ulang lalu coba lagi.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mencatat saldo bank.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const REASON: Record<string, [text: string, field?: string]> = {
  account: ["Isi nama rekening (3 sampai 60 karakter) dan 4 angka terakhirnya."],
  balance: ["Isi saldo dalam rupiah penuh.", "balance"],
  month: ["Pilih bulan yang sudah selesai."],
  note: ["Saldo bulan ini sudah pernah diisi. Tulis alasan perubahannya (3 sampai 300 karakter).", "note"],
  account_closed: ["Rekening ini sudah ditutup pada bulan itu."],
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const next = (p: BankState, s: BankState): BankState => ({ ...s, n: (p.n ?? 0) + 1 });
const stay = (p: BankState, s: BankState): BankState => ({ ...s, n: p.n ?? 0 });
const keep = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$") && k !== "key")) as Record<string, string>;
const refusal = (p: BankState, f: FormData, reason: string) => { const [error, field] = REASON[reason]; return stay(p, { error, fields: field ? { [field]: error } : undefined, values: keep(f) }); };
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
async function run(p: BankState, f: FormData, ok: string, fn: (db: Db, key: string) => Promise<unknown>): Promise<BankState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN, values: keep(f) });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT, values: keep(f) });
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    let error = "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
    let field: string | undefined;
    if (e instanceof GoLiveBlockedError) error = "Klinik belum boleh menerima data sungguhan (persyaratan go-live belum lengkap).";
    else if (e instanceof CommandError) [error, field] = REASON[(e as { reason?: string }).reason ?? ""] ?? [COPY[e.code] ?? COPY.ERR_FORBIDDEN];
    else console.error("saldo-bank: action failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error, fields: field ? { [field]: error } : undefined, values: keep(f), n: nAfter(p, e) };
  }
  revalidatePath("/keuangan/rekon/bank");
  return next(p, { ok });
}

export async function accountAction(p: BankState, f: FormData): Promise<BankState> {
  const [name, last4] = [str(f, "name"), str(f, "last4")];
  if (name.length < 3 || name.length > 60 || !/^\d{4}$/.test(last4)) return refusal(p, f, "account");
  return run(p, f, "Rekening ditambahkan.", (db, key) => saveBankAccount(db, key, { name, last4 }));
}
export async function closeAction(p: BankState, f: FormData): Promise<BankState> {
  const account = str(f, "account");
  if (!UUID.test(account)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, "Rekening ditutup. Saldo bulan lamanya tetap ada.", (db, key) => closeBankAccount(db, key, account));
}
export async function balanceAction(p: BankState, f: FormData): Promise<BankState> {
  const [account, month, note] = [str(f, "account"), str(f, "month"), str(f, "note")];
  const v = parseWhole(str(f, "balance").replace(/^Rp\s*/i, ""), true);
  if (!UUID.test(account)) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0 || v > 1_000_000_000_000_000) return refusal(p, f, "balance");
  if (note && (note.length < 3 || note.length > 300)) return refusal(p, f, "note");
  return run(p, f, "Saldo bank disimpan.", (db, key) => saveBankBalance(db, key, { accountId: account, month, balance: v, note: note || null }));
}
