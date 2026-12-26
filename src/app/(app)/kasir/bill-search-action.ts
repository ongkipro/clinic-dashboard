"use server";
// Cari tagihan (AU-money-2): a paid or voided bill of any day, by name, No. RM, bill or receipt number. A POST, so no name lands in a URL; the database
// keeps a manager and an FO/cashier to their branch (kasir_invoice_search, 0555).
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str } from "../../../lib/form";
import { unsure } from "../../../lib/unsure";
import { findInvoices, type FoundInvoice } from "../../../modules/cashier/kasir/kasir";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { READERS } from "./labels";

export type BillFindState = { error?: string; hits?: FoundInvoice[]; q?: string };
const NO_ACCESS = "Anda tidak memiliki akses untuk mencari tagihan. Minta kasir atau manajer cabang.";
export async function findBillAction(_: BillFindState, f: FormData): Promise<BillFindState> {
  const q = f.has("clear") ? "" : str(f, "q").slice(0, 80);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || !READERS.has(rc.active.context.actingRole)) return { error: NO_ACCESS, q };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, q };
  if (!q) return {}; // an emptied field: the page's own list again
  if (q.length < 2) return { error: "Ketik minimal 2 huruf atau angka.", q };
  try {
    return { hits: await withTenantContext(await appPool(), rc.active.context, (db) => findInvoices(db, { query: q })), q };
  } catch (e) {
    return { error: e instanceof CommandError ? NO_ACCESS : unsure("kasir", e, "Pencarian belum berhasil. Coba lagi."), q };
  }
}
