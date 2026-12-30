// Permintaan Klinis data (UX-27, PR-45; T-056). The database decides what each role reads (DEC-068): clinical
// roles the branch's requests with doses and reasons, a BC its own requests without doses; others nothing.
import "server-only";
import { cache } from "react";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { commercialCatalog } from "../../../modules/catalog/catalog";
import { catalogOff } from "../../../modules/clinical/exam/exam";
import { type Caution, patientCautions } from "../../../modules/clinical/intake/intake";
import { getRequest, listRequests, requestOptions, type RequestOptions, type RequestRow } from "../../../modules/clinical/requests/requests";
import { type PendingSubstitution, pendingSubstitutions } from "../../../modules/packages/packages";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { PROPOSERS, READERS } from "./labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" };

async function context(roles: Set<string>) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !roles.has(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" as const };
  return { kind: "ok" as const, c };
}

// HYG-AUDIT-22 (BILL-11): the pending tab also carries the Tukar Sesi Paket requests the doctor or facility head decides
// (package_substitution_pending; other roles never call it: it refuses them). Under a savepoint: a refusal (for example
// a suspended clinic) leaves the section empty and the clinical list, and its audit rows, intact.
export const SUBSTITUTION_DECIDERS = new Set(["doctor", "facility_head"]);
export type ListData = Base | { kind: "ok"; ctx: RenderedContext; role: string; requests: RequestRow[]; substitutions: PendingSubstitution[] };
// One read for the list and what stands beside it.
export const loadList = cache(async (state: "pending" | "decided"): Promise<ListData> => {
  const x = await context(READERS);
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => {
    const list = await listRequests(db, state);
    let substitutions: PendingSubstitution[] = [];
    if (state === "pending" && SUBSTITUTION_DECIDERS.has(x.c.actingRole)) {
      await db.query("savepoint permintaan_substitutions");
      try {
        substitutions = await pendingSubstitutions(db);
        await db.query("release savepoint permintaan_substitutions");
      } catch (e) {
        await db.query("rollback to savepoint permintaan_substitutions");
        if (!(e instanceof CommandError)) throw e;
      }
    }
    return { kind: "ok" as const, ctx: renderedContext(x.c), ...list, substitutions };
  });
});

export type DetailData = Base | { kind: "not-found" } | { kind: "ok"; ctx: RenderedContext; role: string; staffId: string; request: RequestRow;
  /** The allergies beside an open decision (CLIN-002): null when they could not be read, undefined when nobody decides here. */ cautions?: Caution[] | null };
export async function loadDetail(id: string): Promise<DetailData> {
  const x = await context(READERS);
  if (x.kind !== "ok") return x;
  if (!UUID.test(id)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => {
      const request = await getRequest(db, id);
      let cautions: Caution[] | null | undefined;
      if (request.can_decide) {
        await db.query("savepoint request_cautions");
        cautions = await patientCautions(db, request.patient_id).catch(async () => { await db.query("rollback to savepoint request_cautions"); return null; });
      }
      return { kind: "ok" as const, ctx: renderedContext(x.c), role: x.c.actingRole, staffId: x.c.staffId, request, cautions };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}

export type NewData = Base | { kind: "ok"; ctx: RenderedContext; options: RequestOptions; /** items left out of the catalogue: approval would refuse them (catalogOff) */ away: boolean };
export async function loadNew(visit: string | null): Promise<NewData> {
  const x = await context(PROPOSERS);
  if (x.kind !== "ok") return x;
  const v = visit && UUID.test(visit) ? visit : null;
  return withTenantContext(await appPool(), x.c, async (db) => {
    const options = await requestOptions(db, v);
    const off = await catalogOff(db);
    const offVersions = new Set(off.size === 0 ? [] : (await commercialCatalog(db)).filter((r) => off.has(r.itemId)).map((r) => r.versionId));
    const catalog = options.catalog.filter((c) => !offVersions.has(c.catalog_version_id));
    return { kind: "ok" as const, ctx: renderedContext(x.c), options: { ...options, catalog }, away: catalog.length < options.catalog.length };
  });
}
