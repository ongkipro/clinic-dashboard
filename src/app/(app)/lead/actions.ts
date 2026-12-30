"use server";
// Lead actions (UX-18; T-092): Tambah Lead, Ubah Status (next step, Tandai Hilang, Buka Kembali), Penanganan (Ambil, Berikan, Lepas, Arahkan, Pilih
// Kampanye, Perawatan yang diminati), Ubah nama atau nomor, Simpan Kampanye, Cocokkan Pasien (the search, POST only: PR-76) and Tindak Lanjut (Selesai, Tunda, Lewati, Ambil, Lepas; T-093).
// Each refuses a form rendered in another context first (HYG-009 B2-1), carries the form's idempotency key where the command is keyed (rotated
// after every answer: n) and lets the database decide authority and the facts behind each step (DEC-104, DEC-105).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { known } from "../kasir/retry";
import { CommandError } from "../../../lib/command";
import { keep, str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { type DoneOutcome, followupPhone, type FollowupUpdate, updateFollowup } from "../../../modules/crm/followups/followups";
import { recordSurvey, type SurveyScore } from "../../../modules/crm/surveys/surveys";
import { type CampaignChannel, type ContactResult, correctLead, createLead, type LeadSource, type LostReason, recordLeadContact, saveCampaign, setLeadStage, updateLead } from "../../../modules/crm/leads/leads";
import { recordReferral, REFERRAL_REFUSAL } from "../../../modules/crm/referrals/referrals";
import { askedToBeRemoved } from "../../../modules/privacy/contacts/contacts";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { normalisePhone } from "../../../modules/patients/patients";
import { searchPatients } from "../../../modules/patients/search/search";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { REASON as RULE } from "../pasienku/model";
import { CONTACT_RESULT, DONE_OUTCOME, FU_VIEWS, SCOPE_FILTERS } from "./labels";
import { logFailure } from "../../../lib/log";

export type LeadState = { error?: string; ok?: string; n?: number; values?: Record<string, string> };
const SOURCES = ["walk_in", "phone", "instagram", "tiktok", "website", "referral", "ads", "other"];
const REASONS = ["harga", "jadwal", "lokasi", "tidak_merespons", "memilih_klinik_lain", "tidak_cocok", "duplikat", "lainnya"];
const CHANNELS = ["whatsapp", "instagram", "tiktok", "website", "referral", "ads", "event", "other"];
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan aksi ini.",
  ERR_NOT_FOUND: "Lead tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah diubah orang lain. Muat ulang lalu coba lagi.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const REASON: Record<string, string> = {
  ...REFERRAL_REFUSAL,
  payment_required: "Pasien ini belum membayar, jadi lead belum bisa ditandai bayar.",
  appointment_required: "Belum ada janji temu untuk pasien ini. Buat janji di Jadwal lebih dulu.",
  visit_required: "Pasien belum datang untuk janji ini.",
  match_patient_first: "Cocokkan lead dengan pasien lebih dulu.",
  stage_order: "Tahap lead berurutan. Selesaikan tahap sebelumnya dulu.",
  open_lead_exists: "Sudah ada lead terbuka untuk pasien atau percakapan ini.",
  lead_closed: "Lead ini sudah selesai.",
  already_routed: "Lead ini sudah diarahkan ke cabang.",
  lost_reason: "Pilih alasan; untuk Lainnya tulis catatan (minimal 3 huruf).",
  campaign_code_taken: "Kode kampanye sudah dipakai.",
  "branch not found": "Cabang tidak ditemukan.",
  "patient not found": "Pasien tidak ditemukan.",
  "service not found": "Layanan ini sudah tidak ditawarkan. Pilih layanan lain.",
  "campaign not found": "Kampanye tidak ditemukan atau tidak aktif.",
  contact_name: "Isi nama kontak, 2 sampai 120 huruf.",
  open_lead_same_number: "Nomor ini sudah ada di lead yang masih terbuka. Buka lead itu di daftar, atau centang pilihan orang lain di formulir ini.",
  asked_removed: "Pemilik nomor ini pernah meminta datanya dihapus. Simpan hanya kalau orangnya sendiri yang menghubungi klinik lagi.",
  asked_removed_number: "Pemilik nomor ini pernah meminta datanya dihapus, jadi nomor ini tidak dipakai di lead. Periksa lagi nomornya.",
  contact_cleared: "Data orang ini sudah dihapus, jadi lead ini tidak dapat diubah.",
  // lead_contact_record (0366)
  contact_result: "Pilih hasil kontak.",
  contact_next_on: "Pilih tanggal dari hari ini sampai 90 hari ke depan.",
  contact_note: "Tulis catatan 3 sampai 200 huruf, atau kosongkan.",
  contact_stage: "Lead ini sudah booking atau selesai, jadi kontaknya tidak dicatat di sini lagi.",
  // followup_update (0108)
  "follow-up not found": "Tindak lanjut tidak ditemukan. Muat ulang halaman.",
  followup_closed: "Tindak lanjut ini sudah ditutup. Muat ulang halaman.",
  outcome: "Pilih hasil; untuk Lainnya tulis catatan (minimal 3 huruf).",
  note: "Tulis alasan (minimal 3 huruf).",
  due_on: "Pilih tanggal setelah jatuh tempo, paling lambat 90 hari dari hari ini.",
  "staff not found": "Staf tidak ditemukan atau tidak melayani antrean ini.",
  // survey_record (0113)
  "visit not found": "Kunjungan tidak ditemukan di cabang Anda. Muat ulang halaman.",
  visit_open: "Kunjungan ini belum ditutup; survei dicatat setelah kunjungan selesai.",
  visit_surveyed: "Kunjungan ini sudah punya survei.",
  survey: "Pilih kunjungan dan skor 1 sampai 5.",
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const next = (p: LeadState, s: LeadState): LeadState => ({ ...s, n: (p.n ?? 0) + 1 });
// A refusal before the database call keeps n, so the form keeps its key: unused, or the one to keep after an unknown outcome (HYG-AUDIT-95). Only a malformed key rotates.
const stay = (p: LeadState, s: LeadState): LeadState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("lead", e);
};
async function run<R>(p: LeadState, f: FormData, fn: (db: Db, key: string) => Promise<R>, ok: string, keyed: boolean, path: string, go?: (r: R) => string): Promise<LeadState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  const key = str(f, "key");
  if (keyed && !UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    // An unknown outcome may have committed: keep n so the form keeps its key and a retry replays (HYG-AUDIT-22, the kasir rule).
    if (!known(e)) return { ...p, error: message(e), ok: undefined, values: keep(f), n: p.n ?? 0 };
    return next(p, { error: message(e), values: keep(f) });
  }
  revalidatePath(path);
  if (path.startsWith("/lead/")) revalidatePath("/lead"); // the list that stands beside the open lead
  // a form that unmounts on success (the next-step button, Ambil) cannot show its own notice: the page shows it from the flag
  if (go) redirect(go(r));
  return next(p, { ok });
}

