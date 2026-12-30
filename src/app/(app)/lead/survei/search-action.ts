"use server";
// Search unsurveyed visits of the last 14 days for Catat Survei (wave 37). The query travels in POST only, never in a URL or log.
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str } from "../../../../lib/form";
import { searchable } from "../../../../lib/list-search";
import { NOT_READ, unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import type { SurveyVisit } from "../forms";
import { unsurveyed, unsurveyedTotal } from "./visits";

const SEARCH_HINT = "Ketik nama, atau paling sedikit 3 angka dari No. RM.";
export type SurveySearchResult = { visits?: SurveyVisit[]; total?: number; searched?: boolean; error?: string };

export async function searchSurveyVisitsAction(f: FormData): Promise<SurveySearchResult> {
  const q = str(f, "q");
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || rc.active.context.actingRole !== "manager") {
    return { error: "Anda tidak memiliki akses untuk mencari kunjungan." };
  }
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  if (q && !searchable(q)) return { error: SEARCH_HINT };
  try {
    return await withTenantContext(await appPool(), rc.active.context, async (db) => {
      const visits = await unsurveyed(db, q);
      const total = await unsurveyedTotal(db, q);
      return { visits, total, searched: q.length > 0 };
    });
  } catch (e) {
    return { error: e instanceof CommandError ? "Anda tidak memiliki akses untuk mencari kunjungan." : unsure("survei cari kunjungan", e, NOT_READ) };
  }
}
