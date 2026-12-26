// T-012 browser evidence: the component gallery at 390/820/1180/1440 and 200% text on the
// DESIGN.md tokens; the sheet opens and closes by keyboard; accent validation shows the
// failing ratios and a suggestion. Runs only on request:
//   RUN_UI=1 BASE_URL=http://localhost:3912 PLAYWRIGHT_CORE=... node tests/ui/gallery.spec.ts out-dir
// Seed: none: renders /dev/galeri on `next dev`, no database (scripts/ui-run.sh starts it) — run: pnpm ui:run tests/ui/gallery.spec.ts.
import { mkdirSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";
import { devOnly } from "./support/report.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  const BASE = process.env.BASE_URL ?? "http://localhost:3912";
  const OUT = process.argv[2] ?? "/tmp/t012ui";
  mkdirSync(OUT, { recursive: true });
  const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
  const flow = report.flow as unknown[];
  const browser = await chromium.launch();
  try {
    for (const w of [390, 820, 1180, 1440]) {
      for (const zoom of [1, 2]) {
        const page = await browser.newPage({ viewport: { width: w, height: 900 } });
        // Playwright's screenshot injects caret-color on inputs, which React reports as a
        // hydration mismatch; only errors before any screenshot count.
        page.on("console", (m: { type(): string; text(): string }) => m.type() === "error" && !devOnly(m.text()) && (report.console as string[]).push(m.text().slice(0, 200)));
        await page.goto(`${BASE}/dev/galeri`);
        await page.getByRole("heading", { name: "Galeri Komponen" }).waitFor();
        if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
        (report.layout as Record<string, unknown>)[`${w}${zoom === 2 ? "@200%" : ""}`] = await page.evaluate(() => {
          const cs = getComputedStyle(document.querySelector("main button")!);
          return {
            overflowX: document.documentElement.scrollWidth - document.documentElement.offsetWidth,
            primaryHeight: Math.round(
              [...document.querySelectorAll("main button")].find((b) => b.textContent === "Terima Pembayaran")!.getBoundingClientRect().height,
            ),
            buttonBg: cs.backgroundColor,
            capsule: parseFloat(cs.borderRadius) >= 999,
            font: getComputedStyle(document.documentElement).fontFamily.split(",")[0],
            bodyPx: parseFloat(getComputedStyle(document.documentElement).fontSize),
            lang: document.documentElement.lang,
            badgesWithIcon: [...document.querySelectorAll("[data-slot=status-badge]")].every((b) => b.querySelector("svg") && b.textContent!.trim()),
          };
        });
        Object.assign((report.layout as Record<string, object>)[`${w}${zoom === 2 ? "@200%" : ""}`], await targets(page));
        if (zoom === 1 || w === 390) await page.screenshot({ path: `${OUT}/galeri-${w}${zoom === 2 ? "-200" : ""}.png`, fullPage: true });
        await page.close();
      }
    }
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${BASE}/dev/galeri`);
    await page.getByRole("button", { name: "Buka Lembar" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog", { name: "Ubah Jadwal" }).waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/galeri-sheet-390.png` });
    flow.push(["sheet opens by keyboard", true]);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    flow.push(["sheet closes with Escape, focus returns", (await page.evaluate(() => document.activeElement?.textContent)) === "Buka Lembar"]);
    flow.push(["accent failure shown", await page.getByRole("alert").filter({ hasText: "Kontras kurang" }).textContent()]);
    await page.getByLabel("Kode warna").fill("#0A6E86");
    flow.push(["accent ok", await page.getByText("Warna dapat dipakai.").isVisible()]);
    // Hover darkens the tint (never lighter).
    const btn = page.getByRole("button", { name: "Simpan" }).first();
    const before = await btn.evaluate((b: Element) => getComputedStyle(b).backgroundColor);
    await btn.hover();
    await page.waitForTimeout(250);
    const after = await btn.evaluate((b: Element) => getComputedStyle(b).backgroundColor);
    const lum = (c: string) => c.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number).reduce((a, v) => a + v, 0) * (c.startsWith("color(") ? 255 : 1); // color-mix computes to color(srgb 0..1)
    flow.push(["hover darker", lum(after) < lum(before), before, after]);
    // Radix writes data-state: the checked look must follow it (fill and thumb), by pointer and by keyboard.
    const paint = (role: "switch" | "checkbox") => page.getByRole(role).first().evaluate((e: Element) => {
      const thumb = e.querySelector("[data-slot=switch-thumb]");
      return { state: e.getAttribute("data-state"), bg: getComputedStyle(e).backgroundColor, x: thumb ? thumb.getBoundingClientRect().x - e.getBoundingClientRect().x : 0 };
    });
    const tint = await page.evaluate(() => { const p = document.createElement("i"); p.style.color = "var(--tint)"; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
    for (const role of ["switch", "checkbox"] as const) {
      const off = await paint(role);
      await page.getByRole(role).first().focus();
      await page.keyboard.press("Space");
      await page.waitForTimeout(300);
      const on = await paint(role);
      flow.push([`${role}: checked takes the tint, unchecked does not`, off.state === "unchecked" && on.state === "checked" && on.bg === tint && off.bg !== tint]);
      if (role === "switch") flow.push(["switch: thumb moves, unchecked track is visible", on.x > off.x + 8 && off.bg !== "rgba(0, 0, 0, 0)"]);
    }
    // Shared parts at phone width: the chosen tab is scrolled into view and the cut side fades; two segments share the track; a wrapped
    // label stays inside its button; a neutral status has no pencil.
    flow.push(["tabs: active in view, cut side marked", await page.getByRole("group", { name: "Banyak segmen" }).evaluate((row: HTMLElement) => {
      const r = row.getBoundingClientRect(), a = row.querySelector("[aria-current]")!.getBoundingClientRect();
      return row.scrollWidth > row.clientWidth && a.left >= r.left && a.right <= r.right && row.dataset.more === "start" && getComputedStyle(row).maskImage.includes("gradient");
    })]);
    // Text enlarged while the page is open: the chosen tab comes back into view, and the switch's track grows with its thumb.
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await page.waitForTimeout(300);
    flow.push(["200% text: active tab in view, switch keeps its track", await page.evaluate(() => {
      const row = document.querySelector('[aria-label="Banyak segmen"]')!, r = row.getBoundingClientRect(), a = row.querySelector("[aria-current]")!.getBoundingClientRect();
      const track = document.querySelector("[role=switch]")!.getBoundingClientRect(), thumb = document.querySelector("[data-slot=switch-thumb]")!.getBoundingClientRect();
      return a.left >= r.left - 1 && a.right <= r.right + 1 && thumb.width < track.width * 0.6 && thumb.height <= track.height;
    })]);
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await page.waitForTimeout(300);
    flow.push(["tabs: two segments fill their track, which is no wider than they are", await page.getByRole("group", { name: "Dua segmen" }).evaluate((row: HTMLElement) => {
      const [a, b] = [...row.children].map((e) => e.getBoundingClientRect().width);
      return row.scrollWidth <= row.clientWidth && a + b > row.clientWidth - 20;
    })]);
    flow.push(["button: wrapped label inside", await page.locator('[data-gallery="wrap"]').evaluate((b: HTMLElement) => b.scrollHeight <= b.clientHeight && b.clientHeight > 44)]);
    const closed = page.locator('[data-slot="disclosure"]').first();
    const turn = () => closed.locator("summary > svg").evaluate((e: Element) => getComputedStyle(e).rotate);
    const before2 = await turn();
    await closed.locator("summary").click();
    await page.waitForTimeout(200);
    flow.push(["disclosure: chevron turns", before2 === "none" && (await turn()) === "90deg"]);
    // Date and time field (GAPS N00): a time with a dot is kept, unreadable text stays with a message, a later correction clears it.
    const at = page.locator('[data-slot="datetime-input"]');
    const leave = async (text: string) => {
      await at.fill(text);
      await page.keyboard.press("Escape");
      await at.evaluate((e: HTMLElement) => e.blur());
      await page.waitForTimeout(200);
      return [await at.inputValue(), await page.locator('input[name="paid_at"]').inputValue(), await page.getByText("Tanggal dan jam tidak terbaca.").count()].join("|");
    };
    flow.push(["date and time: 10.00 is kept", (await leave("23/12/2026 10.00")) === "23 Des 2026, 10:00|2026-12-23T10:00|0"]);
    flow.push(["date and time: unreadable text stays, with a message", (await leave("besok pagi")).startsWith("besok pagi|") && (await at.getAttribute("aria-invalid")) === "true"]);
    flow.push(["date and time: corrected", (await leave("23/12/2026 11.30")) === "23 Des 2026, 11:30|2026-12-23T11:30|0"]);
    // Print layout: in print only the A4 document is left.
    await page.emulateMedia({ media: "print" });
    flow.push(["print: only the document", (await page.evaluate(() => document.body.innerText)).startsWith("Klinik Estetika Sintetis") && !(await page.getByRole("heading", { name: "Galeri Komponen" }).isVisible())]);
    await page.pdf({ path: `${OUT}/cetak-a4.pdf`, preferCSSPageSize: true });
    // Inside a dialog or a scroll box the document leaves it on paper: otherwise only its first page is printed.
    flow.push(["print: whole document from a dialog", await page.evaluate(() => {
      const doc = document.querySelector('[data-print="a4"]')!, home = doc.parentElement!, next = doc.nextSibling, box = document.createElement("div");
      box.style.cssText = "position:fixed;top:50%;transform:translateY(-50%);height:100px;max-height:100px;overflow:auto";
      document.body.append(box); box.append(doc);
      const c = getComputedStyle(box), whole = c.position === "static" && c.transform === "none" && c.overflow === "visible" && box.getBoundingClientRect().height >= doc.getBoundingClientRect().height;
      home.insertBefore(doc, next); box.remove();
      return whole;
    })]);
    await page.emulateMedia({ media: null });
    // Chart: a legend entry highlights its series on focus and keeps it on press; arrow keys walk the tooltip.
    const line = (n: number) => page.locator(`.recharts-line-curve[stroke="var(--chart-${n})"]`).evaluate((e: Element) => Number(getComputedStyle(e).opacity));
    const legend = page.getByRole("button", { name: "Uang masuk" });
    await legend.focus();
    await page.waitForTimeout(300);
    flow.push(["legend focus fades the other series", (await line(1)) === 1 && (await line(2)) < 0.5]);
    await page.keyboard.press("Enter");
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.waitForTimeout(300);
    flow.push(["legend press keeps the highlight", (await legend.getAttribute("aria-pressed")) === "true" && (await line(2)) < 0.5]);
    await legend.click();
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.waitForTimeout(300);
    flow.push(["second press clears it", (await line(2)) === 1]);
    await page.locator("svg.recharts-surface[tabindex]").first().focus();
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(300);
    flow.push(["tooltip by keyboard, Indonesian numbers", /3\.800\.000/.test(await page.locator(".recharts-tooltip-wrapper").innerText())]);
    await page.screenshot({ path: `${OUT}/galeri-chart-390.png` });
    // Overlay has no blur.
    await page.getByRole("button", { name: "Buka Lembar" }).click();
    await page.getByRole("dialog").waitFor();
    flow.push(["overlay has no blur", (await page.evaluate(() => getComputedStyle(document.querySelector("[data-vaul-overlay]")!).backdropFilter)) === "none"]);
    flow.push(["sheet open animation", await page.evaluate(() => {
      const d = document.querySelector("[data-vaul-drawer]")!;
      const cs = getComputedStyle(d);
      return { name: cs.animationName, duration: cs.animationDuration, timing: cs.animationTimingFunction };
    })]);
    // Measure the real close time from the running animation.
    await page.keyboard.press("Escape");
    flow.push(["sheet close duration ms", await page.evaluate(() => {
      const a = document.querySelector("[data-vaul-drawer]")?.getAnimations()[0];
      return a ? Number((a.effect as KeyframeEffect).getComputedTiming().duration) : null;
    })]);
    await page.close();
    const reduced = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    await reduced.goto(`${BASE}/dev/galeri`);
    await reduced.locator("svg.recharts-surface").first().waitFor(); // drawn after hydration: an earlier click is lost
    await reduced.getByRole("button", { name: "Buka Lembar" }).click();
    await reduced.getByRole("dialog").waitFor();
    flow.push(["reduced motion", await reduced.evaluate(() => {
      const d = getComputedStyle(document.querySelector("[data-vaul-drawer]")!);
      return { transform: d.transform, animation: d.animationName, duration: d.animationDuration };
    })]);
    // Own art (src/components/art): one reaction per hover or keyboard focus, nothing left running, none with reduced motion.
    const artRuns = () => [...document.getAnimations()].filter((x) => (x as CSSAnimation).animationName?.startsWith("art-"))
      .map((x) => (x.effect as KeyframeEffect).getComputedTiming().iterations);
    const areas = (p: typeof page) => p.locator("[data-gallery=art] button:has([data-art=icon])");
    await reduced.close();
    const still = await browser.newPage({ viewport: { width: 1180, height: 900 }, reducedMotion: "reduce" });
    await still.goto(`${BASE}/dev/galeri`);
    await areas(still).nth(6).hover();
    flow.push(["art: reduced motion runs no animation", (await still.evaluate(artRuns)).length === 0]);
    await still.close();
    const art = await browser.newPage({ viewport: { width: 1180, height: 900 } });
    await art.goto(`${BASE}/dev/galeri`);
    await areas(art).first().waitFor();
    await art.waitForTimeout(800);
    flow.push(["art: entrances end", (await art.evaluate(artRuns)).length === 0]);
    const once = (runs: unknown[]) => runs.length > 0 && runs.every((n) => n === 1);
    let hovered = 0;
    let focused = 0;
    const count = await areas(art).count();
    for (let i = 0; i < count; i++) {
      await areas(art).nth(i).hover();
      if (once(await art.evaluate(artRuns))) hovered++;
    }
    await art.mouse.move(0, 0);
    await areas(art).first().focus();
    for (let i = 1; i < count; i++) {
      await art.keyboard.press("Tab");
      if (once(await art.evaluate(artRuns))) focused++;
    }
    flow.push(["art: every area icon reacts once on hover", count > 0 && hovered === count]);
    flow.push(["art: every area icon reacts once on keyboard focus", focused === count - 1]);
    await art.close();
  } catch (e) {
    report.error = String(e).split("\n")[0];
    process.exitCode = 1; // HYG-010 C-01: a failed flow fails the runner (the report is kept)
  } finally {
    await browser.close();
  }
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
