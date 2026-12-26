// Ringkasan CS reader wiring (UX-36, PR-33e; T-113 slice 2). Builds CsSummaryData from EXISTING granted readers only, with the authority
// they already have (no migration, no access change):
//   dashboard_kpi k13 (T-107)  → lead → booked → arrived → paid by source (central_cs, marketing, owner, … per 07 Dashboards)
//   dashboard_kpi k14 (T-107)  → % answered within the SLA in effect at entry (sla_mix = the label), within 15 min, median
//   lead_list('new', …) (0107) → open unanswered leads and today's new leads; unassigned count
//   followup_list('open', 'all', 'survey_low') → low scores nobody followed up yet
//   readCsOpenWork (open-work.ts) → reservations not confirmed yet, per branch, and the overdue complaints this person reported
// The overdue list (Scenario PR-33e) uses the settled K14 basis (0126 dashboard_kpi k14, Panel 2 decision 3): a lead that ENTERED while its
// branch was open (branch_is_open at created_at, weekly hours minus closures; a lead without a branch is outside the population), still
// unanswered, past the SLA — lead_list's own `sla_overdue` (wall-clock since entry vs today's SET-20, the live inbox target). Minutes shown are
// wall-clock since entry. CURRENT SEMANTICS: open-at-entry, wall-clock wait ("only opening-hours minutes count" would need a SQL helper —
// a migration outside T-113).
// The clinic's own count of overdue complaints is not CS's to read (complaint_readable: only the ones it reported), so the label says whose.
// Today's SET-20 (lead_list.sla_minutes) is carried for the CURRENT inbox only; the historical K14 share is labelled by its sla_mix.
// A K14 / K13 reader that refuses the role is "Tidak tersedia untuk peran ini"; a branch outside scope propagates (ERR_NOT_FOUND).
import type pg from "pg";
import { CommandError } from "../../../../lib/command";
import { kpi, type K14Extra } from "../../../../modules/reporting/dashboards/dashboards";
import { followupList } from "../../../../modules/crm/followups/followups";
import { leadList, type LeadRow } from "../../../../modules/crm/leads/leads";
import { lateLeadsHref, lowScoresHref } from "../part";
import { periods, weekLabel } from "../owner/period";
import type { Count, CsSummaryData, FunnelRow, LeadSource, Ratio } from "./model";
import { type CsOpenWork, readCsOpenWork } from "./open-work";

export const FORBIDDEN = "Tidak tersedia untuk peran ini";

const value = (n: number): Count => ({ state: "value", n });
const off = (reason: string): Count => ({ state: "unavailable", reason });
const ratio = (num: number, den: number): Ratio => ({ state: "value", num, den });
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && /^-?\d+$/.test(v) ? Number(v) : 0);
const SOURCES = new Set<LeadSource>(["whatsapp", "walk_in", "phone", "instagram", "tiktok", "website", "referral", "ads", "other"]);

async function part<T>(db: pg.ClientBase, fn: () => Promise<T>): Promise<T | "forbidden"> {
  await db.query("savepoint ringkasan_cs");
  try {
    const r = await fn();
    await db.query("release savepoint ringkasan_cs");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint ringkasan_cs");
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return "forbidden";
    throw e;
  }
}

export type CsWindow = { from: string; to: string; today: string; label: string; branchId?: string | null; href?: (source: LeadSource) => string };

// K14 extra → the view's K14 (pure): the SLA share keeps its at-entry thresholds; no leads = no rate and no median. `trend`: the weekly
// shares (F1-21), oldest first; a week the reader refused or failed is unavailable (never 0 %).
export function k14From(x: K14Extra | null, href: string, trend: { label: string; within: Ratio }[] = []): CsSummaryData["k14"] {
  if (!x) return { state: "unavailable", reason: FORBIDDEN, href };
  return {
    median: x.median_minutes === null ? null : Math.round(x.median_minutes),
    within: ratio(num(x.within_sla), num(x.leads)),
    within15: ratio(num(x.within_15m), num(x.leads)),
    slaMix: (x.sla_mix ?? []).map((m) => ({ minutes: num(m.minutes), leads: num(m.leads), within: num(m.within) })),
    trend,
    href,
  };
}

// F1-21: the K14 trend — one dashboard_kpi('k14') read per week of the owner page's 8-week window (this calendar week and the seven before
// it, ringkasan/owner/period.ts), each under its own savepoint; the same bound the owner page accepted (2 reads per week there, 1 here).
async function k14Weeks(db: pg.ClientBase, today: string, branchId: string | null): Promise<{ label: string; within: Ratio }[]> {
  const out: { label: string; within: Ratio }[] = [];
  for (const w of periods("minggu", today).weeks) {
    const r = await part(db, () => kpi(db, { kpi: "k14", from: w.from, to: w.to, branchId })).catch((e: unknown) => {
      if (e instanceof CommandError) return "forbidden" as const; // a refused or invalid week is a gap, not the page's error
      throw e;
    });
    const x = r === "forbidden" ? null : (r.extra as K14Extra | null);
    out.push({ label: weekLabel(w), within: x ? ratio(num(x.within_sla), num(x.leads)) : { state: "unavailable", reason: FORBIDDEN } });
  }
  return out;
}

// K13 by_grp1 (source → { lead, booked, arrived, paid }) → funnel rows (pure). An unknown source is dropped, never relabelled.
export function k13From(byGrp1: Record<string, Record<string, number>>, href?: (s: LeadSource) => string): FunnelRow[] {
  return Object.entries(byGrp1).filter(([s]) => SOURCES.has(s as LeadSource)).map(([s, d]) => ({
    source: s as LeadSource, lead: num(d.lead), booked: num(d.booked), arrived: num(d.arrived), paid: num(d.paid), ...(href ? { href: href(s as LeadSource) } : {}),
  }));
}