export async function createLeadAction(p: LeadState, f: FormData): Promise<LeadState> {
  const source = str(f, "source");
  const name = str(f, "contact_name");
  const typed = str(f, "contact_phone");
  const phone = normalisePhone(typed); // 0812… as people say it, like every other phone field
  const campaign = str(f, "campaign");
  const wanted = str(f, "wanted");
  if (!SOURCES.includes(source)) return stay(p, { error: "Pilih sumber lead.", values: keep(f) });
  if (name.length < 2 || name.length > 120) return stay(p, { error: REASON.contact_name, values: keep(f) });
  if (typed && !phone) return stay(p, { error: "Nomor telepon tidak dikenali. Contoh: 081234567890.", values: keep(f) });
  const inviter = source === "referral" ? str(f, "inviter") : ""; // Diajak oleh (q-market-7)
  const mayKnow = f.get("inviter_may_know") === "on";
  if ((campaign && !UUID.test(campaign)) || (wanted && !UUID.test(wanted)) || (inviter && !UUID.test(inviter))) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  const s = await run(p, f, async (db, key) => {
    // Who asked to be removed is not approached again: only a person who came back by themselves is written down (ACCESS-13; the lawyer confirms the mark)
    if (phone && f.get("came_back") !== "on" && (await askedToBeRemoved(db, phone))) throw Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "asked_removed" });
    const lead = await createLead(db, key, { source: source as LeadSource, contactName: name, contactPhone: phone || undefined, campaignId: campaign || undefined, wantedItemId: wanted || undefined, onePerNumber: f.get("other_person") !== "on", beside: inviter ? { inviter, mayKnow } : undefined });
    if (inviter) await recordReferral(db, `${key}:ajak`, { leadId: lead.leadId }, { inviterId: inviter, mayKnow });
    return lead;
  }, "", true, "/lead", (r) => `/lead/${r.leadId}?ok=created`);
  return s.error === REASON.asked_removed ? { ...s, values: { ...s.values, removed: "1" } } : s.error === REASON.open_lead_same_number ? { ...s, values: { ...s.values, twin: "1" } } : s;
}
// Diajak oleh on a lead that is open already (q-market-7): choose, change or take the name off.
export async function leadReferralAction(p: LeadState, f: FormData): Promise<LeadState> {
  const lead = str(f, "lead");
  const inviter = str(f, "inviter");
  if (!UUID.test(lead) || (inviter && !UUID.test(inviter))) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  return run(p, f, (db, key) => recordReferral(db, key, { leadId: lead }, { inviterId: inviter || null, mayKnow: f.get("inviter_may_know") === "on" }), inviter ? "Pengajak disimpan." : "Pengajak dihapus.", true, `/lead/${lead}`);
}
export async function stageAction(p: LeadState, f: FormData): Promise<LeadState> {
  const lead = str(f, "lead");
  const to = str(f, "to");
  if (!UUID.test(lead)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (to === "lost") {
    const reason = str(f, "reason");
    const note = str(f, "note");
    if (!REASONS.includes(reason) || (reason === "lainnya" && note.length < 3)) return stay(p, { error: REASON.lost_reason, values: keep(f) });
    return run(p, f, (db, key) => setLeadStage(db, key, lead, { to: "lost", reason: reason as LostReason, note: note || undefined }), "", true, `/lead/${lead}`, () => `/lead/${lead}?ok=lost`);
  }
  if (!["contacted", "booked", "arrived", "converted", "new"].includes(to)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => setLeadStage(db, key, lead, { to } as never), "", true, `/lead/${lead}`, () => `/lead/${lead}?ok=${to}`);
}
// Catat Kontak (0366): the result, the day to reach the person again and a short note.
export async function leadContactAction(p: LeadState, f: FormData): Promise<LeadState> {
  const lead = str(f, "lead");
  const result = str(f, "result");
  const nextOn = str(f, "next_on");
  const note = str(f, "note");
  if (!UUID.test(lead)) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  if (!Object.hasOwn(CONTACT_RESULT, result)) return stay(p, { error: REASON.contact_result, values: keep(f) });
  if ((nextOn && !DATE.test(nextOn)) || (!nextOn && result === "minta_dihubungi_lagi")) return stay(p, { error: REASON.contact_next_on, values: keep(f) });
  if (note && (note.length < 3 || note.length > 200)) return stay(p, { error: REASON.contact_note, values: keep(f) });
  return run(p, f, (db, key) => recordLeadContact(db, key, lead, { result: result as ContactResult, nextOn: nextOn || undefined, note: note || undefined }), "", true, `/lead/${lead}`, () => `/lead/${lead}?ok=kontak`);
}
export async function leadUpdateAction(p: LeadState, f: FormData): Promise<LeadState> {
  const lead = str(f, "lead");
  const action = str(f, "action");
  const target = str(f, "target");
  if (!UUID.test(lead)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const u =
    action === "assign" && UUID.test(target) ? { action: "assign" as const, staffId: target }
    : action === "unassign" ? { action: "unassign" as const }
    : action === "route" && UUID.test(target) ? { action: "route" as const, branchId: target }
    : action === "match" && UUID.test(target) ? { action: "match" as const, patientId: target }
    : action === "campaign" ? { action: "campaign" as const, campaignId: UUID.test(target) ? target : null }
    : action === "wanted" ? { action: "wanted" as const, itemId: UUID.test(str(f, "wanted")) ? str(f, "wanted") : null }
    : null;
  if (!u) return stay(p, { error: action === "route" ? "Pilih cabang." : action === "assign" ? "Pilih staf." : COPY.ERR_INVALID_INPUT });
  // "given": the page says it went to a colleague, not that the reader took it
  return run(p, f, (db) => updateLead(db, lead, u), "", false, `/lead/${lead}`, () => `/lead/${lead}?ok=${action === "assign" && f.get("given") ? "given" : u.action}`);
}
// Ubah nama atau nomor (0577): not keyed, a second press finds the lead as it should be and writes nothing.
export async function leadCorrectAction(p: LeadState, f: FormData): Promise<LeadState> {
  const lead = str(f, "lead");
  const name = str(f, "contact_name");
  const typed = str(f, "contact_phone");
  const phone = normalisePhone(typed);
  if (!UUID.test(lead)) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  if (name.length < 2 || name.length > 120) return stay(p, { error: REASON.contact_name, values: keep(f) });
  if (typed && !phone) return stay(p, { error: "Nomor telepon tidak dikenali. Contoh: 081234567890.", values: keep(f) });
  const s = await run(p, f, async (db) => {
    if (phone && (await askedToBeRemoved(db, phone))) throw Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "asked_removed_number" });
    await correctLead(db, lead, { name, phone: phone || null, onePerNumber: f.get("other_person") !== "on" });
  }, "", false, `/lead/${lead}`, () => `/lead/${lead}?ok=contact`);
  return s.error === REASON.open_lead_same_number ? { ...s, values: { ...s.values, twin: "1" } } : s;
}
// Cocokkan Pasien: the query travels in the POST body only, never in a URL or a log (PR-76); patient_search decides roles and the rate limit.
export type MatchRow = { id: string; mrn: string; fullName: string; birthYear: number; maskedPhone: string | null; branch: string };
export type MatchFindState = { error?: string; rows?: MatchRow[]; q?: string; n?: number };
export async function matchSearchAction(p: MatchFindState, f: FormData): Promise<MatchFindState> {
  const n = (p.n ?? 0) + 1;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, n };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n };
  const q = str(f, "q");
  if (q.length < 2 || q.length > 80) return { error: "Ketik nama, No. RM, atau nomor HP, 2 sampai 80 huruf.", q, n };
  try {
    const page = await withTenantContext(await appPool(), rc.active.context, (db) => searchPatients(db, q));
    if (!page.ok) return { error: "Terlalu banyak pencarian. Coba lagi sebentar lagi.", q, n };
    return { rows: page.rows.slice(0, 8).map((r) => ({ id: r.id, mrn: r.mrn, fullName: r.fullName, birthYear: r.birthYear, maskedPhone: r.maskedPhone, branch: r.registeredBranch })), q, n };
  } catch (e) {
    return { error: message(e), q, n };
  }
}

