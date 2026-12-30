"use server";
// Paket & Saldo › Cari pasien (HYG-AUDIT-106, PR-76): the name or No. RM travels in the POST body only, never in a URL, a log line or browser
// history. package_patient_search (0091) decides the roles and the rows; each answer goes back to the form with its text.
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type PatientHit, searchPatients } from "../../../../modules/packages/packages";

export type BalanceSearchState = { error?: string; hits?: PatientHit[]; more?: boolean; q?: string };

export async function balanceSearchAction(_prev: BalanceSearchState, f: FormData): Promise<BalanceSearchState> {
  const raw = f.get("q");
  const q = typeof raw === "string" ? raw.trim() : "";
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: "Anda tidak memiliki akses untuk mencari pasien di Kasir.", q };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, q };
  if (q.length < 2) return { error: "Tulis minimal 2 huruf nama atau No. RM.", q };
  if (q.length > 80) return { error: "Tulis paling banyak 80 huruf nama atau No. RM.", q };
  try {
    const hits = (await withTenantContext(await appPool(), rc.active.context, (db) => searchPatients(db, q))) as PatientHit[];
    return { hits: hits.slice(0, 20), more: hits.length > 20, q };
  } catch (e) {
    if (e instanceof CommandError) return { error: e.code === "ERR_FORBIDDEN" ? "Anda tidak memiliki akses untuk mencari pasien di Kasir." : "Kata pencarian belum bisa dipakai. Tulis nama atau No. RM.", q };
    // the error's name only: its text may repeat the query
    return { error: unsure("paket-saldo search", e, "Pencarian belum berhasil. Coba lagi."), q };
  }
}
