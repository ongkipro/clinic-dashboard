// Produk Belum Ditagih (0256, rulebook 88): products handed over without a bill, and how finance settled them. Readers: owner, finance, auditor.
import "server-only";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { handoverList, type HandoverList, isCalendarDate } from "../../../../../modules/accounting/ledger/ledger";
import { type RenderedContext, renderedContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { type Filters, READERS, today, UUID } from "../data";

// Without a period in the address: the last 365 days, so nothing that is still open hides behind the month the ledger page shows.
export function period(sp: Record<string, string | string[] | undefined>): Filters {
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const t = today();
  const year = new Date(Date.parse(`${t}T00:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);
  const [from, to] = [s("dari"), s("sampai")];
  const good = isCalendarDate(from) && isCalendarDate(to) && from <= to && (Date.parse(to) - Date.parse(from)) / 86_400_000 <= 366;
  return { from: good ? from : year, to: good ? to : t, branch: UUID.test(s("cabang")) ? s("cabang") : null };
}

export type HandoverPage = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "not-found" }
  | { kind: "ok"; ctx: RenderedContext; list: HandoverList; branches: Record<string, string> };
export async function loadHandovers(f: Filters): Promise<HandoverPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const list = await handoverList(db, { from: f.from, to: f.to, branchId: f.branch });
      const branches = Object.fromEntries((await db.query<{ id: string; name: string }>(`select id, name from branches`)).rows.map((b) => [b.id, b.name]));
      return { kind: "ok" as const, ctx: renderedContext(c), list, branches };
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_INVALID_INPUT")) return { kind: "not-found" };
    throw e;
  }
}
