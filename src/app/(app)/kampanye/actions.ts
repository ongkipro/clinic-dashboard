"use server";
// Kampanye actions (UX-19; T-100): Simpan Segmen, Jadwalkan, Kembalikan ke Draf / Batalkan, Kirim. Each refuses a form rendered in another
// context first (HYG-009 B2-1); the database decides authority, lifecycle and the Q-15 gate (DEC-112). Every write carries the form's
// idempotency key.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { known } from "../kasir/retry";
import { CommandError } from "../../../lib/command";
import { keep, str, UUID, wholeOf } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { archiveSegment, saveSegment, scheduleCampaign, SEND_LOCKED, type SegmentRules, sendCampaign, unscheduleCampaign } from "../../../modules/crm/campaigns/campaigns";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { sentQuery } from "./labels";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";

export type KampanyeState = { error?: string; ok?: string; n?: number; values?: Record<string, string> };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan aksi ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Kampanye sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_GATE_CLOSED: `${SEND_LOCKED}.`,
};
const REASON: Record<string, string> = {
  scheduled_for: "Tanggal kirim mulai hari ini sampai satu tahun ke depan.",
  not_whatsapp: "Hanya kampanye dengan kanal WhatsApp yang bisa dijadwalkan sebagai pesan.",
  template_not_usable: "Templat promosi ini tidak lagi bisa dipakai. Pilih templat lain.",
  segment_scheduled: "Segmen ini dipakai kampanye yang sudah terjadwal. Ubah atau batalkan jadwalnya dulu.",
};
const next = (p: KampanyeState, s: KampanyeState): KampanyeState => ({ ...s, n: (p.n ?? 0) + 1 });
// Refused before the database: the key may be the one of an unknown outcome, so it stays (HYG-AUDIT-96).
const stay = (p: KampanyeState, s: KampanyeState): KampanyeState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError && REASON[(e as { reason?: string }).reason ?? ""]) return REASON[(e as { reason?: string }).reason!];
  if (e instanceof CommandError) return COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("kampanye", e);
};
// What was typed, given back with a refusal so the remounted form does not lose it.
// go: /kampanye?ok=<code> for a form that changes the list (schedule, cancel, send): the page shows the notice from a fixed map
// (lead/actions.ts pattern); the redirect runs after the command committed and outside the catch.
async function run<R>(p: KampanyeState, f: FormData, fn: (db: Db) => Promise<R>, ok: string, go?: string | ((r: R) => string)): Promise<KampanyeState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, values: keep(f), n: p.n ?? 0 }; // before the database: the key may be the one of an unknown outcome
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, values: keep(f), n: p.n ?? 0 };
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db));
  } catch (e) {
    // An unknown outcome may have committed: keep n so the form keeps its key and a retry replays (HYG-AUDIT-22, as lead/actions.ts).
    if (!known(e)) return { error: message(e), values: keep(f), n: p.n ?? 0 };
    return next(p, { error: message(e), values: keep(f) });
  }
  revalidatePath("/kampanye");
  if (go) redirect(`/kampanye?ok=${typeof go === "function" ? go(r) : go}`);
  return next(p, { ok });
}
const int = (f: FormData, k: string) => { const v = str(f, k); return v === "" ? undefined : wholeOf(v); };
// The segment rules from the form (the closed set; empty fields omitted), or the words for the field that is wrong.
function rules(f: FormData): SegmentRules | string {
  const r: SegmentRules = {};
  const branch = str(f, "branch_id");
  if (branch) { if (!UUID.test(branch)) return "Pilih lagi cabangnya."; r.branch_id = branch; }
  const visit = str(f, "visit_mode");
  const days = int(f, "visit_days");
  if (visit === "within" || visit === "not_within") {
    if (days === undefined || !Number.isInteger(days) || days < 1 || days > 730) return "Hari sejak kunjungan terakhir: isi 1 sampai 730.";
    if (visit === "within") r.visit_within_days = days; else r.no_visit_within_days = days;
  }
  else if (days !== undefined) return "Kunjungan terakhir: pilih dulu berkunjung atau tidak berkunjung, supaya jumlah harinya dipakai.";
  for (const [k, low, high, words] of [["birthday_month", 1, 12, "Pilih lagi bulan ulang tahun."], ["age_min", 0, 120, "Usia minimal: isi 0 sampai 120."], ["age_max", 0, 120, "Usia maksimal: isi 0 sampai 120."]] as const) {
    const v = int(f, k);
    if (v !== undefined) { if (!Number.isInteger(v) || v < low || v > high) return words; r[k] = v; }
  }
  if (r.age_min !== undefined && r.age_max !== undefined && r.age_min > r.age_max) return `Usia minimal (${r.age_min}) lebih besar dari usia maksimal (${r.age_max}). Tukar atau ubah salah satunya.`;
  const sex = str(f, "sex");
  if (sex === "female" || sex === "male") r.sex = sex;
  return r;
}

