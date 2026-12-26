// Pajak ▸ Coretax data (UX-22 ▸ Pajak, PR-98; T-106). The database decides who reads (owner, finance, auditor) and what each month's documents
// would hold; no document is built for the page beyond its counts and totals.
import "server-only";
import type pg from "pg";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { coretaxStatus, type CoretaxStatus, isPeriod } from "../../../../modules/accounting/coretax/coretax";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type BalanceVat, balanceVat } from "../../../../modules/tax/balance-vat";
import { type BadDebt, badDebts, freeIn, type FreeRow } from "../../../../modules/tax/lists";
import { getTaxProfile, type TaxProfile } from "../../../../modules/tax/tax";
import { logFailure } from "../../../../lib/log";

export const READERS = new Set(["owner", "finance", "auditor"]);
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "bad-period" };

export const thisMonth = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 7);
// The default month is the previous one (a tax month is reported after it ends); an invalid or future month falls back to it.
export function prevMonth(m = thisMonth()) {
  const d = new Date(`${m}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}
export function period(sp: Record<string, string | string[] | undefined>) {
  const v = typeof sp.masa === "string" ? sp.masa : "";
  return isPeriod(v) && v <= thisMonth() ? v : prevMonth();
}

// F1-16 (PR-24): the 12-month turnover monitor from tax_profile_get (owner, finance, admin_pusat, auditor — this page's readers are a subset).
// Read under its own savepoint: a refusal or fault leaves the tile out (null), never the whole page and never a Rp0.
async function profileOf(db: pg.ClientBase): Promise<TaxProfile | null> {
  await db.query("savepoint pajak_profile");
  try {
    const r = await getTaxProfile(db);
    await db.query("release savepoint pajak_profile");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint pajak_profile");
    if (!(e instanceof CommandError)) logFailure("keuangan/pajak: tax profile reader failed", e);
    return null;
  }
}

export async function loadPajak(p: string): Promise<NotOk | { kind: "ok"; role: string; ctx: RenderedContext; s: CoretaxStatus; profile: TaxProfile | null; saldo: BalanceVat; free: FreeRow[] | null; lost: BadDebt[] }> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, role: c.actingRole, ctx: renderedContext(c), s: await coretaxStatus(db, p), profile: await profileOf(db), saldo: await balanceVat(db),
      free: await freeIn(db, p), lost: await badDebts(db, Number(p.slice(0, 4))) }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    if (e instanceof CommandError && e.code === "ERR_INVALID_INPUT") return { kind: "bad-period" };
    throw e;
  }
}
