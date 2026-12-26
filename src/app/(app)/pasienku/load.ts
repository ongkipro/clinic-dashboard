// Pasienku (UX-35 BC home, PR-33d; T-112): the loader core. It composes the props of the presentational view from the readers a BC may call — nothing is recomputed and
// nothing is invented. K19 (target, closing value, plans) and the own commission K17 come from ONE reading, `target_mine` (its scorecard's commission_net = gross + adjustments
// of the month), so the two figures cannot disagree and no other staff member's figure has a place to enter. "Perlu Dihubungi", "Belum Memilih" and "Paket Hampir Habis" are the BC's
// own follow-up tasks (`followup_list`, scope "mine": assignee = the acting BC); "Menunggu Dokter" is the visits of the branch's day whose intake this BC sent and the doctor has not
// started (`pendampingan_visits`). What no reader a BC may call carries — K9 (dashboard_kpi refuses the role), the dormant count (the CS queue), the item counts and value of a plan
// — is `unavailable` with its reason, never 0. The database decides who reads what; data.ts puts the role gate in front, and this core — no
// `server-only` — is what the PostgreSQL tests and the isolation case run as another tenant's BC.
import type pg from "pg";
import { CommandError } from "../../../lib/command";
import { myTarget, type MyTarget } from "../../../modules/commission/targets/targets";
import { notStarted, queue, type QueueVisit } from "../../../modules/clinical/intake/intake";
import { waitingForChoice } from "../../../modules/pharmacy/choices";
import { type SessionsLeft, sessionsLeftOrNull } from "../../../modules/packages/sessions-left";
import { type FollowupRow, followupList, type FollowupRule } from "../../../modules/crm/followups/followups";
import { getBranch } from "../../../modules/org/branches/branches";
import { dayLabel, localDate, time as clock, ZONE } from "../jadwal/labels";
import { type PlanStep, planStep } from "./model";
import type { Amount, ArrivedRow, ContactRow, DiscussRow, FollowupReason, PackageRow, PasienkuData, PasienkuProps, Rows, Target, UnselectedRow, WaitingRow } from "./model";
import { aboutPatients } from "../../../modules/patients/contact/contact";
import { lastText, wishParts } from "../../../modules/patients/contact/words";
import { visitWaits } from "../../../modules/visits/waiting/waiting";
import { estimateText, LONG, type Wait, waited, waitsOf } from "../../../modules/visits/waiting/estimate";
import { logFailure } from "../../../lib/log";

// The BC only: every reader below is the BC's own (target_mine admits the eight own-target roles, pendampingan_visits and the BC queue of followup_list the BC).
export const READERS = ["bc"] as const;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The drill-down pages (PR-33: each value drills down). /saya/target is the BC's Target tab (HYG-NAV-1).
export const LINKS = { visit: (id: string) => `/pendampingan/${id}`, patient: (id: string) => `/pasien/${id}`, task: (id: string) => `/lead?segmen=tindak-lanjut&lingkup=mine&tugas=${id}#tl-${id}`, komisi: "/saya/komisi", target: "/saya/target" } as const;
export const OPEN_LIMIT = 200; // followup_list answers at most 200 rows: a full page is not a count
export const REASONS = {
  followups: "Tugas tindak lanjut belum bisa dibaca",
  target: "Target dan komisi belum bisa dibaca",
  visits: "Antrean pendampingan belum bisa dibaca",
  full: "Daftar tindak lanjut penuh (200); mungkin masih ada yang belum tampil",
  skipped: "Ada tugas yang tidak bisa ditampilkan karena datanya tidak lengkap",
  k9: "Angka rencana terpilih per BC belum bisa ditampilkan",
  dormant: "Pasien lama yang tidak datang dihubungi CS. Daftarnya belum bisa dibuka dari sini",
  noteUnselected: "Jumlah item dan nilai rencana belum bisa ditampilkan.",
  notePackage: "Sisa sesi dan masa berlaku sebagian paket belum bisa ditampilkan.",
  noteWaiting: "Sisa sesi paket belum bisa ditampilkan.",
  badAmount: "Data belum bisa dibaca",
} as const;

export type Branch = { id: string; name: string };
export type Pasienku =
  | { kind: "no-branch" }
  | { kind: "forbidden" }
  | { kind: "ok"; props: PasienkuProps; branchId: string };

