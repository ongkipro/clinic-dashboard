"use server";
// Cari lead (0577): the words travel in the POST body only (PR-76) and are not written to a log. The answer is the list itself.
import { redirect } from "next/navigation";
import type { ListSearch } from "../../../components/templates/search-over-list";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str } from "../../../lib/form";
import { logFailure } from "../../../lib/log";
import { SEARCH_HINT, searchable } from "../../../lib/list-search";
import { NOT_READ, unsure } from "../../../lib/unsure";
import { LEAD_PAGE, leadPage } from "../../../modules/crm/leads/leads";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { branchZones } from "../active-zone";
import { SEARCHERS } from "./roles";
import { SOURCE, STAGE } from "./labels";
import { LeadRows } from "./rows";

export async function searchLeadsAction(_: ListSearch, f: FormData): Promise<ListSearch> {
  const q = str(f, "q");
  if (!q) return {};
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { q, error: "Anda tidak memiliki akses untuk mencari lead." };
  if (staleContext(f, rc.active.context)) return { q, error: STALE_CONTEXT };
  if (!searchable(q)) return { q, error: SEARCH_HINT };
  try {
    return await withTenantContext(await appPool(), rc.active.context, async (db) => {
      const l = await leadPage(db, { search: q });
      const zoneOf = await branchZones(db);
      return { q, found: l.total, list: l.total === 0 ? undefined : (
        <>
          {l.total > LEAD_PAGE && <p className="m-0 px-2 text-xs text-muted-foreground">{`${LEAD_PAGE} teratas. Ketik lebih lengkap untuk mempersempit.`}</p>}
          <LeadRows label="Hasil pencarian" rows={l.leads} zoneOf={zoneOf} />
        </>
      ) };
    });
  } catch (e) {
    return { q, error: e instanceof CommandError ? "Anda tidak memiliki akses untuk mencari lead." : unsure("lead cari", e, NOT_READ) };
  }
}

export type LeadHit = { id: string; name: string; detail: string };
/** The leads for the search of the shell (Ctrl K): a few names; the whole answer stands in /lead. None for a role that sees no names. */
export async function leadHitsAction(q: string): Promise<LeadHit[]> {
  const rc = await requestContext();
  if (rc.kind !== "ok" || typeof q !== "string" || !searchable(q.trim()) || !SEARCHERS.has(rc.active.context.actingRole)) return [];
  try {
    const l = await withTenantContext(await appPool(), rc.active.context, (db) => leadPage(db, { search: q.trim() }));
    return l.leads.slice(0, 5).map((x) => ({ id: x.id, name: x.patient_name ?? x.contact_name ?? `Lead ${SOURCE[x.source] ?? x.source}`, detail: [(STAGE[x.stage] ?? STAGE.new)[0], x.branch_name ?? "Belum diarahkan"].join(" · ") }));
  } catch (e) {
    if (!(e instanceof CommandError)) logFailure("lead search from the shell failed", e);
    return []; // the patients still show; /lead says why a search fails
  }
}
