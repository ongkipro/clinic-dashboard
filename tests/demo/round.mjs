// The full round of the demo seed: every weekday of the last week at 02.00, 09.00, 14.00 and 21.00 WIB, three at a time, each in its own throwaway database (round.test.ts).
// Needs TEST_DATABASE_URL (superuser). About 30 minutes: heavy-run -- mise exec -- node tests/demo/round.mjs [moment ...], a moment as 2026-12-26T09:00:00+07:00.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HOURS = ["02", "09", "14", "21"];
const DAY = 86_400_000;
const jakarta = (ms) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
let moments = process.argv.slice(2);
// Per hour the last seven days on which that hour has passed: seven weekdays for each.
if (!moments.length)
  for (const hour of HOURS) {
    const today = Date.parse(`${jakarta(Date.now())}T${hour}:00:00+07:00`);
    const last = today < Date.now() ? today : today - DAY;
    for (let k = 6; k >= 0; k--) moments.push(`${jakarta(last - k * DAY)}T${hour}:00:00+07:00`);
  }
const dir = mkdtempSync(join(tmpdir(), "demo-round-out-"));
const out = join(dir, "results.jsonl");
writeFileSync(out, "");
const results = () => new Map(readFileSync(out, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.at, r]));
const ok = new Map();
const waiting = [...moments];
const one = (at) =>
  new Promise((done) => {
    const log = [];
    const p = spawn("pnpm", ["vitest", "run", "tests/demo/round.test.ts"], { env: { ...process.env, DEMO_ROUND_AT: at, DEMO_ROUND_OUT: out }, stdio: ["ignore", "pipe", "pipe"] });
    for (const s of [p.stdout, p.stderr]) s.on("data", (d) => log.push(d));
    p.on("close", (code) => {
      ok.set(at, code === 0);
      writeFileSync(join(dir, `${at.slice(0, 19).replaceAll(":", "")}.log`), Buffer.concat(log));
      console.log(`${at} ${code === 0 ? "passed" : "FAILED"}`);
      done();
    });
  });
await Promise.all([0, 1, 2].map(async () => { for (let at = waiting.shift(); at; at = waiting.shift()) await one(at); }));

const rows = results();
console.log("\n| Weekday | Moment (WIB) | Result | Patients | Visits | Appointments | Expenses | Leads | Journals | Checks |\n|---|---|---|---|---|---|---|---|---|---|");
for (const at of moments) {
  const r = rows.get(at);
  const day = new Date(`${at.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en", { weekday: "short", timeZone: "UTC" });
  const c = r?.counts;
  console.log(`| ${day} | ${at.slice(0, 16).replace("T", " ")} | ${ok.get(at) ? "passed" : "FAILED"} | ${c ? [c.patients, c.visits, c.appointments, c.expenses, c.leads, r.journals].join(" | ") : "- | - | - | - | - | -"} | ${!r ? "the seed stopped" : r.failed.length ? r.failed.join("; ").replaceAll("\n", " ").slice(0, 300) : "clean"} |`);
}
console.log(`\nlogs: ${dir}`);
process.exit(moments.every((at) => ok.get(at)) ? 0 : 1);
