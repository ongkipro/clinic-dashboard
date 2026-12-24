"use server";
// Simpan Janji of a lead (PLAN 23): bookLead does the match, the appointment and the stage Booking in one transaction under the form's key. Key
// rule of HYG-AUDIT-95/96: a refusal before the database and an unknown outcome keep n, a database answer moves it.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { bookLead } from "../../../../../modules/crm/leads/book";
import { STALE_CONTEXT, staleContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import type { BookingChannel } from "../../../../../modules/scheduling/booking/booking";
import { GoLiveBlockedError } from "../../../../../modules/vendor/profile/profile";
import { CHANNEL } from "../../../jadwal/labels";
import { nAfter } from "../../../kasir/retry";

export type LeadBookState = { error?: string; n?: number; values?: { channel: string; note: string } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASON: Record<string, string> = {
  slot_taken: "Slot itu baru saja terisi. Pilih slot lain.",
  patient_overlap: "Pasien sudah punya janji di jam yang sama.",
  start: "Pilih slot yang valid.",
  open_lead_exists: "Pasien ini sudah punya lead lain yang masih terbuka. Lanjutkan dari lead itu.",
  lead_booked: "Lead ini sudah booking atau sudah selesai. Muat ulang halaman.",
  lead_closed: "Lead ini sudah selesai.",
  other_patient: "Lead ini sudah dicocokkan dengan pasien lain. Muat ulang halaman.",
  other_branch: "Lead ini milik cabang lain. Muat ulang halaman.",
};
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat membuat janji untuk lead ini.",
  ERR_NOT_FOUND: "Lead, pasien atau layanan tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak menerima janji baru.",
  ERR_IDEMPOTENCY_CONFLICT: "Janji ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");

export async function leadBookAction(p: LeadBookState, f: FormData): Promise<LeadBookState> {
  const n = p.n ?? 0;
  const values = { channel: str(f, "channel"), note: str(f, "note") };
  const stay = (error: string): LeadBookState => ({ error, n, values });
  const key = str(f, "key"), leadId = str(f, "lead"), patientId = str(f, "patient"), branchId = str(f, "branch"), versionId = str(f, "version");
  if (!UUID.test(key)) return { error: COPY.ERR_INVALID_INPUT, n: n + 1, values };
  if (!UUID.test(leadId)) return stay(COPY.ERR_NOT_FOUND);
  if (!UUID.test(patientId)) return stay("Pilih pasien.");
  if (!UUID.test(branchId) || !UUID.test(versionId)) return stay("Pilih layanan.");
  const [at, staff] = str(f, "start").split("|");
  const startsAt = new Date(at);
  if (Number.isNaN(startsAt.getTime())) return stay("Pilih slot.");
  if (!Object.hasOwn(CHANNEL, values.channel)) return stay("Pilih saluran.");
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(STALE_CONTEXT);
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => bookLead(db, key, {
      leadId, patientId, branchId, versionId, startsAt, staffId: UUID.test(staff ?? "") ? staff : null, channel: values.channel as BookingChannel, note: values.note || null,
    }));
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return { error: "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).", n: nAfter(p, e), values };
    if (e instanceof CommandError) return { error: REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, n: nAfter(p, e), values };
    console.error("lead-janji: action failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Janji belum pasti tersimpan. Tekan Simpan Janji lagi untuk memastikan.", n, values };
  }
  revalidatePath("/lead", "layout");
  revalidatePath("/jadwal");
  redirect(`/lead/${leadId}?ok=janji`);
}
