// The menu as pages (19 §2.0): the shared tab bar on every page of a multi-page item, and the two list pages /laporan and /pengaturan, for every
// role at 390, 820, 1180 and 1440 px. The bar holds exactly the role's pages, marks the current one where the route lands, and no second bar
// on the page repeats its links; nothing scrolls sideways; the list pages hold exactly the role's pages and refuse a role that has none.
// The data model behind it: tests/ui/menu.test.ts. The counts: tests/ui/menu-counts.test.ts.
// Seed: tests/ui/seeds/nav-sweep.seed.ts — run: pnpm ui:run tests/ui/menu.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loaded } from "./support/loaded.ts";

if (process.env.RUN_UI_SWEEP === "1" && !process.env.VITEST) await main();
else {
  const { it } = await import("vitest");
  it.skip("browser run: pnpm ui:run tests/ui/menu.spec.ts", () => undefined);
}

async function main() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  const nav = await import("../../src/components/shell/nav");
  const BASE = process.env.BASE_URL!;
  const STATES = process.env.SWEEP_STATES!;
  const OUT = process.argv[2];
  mkdirSync(join(OUT, "shots"), { recursive: true });
  const flow: [string, boolean][] = [];
  const consoleErrors: string[] = [];
  const browser = await chromium.launch();
  const roles = (Object.keys(nav.ROLE_LABEL) as (keyof typeof nav.ROLE_LABEL)[]).sort((a, b) => Number(b === "fo_cashier") - Number(a === "fo_cashier")); // the cashier's idle lock is short
  try {
    for (const role of roles) for (const width of [390, 820, 1180, 1440]) {
      const ctx = await browser.newContext({ storageState: join(STATES, `${role}.json`), viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      page.on("console", (m: { type(): string; text(): string }) => {
        if (m.type() === "error" && !/status of 40[134]\b|caret-color/.test(m.text())) consoleErrors.push(`${role} ${width} ${page.url().replace(BASE, "")}: ${m.text().slice(0, 160)}`);
      });
      page.on("pageerror", (e: Error) => consoleErrors.push(`${role} ${width}: pageerror: ${e.message.slice(0, 160)}`));
      const open = async (href: string) => {
        await page.goto(`${BASE}${href}`, { waitUntil: "load" });
        for (let i = 0, last = page.url(); i < 12; i++) { await page.waitForTimeout(150); if (page.url() === last && i > 1) break; last = page.url(); }
        await page.locator("main h1, main h2").first().waitFor({ timeout: 10_000 }).catch(() => {});
        await loaded(page).catch(() => { flow.push([`${role} ${width} ${href}: still loading`, false]); });
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (wide > 0) flow.push([`${role} ${width} ${href}: scrolls sideways by ${wide}px`, false]);
      };
      const shot = (name: string) => page.screenshot({ path: join(OUT, "shots", `${name}-${role}-${width}.png`) });

      const bars = new Map(nav.menuFor(role).flatMap((g) => g.pages).map((p) => nav.pageTabsFor(role, p.id)).filter((b) => b.length).map((b) => [b[0].id, b]));
      for (const [first, bar] of bars) for (const [i, tab] of bar.entries()) {
        if (i > 0 && (width === 820 || width === 1180)) continue; // every tab on the phone and the desktop, the first on the tablets
        await open(tab.href);
        const el = page.locator('[data-slot="page-tabs"] a');
        await el.first().waitFor({ timeout: 5_000 }).catch(() => {});
        const got: { text: string; href: string; current: boolean; inView: boolean; height: number }[] = await el.evaluateAll((as: HTMLElement[]) => as.map((a) => {
          const row = a.parentElement!.getBoundingClientRect(), r = a.getBoundingClientRect();
          return { text: a.childNodes[0].textContent ?? "", href: a.getAttribute("href") ?? "", current: a.getAttribute("aria-current") === "page", inView: r.left >= row.left - 1 && r.right <= row.right + 1, height: r.height };
        }));
        const same = got.map((t) => t.text).join(" | ") === bar.map((t) => t.label).join(" | ");
        const current = got.filter((t) => t.current);
        const elsewhere: string[] = await page.locator("main nav a, main [role=group] a").evaluateAll((as: Element[]) => as.map((a) => (a.getAttribute("href") ?? "").split("?")[0]));
        // A filter chip back to the whole list of the page itself (/persetujuan?jenis=…) is not a second bar.
        const here = new URL(page.url()).pathname;
        const twice = bar.filter((t) => t.id !== tab.id && !t.href.includes("?") && t.href !== here && elsewhere.includes(t.href)).map((t) => t.label);
        const ok = same && current.length === 1 && current[0].text === tab.label && current[0].inView && twice.length === 0 && (width > 390 || got.every((t) => t.height >= 44));
        flow.push([`${role} ${width} ${tab.href}: ${ok ? `tab bar, on ${tab.label}` : `bar ${JSON.stringify(got)} for ${bar.map((t) => t.label)}; repeated ${twice}`}`, ok]);
        if (!ok || i === 0) await shot(first === tab.id ? first : `${first}-${tab.id}`);
      }

      for (const list of ["laporan", "pengaturan"] as const) {
        const want = nav.listedUnder(role, list).map((p) => p.href);
        // Pengaturan opens on its first section; the pages stand in its column (in the page at every width, shown from 52rem), grouped by
        // subject, with Data Cabang for its readers.
        const column = list === "pengaturan" && want.length > 0;
        if (column && ["owner", "admin_pusat", "manager"].includes(role)) want.push("/pengaturan/cabang");
        const links = column ? 'main nav[aria-label="Bagian pengaturan"] a' : "main li a";
        await open(`/${list}`);
        await page.locator(want.length ? links : "main p").first().waitFor({ timeout: 10_000, state: column ? "attached" : "visible" }).catch(() => {});
        const hrefs: string[] = await page.locator(links).evaluateAll((as: Element[]) => as.map((a) => a.getAttribute("href") ?? ""));
        const ok = (column ? hrefs.sort().join() === want.sort().join() : hrefs.join() === want.join()) && (want.length > 0 || /tidak memiliki akses|izin|akses/i.test(await page.locator("main").first().innerText()));
        flow.push([`${role} ${width} /${list}: ${want.length ? `${want.length} rows` : "refused"}${ok ? "" : ` (got ${hrefs})`}`, ok]);
        if (want.length || !ok) await shot(list);
      }
      // The one-page items have no bar.
      const alone = nav.sidebarFor(role).flatMap((g) => g.items).find((i) => nav.pageTabsFor(role, i.id).length === 0);
      if (alone && width === 1440) {
        await open(alone.href);
        flow.push([`${role} ${width} ${alone.href}: no tab bar on a page alone`, (await page.locator('[data-slot="page-tabs"]').count()) === 0]);
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  const failed = flow.filter(([, ok]) => !ok);
  writeFileSync(join(OUT, "report.json"), JSON.stringify({ layout: {}, console: consoleErrors, flow: [[`menu: ${flow.length - failed.length}/${flow.length} checks ok`, failed.length === 0], ...failed.slice(0, 60)] }, null, 2));
  writeFileSync(join(OUT, "flow.json"), JSON.stringify(flow, null, 1));
  console.log(`menu: ${flow.length - failed.length}/${flow.length} ok, ${consoleErrors.length} console errors`);
  if (failed.length || consoleErrors.length) process.exitCode = 1;
}
