"use server";
// Target & Scorecard Staf action (PR-47, DEC-100; HYG-NAV-1): Tetapkan Target. The owner sets a staff member's closing-value target (and
// optional plans target) for a period; a new value supersedes the active one (staff_target_set). Refuses a form rendered in another
// context first (HYG-009 B2-1), carries the form's idempotency key (rotated after a database answer, kept after an unknown outcome or a
// refusal before the database call: n, HYG-AUDIT-96), and lets the database decide authority (owner only). A refusal gives back what was typed.
import type pg from "pg";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { setBranchTarget, setStaffTarget } from "../../../../modules/commission/targets/targets";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { known } from "../../kasir/retry";
import { rupiah } from "../../jadwal/labels";
import { parseRupiah } from "./parse";

export type TargetState = { error?: string; ok?: string; n?: number; values?: { closing: string; plans: string } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2]|Q[1-4])$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner yang dapat menetapkan target.",
  ERR_NOT_FOUND: "Staf tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mengubah konfigurasi.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const TOO_MUCH = "Target paling besar Rp1.000.000.000.000."; // the check of both target tables
const tooMuch = (typed: string) => Number(typed.replace(/\D/g, "")) > 1_000_000_000_000;
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const next = (p: TargetState, s: TargetState): TargetState => ({ ...s, n: (p.n ?? 0) + 1 });
const stay = (p: TargetState, s: TargetState): TargetState => ({ ...s, n: p.n ?? 0 });

class Moved extends Error {}
// Two owners on one target: the sheet posts what it showed (`was`). A value that somebody else stored since is refused once, by name, before it is
// replaced. The lock makes the second of two saves read the first one's; the same key again is a lost answer, not somebody else.
async function unmoved(db: pg.ClientBase, f: FormData, kind: "staff" | "branch", id: string, period: string, key: string) {
  const was = f.get("was");
  if (typeof was !== "string") return;
  await db.query(`select pg_advisory_xact_lock(hashtextextended('target:' || $1 || $2, 0))`, [id, period]);
  const q = kind === "staff"
    ? `select closing_value_target::text as closing, coalesce(plans_target::text, '') as plans, command_key as key from staff_targets where staff_id = $1 and period_key = $2 and state = 'active'`
    : `select amount::text as closing, '' as plans, command_key as key from branch_targets where branch_id = $1 and month = $2 and state = 'active'`;
  const now = (await db.query<{ closing: string; plans: string; key: string }>(q, [id, period])).rows[0];
  if (!now || now.key === key || `${now.closing}|${now.plans}` === was) return;
  throw new Moved(`Target ini baru saja diubah orang lain menjadi ${rupiah(Number(now.closing))}${now.plans ? ` dan ${now.plans} rencana` : ""}. Isian Anda belum disimpan. Tekan Simpan Target lagi bila tetap mau memakainya.`);
}

export async function setTargetAction(p: TargetState, f: FormData): Promise<TargetState> {
  const staff = str(f, "staff");
  const period = str(f, "period");
  const key = str(f, "key");
  const closing = parseRupiah(str(f, "closing"));
  const plansRaw = str(f, "plans");
  const plans = plansRaw === "" ? null : /^\d{1,4}$/.test(plansRaw) ? Number(plansRaw) : Number.NaN;
  const values = { closing: str(f, "closing"), plans: plansRaw };
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values }); // only a new n draws a valid key
  if (!UUID.test(staff) || !PERIOD.test(period)) return stay(p, { error: COPY.ERR_INVALID_INPUT, values });
  if (tooMuch(values.closing)) return stay(p, { error: TOO_MUCH, values });
  if (!Number.isSafeInteger(closing) || closing < 0) return stay(p, { error: "Isi target nilai closing dalam rupiah.", values });
  if (plans !== null && !Number.isSafeInteger(plans)) return stay(p, { error: "Isi target rencana sebagai angka, atau kosongkan.", values });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN, values });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT, values });
  try {
    await withTenantContext(await appPool(), rc.active.context, async (db) => { await unmoved(db, f, "staff", staff, period, key); return setStaffTarget(db, key, staff, period, { closingValueTarget: closing, plansTarget: plans }); });
  } catch (e) {
    if (e instanceof Moved) { revalidatePath("/staf/target"); return stay(p, { error: e.message, values }); }
    if (e instanceof GoLiveBlockedError) return next(p, { error: "Klinik belum boleh menerima data sungguhan (persyaratan go-live belum lengkap).", values });
    if (e instanceof CommandError) return (known(e) ? next : stay)(p, { error: COPY[e.code] ?? COPY.ERR_FORBIDDEN, values });
    console.error("staf/target: action failed", { error: e instanceof Error ? e.name : "unknown" });
    return stay(p, { error: "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.", values });
  }
  revalidatePath("/staf/target");
  return next(p, { ok: "Target disimpan." });
}

// Target cabang (q-market-6): one amount per branch and month; the database refuses a month that is over.
export async function setBranchTargetAction(p: TargetState, f: FormData): Promise<TargetState> {
  const branch = str(f, "branch");
  const month = str(f, "period");
  const key = str(f, "key");
  const amount = parseRupiah(str(f, "closing"));
  const values = { closing: str(f, "closing"), plans: "" };
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values });
  if (!UUID.test(branch) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return stay(p, { error: COPY.ERR_INVALID_INPUT, values });
  if (tooMuch(values.closing)) return stay(p, { error: TOO_MUCH, values });
  if (!Number.isSafeInteger(amount) || amount < 1) return stay(p, { error: "Isi target penjualan dalam rupiah.", values });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN, values });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT, values });
  try {
    await withTenantContext(await appPool(), rc.active.context, async (db) => { await unmoved(db, f, "branch", branch, month, key); return setBranchTarget(db, key, branch, month, amount); });
  } catch (e) {
    if (e instanceof Moved) { revalidatePath("/staf/target"); return stay(p, { error: e.message, values }); }
    if (e instanceof GoLiveBlockedError) return next(p, { error: "Klinik belum boleh menerima data sungguhan (persyaratan go-live belum lengkap).", values });
    if (e instanceof CommandError) {
      const over = (e as { reason?: string }).reason === "month_over";
      return (known(e) ? next : stay)(p, { error: over ? "Bulan ini sudah lewat, jadi targetnya tidak diubah lagi." : e.code === "ERR_NOT_FOUND" ? "Cabang tidak ditemukan. Muat ulang halaman." : COPY[e.code] ?? COPY.ERR_FORBIDDEN, values });
    }
    console.error("staf/target: action failed", { error: e instanceof Error ? e.name : "unknown" });
    return stay(p, { error: "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.", values });
  }
  revalidatePath("/staf/target");
  revalidatePath("/ringkasan", "layout");
  return next(p, { ok: "Target cabang disimpan." });
}
