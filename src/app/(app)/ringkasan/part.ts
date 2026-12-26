// One reader of a home page under a savepoint: a refusal for the role leaves that part out (undefined, "belum tersedia"), never 0; any
// other failure still throws (the page's error state).
import type pg from "pg";
import { CommandError } from "../../../lib/command";

export async function part<T>(db: pg.ClientBase, fn: () => Promise<T>): Promise<T | undefined> {
  await db.query("savepoint home_part");
  try {
    const r = await fn();
    await db.query("release savepoint home_part");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint home_part; release savepoint home_part");
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return undefined;
    throw e;
  }
}
// What the homes of the manager, CS and the owner say about leads nobody answered in time and low scores nobody followed up: the list each one opens, of one branch where one is in view.
export const lateLeadsHref = (branchId?: string | null) => `/lead?${new URLSearchParams({ tahap: "late", ...(branchId ? { cabang: branchId } : {}) })}`;
export const lowScoresHref = (branchId?: string | null) => `/lead?${new URLSearchParams({ segmen: "tindak-lanjut", alasan: "survey_low", ...(branchId ? { cabang: branchId } : {}) })}`;
// What marketing proposed or wrote and somebody else decides (AU-growth-vendor-8): owner and Admin Pusat the reminders, owner and facility head the texts of the site.
export const siteTextsHref = "/situs?bagian=perawatan&status=menunggu";
export const siteTexts = async (db: pg.ClientBase): Promise<number> => (await db.query<{ n: number }>(`select site_texts_waiting() as n`)).rows[0].n;
export const reminderProposals = async (db: pg.ClientBase): Promise<number> =>
  (await db.query<{ n: number }>(`select count(*)::int as n from automation_scenario_drafts where state = 'pending'`)).rows[0].n;
// A count with the page that lists exactly the counted rows.
export type Listed = { n: number; href: string };