// Tindak Lanjut (T-093): Selesai (an outcome), Tunda (a later date), Lewati (a reason), Ambil / Lepas. Keyed; the database decides who works
// which queue (BC its own, manager its branch, central CS the tenant) and the dates (DEC-105). The list it returns to keeps its view and scope.
const OUTCOMES = Object.keys(DONE_OUTCOME);
export async function followupAction(p: LeadState, f: FormData): Promise<LeadState> {
  const id = str(f, "followup");
  const action = str(f, "action");
  const note = str(f, "note");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  let u: FollowupUpdate & { also?: string[] };
  if (action === "done") {
    const outcome = str(f, "outcome");
    if (!OUTCOMES.includes(outcome) || (outcome === "lainnya" && note.length < 3)) return stay(p, { error: REASON.outcome, values: keep(f) });
    const again = outcome === "tidak_merespons" ? str(f, "next_on") : "";
    if (again && !DATE.test(again)) return stay(p, { error: REASON.due_on, values: keep(f) });
    const also = f.getAll("also").filter((x): x is string => typeof x === "string" && UUID.test(x));
    if (!again && also.length > 20) return stay(p, { error: "Pilih paling banyak 20 tugas lain untuk ditutup sekaligus.", values: keep(f) });
    const retryNote = ["Tidak merespons", note].filter(Boolean).join(". ");
    if (again && [...retryNote].length > 500) return stay(p, { error: "Untuk menghubungi lagi, tulis catatan maksimal 483 karakter.", values: keep(f) });
    // Nobody answered: with a day the task stays and comes back then, as Catat Kontak of a lead does. Without one it is closed.
    u = again ? { action: "snooze", dueOn: again, note: retryNote }
      : { action: "done", outcome: outcome as DoneOutcome, note: note || undefined, also };
  } else if (action === "dismiss") {
    if (note.length < 3) return stay(p, { error: REASON.note, values: keep(f) });
    u = { action: "dismiss", note };
  } else if (action === "snooze") {
    if (!DATE.test(str(f, "due_on"))) return stay(p, { error: REASON.due_on, values: keep(f) });
    u = { action: "snooze", dueOn: str(f, "due_on") };
  } else if (action === "assign" && UUID.test(str(f, "target"))) {
    u = { action: "assign", staffId: str(f, "target") };
  } else if (action === "unassign") {
    u = { action: "unassign" };
  } else {
    return stay(p, { error: COPY.ERR_INVALID_INPUT });
  }
  const view = FU_VIEWS.some(([k]) => k === str(f, "tampilan")) ? str(f, "tampilan") : "terbuka";
  const scope = SCOPE_FILTERS.some(([k]) => k === str(f, "lingkup")) ? str(f, "lingkup") : "all";
  const reason: Record<string, string> = Object.hasOwn(RULE, str(f, "alasan")) ? { alasan: str(f, "alasan") } : {};
  const back = `/lead?${new URLSearchParams({ segmen: "tindak-lanjut", tampilan: view, lingkup: scope, ...reason, ...(UUID.test(str(f, "cabang")) ? { cabang: str(f, "cabang") } : {}), ok: action === "done" && u.action === "snooze" ? "tl-lagi" : `tl-${u.action}` })}`;
  return run(p, f, (db, key) => updateFollowup(db, key, id, u), "", true, "/lead", () => back);
}

