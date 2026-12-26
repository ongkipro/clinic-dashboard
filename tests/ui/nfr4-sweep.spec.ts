// GAP-14 / NFR-4 (WCAG 2.2 AA; 44 px targets; text to 200 %): the full axe + 200 % text re-run on the current UI.
// Main routes = /masuk plus every role's landing page and its four phone tabs (19 §2.18, src/components/shell/nav.ts), each
// opened once by the first role (seed order) that has it. Every route at 390/820/1180/1440 at 100 % and 200 % text:
// - layout: no horizontal page overflow, every control named, targets per tests/ui/support/layout.ts (44 px compact or coarse,
//   DEC-135 32 px on a fine pointer from 768 px; the 820 px view is measured again with touch emulation);
// - axe-core WCAG 2.0/2.1/2.2 A and AA rules (the repository's transitive axe-core, as tests/ui/nfr4-regressions.test.ts; no
//   new dependency; AXE_CORE_PATH overrides) on every view.
// NFR4_ROUTES=/a,/b (VAR=value on the ui:run line) sweeps only those routes (a targeted re-run after a fix).
// Writes $OUT/nfr4-sweep.json in the shape `tests/milestones/m9/nfr-probes.mjs NFR-4` reads (M9_BROWSER_SWEEP), report.json
// for the runner's judge, and screenshots of every failing view. Synthetic tenant from the nav-sweep seed (mostly empty
// states: the shell, headers, filters and empty/permission states are what it proves).
// Seed: tests/ui/seeds/nav-sweep.seed.ts — run: pnpm ui:run tests/ui/nfr4-sweep.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { targets } from "./support/layout.ts";
import { arrived } from "./support/loaded.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("NFR-4 browser sweep (RUN_UI=1)", () => {});
} else {
  await run();
}

