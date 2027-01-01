// Does every state a review looks for exist in the demo? One count per line of coverage-states.json, read only; exit 1 when one of them is empty.
//   DATABASE_URL=... node scripts/demo/coverage-states.mjs
import { readFileSync } from "node:fs";
import pg from "pg";

const states = JSON.parse(readFileSync(new URL("./coverage-states.json", import.meta.url), "utf8"));
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, options: "-c default_transaction_read_only=on" });
await db.connect();
let empty = 0;
for (const s of states) {
  let n, why = "";
  try {
    n = Number((await db.query(`select count(*) as n from (select 1 from ${s.from}) x`)).rows[0].n);
  } catch (e) {
    n = 0;
    why = ` (${e.message})`;
  }
  if (!n) empty++;
  console.log(`${n ? "ok   " : "EMPTY"} ${String(n).padStart(6)}  ${s.module}: ${s.state}${why}`);
}
await db.end();
console.log(`${states.length} states, ${empty} empty`);
process.exitCode = empty ? 1 : 0;
