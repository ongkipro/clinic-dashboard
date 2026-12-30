// The body of a function in one migration, under another name: a new body is compared with the one it replaced, side by side in a transaction that is rolled back.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MIGRATIONS_FOLDER } from "../../src/db/migrate";

export function oldBody(migration: string, fn: string, end: string, as: string): string {
  const s = readFileSync(join(MIGRATIONS_FOLDER, migration), "utf8"), i = s.search(new RegExp(`CREATE (OR REPLACE )?FUNCTION public\\.${fn}\\(`));
  if (i < 0) throw new Error(`${fn} is not in ${migration}`);
  return s.slice(i, s.indexOf(end, i) + end.length).replace(/^CREATE (OR REPLACE )?FUNCTION public\.\w+/, `CREATE OR REPLACE FUNCTION public.${as}`);
}
