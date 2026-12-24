"use server";
// Status Kerja (0278): the database decides who may record it. The form's key turns after an answer of the database and stays after a refusal before it or an
// unknown outcome, so the same press is recorded once (kasir/retry.ts).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { setDeduction, setEmployment } from "../../../modules/commission/employment";
import { EMPLOYMENT, type Employment } from "../../../modules/commission/kinds";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { nAfter } from "../kasir/retry";

export type EmploymentState = { error?: string; ok?: string; n?: number; values?: Record<string, string> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAYS: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak punya akses untuk mengubah status kerja staf ini.",
  ERR_NOT_FOUND: "Data staf tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali status dan tanggalnya.",
  ERR_TENANT_SUSPENDED: "Klinik sedang ditangguhkan; status belum bisa diubah.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  employment_from: "Tanggal mulai terlalu lama atau lebih dari satu tahun ke depan.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");

export async function setEmploymentAction(p: EmploymentState, f: FormData): Promise<EmploymentState> {
  const [staffId, status, from, key] = ["staff_id", "status", "from", "key"].map((k) => str(f, k));
  const values = { status, from };
  const stay = (error: string): EmploymentState => ({ error, values, n: p.n ?? 0 });
  if (!UUID.test(key)) return { error: SAYS.ERR_INVALID_INPUT, values, n: (p.n ?? 0) + 1 }; // only a remount draws a valid one
  if (!UUID.test(staffId)) return stay(SAYS.ERR_NOT_FOUND);
  if (!Object.hasOwn(EMPLOYMENT, status)) return stay("Pilih status kerja.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return stay("Isi tanggal mulai berlaku.");
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(SAYS.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(STALE_CONTEXT);
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => setEmployment(db, key, staffId, status as Employment, from));
  } catch (e) {
    const n = nAfter(p, e);
    if (e instanceof CommandError) return { error: SAYS[(e as { reason?: string }).reason ?? ""] ?? SAYS[e.code] ?? SAYS.ERR_FORBIDDEN, values, n };
    console.error("status-kerja: action failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Perubahan belum pasti tersimpan. Coba lagi, atau muat ulang untuk melihat keadaannya.", values, n };
  }
  revalidatePath(`/staf/${staffId}`);
  return { ok: "Status kerja disimpan.", n: (p.n ?? 0) + 1 };
}

// The written agreement for a deduction (question 49, 0352): its date is recorded here, the paper stays with the clinic.
export async function setDeductionAction(p: EmploymentState, f: FormData): Promise<EmploymentState> {
  const [staffId, state, on, key] = ["staff_id", "state", "on", "key"].map((k) => str(f, k));
  const values = { on };
  const stay = (error: string): EmploymentState => ({ error, values, n: p.n ?? 0 });
  if (!UUID.test(key)) return { error: "Periksa kembali tanggalnya.", values, n: (p.n ?? 0) + 1 };
  if (!UUID.test(staffId)) return stay(SAYS.ERR_NOT_FOUND);
  if (state !== "agreed" && state !== "withdrawn") return stay("Muat ulang halaman lalu coba lagi.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) return stay("Isi tanggalnya.");
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(SAYS.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(STALE_CONTEXT);
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => setDeduction(db, key, staffId, state, on));
  } catch (e) {
    const n = nAfter(p, e);
    if (e instanceof CommandError) return { error: (e as { reason?: string }).reason === "agreed_on" ? "Tanggalnya paling lambat hari ini." : e.code === "ERR_FORBIDDEN" ? "Anda tidak punya akses untuk mencatat kesepakatan staf ini." : SAYS[e.code] ?? SAYS.ERR_FORBIDDEN, values, n };
    console.error("kesepakatan-potongan: action failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Perubahan belum pasti tersimpan. Coba lagi, atau muat ulang untuk melihat keadaannya.", values, n };
  }
  revalidatePath(`/staf/${staffId}`);
  return { ok: state === "agreed" ? "Kesepakatan dicatat." : "Kesepakatan dicabut. Catatan lama tetap ada.", n: (p.n ?? 0) + 1 };
}
