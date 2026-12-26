"use server";
// What staff do beside a chat (VF-1): the choices of Cek Jam Kosong, Buat Janji, a quick reply of the clinic, an internal note. The free times come
// from the reader of Jadwal (slotsAction), the booking from the same command, so two people who offer one place make one booking.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { keep, str, UUID } from "../../../lib/form";
import { clinicClosed, SENT_BEFORE } from "../../../lib/refusal-text";
import { NOT_READ, unsure } from "../../../lib/unsure";
import { commercialCatalog } from "../../../modules/catalog/catalog";
import { bookLead } from "../../../modules/crm/leads/book";
import { updateConversation } from "../../../modules/messaging/inbox/inbox";
import { addNote, NOTE_MAX, saveQuickReply } from "../../../modules/messaging/inbox/replies";
import { listBranches, offeredServices } from "../../../modules/org/branches/branches";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { calendar } from "../../../modules/scheduling/appointments/appointments";
import { book } from "../../../modules/scheduling/booking/booking";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { nAfter } from "../kasir/retry";

const GOLIVE = "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
type Answer = { error?: string; ok?: string; n?: number; values?: Record<string, string> };
const REASON: Record<string, string> = {
  slot_taken: "Jam itu baru saja terisi. Cek jam kosong lagi.",
  patient_overlap: "Pasien sudah punya janji di jam yang sama.",
  start: "Pilih jam dari daftar.",
  reply_limit: "Sudah ada 30 balasan cepat. Arsipkan satu dulu.",
  "branch not found": "Pilih cabang tempat Anda bekerja.",
  "reply not found": "Balasan ini tidak ditemukan. Muat ulang halaman.",
  changed: "Balasan ini baru saja diubah orang lain. Muat ulang halaman, lalu ubah lagi.",
  contact_cleared: "Data orang ini sudah dihapus, jadi chat ini tidak dapat dipakai lagi.",
  open_lead_exists: "Pasien ini sudah punya lead lain yang masih terbuka. Buat janji dari lead itu.",
  lead_booked: "Lead chat ini sudah booking. Muat ulang halaman.",
  other_patient: "Lead chat ini milik pasien lain. Muat ulang halaman.",
  other_branch: "Lead chat ini milik cabang lain. Pilih cabang itu.",
};
function say(e: unknown, area: string, forbidden: string, closed: string, later: string): string {
  if (e instanceof GoLiveBlockedError) return GOLIVE;
  if (!(e instanceof CommandError)) return unsure(area, e, later);
  const reason = REASON[(e as { reason?: string }).reason ?? ""];
  if (reason) return reason;
  return ({ ERR_FORBIDDEN: forbidden, ERR_TENANT_SUSPENDED: clinicClosed(closed), ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
    ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.", ERR_VERSION_CONFLICT: "Data ini baru saja berubah. Muat ulang halaman." } as Record<string, string>)[e.code] ?? "Ada isian yang belum benar. Periksa lagi.";
}
async function context(f: FormData) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: "Anda tidak memiliki akses untuk ini." };
  return staleContext(f, rc.active.context) ? { error: STALE_CONTEXT } : { ctx: rc.active.context };
}

export type Choices = { branch: { id: string; name: string; tz: string }; today: string; services: { versionId: string; name: string }[]; performers: { id: string; name: string }[] };
export type ChoicesState = { error?: string; d?: Choices };
/** What a branch offers and who works there, read only when Cek Jam Kosong is opened. */
export async function choicesAction(_: ChoicesState, f: FormData): Promise<ChoicesState> {
  const c = await context(f);
  if (!c.ctx) return { error: c.error };
  const id = str(f, "branch");
  if (!UUID.test(id)) return { error: "Pilih cabang." };
  try {
    return await withTenantContext(await appPool(), c.ctx, async (db) => {
      const b = (await listBranches(db)).find((x) => x.id === id);
      if (!b) return { error: REASON["branch not found"] };
      const today = (await db.query(`select to_char(clock_timestamp() at time zone $1, 'YYYY-MM-DD') as d`, [b.timezone])).rows[0].d as string;
      const offered = new Set(await offeredServices(db, b.id));
      return { d: { branch: { id: b.id, name: b.name, tz: b.timezone }, today,
        services: (await commercialCatalog(db)).filter((r) => r.kind === "service" && offered.has(r.itemId)).map((r) => ({ versionId: r.versionId, name: r.name })),
        performers: (await calendar(db, b.id, today, today)).performers.map((x) => ({ id: x.id, name: x.name })) } };
    });
  } catch (e) {
    return { error: e instanceof CommandError ? say(e, "pesan jam", "Peran Anda tidak dapat melihat jadwal cabang ini.", "Jadwal belum bisa dibaca", NOT_READ) : unsure("pesan jam", e, NOT_READ) };
  }
}

