// Konsol Vendor > Fitur Khusus Klinik (writes) and Desain Situs Klinik (drizzle/0429). The functions check role, network and second factor, log every
// outcome and re-check the caller before every exit. Which designs exist is known by the code (src/site-designs/_registry.ts), never by the database.
import type pg from "pg";
import { CONTRACT } from "../../../site-designs/_contract";
import { customDesign } from "../../../site-designs/_registry";
import { call, type ConsoleCall, type Result } from "../tenants/tenants";

export type DesignClinic = { id: string; name: string; slug: string; published: boolean; flag: boolean };
export type DesignRow = {
  id: string; tenant_id: string; design: string; contract: number; state: "preview" | "active" | "ended"; created_by: string; created_at: string; opened_at: string | null;
  activated_by: string | null; activated_at: string | null; decision: string | null; reason: string | null;
  ended_by: string | null; ended_by_clinic: boolean; ended_at: string | null; end_reason: string | null;
};
export const DESIGN_STEPS = ["preview", "cancel", "activate", "end"] as const;
export type DesignStep = (typeof DESIGN_STEPS)[number];

export function listSiteDesigns(db: pg.Pool | pg.ClientBase, c: ConsoleCall) {
  return call<{ clinics: DesignClinic[]; rows: DesignRow[] }>(db, `select vendor_console_site_design_list($1, $2) as r`, [c.token, c.ip]);
}

export async function stepSiteDesign(
  db: pg.Pool | pg.ClientBase, c: ConsoleCall, tenant: string | null, step: DesignStep, p: { design: string; decision: string; reason: string },
): Promise<Result<{ id: string }>> {
  // A design is chosen by its key; the contract is the one of the code that will draw it. The way back never needs the design to exist.
  const design = customDesign(p.design);
  if ((step === "preview" || step === "activate") && design?.contract !== CONTRACT) return { ok: false, code: "ERR_NOT_FOUND", reason: "design_unknown" };
  if (design?.clinic && (step === "preview" || step === "activate")) {
    const list = await listSiteDesigns(db, c);
    if (!list.ok) return list;
    if (list.data.clinics.find((x) => x.id === tenant)?.slug !== design.clinic) return { ok: false, code: "ERR_NOT_FOUND", reason: "design_unknown" };
  }
  return call(db, `select vendor_console_site_design_step($1, $2, $3, $4, $5, $6, $7, $8) as r`,
    [c.token, c.ip, tenant, step, design?.key ?? null, design?.contract ?? null, p.decision, p.reason], { tenant });
}

export function setFeatureFlag(db: pg.Pool | pg.ClientBase, c: ConsoleCall, p: { tenant: string | null; key: string; on: boolean; decision: string; reason: string }) {
  return call<object>(db, `select vendor_console_flag_set($1, $2, $3, $4, $5, $6, $7) as r`, [c.token, c.ip, p.tenant, p.key, p.on, p.decision, p.reason], { tenant: p.tenant });
}
