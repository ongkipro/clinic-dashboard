// Tutup Bulan data (0286). Readers: finance, who locks, and the owner; ledger_close_check decides it again.
import "server-only";
import { connection } from "next/server";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { type CloseCheck, closeCheck, isPeriod } from "../../../../modules/accounting/close/close";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { jakartaToday, lastMonth } from "../period";

export const READERS = ["finance", "owner"] as const;
export type ClosePage = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "ok"; ctx: RenderedContext; c: CloseCheck; last: string };
export async function loadClose(month: string | undefined): Promise<ClosePage> {
  await connection();
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !(READERS as readonly string[]).includes(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  const last = lastMonth(jakartaToday()).from.slice(0, 7); // the newest month that is over
  const m = month && isPeriod(month) && month <= last ? month : last;
  try {
    return { kind: "ok", ctx: renderedContext(c), last, c: await withTenantContext(await appPool(), c, (db) => closeCheck(db, m)) };
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    throw e;
  }
}