export type ChatBookState = Answer & { done?: { appointment: string; start: string } };
/** Buat Janji beside the chat: matches the chat with the patient when it has none, and moves its open lead to Booking (bookLead). */
export async function chatBookAction(p: ChatBookState, f: FormData): Promise<ChatBookState> {
  const n = p.n ?? 0;
  const key = str(f, "key"), conversation = str(f, "conversation"), patientId = str(f, "patient"), branchId = str(f, "branch"), versionId = str(f, "version"), lead = str(f, "lead");
  const [at, staff] = str(f, "start").split("|");
  const startsAt = new Date(at);
  if (!UUID.test(key)) return { error: "Tekan Buat Janji sekali lagi.", n: n + 1 };
  if (!UUID.test(patientId)) return { error: "Pilih atau daftarkan pasien dulu.", n };
  if (![conversation, branchId, versionId].every((x) => UUID.test(x)) || Number.isNaN(startsAt.getTime()) || !UUID.test(staff ?? "")) return { error: REASON.start, n };
  const c = await context(f);
  if (!c.ctx) return { error: c.error, n };
  let made: string;
  try {
    made = await withTenantContext(await appPool(), c.ctx, async (db) => {
      if (str(f, "unmatched") === "1") {
        await db.query("savepoint chat_match"); // a number the clinic does not know for this patient: matched by hand, with a reason
        try {
          await updateConversation(db, conversation, { action: "match", patientId });
          await db.query("release savepoint chat_match");
        } catch (e) {
          await db.query("rollback to savepoint chat_match");
          if (!(e instanceof CommandError)) throw e;
        }
      }
      const i = { patientId, branchId, versionId, startsAt, staffId: staff, channel: "whatsapp" as const, note: null };
      return (UUID.test(lead) ? await bookLead(db, key, { ...i, leadId: lead }) : await book(db, key, i)).appointmentId;
    });
  } catch (e) {
    return { error: say(e, "pesan janji", "Peran Anda tidak dapat membuat janji. Minta front office atau CS.", "Janji belum bisa dibuat", "Janji belum pasti tersimpan. Tekan Buat Janji lagi untuk memastikan."), n: nAfter(p, e) };
  }
  revalidatePath("/jadwal");
  revalidatePath("/lead", "layout");
  revalidatePath(`/pesan/${conversation}`);
  return { done: { appointment: made, start: startsAt.toISOString() }, n: n + 1 };
}

export async function noteAction(p: Answer, f: FormData): Promise<Answer> {
  const n = p.n ?? 0, conversation = str(f, "conversation"), key = str(f, "key"), note = str(f, "note");
  if (!UUID.test(key)) return { error: "Tekan Simpan Catatan sekali lagi.", n: n + 1, values: keep(f) };
  if (!UUID.test(conversation)) return { error: "Percakapan tidak ditemukan. Muat ulang halaman.", n, values: keep(f) };
  if (!note || note.length > NOTE_MAX) return { error: `Tulis catatan, paling banyak ${NOTE_MAX} huruf.`, n, values: keep(f) };
  const c = await context(f);
  if (!c.ctx) return { error: c.error, n, values: keep(f) };
  try {
    await withTenantContext(await appPool(), c.ctx, (db) => addNote(db, key, conversation, note));
  } catch (e) {
    return { error: say(e, "pesan catatan", "Peran Anda tidak dapat menulis catatan di chat ini.", "Catatan belum bisa disimpan", "Catatan belum pasti tersimpan. Tekan Simpan Catatan lagi untuk memastikan."), n: nAfter(p, e), values: keep(f) };
  }
  revalidatePath(`/pesan/${conversation}`);
  return { ok: "Catatan disimpan.", n: n + 1 };
}

export async function quickReplyAction(p: Answer, f: FormData): Promise<Answer> {
  const n = p.n ?? 0, key = str(f, "key"), id = str(f, "id"), branch = str(f, "branch"), title = str(f, "title"), body = str(f, "body"), active = str(f, "do") !== "archive";
  const stay = (error: string): Answer => ({ error, n, values: keep(f) });
  if (!UUID.test(key)) return { error: "Tekan Simpan Balasan sekali lagi.", n: n + 1, values: keep(f) };
  if ((id && !UUID.test(id)) || (branch && !UUID.test(branch))) return stay(REASON["reply not found"]);
  if (title.length < 2 || title.length > 40) return stay("Isi judul, 2 sampai 40 huruf.");
  if (body.length < 2 || body.length > 1000) return stay("Isi balasan, 2 sampai 1.000 huruf.");
  const c = await context(f);
  if (!c.ctx) return stay(c.error!);
  try {
    await withTenantContext(await appPool(), c.ctx, (db) => saveQuickReply(db, key, { ...(id ? { id, version: Number(str(f, "version")) } : {}), branchId: branch || null, title, body, active }));
  } catch (e) {
    return { error: say(e, "pesan balasan", "Hanya Owner, Admin Pusat, Manajer, dan CS yang mengubah balasan cepat.", "Balasan belum bisa disimpan", "Balasan belum pasti tersimpan. Tekan Simpan Balasan lagi untuk memastikan."), n: nAfter(p, e), values: keep(f) };
  }
  revalidatePath("/pesan", "layout");
  return { ok: active ? "Balasan disimpan." : "Balasan diarsipkan.", n: n + 1 };
}