// Tampilkan Nomor (N1): one press shows one number, on this page only. Not a command: nothing changes but the audit log, so it carries no key.
export type PhoneState = { error?: string; phone?: string; n?: number };
const PHONE: Record<string, string> = {
  followup_closed: "Tindak lanjut ini sudah ditutup. Muat ulang halaman.", followup_not_own: "Tindak lanjut ini dipegang rekan lain.",
  promo_blocked: "Pasien ini tidak menyetujui pesan promo, jadi nomornya tidak ditampilkan.",
};
export async function followupPhoneAction(p: PhoneState, f: FormData): Promise<PhoneState> {
  const n = (p.n ?? 0) + 1;
  const id = str(f, "followup");
  if (!UUID.test(id)) return { error: COPY.ERR_INVALID_INPUT, n };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, n };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n };
  try {
    const phone = await withTenantContext(await appPool(), rc.active.context, (db) => followupPhone(db, id));
    return phone ? { phone, n } : { error: "Pasien ini belum punya nomor HP. Lengkapi datanya bersama front office cabang.", n };
  } catch (e) {
    if (e instanceof CommandError) return { error: PHONE[(e as { reason?: string }).reason ?? ""] ?? (e.code === "ERR_NOT_FOUND" ? "Tindak lanjut tidak ditemukan. Muat ulang halaman." : COPY[e.code] ?? COPY.ERR_FORBIDDEN), n };
    logFailure("tindak lanjut: number could not be read", e);
    return { error: "Nomor belum bisa dibuka. Coba lagi.", n };
  }
}