type Guarded<T> = { ok: true; value: T } | { ok: false; error: unknown };
let seq = 0;
// One reader call under a SAVEPOINT: a reader that refuses or fails rolls back to its savepoint, so the surrounding transaction stays usable for the next reader. A failure that is not
// a refusal is logged by reader name only (never a payload). A dead connection is not swallowed: the rollback itself throws.
async function guarded<T>(db: pg.ClientBase, what: string, fn: () => Promise<T>): Promise<Guarded<T>> {
  const sp = `ps${++seq}`;
  await db.query(`savepoint ${sp}`);
  try {
    const value = await fn();
    await db.query(`release savepoint ${sp}`);
    return { ok: true, value };
  } catch (error) {
    await db.query(`rollback to savepoint ${sp}`);
    const refused = error instanceof CommandError && ["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT"].includes(error.code);
    if (!refused) logFailure("pasienku: reader failed", error, { reader: what });
    return { ok: false, error };
  }
}

const nat = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const int = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n);
const amountOf = (n: unknown): Amount => (nat(n) ? { state: "value", rp: n } : { state: "unavailable", reason: REASONS.badAmount });
const gap = (reason: string): { state: "unavailable"; reason: string } => ({ state: "unavailable", reason });

const REASON_OF: Record<string, FollowupReason> = {
  control_due: "control_due", package_stage: "package_stage", package_expiry: "package_expiry", instalment_locked: "instalment_locked", receivable: "receivable",
  plan_unselected: "plan_unselected", no_show: "no_show", dormant: "dormant", reschedule_request: "reschedule_request", survey_low: "survey_low", recall: "recall", product_refill: "product_refill", member_end: "member_end",
  referral_thanks: "referral_thanks",
};
// "Perlu Dihubungi" holds the BC's due-or-overdue contact tasks; the plan and package rules have their own sections below.
const OWN_SECTION_RULES: FollowupRule[] = ["plan_unselected", "package_expiry"];

// A follow-up row the view can show: an identity (the BC reads names and MRNs: followup_json), a known reason word, a due date. A row the view cannot type is dropped from
// its list and counted in `skipped`, so the section says so instead of showing a smaller list as if it were the whole one.
function typed(f: FollowupRow): { patient: string; mrn: string; reason: FollowupReason | PlanStep; dueOn: string } | null {
  if (typeof f.patient_name !== "string" || typeof f.patient_mrn !== "string" || !(f.rule_code in REASON_OF) || typeof f.due_on !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(f.due_on)) return null;
  return { patient: f.patient_name, mrn: f.patient_mrn, reason: planStep(f) ?? REASON_OF[f.rule_code], dueOn: f.due_on };
}

// Whole days between two calendar dates (the branch's own date), never negative.
function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Number.isNaN(a) || Number.isNaN(b) ? 0 : Math.max(0, Math.round((b - a) / 86_400_000));
}

