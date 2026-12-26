// Lead data (UX-18; T-092). The database decides who reads and what is masked (DEC-104): leads for central CS, BC (own), manager, owner,
// marketing (consent-masked) and the auditor (masked); campaigns for those and Admin Pusat.
import "server-only";
import { referralOf } from "../../../modules/crm/referrals/referrals";
import { cache } from "react";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { aboutPatients } from "../../../modules/patients/contact/contact";
import { type FollowupFilter, type FollowupList, followupList, followupPage, type FollowupRule, type FollowupScope } from "../../../modules/crm/followups/followups";
import { type CampaignList, campaignList, leadAppointment, leadGet, leadPage, type LeadRecap, leadRecap, type LeadView } from "../../../modules/crm/leads/leads";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { branchZones } from "../active-zone";
import { contacts } from "../jadwal/janji";
import { surveyComplaints } from "../keluhan/lapor/survey";
import { guarded } from "../ringkasan/owner/guard";
import { CALL_FILTERS, LATE, SCOPE_FILTERS, STAGE_FILTERS } from "./labels";
import { LEAD_READERS } from "./roles";
import { commercialCatalog } from "../../../modules/catalog/catalog";
import { readyFacts } from "../../../modules/privacy/contacts/contacts";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export { LEAD_READERS } from "./roles";
// followup_list readers (0108/0113): finance reads the receivable rules, marketing the dormant ones (identity only with consent).
export const FOLLOWUP_READERS = new Set(["owner", "central_cs", "manager", "bc", "finance", "marketing", "auditor"]);
// The reasons a role reads when not all of them (followups_readable, 0108): its list, filter and empty text speak of these only.
export const FOLLOWUP_RULES: Record<string, readonly FollowupRule[]> = { marketing: ["dormant"], finance: ["receivable", "instalment_locked"] };
export const CAMPAIGN_READERS = new Set(["owner", "admin_pusat", "marketing", "central_cs", "manager", "bc", "auditor"]);
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "not-found" };

async function frame<T>(readers: Set<string>, fn: (db: Db, role: string) => Promise<T>): Promise<NotOk | ({ kind: "ok"; ctx: RenderedContext; role: string;
    staffId: string | null; branchId: string | null } & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !readers.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole,
      staffId: c.staffId ?? null, branchId: c.activeBranchId ?? null, ...(await fn(db, c.actingRole)) }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_INVALID_INPUT")) return { kind: "not-found" };
    throw e;
  }
}
/** One branch (`?cabang=`), for Lead and Tindak Lanjut; anything else than an id is no filter. */
export const branchOf = (sp: { cabang?: unknown }) => (typeof sp.cabang === "string" && UUID.test(sp.cabang) ? sp.cabang : undefined);
const branchNames = async (db: Db) => (await db.query<{ id: string; name: string }>(`select id, name from branches where app_branch_allowed(id) order by name`)).rows;
/** The stage and the scope an address asks for; an unknown word is the default. */
export function leadFilter(sp: { tahap?: unknown; lingkup?: unknown; hal?: unknown; cabang?: unknown }) {
  return { branch: branchOf(sp), page: typeof sp.hal === "string" && /^[1-9]\d{0,3}$/.test(sp.hal) ? Number(sp.hal) : 1, stage: [...STAGE_FILTERS, LATE, ...CALL_FILTERS].find(([k]) => k === sp.tahap)?.[0] ?? "open", scope: SCOPE_FILTERS.find(([k]) => k === sp.lingkup)?.[0] ?? "all" } as { stage: string; scope: string; page: number; branch?: string };
}
// What a lead may ask for (0577): the services of the price list. A failed read leaves the choice out, never the page.
const services = async (db: Db) => ((await guarded(db, "lead.services", () => commercialCatalog(db))) ?? []).filter((r) => r.kind === "service").map((r) => ({ id: r.itemId, name: r.name }))
  .sort((a, b) => a.name.localeCompare(b.name, "id"));
