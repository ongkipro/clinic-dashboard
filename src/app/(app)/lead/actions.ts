"use server";
// Lead actions (UX-18; T-092): Tambah Lead, Ubah Status (next step, Tandai Hilang, Buka Kembali), Penanganan (Ambil, Lepas, Arahkan, Pilih
// Kampanye), Simpan Kampanye, Cocokkan Pasien (the search, POST only: PR-76) and Tindak Lanjut (Selesai, Tunda, Lewati, Ambil, Lepas; T-093).
// Each refuses a form rendered in another context first (HYG-009 B2-1), carries the form's idempotency key where the command is keyed (rotated
// after every answer: n) and lets the database decide authority and the facts behind each step (DEC-104, DEC-105).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { type DoneOutcome, followupPhone, type FollowupUpdate, updateFollowup } from "../../../modules/crm/followups/followups";
import { recordSurvey, type SurveyScore } from "../../../modules/crm/surveys/surveys";
import { type CampaignChannel, createLead, type LeadSource, type LostReason, saveCampaign, setLeadStage, updateLead } from "../../../modules/crm/leads/leads";
import { recordReferral, REFERRAL_REFUSAL } from "../../../modules/crm/referrals/referrals";
import { askedToBeRemoved } from "../../../modules/privacy/contacts/contacts";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { normalisePhone } from "../../../modules/patients/patients";
import { searchPatients } from "../../../modules/patients/search/search";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { REASON as RULE } from "../pasienku/model";
import { DONE_OUTCOME, FU_VIEWS, SCOPE_FILTERS } from "./labels";