export async function saveSegmentAction(p: KampanyeState, f: FormData): Promise<KampanyeState> {
  const key = str(f, "key");
  const id = str(f, "id");
  const name = str(f, "name");
  const r = rules(f);
  if (!UUID.test(key) || (id && !UUID.test(id))) return next(p, { error: COPY.ERR_INVALID_INPUT });
  if (name.length < 2) return stay(p, { error: "Tulis nama segmen, minimal 2 huruf.", values: keep(f) });
  if (typeof r === "string") return stay(p, { error: r, values: keep(f) });
  if (Object.keys(r).length === 0) return stay(p, { error: "Pilih minimal satu kriteria segmen.", values: keep(f) });
  return run(p, f, (db) => saveSegment(db, key, { id: id || undefined, name, rules: r }), "Segmen disimpan.");
}
export async function archiveSegmentAction(p: KampanyeState, f: FormData): Promise<KampanyeState> {
  const [key, id] = [str(f, "key"), str(f, "id")], archive = str(f, "archive") === "1";
  if (!UUID.test(key) || !UUID.test(id)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db) => archiveSegment(db, key, id, archive), archive ? "Segmen diarsipkan." : "Segmen dipakai lagi.", archive ? "diarsipkan" : "dipulihkan");
}
export async function scheduleAction(p: KampanyeState, f: FormData): Promise<KampanyeState> {
  const [key, campaign, segment, template, date] = ["key", "campaign", "segment", "template", "date"].map((k) => str(f, k));
  if (!UUID.test(key) || !UUID.test(campaign)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  const empty = !UUID.test(segment) ? "Pilih segmennya." : !UUID.test(template) ? "Pilih templat promosinya." : !/^\d{4}-\d{2}-\d{2}$/.test(date) ? "Pilih tanggal kirimnya." : "";
  if (empty) return stay(p, { error: empty, values: keep(f) });
  return run(p, f, (db) => scheduleCampaign(db, key, campaign, { segmentId: segment, templateId: template, scheduledFor: date }), "Kampanye dijadwalkan.", "dijadwalkan");
}
export async function unscheduleAction(p: KampanyeState, f: FormData): Promise<KampanyeState> {
  const key = str(f, "key");
  const campaign = str(f, "campaign");
  const to = str(f, "to");
  if (!UUID.test(key) || !UUID.test(campaign) || (to !== "draft" && to !== "cancelled")) return next(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db) => unscheduleCampaign(db, key, campaign, to), to === "draft" ? "Kampanye dikembalikan ke draf." : "Kampanye dibatalkan.",
    to === "draft" ? "draf" : "dibatalkan");
}
export async function sendAction(p: KampanyeState, f: FormData): Promise<KampanyeState> {
  const key = str(f, "key");
  const campaign = str(f, "campaign");
  if (!UUID.test(key) || !UUID.test(campaign)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  // Sol 75a1a20a P2: the send result (counts only — no member identity) goes to the notice: queued and excluded at send.
  return run(p, f, (db) => sendCampaign(db, key, campaign), "Kampanye diproses.",
    sentQuery);
}