// Which waiting leads entered while their branch was open: one branch_is_open call per lead in a single statement (the granted K14 check).
export async function enteredOpen(db: pg.ClientBase, leads: readonly Pick<LeadRow, "id" | "branch_id" | "created_at">[]): Promise<Set<string>> {
  const withBranch = leads.filter((l) => l.branch_id !== null);
  if (withBranch.length === 0) return new Set();
  const r = await db.query<{ id: string }>(
    `select x.id from unnest($1::uuid[], $2::uuid[], $3::timestamptz[]) as x(id, branch_id, at) where branch_is_open(x.branch_id, x.at)`,
    [withBranch.map((l) => l.id), withBranch.map((l) => l.branch_id), withBranch.map((l) => l.created_at)]);
  return new Set(r.rows.map((x) => x.id));
}

// The waiting list (pure): opening-hours entrants only, minutes since entry at the reader's `now`, overdue = the reader's own flag.
export function waitingOf(open: readonly LeadRow[], now: string | null, opened: Set<string> | "forbidden"): Pick<CsSummaryData, "waiting" | "waitingUnavailable" | "afterHours"> {
  if (now === null || opened === "forbidden") return { waiting: [], waitingUnavailable: FORBIDDEN };
  const t = Date.parse(now);
  return {
    afterHours: open.filter((l) => l.sla_overdue && !opened.has(l.id)).length,
    waiting: open.filter((l) => opened.has(l.id)).map((l) => ({
      id: l.id, contact: l.contact_name ?? "Kontak tanpa nama", source: l.source, branch: l.branch_name, assigned: l.assignee_staff_id !== null,
      waitingMinutes: Math.max(0, Math.floor((t - Date.parse(l.created_at)) / 60_000)), overdue: l.sla_overdue, href: `/lead/${l.id}`,
    })),
  };
}

// One item per branch, because no page lists the reservations of several branches: each number equals the list it opens (pure). The branch
// is named only where several are in view; a refused reader is one unread item, never a missing one.
export function unconfirmedFrom(u: CsOpenWork["unconfirmed"], branchId: string | null): CsSummaryData["unconfirmed"] {
  if (!u) return [{ key: "unconfirmed", count: off(FORBIDDEN) }];
  return u.branches.map((b) => (branchId ? { key: "unconfirmed", count: value(b.n), href: b.href } : { key: `unconfirmed-${b.id}`, count: value(b.n), href: b.href, detail: b.name }));
}

export async function readCsSummary(db: pg.ClientBase, w: CsWindow): Promise<CsSummaryData> {
  const branchId = w.branchId ?? null;
  const work = await readCsOpenWork(db, branchId); // first: it takes no staff_access lock (DEC-220), readers below may
  const k13 = await part(db, () => kpi(db, { kpi: "k13", from: w.from, to: w.to, branchId }));
  const k14 = await part(db, () => kpi(db, { kpi: "k14", from: w.from, to: w.to, branchId }));
  const leads = await part(db, () => leadList(db, "new", "all"));
  const surveys = await part(db, () => followupList(db, "open", "all", "survey_low")); // the owner's reader: open ones, whatever their month

  // "today" is the day of the lead's own branch, as in K13 (tax_local_date); a lead without a branch follows the clinic's first one
  const zones = new Map((await db.query<{ id: string; timezone: string }>(`select id, timezone from branches order by created_at, id`)).rows.map((b) => [b.id, b.timezone]));
  const isToday = (l: LeadRow, now: string) => {
    const day = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: zones.get(l.branch_id ?? "") ?? [...zones.values()][0] ?? "Asia/Jakarta" });
    return day(l.created_at) === day(now);
  };
  const open = leads === "forbidden" ? [] : leads.leads.filter((l) => l.first_response_at === null && (!branchId || l.branch_id === branchId));
  const opened = leads === "forbidden" ? "forbidden" as const : await part(db, () => enteredOpen(db, open));
  return {
    slaMinutes: leads === "forbidden" ? 15 : leads.sla_minutes, // the current target, for the live inbox only
    ...waitingOf(open, leads === "forbidden" ? null : leads.now, opened),
    unassigned: leads === "forbidden" ? off(FORBIDDEN) : value(open.filter((l) => l.assignee_staff_id === null).length),
    newToday: leads === "forbidden" ? off(FORBIDDEN) : value(open.filter((l) => isToday(l, leads.now)).length),
    inboxHref: { unassigned: "/lead?tahap=new&lingkup=unassigned", overdue: lateLeadsHref(branchId) },
    unconfirmed: unconfirmedFrom(work.unconfirmed, branchId),
    ...(work.reportedOverdue ? { complaints: { count: value(work.reportedOverdue.n), href: work.reportedOverdue.href } } : {}),
    // HYG-AUDIT-49: each low survey opens a 'survey_low' follow-up in the CS queue (0113), worked on Lead › Tindak Lanjut.
    lowSurveys: surveys === "forbidden"
      ? { count: off(FORBIDDEN) }
      : { count: value(surveys.followups.filter((x) => !branchId || x.branch_id === branchId).length), href: lowScoresHref(branchId) },
    k14: k14 === "forbidden" ? k14From(null, "/lead") : k14From(k14.extra as K14Extra | null, "/lead", await k14Weeks(db, w.today, branchId)),
    k13: k13 === "forbidden" ? { state: "unavailable", reason: FORBIDDEN } : { period: w.label, rows: k13From(k13.by_grp1 as Record<string, Record<string, number>>, w.href) },
  };
}