export type LeadState = { error?: string; ok?: string; n?: number; values?: Record<string, string> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCES = ["walk_in", "phone", "instagram", "tiktok", "website", "referral", "ads", "other"];
const REASONS = ["harga", "jadwal", "lokasi", "tidak_merespons", "memilih_klinik_lain", "tidak_cocok", "duplikat", "lainnya"];
const CHANNELS = ["whatsapp", "instagram", "tiktok", "website", "referral", "ads", "event", "other"];
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat melakukan aksi ini.",
  ERR_NOT_FOUND: "Lead tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah diubah orang lain. Muat ulang lalu coba lagi.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mengubah lead.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const REASON: Record<string, string> = {
  ...REFERRAL_REFUSAL,
  payment_required: "Belum ada pembayaran untuk konversi.",
  appointment_required: "Belum ada janji temu untuk pasien ini. Buat janji di Jadwal lebih dulu.",
  visit_required: "Pasien belum datang untuk janji ini.",
  match_patient_first: "Cocokkan lead dengan pasien lebih dulu.",
  stage_order: "Tahap ini tidak bisa dilompati.",
  open_lead_exists: "Sudah ada lead terbuka untuk pasien atau percakapan ini.",
  lead_closed: "Lead ini sudah selesai.",
  already_routed: "Lead ini sudah diarahkan ke cabang.",
  lost_reason: "Pilih alasan; untuk Lainnya tulis catatan (minimal 3 karakter).",
  campaign_code_taken: "Kode kampanye sudah dipakai.",
  "branch not found": "Cabang tidak ditemukan.",
  "patient not found": "Pasien tidak ditemukan.",
  "campaign not found": "Kampanye tidak ditemukan atau tidak aktif.",
  contact_name: "Nama kontak 2–120 karakter.",
  asked_removed: "Pemilik nomor ini pernah meminta datanya dihapus. Simpan hanya kalau orangnya sendiri yang menghubungi klinik lagi.",
  contact_cleared: "Data orang ini sudah dihapus, jadi lead ini tidak dapat diubah.",
  // followup_update (0108)
  "follow-up not found": "Tindak lanjut tidak ditemukan. Muat ulang halaman.",
  followup_closed: "Tindak lanjut ini sudah ditutup. Muat ulang halaman.",
  outcome: "Pilih hasil; untuk Lainnya tulis catatan (minimal 3 karakter).",
  note: "Tulis alasan (minimal 3 karakter).",
  due_on: "Pilih tanggal setelah jatuh tempo, paling lambat 90 hari dari hari ini.",
  "staff not found": "Staf tidak ditemukan atau tidak melayani antrean ini.",
  // survey_record (0113)
  "visit not found": "Kunjungan tidak ditemukan di cabang Anda. Muat ulang halaman.",
  visit_open: "Kunjungan ini belum ditutup; survei dicatat setelah kunjungan selesai.",
  visit_surveyed: "Kunjungan ini sudah punya survei.",
  survey: "Pilih kunjungan dan skor 1–5.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const next = (p: LeadState, s: LeadState): LeadState => ({ ...s, n: (p.n ?? 0) + 1 });
const keep = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$") && k !== "key")) as Record<string, string>;
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("lead: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
async function run<R>(p: LeadState, f: FormData, fn: (db: Db, key: string) => Promise<R>, ok: string, keyed: boolean, path: string, go?: (r: R) => string): Promise<LeadState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return next(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return next(p, { error: STALE_CONTEXT });
  const key = str(f, "key");
  if (keyed && !UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    // An unknown outcome may have committed: keep n so the form keeps its key and a retry replays (HYG-AUDIT-22, the kasir rule).
    if (!(e instanceof CommandError) && !(e instanceof GoLiveBlockedError)) return { ...p, error: message(e), ok: undefined, values: keep(f), n: p.n ?? 0 };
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
  if (!SOURCES.includes(source)) return next(p, { error: "Pilih sumber lead.", values: keep(f) });
  if (name.length < 2 || name.length > 120) return next(p, { error: REASON.contact_name, values: keep(f) });
  if (typed && !phone) return next(p, { error: "Nomor telepon tidak dikenali. Contoh: 081234567890.", values: keep(f) });
  const inviter = source === "referral" ? str(f, "inviter") : ""; // Diajak oleh (q-market-7)
  if ((campaign && !UUID.test(campaign)) || (inviter && !UUID.test(inviter))) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  const s = await run(p, f, async (db, key) => {
    // Who asked to be removed is not approached again: only a person who came back by themselves is written down (ACCESS-13; the lawyer confirms the mark)
    if (phone && f.get("came_back") !== "on" && (await askedToBeRemoved(db, phone))) throw Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "asked_removed" });
    const lead = await createLead(db, key, { source: source as LeadSource, contactName: name, contactPhone: phone || undefined, campaignId: campaign || undefined });
    if (inviter) await recordReferral(db, `${key}:ajak`, { leadId: lead.leadId }, { inviterId: inviter, mayKnow: f.get("inviter_may_know") === "on" });
    return lead;
  }, "", true, "/lead", (r) => `/lead/${r.leadId}?ok=created`);
  return s.error === REASON.asked_removed ? { ...s, values: { ...s.values, removed: "1" } } : s;
}
// Diajak oleh on a lead that is open already (q-market-7): choose, change or take the name off.
export async function leadReferralAction(p: LeadState, f: FormData): Promise<LeadState> {
  const lead = str(f, "lead");
  const inviter = str(f, "inviter");
  if (!UUID.test(lead) || (inviter && !UUID.test(inviter))) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  return run(p, f, (db, key) => recordReferral(db, key, { leadId: lead }, { inviterId: inviter || null, mayKnow: f.get("inviter_may_know") === "on" }), inviter ? "Pengajak disimpan." : "Pengajak dihapus.", true, `/lead/${lead}`);
}
export async function stageAction(p: LeadState, f: FormData): Promise<LeadState> {
  const lead = str(f, "lead");
  const to = str(f, "to");
  if (!UUID.test(lead)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  if (to === "lost") {
    const reason = str(f, "reason");
    const note = str(f, "note");
    if (!REASONS.includes(reason) || (reason === "lainnya" && note.length < 3)) return next(p, { error: REASON.lost_reason, values: keep(f) });
    return run(p, f, (db, key) => setLeadStage(db, key, lead, { to: "lost", reason: reason as LostReason, note: note || undefined }), "", true, `/lead/${lead}`, () => `/lead/${lead}?ok=lost`);
  }
  if (!["contacted", "booked", "arrived", "converted", "new"].includes(to)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => setLeadStage(db, key, lead, { to } as never), "", true, `/lead/${lead}`, () => `/lead/${lead}?ok=${to}`);
}
export async function leadUpdateAction(p: LeadState, f: FormData): Promise<LeadState> {
  const lead = str(f, "lead");
  const action = str(f, "action");
  const target = str(f, "target");
  if (!UUID.test(lead)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const u =
    action === "assign" && UUID.test(target) ? { action: "assign" as const, staffId: target }
    : action === "unassign" ? { action: "unassign" as const }
    : action === "route" && UUID.test(target) ? { action: "route" as const, branchId: target }
    : action === "match" && UUID.test(target) ? { action: "match" as const, patientId: target }
    : action === "campaign" ? { action: "campaign" as const, campaignId: UUID.test(target) ? target : null }
    : null;
  if (!u) return next(p, { error: action === "route" ? "Pilih cabang." : COPY.ERR_INVALID_INPUT });
  return run(p, f, (db) => updateLead(db, lead, u), "", false, `/lead/${lead}`, () => `/lead/${lead}?ok=${u.action}`);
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
  if (q.length < 2 || q.length > 80) return { error: "Ketik 2–80 huruf nama, No. RM atau nomor HP.", q, n };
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
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export async function followupAction(p: LeadState, f: FormData): Promise<LeadState> {
  const id = str(f, "followup");
  const action = str(f, "action");
  const note = str(f, "note");
  if (!UUID.test(id)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  let u: FollowupUpdate;
  if (action === "done") {
    const outcome = str(f, "outcome");
    if (!OUTCOMES.includes(outcome) || (outcome === "lainnya" && note.length < 3)) return next(p, { error: REASON.outcome, values: keep(f) });
    u = { action: "done", outcome: outcome as DoneOutcome, note: note || undefined };
  } else if (action === "dismiss") {
    if (note.length < 3) return next(p, { error: REASON.note, values: keep(f) });
    u = { action: "dismiss", note };
  } else if (action === "snooze") {
    if (!DATE.test(str(f, "due_on"))) return next(p, { error: REASON.due_on, values: keep(f) });
    u = { action: "snooze", dueOn: str(f, "due_on") };
  } else if (action === "assign" && UUID.test(str(f, "target"))) {
    u = { action: "assign", staffId: str(f, "target") };
  } else if (action === "unassign") {
    u = { action: "unassign" };
  } else {
    return next(p, { error: COPY.ERR_INVALID_INPUT });
  }
  const view = FU_VIEWS.some(([k]) => k === str(f, "tampilan")) ? str(f, "tampilan") : "terbuka";
  const scope = SCOPE_FILTERS.some(([k]) => k === str(f, "lingkup")) ? str(f, "lingkup") : "all";
  const reason: Record<string, string> = Object.hasOwn(RULE, str(f, "alasan")) ? { alasan: str(f, "alasan") } : {};
  const back = `/lead?${new URLSearchParams({ segmen: "tindak-lanjut", tampilan: view, lingkup: scope, ...reason, ok: `tl-${u.action}` })}`;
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
    console.error("tindak lanjut: number could not be read", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Nomor belum bisa dibuka. Coba lagi.", n };
  }
}

export async function campaignAction(p: LeadState, f: FormData): Promise<LeadState> {
  const name = str(f, "name");
  const code = str(f, "code").toLowerCase();
  const channel = str(f, "channel");
  if (name.length < 2 || name.length > 120) return next(p, { error: "Nama kampanye 2–120 karakter.", values: keep(f) });
  if (!/^[a-z0-9][a-z0-9_-]{1,40}$/.test(code)) return next(p, { error: "Kode: huruf kecil, angka, garis bawah atau tanda hubung.", values: keep(f) });
  if (!CHANNELS.includes(channel)) return next(p, { error: "Pilih kanal.", values: keep(f) });
  const s = await run(p, f, (db, key) => saveCampaign(db, key, { name, code, channel: channel as CampaignChannel }), "Kampanye disimpan.", true, "/lead");
  if (s.ok) revalidatePath("/kampanye"); // the same form stands on Kampanye & Segmen
  return s;
}

// Survei Kepuasan (19:170, PR-78; HYG-AUDIT-22): Catat Survei records one score 1–5 for a closed visit (survey_record: owner, central CS,
// manager at its branches). Keyed; a score ≤ 2 opens the branch manager's follow-up in the same transaction, ≥ 4 marks it review-eligible.
export async function surveyAction(p: LeadState, f: FormData): Promise<LeadState> {
  const visit = str(f, "visit");
  const score = Number(str(f, "score"));
  if (!UUID.test(visit) || !Number.isInteger(score) || score < 1 || score > 5) return next(p, { error: REASON.survey, values: keep(f) });
  const ok = score <= 2 ? "Survei dicatat. Skor rendah: tindak lanjut dibuat untuk manajer cabang."
    : score >= 4 ? "Survei dicatat. Pasien layak diminta ulasan." : "Survei dicatat.";
  return run(p, f, (db, key) => recordSurvey(db, key, { visitId: visit, score: score as SurveyScore }), ok, true, "/lead/survei");
}
