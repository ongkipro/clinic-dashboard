"use server";
// Patient search by name, No. RM, phone or tagihan number (PLAN 21, PR-76): the palette of the shell and the patient step of a page
// (Laporkan Keluhan, Buat Janji from a lead). The text travels in the POST body only: never in a URL, a log line, an event or a row.
// The caller is the live session, so a stale page can only see what its present context may see; patient_search counts and limits.
import { redirect } from "next/navigation";
import { withTenantContext } from "../../db/rls/context";
import { CommandError } from "../../lib/command";
import { appPool, requestContext } from "../../modules/org/context/store";
import { PATIENT_SEARCHERS } from "../../modules/patients/search/roles";
import { findPatients, type FoundBill, type FoundPatient } from "../../modules/patients/search/search";
import { logFailure } from "../../lib/log";

export type PatientSearchState = { error?: string; rows?: FoundPatient[]; more?: boolean; bill?: FoundBill; q?: string };

export async function patientSearchAction(_prev: PatientSearchState, f: FormData): Promise<PatientSearchState> {
  const raw = f.get("q");
  const q = typeof raw === "string" ? raw.trim() : "";
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || !PATIENT_SEARCHERS.includes(rc.active.context.actingRole)) return { error: "Anda tidak memiliki akses untuk mencari pasien." };
  if (q.length < 2 || q.length > 80) return { error: "Ketik minimal 2 huruf nama, No. RM, nomor HP atau nomor tagihan.", q };
  try {
    const r = await withTenantContext(await appPool(), rc.active.context, (db) => findPatients(db, q));
    if (!r.ok) return { error: "Terlalu banyak pencarian. Coba lagi sebentar.", q };
    return { rows: r.rows, more: r.more, bill: r.bill, q };
  } catch (e) {
    if (e instanceof CommandError) return { error: e.code === "ERR_FORBIDDEN" ? "Anda tidak memiliki akses untuk mencari pasien." : "Kata pencarian belum bisa dipakai. Tulis nama, No. RM, atau nomor HP.", q };
    // the error's name only: its text may repeat the query
    logFailure("patient-search: action failed", e);
    return { error: "Pencarian belum berhasil. Coba lagi.", q };
  }
}