export async function campaignAction(p: LeadState, f: FormData): Promise<LeadState> {
  const name = str(f, "name");
  const code = str(f, "code").toLowerCase();
  const channel = str(f, "channel");
  if (name.length < 2 || name.length > 120) return stay(p, { error: "Isi nama kampanye, 2 sampai 120 huruf.", values: keep(f) });
  if (!/^[a-z0-9][a-z0-9_-]{1,40}$/.test(code)) return stay(p, { error: "Kode: huruf kecil, angka, garis bawah atau tanda hubung.", values: keep(f) });
  if (!CHANNELS.includes(channel)) return stay(p, { error: "Pilih kanal.", values: keep(f) });
  const s = await run(p, f, (db, key) => saveCampaign(db, key, { name, code, channel: channel as CampaignChannel }), "Kampanye disimpan.", true, "/lead");
  if (s.ok) revalidatePath("/kampanye"); // the same form stands on Kampanye & Segmen
  return s;
}

// Survei Kepuasan (19:170, PR-78; HYG-AUDIT-22): Catat Survei records one score 1–5 for a closed visit (survey_record: owner, central CS,
// manager at its branches). Keyed; a score ≤ 2 opens the branch manager's follow-up in the same transaction; review invitations never depend on a score (DEC-237).
export async function surveyAction(p: LeadState, f: FormData): Promise<LeadState> {
  const visit = str(f, "visit");
  const score = Number(str(f, "score"));
  if (!UUID.test(visit) || !Number.isInteger(score) || score < 1 || score > 5) return stay(p, { error: REASON.survey, values: keep(f) });
  const ok = score <= 2 ? "Survei dicatat. Skor rendah: tindak lanjut dibuat untuk manajer cabang." : "Survei dicatat.";
  return run(p, f, (db, key) => recordSurvey(db, key, { visitId: visit, score: score as SurveyScore }), ok, true, "/lead/survei");
}