const monthOf = (day: string) => day.slice(0, 7);
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const periodLabel = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1] ?? key} ${key.slice(0, 4)}`;

// "Menunggu Dokter": today's open visits of the branch whose intake was SENT BY THIS BC and whose doctor step has not started. `author_id` is the only marker of "my patient" the
// BC's reader carries; a visit without a sent intake is not waiting for the doctor yet.
const waitsFor = (v: QueueVisit, staffId: string) => !v.closed && v.intakeState === "sent" && v.authorId === staffId && v.doctor === "not_started";
const stageOf = (w?: Wait) => (w ? { stage: [w.what, w.waiting && `sudah ${waited(w.minutes)}`, estimateText(w)].filter(Boolean).join(" · "), late: w.waiting && w.minutes >= LONG } : {});
export function waitingOf(visits: QueueVisit[], staffId: string, tz: string, left: SessionsLeft | null = null, waits: Record<string, Wait> = {}, keep = waitsFor): WaitingRow[] {
  return visits
    .filter((v) => keep(v, staffId))
    .map((v) => ({
      ...stageOf(waits[v.id]),
      visitId: v.id, patient: v.patientName, mrn: v.patientMrn, arrived: `${clock(v.checkedInAt, tz)} ${ZONE[tz] ?? ""}`.trim(), href: LINKS.visit(v.id),
      packages: left?.get(v.patientId) ?? [],
    }));
}

// "Menunggu Pendampingan" (N11): the rows of Pendampingan under "Belum Dimulai" (pendampingan/page.tsx), so the count is that list's count. Not this BC's
// alone: until an intake is started a visit belongs to nobody. The reader answers in order of arrival, so the longest wait is first.
export function arrivedOf(visits: QueueVisit[], tz: string, now: Date): ArrivedRow[] {
  return visits
    .filter(notStarted)
    .map((v) => ({
      visitId: v.id, patient: v.patientName, mrn: v.patientMrn, arrived: `${clock(v.checkedInAt, tz)} ${ZONE[tz] ?? ""}`.trim(),
      minutes: Math.max(0, Math.floor((now.getTime() - v.checkedInAt.getTime()) / 60_000)), href: LINKS.visit(v.id),
    }));
}

// "Diskusi Pilihan": the doctor is done and the patient has not chosen yet. The whole branch's, like the arrivals: whoever is free talks the plan over.
export const discussOf = (visits: QueueVisit[], staffId: string, tz: string): DiscussRow[] => visits.map((v) => ({
  visitId: v.id, patient: v.patientName, mrn: v.patientMrn, arrived: `${clock(v.checkedInAt, tz)} ${ZONE[tz] ?? ""}`.trim(), href: LINKS.visit(v.id), by: v.authorId !== staffId ? v.authorName : null,
}));

const done = <T,>(rows: T[], extra: { incomplete?: string; note?: string } = {}): Rows<T> => ({ state: "value", rows, ...extra });

export function targetOf(t: MyTarget): { target: Target; commission: PasienkuData["commission"] } {
  const closing = amountOf(t.closing_value_actual);
  const tgt: Amount | null = t.target === null ? null : amountOf(t.target.closing_value_target);
  const net = int(t.scorecard?.commission_net) ? ({ state: "value", rp: t.scorecard.commission_net } as const) : ({ state: "unavailable", reason: REASONS.badAmount } as const);
  return {
    target: { period: periodLabel(t.period), closing, target: tgt, plansActual: nat(t.plans_actual) ? t.plans_actual : null, plansTarget: t.target && nat(t.target.plans_target) ? t.target.plans_target : null, href: LINKS.target },
    commission: { amount: net, href: LINKS.komisi },
  };
}

export async function summaryIn(db: pg.ClientBase, role: string, activeBranchId: string | null, staffId: string, staffName: string, now: Date = new Date()): Promise<Pasienku> {
  if (!(READERS as readonly string[]).includes(role)) return { kind: "forbidden" };
  if (!activeBranchId) return { kind: "no-branch" };
  const branch = await getBranch(db, activeBranchId);
  if (!branch) return { kind: "no-branch" };
  const tz = branch.timezone;
  const today = localDate(now, tz);

  // K19 and the own commission: ONE reader, the month of the branch's own date (target_period takes the month explicitly; SET-25 may make the default a quarter).
  const tg = await guarded(db, "target_mine", () => myTarget(db, monthOf(today)));
  // The BC's own open tasks: assigned to this BC (scope "mine"); the identity of the patient is what followup_json gives a BC.
  const fu = await guarded(db, "followup_list", () => followupList(db, "open", "mine"));
  // The branch's day, for the doctor wait.
  const qu = await guarded(db, "pendampingan_visits", () => queue(db, branch.id));

  const ch = qu.ok ? await guarded(db, "waiting_for_choice", () => waitingForChoice(db, branch.id, qu.value.visits)) : qu;

  // FF-5: at which step her patients are, and since when; without it the lists stand as before
  const vw = qu.ok ? await guarded(db, "visit_waits", () => visitWaits(db, branch.id)) : qu;
  const waits = vw.ok ? waitsOf(vw.value) : {};
  const choosing = new Set(ch.ok ? ch.value.map((v) => v.id) : []);

  const followups: FollowupRow[] = fu.ok && Array.isArray(fu.value.followups) ? fu.value.followups : [];
  const full = fu.ok && followups.length >= OPEN_LIMIT;
  // belt and braces: the reader already filters by assignee and queue; the view never shows a row that is not this BC's own open BC-queue task
  const owned = followups.filter((f) => f.state === "open" && f.role_queue === "bc" && f.assignee_staff_id === staffId);

  // Sessions left and expiry (package_sessions_left, no rupiah) of the patients on this page: those of the package reminders and those waiting for
  // the doctor. Null when it could not be read: the rows then carry null and the section says so.
  const shown = [...owned.filter((f) => f.rule_code === "package_expiry").map((f) => f.patient_id), ...(qu.ok ? qu.value.visits.filter((v) => waitsFor(v, staffId)).map((v) => v.patientId) : [])]
    .filter((x): x is string => typeof x === "string" && UUID.test(x));
  const left = shown.length ? await sessionsLeftOrNull(db, shown) : null;

  const contactRows: ContactRow[] = [];
  const unselected: UnselectedRow[] = [];
  const packages: PackageRow[] = [];
  let skipped = 0;
  for (const f of owned) {
    const t = typed(f);
    if (!t) { skipped += 1; continue; }
    const link = typeof f.patient_id === "string" && UUID.test(f.patient_id) ? LINKS.patient(f.patient_id) : null;
    if (f.rule_code === "plan_unselected" && !planStep(f)) {
      unselected.push({ id: f.id, patient: t.patient, mrn: t.mrn, items: null, value: null, dueOn: t.dueOn, overdueDays: f.overdue === true ? daysBetween(t.dueOn, today) : 0, href: link });
    } else if (f.rule_code === "package_expiry") {
      const pk = left?.get(f.patient_id ?? "")?.find((k) => k.id === f.source_id);
      packages.push({ id: f.id, patient: t.patient, mrn: t.mrn, sessionsLeft: pk?.left ?? null, validUntil: pk?.valid_until ?? null, reserved: pk?.reserved, expired: pk?.expired, dueOn: t.dueOn, href: LINKS.task(f.id), profile: link });
    } else if ((!OWN_SECTION_RULES.includes(f.rule_code) || planStep(f)) && (f.overdue === true || f.due_today === true)) {
      contactRows.push({ id: f.id, patient: t.patient, mrn: t.mrn, reason: t.reason, dueOn: t.dueOn, overdue: f.overdue === true, href: LINKS.task(f.id), profile: link });
    }
  }
  // A list is only as complete as the page the reader answered: a full page or an untypable row is said, never silently a smaller list.
  const incomplete = full ? REASONS.full : skipped > 0 ? REASONS.skipped : undefined;
  const fromFollowups = <T,>(rows: T[], note?: string): Rows<T> => (fu.ok ? done(rows, { ...(incomplete ? { incomplete } : {}), ...(note && rows.length > 0 ? { note } : {}) }) : gap(REASONS.followups));

  const { target, commission } = tg.ok
    ? targetOf(tg.value)
    : { target: { period: periodLabel(monthOf(today)), closing: gap(REASONS.target), target: null, plansActual: null, plansTarget: null, href: LINKS.target } satisfies Target, commission: { amount: gap(REASONS.target), href: LINKS.komisi } };

  const waitingRows = (rows: WaitingRow[]) => done(rows, rows.length > 0 && left === null ? { note: REASONS.noteWaiting } : {});
  const data: PasienkuData = {
    arrived: qu.ok ? done(arrivedOf(qu.value.visits, tz, now)) : gap(REASONS.visits),
    discuss: ch.ok ? done(discussOf(ch.value, staffId, tz)) : gap(REASONS.visits),
    contact: fromFollowups(contactRows),
    waiting: qu.ok ? waitingRows(waitingOf(qu.value.visits, staffId, tz, left, waits)) : gap(REASONS.visits),
    here: qu.ok && vw.ok ? done(waitingOf(qu.value.visits, staffId, tz, null, waits, (v, me) => !v.closed && v.authorId === me && v.intakeState === "sent" && v.doctor !== "not_started" && !choosing.has(v.id) && !!waits[v.id])) : done([]),
    unselected: fromFollowups(unselected, REASONS.noteUnselected),
    packages: fromFollowups(packages, packages.some((p) => p.sessionsLeft === null) ? REASONS.notePackage : undefined),
    dormant: { ...gap(REASONS.dormant), href: null },
    k9: { ...gap(REASONS.k9), href: null },
    target,
    commission,
  };
  // FF-6: how each of them wants to be served, and before a call who spoke to her last
  const visitOf = new Map((qu.ok ? qu.value.visits : []).map((v) => [v.id, v.patientId])), taskOf = new Map(owned.map((f) => [f.id, f.patient_id ?? ""]));
  const here = [data.arrived, data.discuss, data.waiting, data.here].flatMap((x): { visitId: string; about?: string }[] => (x?.state === "value" ? [...x.rows] : []));
  const calls = data.contact.state === "value" ? data.contact.rows : [];
  const about = await aboutPatients(db, [...here.map((r) => visitOf.get(r.visitId)), ...calls.map((r) => taskOf.get(r.id))].filter((x): x is string => typeof x === "string" && UUID.test(x)), calls.length > 0);
  const said = (iso: string) => `${dayLabel(localDate(new Date(iso), tz))}, ${clock(new Date(iso), tz)}`;
  const line = (id: string | undefined, call: boolean) => { const w = about.wish[id ?? ""]; return [w?.special && "Tamu khusus", ...wishParts(w, { calls: call }), call && lastText(about.last[id ?? ""], said)].filter(Boolean).join(" · ") || undefined; };
  for (const r of here) r.about = line(visitOf.get(r.visitId), false);
  for (const r of calls) r.about = line(taskOf.get(r.id), true);
  const props: PasienkuProps = { staff: staffName, branch: branch.name, state: { kind: "ready", data } };
  return { kind: "ok", props, branchId: branch.id };
}
