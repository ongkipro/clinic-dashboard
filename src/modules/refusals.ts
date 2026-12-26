// How a module turns a database refusal into its own error, and runs a keyed command (DATA-45). A definer refuses with
// "ERR_CODE: reason"; only the codes a module lists as KNOWN become its error, anything else stays an unknown outcome.
import type pg from "pg";
import { CommandError, runCommand, type ErrorCode, type Json } from "../lib/command";
import { assertProductionGoLive } from "./vendor/profile/profile";

const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;

export function refusals(Refusal: new (code: ErrorCode, reason?: string) => CommandError, KNOWN: ReadonlySet<string>) {
  async function call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof CommandError) throw e;
      const m = CODE.exec((e as { message?: string }).message ?? "");
      if (m && KNOWN.has(m[1])) throw new Refusal(m[1] as ErrorCode, m[2]);
      throw e;
    }
  }
  async function command<T extends Json>(db: pg.ClientBase, name: string, key: string, body: Record<string, Json>, sql: string, args: unknown[] | ((c: pg.ClientBase) => Promise<unknown[]>)) {
    await assertProductionGoLive(db);
    const out = await call(() => runCommand<T>(db, { command: name, key, body }, async (c) => ((await c.query(sql, typeof args === "function" ? await args(c) : args)).rows[0]?.r ?? null) as T));
    if (!out.ok) throw out.error;
    return { result: out.result, replayed: out.replayed };
  }
  return { call, command };
}
