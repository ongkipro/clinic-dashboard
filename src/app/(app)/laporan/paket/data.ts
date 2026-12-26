// Laporan Paket (PF-8): the page and its download read the same rows. The database decides who reads (report_packages: owner; the manager his own branch).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { UUID } from "../../../../lib/form";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { FATES, type Fate, packagePeople, packageReport } from "../../../../modules/reporting/packages";

export const TITLE = "Laporan Paket";
export const PATH = "/laporan/paket";
export const READERS = ["owner", "manager"] as const;
export const FATE: Record<Fate, string> = { running: "Berjalan", asleep: "Lama tidak dipakai", ended: "Berakhir dengan sisa", finished: "Habis dipakai", cancelled: "Dibatalkan" };
export type Q = Record<string, string | string[] | undefined>;
export type Asked = { months: boolean; item: string | null; fate: Fate | null; month: string | null; branch: string | null };
const word = (q: Q, k: string) => (typeof q[k] === "string" ? (q[k] as string) : "");
export function asked(q: Q): Asked {
  const f = word(q, "keadaan") as Fate, m = word(q, "bulan");
  return { months: word(q, "tampil") === "bulan", item: word(q, "paket") || null, fate: FATES.includes(f) ? f : null, month: /^\d{4}-(0[1-9]|1[0-2])$/.test(m) || m === "lama" ? m : null, branch: word(q, "cabang") || null };
}
export const address = (a: Partial<Asked>, path = PATH) => {
  const s = new URLSearchParams({ ...(a.item && { paket: a.item }), ...(a.fate && { keadaan: a.fate }), ...(a.month && { bulan: a.month }), ...(!a.item && a.months && { tampil: "bulan" }), ...(a.branch && { cabang: a.branch }) });
  return s.size ? `${path}?${s}` : path;
};
export async function loadPackages(a: Asked) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !(READERS as readonly string[]).includes(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if ([a.item, a.branch].some((x) => x && !UUID.test(x))) return { kind: "not-found" as const };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({
      kind: "ok" as const, role: c.actingRole,
      branches: c.actingRole === "manager" ? [] : (await db.query<{ id: string; name: string }>(`select id, name from branches order by created_at, id`)).rows,
      rows: (await packageReport(db, a.branch)).rows, people: a.item ? await packagePeople(db, a.item, a.branch) : null,
    }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" as const, role: c.actingRole };
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" as const };
    throw e;
  }
}
