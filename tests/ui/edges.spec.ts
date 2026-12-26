// Browser evidence for every page outside the normal way (ACCOUNT-FLOWS.md G1 to G5): an address nobody answers to on each of the four hosts, a
// dead aftercare link, a closed clinic's booking, an unpaired queue screen, the words people type for the sign-in, the icons and the manifest.
// At 1920/1440/1180/768/390 and 200 % text, with the keyboard alone, and without JavaScript. No sign-in and no seeded row is needed.
// Seed: tests/ui/seeds/site.seed.ts — run: pnpm ui:run tests/ui/edges.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { mkdirSync, writeFileSync } from "node:fs";
import { targetBad, targets } from "./support/layout.ts";

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const APP = process.env.BASE_URL!, BOOK = process.env.BOOKING_BASE!, VENDOR = process.env.VENDOR_URL!, SITE = process.env.SITE_BASE!;
  const OUT = process.argv[2];
  mkdirSync(OUT, { recursive: true });
  const report = { layout: {} as Record<string, { overflowX: number; unnamed: number; under?: string[]; touch?: { under: string[] } }>, flow: [] as [string, unknown][], console: [] as string[] };
  const { flow } = report;
  const NOT_FOUND = "Halaman tidak ditemukan";
  // [key, address, status, heading, where the button leads (null: no button), may our name stand there]
  const pages: [string, string, number, string, string | null, boolean][] = [
    ["app-word", `${APP}/alamat-salah`, 404, NOT_FOUND, "/masuk", true],
    ["app-path", `${APP}/saya/alamat-salah`, 404, NOT_FOUND, "/masuk", true],
    // A menu word without a page of its own: the staff text with the way back, not the patient's.
    ["app-menu-word", `${APP}/keuangan`, 200, NOT_FOUND, "/masuk", true],
    ["app-other-host", `${APP}/vendor/tenant`, 404, NOT_FOUND, "/masuk", true],
    ["vendor-word", `${VENDOR}/alamat-salah`, 404, NOT_FOUND, "/vendor/masuk", true],
    // Streaming has begun, so Next keeps 200 and adds noindex (hosts.spec.ts).
    ["vendor-path", `${VENDOR}/vendor/alamat-salah`, 200, NOT_FOUND, "/vendor/masuk", true],
    ["site-word", `${SITE}/alamat-salah`, 404, NOT_FOUND, "/", true],
    ["booking-root", `${BOOK}/`, 404, NOT_FOUND, null, false],
    ["booking-clinic", `${BOOK}/klinik-tidak-ada`, 404, NOT_FOUND, null, false],
    ["booking-closed", `${BOOK}/klinik-tidak-ada/booking`, 404, NOT_FOUND, null, false],
    ["aftercare-dead", `${BOOK}/aftercare/tidak-ada`, 200, "Halaman Pasien", null, false],
  ];
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    page.on("console", (m: { type(): string; text(): string }) => m.type() === "error" && !/status of 404/.test(m.text()) && report.console.push(`${page.url()}: ${m.text()}`));
    page.on("pageerror", (e: Error) => report.console.push(`${page.url()}: ${e.message}`));
    for (const [key, url, status, heading, to, ours] of pages) {
      await page.setViewportSize({ width: 1440, height: 900 });
      const res = await page.goto(url, { waitUntil: "load" });
      await page.getByRole("heading", { level: 1, name: heading }).waitFor();
      const seen = await page.evaluate(() => ({ title: document.title, text: document.body.innerText, robots: [...document.querySelectorAll('meta[name="robots"]')].map((m) => m.getAttribute("content")).join(), links: document.querySelectorAll("main a").length, h1: document.querySelectorAll("h1").length }));
      flow.push([`${key}: status ${status}`, res.status() === status]);
      flow.push([`${key}: one heading, a title, noindex`, seen.h1 === 1 && seen.title.startsWith(heading) && seen.robots.includes("noindex")]);
      flow.push([`${key}: ${ours ? "names the product" : "never names KlinikMu"}`, ours === /klinikmu/i.test(seen.title + seen.text)]);
      flow.push([`${key}: never repeats the address`, !seen.text.includes("alamat-salah") && !seen.text.includes("tidak-ada")]);
      for (const w of [1920, 1440, 1180, 768, 390, 390.2]) {
        const big = w % 1 !== 0; // 390.2: 390 px at 200 % text
        await page.setViewportSize({ width: Math.floor(w), height: w < 700 ? 844 : 900 });
        await page.evaluate((s: string) => void (document.documentElement.style.fontSize = s), big ? "200%" : "");
        const name = `${key}-${Math.floor(w)}${big ? "-200" : ""}`;
        report.layout[name] = { overflowX: await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth)), ...(await targets(page, "body")) };
        await page.screenshot({ path: `${OUT}/${name}.png` });
      }
      flow.push([`${key}: ${to ? "one way on" : "no button"}`, seen.links === (to ? 1 : 0)]);
      if (!to) continue;
      await page.goto(url, { waitUntil: "networkidle" });
      await page.getByRole("heading", { level: 1, name: heading }).waitFor();
      await page.keyboard.press("Tab");
      const ring = await page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle);
      await page.keyboard.press("Enter");
      await page.waitForURL((u: URL) => u.pathname === to);
      flow.push([`${key}: by keyboard to ${to}, focus visible`, ring === "solid"]);
    }

    for (const [word, to] of [["login", "/masuk"], ["lupa-password", "/masuk/bantuan"], ["daftar", "/masuk/bantuan"]]) {
      const res = await page.goto(`${APP}/${word}`, { waitUntil: "load" });
      flow.push([`/${word} leads to ${to}`, res.status() === 200 && new URL(page.url()).pathname === to]);
    }

    // The queue screen is a TV: words only.
    await page.goto(`${APP}/layar-antrean/tidak-ada`, { waitUntil: "load" });
    await page.getByText("Layar ini belum dipasangkan atau sudah dicabut.").waitFor();
    await page.screenshot({ path: `${OUT}/layar-antrean-1440.png` });

    // Icons per area; the manifest on the app host alone, with icons that load.
    const icon = async (url: string) => {
      await page.goto(url, { waitUntil: "load" });
      const href = await page.evaluate(() => document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.href ?? "");
      const got = href ? await ctx.request.get(href) : null;
      return { href, ok: got?.status() === 200 && String(got.headers()["content-type"]).startsWith("image/svg+xml"), manifest: await page.evaluate(() => document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.href ?? "") };
    };
    const [a, v, s, b] = [await icon(`${APP}/masuk`), await icon(`${VENDOR}/vendor/masuk`), await icon(`${SITE}/`), await icon(`${BOOK}/aftercare/tidak-ada`)];
    flow.push(["every area has its icon", [a, v, s, b].every((x) => x.ok) && new Set([a.href, v.href, b.href].map((h) => new URL(h).pathname)).size === 3]);
    flow.push(["only the staff app can go on the home screen", a.manifest === `${APP}/manifest.webmanifest` && !v.manifest && !s.manifest && !b.manifest]);
    const m = await ctx.request.get(a.manifest);
    const manifest = (await m.json()) as { start_url: string; display: string; icons: { src: string; purpose?: string }[] };
    const icons = await Promise.all(manifest.icons.map((i) => ctx.request.get(`${APP}${i.src}`)));
    flow.push(["the manifest and its icons load", manifest.start_url === "/" && manifest.icons.some((i) => i.purpose === "maskable") && icons.every((r: { status(): number }) => r.status() === 200)]);
    flow.push(["no manifest on the patients' host", (await ctx.request.get(`${BOOK}/manifest.webmanifest`)).status() === 404]);
    await ctx.close();

    // Without JavaScript the way on still works.
    const plain = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
    await plain.goto(`${APP}/alamat-salah`);
    flow.push(["without JavaScript: the button is there", (await plain.getByRole("link", { name: "Ke Halaman Utama" }).count()) === 1]);
  } finally {
    await browser.close();
    writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  }
  const bad = [...report.console, ...flow.filter(([, ok]) => ok !== true).map(([k]) => k), ...Object.entries(report.layout).filter(([, l]) => l.overflowX > 0 || l.unnamed > 0 || targetBad(l)).map(([k, l]) => `${k}: ${JSON.stringify(l)}`)];
  if (bad.length > 0) throw new Error(`UI validation failed: ${bad.join(" | ").slice(0, 3000)}`);
  console.log(`UI VALIDATION PASSED: ${flow.length} flows, ${Object.keys(report.layout).length} layouts, 0 errors`);
}

// Last, so every constant above is initialised before run() reads it.
if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}
