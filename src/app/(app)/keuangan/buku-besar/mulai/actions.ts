"use server";
// Mulai Buku Resmi actions (0261): finance saves and corrects the opening entry, the owner starts the official books once. The database decides who,
// what is still missing and that it happens one time.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { postManual } from "../../../../../modules/accounting/ledger/ledger";
import { activateLedger, saveOpening } from "../../../../../modules/accounting/start/start";
import { STALE_CONTEXT, staleContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { parseWhole } from "../../../../../modules/settings/spec";
import { GoLiveBlockedError } from "../../../../../modules/vendor/profile/profile";
import { nAfter } from "../../../kasir/retry";
import type { FormState } from "../actions";
import { BLOCK, correctionLines } from "./labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const START = /^\d{4}-(0[1-9]|1[0-2])-01$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat melakukan langkah ini.", ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_PERIOD_LOCKED: "Bulan pertama buku resmi sudah dikunci. Catat koreksinya sebagai jurnal manual di bulan yang masih terbuka.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const REASON: Record<string, string> = {
  ...BLOCK, already_active: "Buku resmi sudah dimulai. Muat ulang halaman.", opening_empty: "Belum ada angka untuk saldo awal. Isi saldo kas atau bank.",
  opening_line: "Akun itu mengikuti daftar rinci, jadi tidak diisi di sini.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const money = (s: string) => { const v = parseWhole((s || "0").replace(/^Rp\s*/i, ""), true); return typeof v === "number" ? v : NaN; }; // "12.50" is refused, never 1250
const stay = (p: FormState, error: string): FormState => ({ error, n: p.n ?? 0 });

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
async function run(p: FormState, f: FormData, ok: string, fn: (db: Db, key: string) => Promise<unknown>): Promise<FormState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: COPY.ERR_INVALID_INPUT, n: (p.n ?? 0) + 1 };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return { error: "Klinik belum boleh menerima data sungguhan (persyaratan go-live belum lengkap).", n: nAfter(p, e) };
    if (e instanceof CommandError) return { error: REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, n: nAfter(p, e) };
    console.error("mulai-buku: action failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.", n: nAfter(p, e) };
  }
  revalidatePath("/keuangan/buku-besar", "layout");
  return { ok, n: (p.n ?? 0) + 1 };
}

// Assets are typed as they are; the other classes are debts or capital, so they go on the credit side.
export async function openingAction(p: FormState, f: FormData): Promise<FormState> {
  const startsOn = str(f, "starts_on");
  const source = str(f, "source");
  const credit = new Set(str(f, "credit").split(",").filter(Boolean));
  const lines = [...f.keys()].filter((k) => k.startsWith("saldo:")).map((k) => {
    const [, account, branch] = k.split(":");
    return { account, branchId: branch === "-" ? null : branch, amount: money(str(f, k)) * (credit.has(account) ? -1 : 1) };
  }).filter((l) => l.amount !== 0);
  if (!START.test(startsOn)) return stay(p, BLOCK.start_date);
  if (source.length < 10 || source.length > 500) return stay(p, "Tulis sumber angkanya, 10 sampai 500 huruf.");
  if (lines.some((l) => !Number.isSafeInteger(l.amount) || (l.branchId !== null && !UUID.test(l.branchId)))) return stay(p, "Isi jumlah dalam rupiah bulat.");
  return run(p, f, "Saldo awal disimpan. Langkah berikutnya: tanda tangani saldo awal di Kepatuhan.", (db, key) => saveOpening(db, key, { startsOn, source, lines }));
}

export async function activateAction(p: FormState, f: FormData): Promise<FormState> {
  const draft = str(f, "draft");
  if (!UUID.test(draft)) return stay(p, BLOCK.no_opening);
  return run(p, f, "Buku resmi dimulai.", (db, key) => activateLedger(db, key, draft));
}

export async function correctAction(p: FormState, f: FormData): Promise<FormState> {
  const [date, target, direction, memo] = ["starts_on", "target", "direction", "memo"].map((k) => str(f, k));
  const amount = money(str(f, "amount"));
  const [account, branch] = target.split(":");
  if (!account || (branch !== "-" && !UUID.test(branch ?? ""))) return stay(p, "Pilih akun yang dikoreksi.");
  if (direction !== "more" && direction !== "less") return stay(p, "Pilih bertambah atau berkurang.");
  if (!Number.isSafeInteger(amount) || amount <= 0) return stay(p, "Isi jumlah dalam rupiah bulat, lebih dari nol.");
  if (memo.length < 10 || memo.length > 500) return stay(p, "Tulis alasan, 10 sampai 500 huruf.");
  const branchId = branch === "-" ? null : branch;
  return run(p, f, "Koreksi saldo awal dicatat.", async (db, key) => {
    const cls = (await db.query<{ class: string }>(`select class from ledger_accounts where key = $1`, [account])).rows[0]?.class ?? "asset"; // an unknown account is refused below
    return postManual(db, key, { date, memo, opening: true, lines: correctionLines(cls, direction === "more", account, branchId, amount) });
  });
}