type Axe = { id: string; impact: string | null; nodes: number; targets: string[] };
type View = { overflowX: number; under: string[]; touchUnder: string[]; unnamedBy: string[]; axe: Axe[]; url: string };

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const nav = await import("../../src/components/shell/nav");
  const BASE = process.env.BASE_URL!;
  const OUT = process.argv[2];
  const STATES = process.env.SWEEP_STATES!;
  mkdirSync(OUT, { recursive: true });
  const ROOT = join(import.meta.dirname, "../..");
  const axePath = process.env.AXE_CORE_PATH ?? (() => {
    const store = join(ROOT, "node_modules/.pnpm");
    const dir = readdirSync(store).filter((d) => /^axe-core@\d/.test(d)).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).pop();
    return dir ? join(store, dir, "node_modules/axe-core/axe.min.js") : "";
  })();
  if (!axePath || !existsSync(axePath)) throw new Error("axe-core not found (set AXE_CORE_PATH)");
  const axeSrc = readFileSync(axePath, "utf8");

  // fo_cashier first: its DEC-010 120 s idle lock must not expire while other roles run (as nav-sweep).
  const ROLES = ["fo_cashier", "owner", "admin_pusat", "manager", "facility_head", "records_officer", "central_cs", "bc", "doctor", "nurse",
    "therapist", "pharmacist", "finance", "marketing", "purchasing", "auditor"] as const;
  const byRoute = new Map<string, (typeof ROLES)[number]>();
  // NFR4_ROUTES=/a,/b (a targeted re-run): each route is opened by the first role whose menu holds the longest matching page.
  const only = (process.env.NFR4_ROUTES ?? "").split(",").map((r) => r.trim()).filter(Boolean);
  if (only.length) {
    for (const route of only.filter((r) => r !== "/masuk")) {
      let best: { role: (typeof ROLES)[number]; len: number } | undefined;
      for (const role of ROLES) {
        for (const pg of [...nav.menuFor(role).flatMap((g) => g.pages), ...nav.sayaFor(role)]) {
          const base = pg.href.split("?")[0];
          if ((route === base || route.startsWith(`${base}/`)) && (!best || base.length > best.len)) best = { role, len: base.length };
        }
      }
      byRoute.set(route, best?.role ?? "owner");
    }
  } else {
    for (const role of ROLES) {
      for (const href of [nav.landingFor(role).href, ...nav.tabsFor(role).map((t) => t.href)]) if (!byRoute.has(href)) byRoute.set(href, role);
    }
  }
  const withPublic = only.length === 0 || only.includes("/masuk");
  const WIDTHS = [390, 820, 1180, 1440] as const;
  const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
  const layout = report.layout as Record<string, unknown>;
  const flow = report.flow as [string, unknown][];
  const pages: { route: string; role: string; widths: Record<number, "pass" | "fail">; zoom200: "pass" | "fail"; axe_violations: number; axe: Record<string, Axe>; problems: string[] }[] = [];

  type Page = {
    goto(u: string, o?: object): Promise<{ status(): number } | null>; url(): string; setViewportSize(s: { width: number; height: number }): Promise<void>;
    locator(s: string): { first(): { waitFor(o?: object): Promise<void> } }; waitForTimeout(ms: number): Promise<void>;
    addStyleTag(o: { content: string }): Promise<unknown>; evaluate<T, A>(f: ((a: A) => T | Promise<T>) | string, a?: A): Promise<T>;
    screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  };
  async function view(page: Page, route: string, width: number, zoom: 1 | 2): Promise<View> {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${BASE}${route}`, { waitUntil: "load" });
    if (!(await arrived(page))) flow.push([`${route} ${width}: still loading`, false]); // a redirect inside the page replaces the document
    if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await page.waitForTimeout(150);
    const overflowX = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth), null);
    const t = await targets(page);
    // Evaluated through the DevTools protocol (a string expression), not an inline <script>: the strict nonce CSP stays on.
    if (!(await page.evaluate(() => Boolean((window as unknown as { axe?: unknown }).axe), null))) await page.evaluate(axeSrc);
    const axe = await page.evaluate(async () => {
      const w = window as unknown as { axe: { run(c: Document, o: object): Promise<{ violations: { id: string; impact: string | null; nodes: { target: string[] }[] }[] }> } };
      const r = await w.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] });
      return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }));
    }, null);
    return { overflowX, under: t.under, touchUnder: t.touch?.under ?? [], unnamedBy: t.unnamed ? t.unnamedBy : [], axe, url: page.url().replace(BASE, "") };
  }

  const browser = await chromium.launch();
  const onConsole = (m: { type(): string; text(): string }) =>
    m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));
  async function sweep(page: Page, route: string, role: string) {
    const entry = { route, role, widths: {} as Record<number, "pass" | "fail">, zoom200: "pass" as "pass" | "fail", axe_violations: 0, axe: {} as Record<string, Axe>, problems: [] as string[] };
    for (const width of WIDTHS) {
      for (const zoom of [1, 2] as const) {
        const key = `${route}@${role}-${width}${zoom === 2 ? "@200%" : ""}`;
        const v = await view(page, route, width, zoom);
        layout[key] = { overflowX: v.overflowX, under: v.under, touch: v.touchUnder.length ? { under: v.touchUnder } : undefined, unnamed: v.unnamedBy.length, unnamedBy: v.unnamedBy, axe: v.axe.map((a) => a.id), url: v.url };
        for (const a of v.axe) entry.axe[a.id] ??= a;
        const bad = v.overflowX > 0 || v.under.length > 0 || v.touchUnder.length > 0 || v.unnamedBy.length > 0 || v.axe.length > 0;
        if (bad) {
          entry.problems.push(`${width}${zoom === 2 ? "@200%" : ""}: ${[v.overflowX ? `overflowX ${v.overflowX}` : "", ...v.under, ...v.touchUnder.map((u) => `touch ${u}`), ...v.unnamedBy.map((u) => `unnamed ${u}`), ...v.axe.map((a) => `axe ${a.id}×${a.nodes}`)].filter(Boolean).join("; ")}`);
          await page.screenshot({ path: join(OUT, `${key.replace(/[^a-z0-9@%-]+/gi, "_")}.png`), fullPage: true }).catch(() => {});
        }
        if (zoom === 1) entry.widths[width] = bad ? "fail" : "pass";
        else if (bad) entry.zoom200 = "fail";
      }
    }
    entry.axe_violations = Object.keys(entry.axe).length;
    pages.push(entry);
    flow.push([`${route} (${role}): every width and 200 % pass, axe 0`, entry.problems.length === 0 ? true : false]);
  }
  try {
    // Public sign-in page, no session.
    if (withPublic) {
      const anon = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const ap = (await anon.newPage()) as Page;
      ap.on("console", onConsole);
      await sweep(ap, "/masuk", "public");
      await anon.close();
    }
    for (const role of ROLES) {
      const routes = [...byRoute].filter(([, r]) => r === role).map(([h]) => h);
      if (routes.length === 0) continue;
      const ctx = await browser.newContext({ storageState: join(STATES, `${role}.json`), viewport: { width: 1440, height: 900 } });
      const page = (await ctx.newPage()) as Page;
      page.on("console", onConsole);
      for (const route of routes) await sweep(page, route, role);
      await ctx.close();
    }
  } catch (e) {
    report.error = String(e).split("\n").slice(0, 3).join(" ");
  } finally {
    await browser.close();
  }
  const expected = [...(withPublic ? ["/masuk"] : []), ...byRoute.keys()];
  writeFileSync(join(OUT, "nfr4-sweep.json"), `${JSON.stringify({ at: new Date().toISOString(), base: BASE, axe: axePath.split("/node_modules/").pop(), widths: WIDTHS, expected_routes: expected, pages }, null, 1)}\n`);
  writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
  const failed = pages.filter((p) => p.problems.length);
  console.log(JSON.stringify({ routes: pages.length, expected: expected.length, failed: failed.map((p) => ({ route: p.route, problems: p.problems.slice(0, 4) })), error: report.error ?? null, console: report.console }, null, 1));
  if (report.error || failed.length || pages.length < expected.length) process.exit(1);
}
