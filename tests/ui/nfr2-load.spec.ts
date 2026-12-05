// GAP-14 / NFR-2: scripts/load-probe.mjs against the local standalone build, read-only GET routes only:
// signed out /api/health and /masuk; signed in (the seed's manager session, synthetic tenant) the Hari Ini board, Daftar Pasien
// and Antrean list pages. Writes $OUT/nfr2-load.json (both probe records) and report.json for the runner's judge. A local
// figure on a shared developer machine: it proves the probe and gives a baseline, not the staging p95 (the integrator runs
// `node scripts/load-probe.mjs --allow-host <staging host> ...` after the deploy).
// Knobs (VAR=value after the spec on the ui:run line): LOAD_RATE (req/s, default 10), LOAD_DURATION (s, default 30),
// LOAD_CONCURRENCY (default 8).
// Seed: tests/ui/seeds/nav-sweep.seed.ts — run: pnpm ui:run tests/ui/nfr2-load.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("NFR-2 local load probe (RUN_UI=1)", () => {});
} else {
  await main();
}

async function main() {
  const { run } = await import("../../scripts/load-probe.mjs");
  const BASE = process.env.BASE_URL!;
  const OUT = process.argv[2];
  const rate = Number(process.env.LOAD_RATE ?? 10);
  const duration = Number(process.env.LOAD_DURATION ?? 30);
  const concurrency = Number(process.env.LOAD_CONCURRENCY ?? 8);
  const state = JSON.parse(readFileSync(join(process.env.SWEEP_STATES!, "manager.json"), "utf8")) as { cookies: { name: string; value: string }[] };
  const cookie = state.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const flow: [string, unknown][] = [];
  const report: Record<string, unknown> = { layout: {}, flow, console: [] };
  try {
    // Warm the routes once (first render compiles nothing in a standalone build, but fills the per-process caches).
    for (const p of ["/hari-ini", "/pasien", "/antrean"]) {
      const r = await fetch(new URL(p, BASE), { headers: { cookie }, redirect: "manual" });
      await r.arrayBuffer();
      flow.push([`manager session opens ${p} (200)`, r.status === 200]);
    }
    const common = { base: BASE, rate, duration, concurrency, expect: [200], maxErrorRate: 0.01 };
    const anon = await run({ ...common, paths: ["/api/health", "/masuk"] });
    const signed = await run({ ...common, paths: ["/hari-ini", "/pasien", "/antrean"], cookie });
    writeFileSync(join(OUT, "nfr2-load.json"), `${JSON.stringify({ note: "local standalone build, synthetic tenant; not the staging figure", anon, signed }, null, 1)}\n`);
    flow.push(["signed-out probe: error rate ≤ 1 %", anon.pass]);
    flow.push(["signed-in probe: error rate ≤ 1 %", signed.pass]);
    flow.push(["dashboard-class pages p95 < 2000 ms (NFR-2 dashboard target, local)", Object.values(signed.paths as Record<string, { p95_ms: number }>).every((p) => p.p95_ms < 2000)]);
    console.log(JSON.stringify({ anon: { overall: anon.overall, paths: anon.paths }, signed: { overall: signed.overall, paths: signed.paths } }, null, 1));
  } catch (e) {
    report.error = String(e).split("\n").slice(0, 3).join(" ");
  }
  writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
  if (report.error || flow.some(([, v]) => v !== true)) process.exit(1);
}
