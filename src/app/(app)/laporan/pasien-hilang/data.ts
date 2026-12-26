// Pasien yang Hilang (PF-6): what the two views read. The database decides who reads (report_lost_patients: owner, manager, central_cs; report_patient_return: owner, manager).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { UUID } from "../../../../lib/form";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { lostPatients, patientReturn, RETURN_BY, type ReturnBy } from "../../../../modules/reporting/lost";
import { localDate } from "../../../../modules/tax/policy";
import { PATH, READERS, RETURN_READERS } from "./labels";

export type Q = Record<string, string | string[] | undefined>;
export type Asked = { day: string; branch: string | null; held: boolean; back: boolean; by: ReturnBy };
const word = (q: Q, k: string) => (typeof q[k] === "string" ? (q[k] as string) : "");
const real = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
export const todayOf = () => localDate(new Date(), "Asia/Jakarta");
/** A day that has not come yet is today. */
export function asked(q: Q, today = todayOf()): Asked {
  const d = word(q, "per"), by = word(q, "menurut") as ReturnBy;
  return { day: real(d) && d <= today ? d : today, branch: word(q, "cabang") || null, held: word(q, "daftar") === "ditahan", back: word(q, "tampil") === "kembali", by: RETURN_BY.includes(by) ? by : "performer" };
}
export const address = (a: Partial<Asked>, today = todayOf()) => {
  const s = new URLSearchParams({ ...(a.back && { tampil: "kembali" }), ...(a.back && a.by && a.by !== "performer" && { menurut: a.by }), ...(!a.back && a.held && { daftar: "ditahan" }), ...(a.day && a.day !== today && { per: a.day }), ...(a.branch && { cabang: a.branch }) });
  return s.size ? `${PATH}?${s}` : PATH;
};
export async function loadLost(a: Asked) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !(READERS as readonly string[]).includes(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  const mayReturn = (RETURN_READERS as readonly string[]).includes(c.actingRole);
  if (a.back && !mayReturn) return { kind: "forbidden" as const, role: c.actingRole };
  if (a.branch && !UUID.test(a.branch)) return { kind: "not-found" as const };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({
      kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, mayReturn,
      branches: c.actingRole === "manager" ? [] : (await db.query<{ id: string; name: string }>(`select id, name from branches order by created_at, id`)).rows,
      lost: a.back ? null : await lostPatients(db, a.day, a.branch),
      ret: a.back ? await patientReturn(db, a.day, a.branch, a.by) : null,
    }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" as const, role: c.actingRole };
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" as const };
    throw e;
  }
}
