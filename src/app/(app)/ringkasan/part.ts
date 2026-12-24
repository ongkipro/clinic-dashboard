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
// A count with the page that lists exactly the counted rows.
export type Listed = { n: number; href: string };
