// Onboarding checklist and go-live gate (T-027, PR-59, UX-41). Console calls name the caller by its
// vendor session token; the database runs vendor_guard and re-checks the caller's authority before
// every exit (HYG-008b). Go-live itself is the existing lifecycle step (advanceTenant, to = "live"):
// the database refuses it while a blocker exists and names the first one.
import type pg from "pg";
import { call, type ConsoleCall, type Result } from "../tenants/tenants";

import type { ChecklistItemKey } from "./labels";

export { blockerLabel, CHECKLIST_ITEMS, ITEM_LABEL, REMINDERS, type ChecklistItemKey } from "./labels";
export type ChecklistStatus = "open" | "done" | "not_applicable";
export const OPTIONAL_ITEMS: readonly ChecklistItemKey[] = ["payment_port", "waba", "satusehat"];

export type ChecklistItem = {
  item: ChecklistItemKey; branch_id: string | null; branch_code: string | null; branch_name: string | null;
  status: ChecklistStatus; note: string | null; owner_id: string | null; owner: string | null;
  updated_by: string | null; updated_at: string;
};
export type Checklist = {
  id: string; state: string; name: string | null; items: ChecklistItem[];
  blockers: string[]; go_live_at: string | null; staff: { id: string; name: string }[]; my_roles: string[] | null;
};

export function checklist(db: pg.Pool, c: ConsoleCall, tenantId: string) {
  return call<Checklist>(db, `select vendor_console_checklist($1, $2, $3) as r`, [c.token, c.ip, tenantId], { tenant: tenantId });
}

// 0402: what the clinic has set up so far, as counts: configuration only, while it is being prepared and its permission runs.
export type Paper = "missing" | "submitted" | "approved" | "rejected" | "revoked";
export type OnboardingFacts = {
  branches: { id: string; address: boolean; open_days: number; rooms: number }[];
  services: number; services_no_price: number; services_no_staff: number; staff: number; credentials_waiting: number; credentials_ok: number;
  tax_set: boolean; payment_methods_set: boolean; roles?: string[]; whatsapp: boolean; satusehat: boolean; papers: Record<string, Paper>;
};
export function onboardingFacts(db: pg.Pool, c: ConsoleCall, tenantId: string) {
  return call<OnboardingFacts>(db, `select vendor_console_onboarding_facts($1, $2, $3) as r`, [c.token, c.ip, tenantId], { tenant: tenantId });
}

export function setChecklistItem(
  db: pg.Pool, c: ConsoleCall, tenantId: string | null,
  i: { branchId: string | null; item: string; status: string; note: string; ownerId: string | null; seen?: string | null },
) {
  // the updated_at the form was drawn with: a change by somebody else in the meantime is refused, not overwritten
  if (i.seen !== undefined) return call<{ id: string }>(db, `select vendor_console_checklist_set_seen($1, $2, $3, $4, $5, $6, $7, $8, $9) as r`,
    [c.token, c.ip, tenantId, i.branchId, i.item, i.status, i.note, i.ownerId, i.seen], { tenant: tenantId });
  return call<{ id: string }>(db, `select vendor_console_checklist_set($1, $2, $3, $4, $5, $6, $7, $8) as r`,
    [c.token, c.ip, tenantId, i.branchId, i.item, i.status, i.note, i.ownerId], { tenant: tenantId });
}

export type { Result };