// cache: the list and the place beside it (page.tsx) ask for the same rows in one request.
export const loadLeads = cache((stage: string, scope: string, page: number, branch?: string) => frame(LEAD_READERS, async (db) => ({ d: await leadPage(db, { stage, scope, page, branch }), branches: await branchNames(db), zoneOf: await branchZones(db), services: await services(db),
  campaigns: (await guarded(db, "lead.campaigns", () => campaignList(db))) as CampaignList | null })));
// Tindak Lanjut (PR-30; T-093): the follow-up queue; followup_list decides scope and identity per role (BC its own queue, DEC-105).
export const loadFollowups = (filter: FollowupFilter | "closed", scope: FollowupScope, rule?: FollowupRule, branch?: string) =>
  frame(FOLLOWUP_READERS, async (db, role) => {
    const d: FollowupList = await followupPage(db, { filter, scope, rule, branch });
    // The other open tasks of the same person: one conversation often answers more than one (AU-growth-vendor-27).
    const open = !d.can_write || filter === "closed" ? [] : filter === "open" && scope === "all" && !rule && !branch ? d.followups : ((await guarded(db, "followup.others", () => followupList(db, "open", "all")))?.followups ?? []);
    // How the person who does the task reaches the patient. None where the list hides the patient or promotion is refused.
    const ids = d.can_write ? d.followups.flatMap((f) => f.patient_id && !f.consent_masked && !f.promo_blocked ? [f.patient_id] : []) : [];
    const low = d.can_write ? d.followups.flatMap((f) => (f.rule_code === "survey_low" && f.source_id ? [f.source_id] : [])) : [];
    return { d, open, branches: await branchNames(db), facts: await readyFacts(db, null), zoneOf: await branchZones(db), contact: await contacts(db, role, [...new Set(ids)]), about: await aboutPatients(db, ids), reported: await surveyComplaints(db, low) };
  });
// Cocokkan Pasien searches through a POST action (matchSearchAction): the query never enters a URL (PR-76).
export async function loadLead(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(LEAD_READERS, async (db) => {
    const v = (await leadGet(db, id)) as LeadView;
    // who brought this person (q-market-7), for those who work the lead
    const referral = v.can_write && v.lead.source === "referral" && v.lead.lost_reason !== "minta_dihapus" ? await referralOf(db, { leadId: id }) : undefined;
    const appointment = v.lead.stage === "booked" && v.lead.appointment_id ? await leadAppointment(db, v.lead.appointment_id) : null;
    const canWrite = v.can_write && v.lead.stage !== "converted" && v.lead.stage !== "lost";
    // Whom a manager may give the lead to: the lead roles of its branch (staff RLS lets a manager read the list, Central CS and BC only their own row); lead_update checks again.
    const staff = canWrite && v.role === "manager" ? (await guarded(db, "lead.staff", async () => (await db.query<{ id: string; name: string }>(
        `select distinct s.id, s.display_name as name from staff s
           join memberships m on m.tenant_id = s.tenant_id and m.id = s.membership_id and m.effective_from <= now() and (m.effective_to is null or m.effective_to > now())
           left join staff_branches sb on sb.tenant_id = s.tenant_id and sb.staff_id = s.id and sb.role in ('manager','bc') and ($1::uuid is null or sb.branch_id = $1)
           left join staff_roles r on r.tenant_id = s.tenant_id and r.staff_id = s.id and r.role = 'central_cs'
          where r.id is not null or sb.id is not null order by 2, 1`, [v.lead.branch_id])).rows)) ?? [] : [];
    return { v, staff, services: canWrite ? await services(db) : [], tz: (await branchZones(db))(v.lead.branch_id), facts: await readyFacts(db, v.lead.branch_id), appointment, referral, campaigns: (await guarded(db, "lead.campaigns", () => campaignList(db))) as CampaignList | null,
      branches: (await db.query(`select id, name from branches where closed_at is null order by name`)).rows as { id: string; name: string }[] };
  });
}
export const RECAP_READERS = new Set(["owner", "central_cs", "manager", "bc"]);
export const loadRecap = () => frame(RECAP_READERS, async (db) => ({ d: (await leadRecap(db)) as LeadRecap }));
export const loadCampaigns = () => frame(CAMPAIGN_READERS, async (db) => ({ d: (await campaignList(db)) as CampaignList }));
