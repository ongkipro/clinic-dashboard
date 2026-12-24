// Saldo Bank data (P13): the month-end balances finance typed beside the bank account of the books. Owner, finance and auditor; bank_compare checks it again.
import "server-only";
import { connection } from "next/server";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { type BankCompare, bankCompare } from "../../../../../modules/accounting/cash/bank";
import { type RenderedContext, renderedContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { jakartaToday, lastMonth } from "../../period";

export const READERS = ["owner", "finance", "auditor"] as const;
export type BankResult = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "ok"; ctx: RenderedContext; d: BankCompare; last: string };
export async function loadBank(month: string | undefined): Promise<BankResult> {
  await connection();
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !(READERS as readonly string[]).includes(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  const last = lastMonth(jakartaToday()).from.slice(0, 7); // the newest month that is over
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? "") && month! >= "2000-01" && month! <= last ? month! : last;
  try {
    return { kind: "ok", ctx: renderedContext(c), last, d: await withTenantContext(await appPool(), c, (db) => bankCompare(db, m)) };
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    throw e;
  }
}
