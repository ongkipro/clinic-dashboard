// Lead data (UX-18; T-092). The database decides who reads and what is masked (DEC-104): leads for central CS, BC (own), manager, owner,
// marketing (consent-masked) and the auditor (masked); campaigns for those and Admin Pusat.
import "server-only";
import { referralOf } from "../../../modules/crm/referrals/referrals";
import { cache } from "react";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { type FollowupFilter, type FollowupList, followupList, type FollowupRule, type FollowupScope } from "../../../modules/crm/followups/followups";
import { type CampaignList, campaignList, leadAppointment, type LeadList, leadGet, leadList, type LeadRecap, leadRecap, type LeadView } from "../../../modules/crm/leads/leads";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { contacts } from "../jadwal/janji";
import { surveyComplaints } from "../keluhan/lapor/survey";
import { part } from "../ringkasan/part";
import { CALL_FILTERS, SCOPE_FILTERS, STAGE_FILTERS } from "./labels";
import { readyFacts } from "../../../modules/privacy/contacts/contacts";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LEAD_READERS = new Set(["owner", "central_cs", "marketing", "auditor", "manager", "bc"]);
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
/** The stage and the scope an address asks for; an unknown word is the default. */
export function leadFilter(sp: { tahap?: unknown; lingkup?: unknown }) {
  return { stage: [...STAGE_FILTERS, ...CALL_FILTERS].find(([k]) => k === sp.tahap)?.[0] ?? "open", scope: SCOPE_FILTERS.find(([k]) => k === sp.lingkup)?.[0] ?? "all" } as { stage: string; scope: string };
}
// cache: the list and the place beside it (page.tsx) ask for the same rows in one request.
export const loadLeads = cache((stage: string, scope: string) => frame(LEAD_READERS, async (db) => ({ d: (await leadList(db, stage, scope)) as LeadList,
  campaigns: ((await part(db, () => campaignList(db)).catch(() => null)) ?? null) as CampaignList | null })));
// Tindak Lanjut (PR-30; T-093): the follow-up queue; followup_list decides scope and identity per role (BC its own queue, DEC-105).
export const loadFollowups = (filter: FollowupFilter, scope: FollowupScope, rule?: FollowupRule) =>
  frame(FOLLOWUP_READERS, async (db, role) => {
    const d = (await followupList(db, filter, scope, rule)) as FollowupList;
    // How the person who does the task reaches the patient. None where the list hides the patient or promotion is refused.
    const ids = d.can_write ? d.followups.flatMap((f) => f.patient_id && !f.consent_masked && !f.promo_blocked ? [f.patient_id] : []) : [];
    const low = d.can_write ? d.followups.flatMap((f) => (f.rule_code === "survey_low" && f.source_id ? [f.source_id] : [])) : [];
    return { d, contact: await contacts(db, role, [...new Set(ids)]), reported: await surveyComplaints(db, low) };
  });
// Cocokkan Pasien searches through a POST action (matchSearchAction): the query never enters a URL (PR-76).
export async function loadLead(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(LEAD_READERS, async (db) => {
    const v = (await leadGet(db, id)) as LeadView;
    // who brought this person (q-market-7), for those who work the lead
    const referral = v.can_write && v.lead.source === "referral" && v.lead.lost_reason !== "minta_dihapus" ? await referralOf(db, { leadId: id }) : undefined;
    const appointment = v.lead.stage === "booked" && v.lead.appointment_id ? await leadAppointment(db, v.lead.appointment_id) : null;
    return { v, facts: await readyFacts(db, v.lead.branch_id), appointment, referral, campaigns: ((await part(db, () => campaignList(db)).catch(() => null)) ?? null) as CampaignList | null,
      branches: (await db.query(`select id, name from branches order by name`)).rows as { id: string; name: string }[] };
  });
}
export const RECAP_READERS = new Set(["owner", "central_cs", "manager", "bc"]);
export const loadRecap = () => frame(RECAP_READERS, async (db) => ({ d: (await leadRecap(db)) as LeadRecap }));
export const loadCampaigns = () => frame(CAMPAIGN_READERS, async (db) => ({ d: (await campaignList(db)) as CampaignList }));
