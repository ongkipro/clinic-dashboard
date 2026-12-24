// Mulai Buku Resmi data (0261, rulebook 77). Readers: owner, finance, auditor; the database decides what is still missing.
import "server-only";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { type LedgerStart, ledgerStart } from "../../../../../modules/accounting/start/start";
import { type RenderedContext, renderedContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { READERS } from "../data";

export type StartPage = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "bad-month" }
  | { kind: "ok"; ctx: RenderedContext; s: LedgerStart; branches: { id: string; name: string }[] };
export async function loadStart(sp: Record<string, string | string[] | undefined>): Promise<StartPage> {
  const month = typeof sp.bulan === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.bulan) ? `${sp.bulan}-01` : null;
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const s = await ledgerStart(db, month);
      const branches = (await db.query<{ id: string; name: string }>(`select id, name from branches order by code`)).rows;
      return { kind: "ok" as const, ctx: renderedContext(c), s, branches };
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    if (e instanceof CommandError && e.code === "ERR_INVALID_INPUT") return { kind: "bad-month" };
    throw e;
  }
}
