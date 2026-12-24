// Surat Kompetensi data (0231): the doctors the reader answers for; the database decides which.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { competenceOverview, type CompetenceOverview } from "../../../../modules/safety/delegation";
import { READERS } from "./labels";

export type CompetencePage = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "ok"; ctx: RenderedContext; o: CompetenceOverview };
export async function loadCompetence(): Promise<CompetencePage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  try {
    return { kind: "ok", ctx: renderedContext(c), o: await withTenantContext(await appPool(), c, (db) => competenceOverview(db)) };
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    throw e;
  }
}
