"use server";
// Laporkan Keluhan (PLAN 22, PR-43): one action for the three starts of the page. A message goes through complaint_flag_from_message (the
// database takes the patient and the branch from its conversation and keeps the message id only); a survey and a patient without a visit go
// through complaint_flag as a staff report, the survey with its visit. The triage is chosen by the staff: none is filled in, here or in the
// database (0202). Key rule of HYG-AUDIT-95/96: a refusal before the database and an unknown outcome keep n, a database answer moves it.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { flagComplaint, type ServiceCategory, type Triage } from "../../../../modules/clinical/complaints/complaints";
import { flagMessage } from "../../../../modules/messaging/inbox/flag";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";
import { CATEGORY_LABEL, TRIAGE } from "../labels";
import { flagLowSurvey } from "./survey";

export type LaporState = { error?: string; taskId?: string; n?: number; values?: { kind: string; triage: string; category: string; summary: string; branch: string; visit: string } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASON: Record<string, string> = {
  triage_required: "Pilih triase.",
  already_flagged: "Keluhan ini sudah dilaporkan dan belum selesai ditangani.",
  inbound_message_required: "Hanya pesan dari pasien yang dapat dilaporkan.",
  route_first: "Arahkan percakapan ke cabang lebih dulu.",
  match_patient_first: "Cocokkan percakapan dengan pasien lebih dulu.",
  "message not found": "Pesan tidak ditemukan. Muat ulang halaman.",
  "role may not raise this complaint": "Peran ini tidak dapat melaporkan keluhan jenis ini.",
  "complaint for another branch": "Keluhan hanya dapat dilaporkan untuk cabang aktif.",
};
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat melaporkan keluhan ini.",
  ERR_NOT_FOUND: "Pasien, kunjungan atau cabang tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mencatat keluhan.",
  ERR_IDEMPOTENCY_CONFLICT: "Laporan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");

export async function laporAction(p: LaporState, f: FormData): Promise<LaporState> {
  const n = p.n ?? 0;
  const values = { kind: str(f, "kind"), triage: str(f, "triage"), category: str(f, "category"), summary: str(f, "summary"), branch: str(f, "branch"), visit: str(f, "visit") };
  const stay = (error: string): LaporState => ({ error, n, values });
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: COPY.ERR_INVALID_INPUT, n: n + 1, values };
  const { kind, triage, category, summary, branch, visit } = values;
  if (kind !== "klinis" && kind !== "layanan") return stay("Pilih jenis keluhan.");
  if (kind === "klinis" && !Object.hasOwn(TRIAGE, triage)) return stay("Pilih triase.");
  if (kind === "layanan" && !Object.hasOwn(CATEGORY_LABEL, category)) return stay("Pilih kategori keluhan layanan.");
  if (summary.length < 3 || summary.length > 1000) return stay("Tulis ringkasan keluhan (3 sampai 1.000 huruf).");
  const from = str(f, "from");
  const source = str(f, "source");
  const patient = str(f, "patient");
  if (from !== "pesan" && from !== "survei" && from !== "pasien") return stay(COPY.ERR_INVALID_INPUT);
  if (from !== "pasien" && !UUID.test(source) || from === "pasien" && !UUID.test(patient)) return stay("Pilih pasien.");
  if (from === "pasien" && visit !== "tidak-tahu" && !UUID.test(visit)) return stay("Pilih kunjungan, atau pilih tidak tahu.");
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(STALE_CONTEXT);
  const c = rc.active.context;
  if (from === "pasien" && !c.activeBranchId && !UUID.test(visit) && !UUID.test(branch)) return stay("Pilih cabang.");
  const about = kind === "klinis" ? { kind: "klinis" as const, summary, triage: triage as Triage } : { kind: "layanan" as const, summary, category: category as ServiceCategory };
  try {
    const r = await withTenantContext(await appPool(), c, async (db) => {
      if (from === "pesan") return flagMessage(db, key, source, about);
      if (from === "survei") return flagLowSurvey(db, key, source, about);
      return flagComplaint(db, key, { ...about, patientId: patient, source: c.actingRole === "pharmacist" && kind === "klinis" ? "pharmacist" : "staff_flag", ...(UUID.test(visit) ? { visitId: visit } : c.activeBranchId ? {} : { branchId: branch }) });
    });
    revalidatePath("/keluhan", "layout");
    return { taskId: r.taskId, n: n + 1 };
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return { error: "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).", n: nAfter(p, e), values };
    if (e instanceof CommandError) return { error: REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, n: nAfter(p, e), values };
    // the error's name only: its text may repeat the summary
    console.error("keluhan-lapor: action failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Keluhan belum pasti tersimpan. Tekan Laporkan Keluhan lagi untuk memastikan.", n, values };
  }
}
