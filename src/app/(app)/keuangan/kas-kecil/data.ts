// Kas Kecil data (P13): owner, finance and auditor read every branch, a manager the active branch. The database checks it again (petty_cash_get).
import "server-only";
import { connection } from "next/server";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { type PettyCash, pettyCash } from "../../../../modules/accounting/cash/cash";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { jakartaToday, type Period, periodOf } from "../period";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const READERS = ["owner", "finance", "auditor", "manager"] as const;
export type KasFilters = Period & { branch: string | null };
export type KasResult = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" }
  | { kind: "ok"; ctx: RenderedContext; f: KasFilters; d: PettyCash; menu: { id: string; name: string }[]; today: string };

export async function loadKas(sp: Record<string, string | string[] | undefined>): Promise<KasResult> {
  await connection();
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !(READERS as readonly string[]).includes(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if (c.actingRole === "manager" && !c.activeBranchId) return { kind: "no-branch" };
  const today = jakartaToday();
  const branch = c.actingRole !== "manager" && UUID.test(s("cabang") ?? "") ? s("cabang")! : null;
  const f = { ...periodOf({ dari: s("dari"), sampai: s("sampai") }, today), branch };
  try {
    const { d, menu } = await withTenantContext(await appPool(), c, async (db) => ({
      d: await pettyCash(db, { branchId: c.actingRole === "manager" ? null : branch ?? c.activeBranchId ?? null, from: f.from, to: f.to }), // the header's branch until the page picks another
      menu: (await db.query<{ id: string; name: string }>(`select id, name from branches order by code`)).rows,
    }));
    return { kind: "ok", ctx: renderedContext(c), f, today, d, menu };
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    if (e instanceof CommandError && ["ERR_NOT_FOUND", "ERR_INVALID_INPUT"].includes(e.code)) return { kind: "not-found" };
    throw e;
  }
}
