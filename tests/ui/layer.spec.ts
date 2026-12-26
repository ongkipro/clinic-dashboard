// The colour, motion and depth layer in a browser, on /dev/galeri (no database, no sign-in): painted colours equal the ones derive()
// computes for eight accents, on <html> and on a wrapper; the chip slides; a press shrinks the button and not its press area; the plate
// of a tile never moves; reduced motion and forced colours; a second press never takes the next step of a row, nor the next patient.
// Runs only on request:
//   RUN_UI=1 BASE_URL=http://localhost:3200 PLAYWRIGHT_CORE=... node --experimental-strip-types tests/ui/layer.spec.ts
// Seed: none: renders /dev/galeri on `next dev`, no database (scripts/ui-run.sh starts it) — run: pnpm ui:run tests/ui/layer.spec.ts.
// With STATE_DIR=<folder> holding a Playwright storage state per role (owner-*.json, fo_cashier-*.json) also the real pages: fields, figures,
// chart, sheet, search, page changes, Shift+Tab, 200% text, widths and touch. It only reads: every POST is held back.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { derive } from "../../src/styles/tokens.ts";
import { reporter } from "./support/report.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  const URL = `${process.env.BASE_URL ?? "http://localhost:3912"}/dev/galeri`;
  const browser = await chromium.launch();
  const { check, watch, save } = reporter();
  const open = async (options = {}) => {
    const page = watch(await (await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options })).newPage());
    await page.goto(URL, { waitUntil: "networkidle" });
    return page;
  };
  try {
    let page = await open();
    await page.addStyleTag({ content: "html { transition: none !important; }" });
    const TOKEN = { "bg-grouped": "bgGrouped", rail: "bgGrouped", "frame-2": "frame2", "sidebar-hover": "sidebarHover", accent: "sidebarHover", pressed: "pressed", "surface-2": "surface2", muted: "surface2",
      separator: "separator", border: "separator", "tint-soft": "tintSoft", secondary: "tintSoft", "tint-select-hover": "tintSelectHover", "tint-select-active": "tintSelectActive", "tint-done": "tintDone",
      "tint-ink": "tintInk", "tint-pressed": "tintPressed", "tint-active": "tintActive", "chart-1": "sMain", "chart-2": "sCare", "chart-3": "sOffice", "chart-4": "sGoods",
      "f1 c-soft": "mainSoft", "f2 c-soft": "officeSoft", "f3 c-soft": "careSoft", "f4 c-soft": "goodsSoft", "f1 c-foot": "mainFoot", "f2 c-foot": "officeFoot", "f3 c-foot": "careFoot", "f4 c-foot": "goodsFoot",
      "f1 c-lit": "mainLit", "f2 c-lit": "officeLit", "f3 c-lit": "careLit", "f4 c-lit": "goodsLit" } as const;
    for (const accent of ["#0A6E86", "#A8325A", "#5B4BB7", "#1B5FAF", "#8A4A12", "#3F5E3A", "#000000", "#B42525"]) for (const where of ["html", "wrapper"]) {
      const painted: number[][] = await page.evaluate(([a, host, names]: [string, string, string[]]) => {
        const root = document.documentElement;
        const box = document.createElement("div");
        root.style.removeProperty("--tint");
        if (host === "html") root.style.setProperty("--tint", a);
        else box.setAttribute("style", `--tint:${a}`);
        document.body.append(box);
        const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
        const out = names.map((n) => {
          const [cls, token] = n.includes(" ") ? n.split(" ") : ["", n];
          const e = document.createElement("i");
          e.className = cls;
          e.style.backgroundColor = `var(--${token})`;
          box.append(e);
          c.fillStyle = getComputedStyle(e).backgroundColor;
          c.fillRect(0, 0, 1, 1);
          return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3);
        });
        box.remove();
        root.style.removeProperty("--tint");
        return out;
      }, [accent, where, Object.keys(TOKEN)]);
      const want = derive(accent);
      const off = Object.entries(TOKEN).filter(([, key], i) => [1, 3, 5].some((at, j) => Math.abs(parseInt(want[key].slice(at, at + 2), 16) - painted[i][j]) > 1));
      check(`painted = computed: ${accent} on ${where}`, off.length === 0, off);
    }

    const MENU = 'nav[aria-label="Contoh menu"]';
    const chipTop = () => page.evaluate((s: string) => parseFloat(getComputedStyle(document.querySelector(s)!, "::before").top), MENU);
    const goTo = (n: number) => page.evaluate(([s, i]: [string, number]) => {
      document.querySelector(`${s} [aria-current]`)!.removeAttribute("aria-current");
      document.querySelectorAll(`${s} a`)[i].setAttribute("aria-current", "page");
    }, [MENU, n]);
    const from = await chipTop();
    await goTo(4);
    await page.waitForTimeout(70);
    const during = await chipTop();
    await page.waitForTimeout(600);
    const to = await chipTop();
    check("the chip slides to the current row", from < during && during < to, [from, during, to]);

    const tile = page.locator(`${MENU} a`).nth(2).locator("[data-slot=tile]");
    await page.locator(`${MENU} a`).nth(2).scrollIntoViewIfNeeded();
    const at = await tile.boundingBox();
    await page.locator(`${MENU} a`).nth(2).hover();
    await page.waitForTimeout(120);
    check("one part of the icon moves", (await page.evaluate(() => document.getAnimations().filter((a) => (a as CSSAnimation).animationName === "art-react").length)) === 1);
    await page.waitForTimeout(500);
    check("its plate does not", JSON.stringify(at) === JSON.stringify(await tile.boundingBox()), [at, await tile.boundingBox()]);
    check("and is solid", (await tile.evaluate((e: Element) => getComputedStyle(e, "::before").opacity)) === "1");

    const next = page.getByRole("button", { name: "Langkah berikut" });
    const box = (await next.boundingBox())!;
    let presses = 0;
    await page.exposeFunction("pressed", () => presses++);
    await next.evaluate((e: Element) => e.addEventListener("click", () => (window as unknown as { pressed(): void }).pressed()));
    await page.mouse.move(box.x + 1, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(60);
    check("pressed: smaller in the same frame", (await next.evaluate((e: Element) => getComputedStyle(e).scale)) === "0.965");
    await page.mouse.up();
    await page.waitForTimeout(50);
    check("a press on its edge still counts", presses === 1, presses);

    page = await open({ reducedMotion: "reduce" });
    await goTo(4);
    await page.locator(`${MENU} a`).nth(2).hover();
    await page.waitForTimeout(40);
    const names: string[] = await page.evaluate(() => [...new Set(document.getAnimations().filter((a) => a.playState === "running").map((a) => (a as CSSTransition).transitionProperty ?? (a as CSSAnimation).animationName))]);
    check("reduced motion: only colour and opacity", names.every((n) => /color|opacity|fill|shadow/.test(n)), names);

    page = await open({ forcedColors: "active" });
    const forced = await page.evaluate((s: string) => {
      const row = getComputedStyle(document.querySelector(`${s} [aria-current]`)!);
      const plate = document.querySelector(`${s} [data-slot=tile]`)!;
      return { row: row.outlineStyle, edge: getComputedStyle(plate).borderTopWidth, fill: getComputedStyle(plate, "::before").display };
    }, MENU);
    check("forced colours: the chip and the tile have an edge", forced.row === "solid" && forced.edge === "1px" && forced.fill === "none", forced);

    // A row that is worked on. The list answers after 300 ms: the row leaves and the next patient comes to its place, or the next step does.
    for (const gap of [120, 350, 800, 1200, 1700]) {
      page = await open();
      for (const [list, one, two] of [["Belum datang", "Datang: 1", "Datang: 2"], ["Antrean contoh", "Mulai", "Selesai"]]) {
        const button = page.locator(`[aria-label="${list}"] button[type=submit]`).first();
        const state = () => page.locator(list === "Belum datang" ? "[data-slot=arrived]" : `[aria-label="${list}"] button`).innerText();
        await button.scrollIntoViewIfNeeded();
        await page.waitForTimeout(300);
        const b = (await button.boundingBox())!;
        const press = () => page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        await press();
        await page.waitForTimeout(gap);
        await press();
        await page.waitForTimeout(700);
        check(`${list}: a second press after ${gap} ms takes nothing`, (await state()) === one, await state());
        await page.waitForTimeout(1900);
        const after = (await page.locator(`[aria-label="${list}"] button[type=submit]`).first().boundingBox())!;
        check("  its place and height stay", after.y === b.y && after.height === b.height, [b, after]);
        await page.evaluate(() => document.body.append(document.createElement("span")));
        await page.waitForTimeout(60);
        check("  a change elsewhere does not start the rest again", (await page.locator("[data-rest]").count()) === 0);
        await press();
        await page.waitForTimeout(700);
        check("  a later press is received", (await state()) === two, await state());
      }
      await page.context().close();
    }
    // A board of WorkedRows (templates/worked-row.tsx): the server moves the patient to the other list; the row, its box and its focus stay, the
    // result takes no press, and the counts change with the answer.
    for (const by of ["mouse", "Enter"] as const) for (const gap of [120, 350, 800, 1200, 1700]) {
      page = await open();
      const board = page.locator('[data-gallery="papan"]');
      await board.scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      const row = () => page.evaluate(() => {
        const li = document.querySelector('[data-gallery="papan"] [data-work-id="Maya Contoh"]')!, button = li.querySelector("[data-work-step] button");
        const a = li.getBoundingClientRect(), b = button?.getBoundingClientRect();
        return {
          list: li.parentElement!.getAttribute("aria-label"), at: [...li.parentElement!.children].indexOf(li), row: [a.y, a.height], box: b && [b.x, b.y, b.width, b.height],
          word: button?.textContent, day: document.querySelector('[data-gallery="papan"] [data-slot="day-card"]')!.textContent, named: document.activeElement?.hasAttribute("data-work-name") ?? false,
          rest: document.querySelectorAll("[data-rest]").length,
        };
      });
      const near = (a?: number[], b?: number[]) => Boolean(a && b && a.every((x, i) => Math.abs(x - b[i]) < 0.6));
      const first = await row();
      const button = board.locator('[data-work-id="Maya Contoh"] button[type=submit]');
      const b = (await button.boundingBox())!;
      const press = () => (by === "mouse" ? page.mouse.click(b.x + b.width / 2, b.y + b.height / 2) : page.keyboard.press("Enter"));
      await button.focus();
      await press();
      await page.waitForTimeout(gap);
      await press();
      // The step comes back 1.6 s after the answer (300 ms): after Enter, which starts no time again, 1200 + 700 ms would be the moment itself.
      await page.waitForTimeout(by === "Enter" && gap === 1200 ? 300 : 700);
      const result = await row();
      // Enter goes to the name, which starts no time again: at the last gap the next step is there already, and not pressed
      const over = by === "Enter" && gap === 1700;
      check(`worked row, ${by}: a second press after ${gap} ms takes nothing`, result.day?.includes("1 sedang berjalan · 2 belum datang") && result.word === (over ? "Panggil" : "Tercatat"), result);
      check("  the result stands in the same box, the row in its place", (over || near(first.box, result.box)) && near(first.row, result.row) && result.list === first.list && result.at === first.at, [first, result]);
      check("  the focus is on the name", result.named, result);
      await page.waitForTimeout(1900);
      const next = await row();
      check("  the next step comes, the row still in its place", next.word === "Panggil" && near(first.row, next.row) && next.list === first.list && next.rest === 0, next);
      await board.locator('[data-work-id="Maya Contoh"] button[type=submit]').click();
      await page.waitForTimeout(2600);
      const last = await row();
      check("  a later press is received; with no further step its result stays", last.word === "Dipanggil" && last.day?.includes("1 dari 3"), last);
      await page.context().close();
    }
    page = await open();
    const step = page.locator('[aria-label="Antrean contoh"] button');
    await step.focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(700);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(700);
    check("Enter twice takes one step", (await step.innerText()) === "Mulai", await step.innerText());
    const calendar = page.locator('[aria-label="Isian tetap"]').getByRole("button", { name: "Buka kalender" }).first();
    await calendar.focus();
    const day = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.date);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    const days = [await day()];
    for (const key of ["ArrowRight", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowUp"]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(80);
      days.push(await day());
    }
    check("a calendar opened by key is walked with the arrows, over the edge of the month", days.join() === "2026-12-01,2026-12-02,2026-12-09,2026-12-02,2026-12-01,2026-11-24", days);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    const fold = page.locator('details[data-slot="disclosure"] > summary').first();
    await fold.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    const was = await fold.evaluate((e: Element) => (e.parentElement as HTMLDetailsElement).open);
    await fold.dblclick({ delay: 30 });
    await page.waitForTimeout(300);
    check("a double press on a folded part opens it", (await fold.evaluate((e: Element) => (e.parentElement as HTMLDetailsElement).open)) !== was);

    if (process.env.STATE_DIR) await signedIn(process.env.STATE_DIR);
    else console.log("STATE_DIR is not set: the real pages were not checked");
  } finally {
    await browser.close();
    save();
  }

  async function signedIn(dir: string) {
    const BASE = process.env.BASE_URL ?? "http://localhost:3912";
    const at = async (role: string, path: string, options = {}) => {
      const state = readdirSync(dir).find((f) => f.startsWith(`${role}-`) && f.endsWith(".json"));
      if (!state) throw new Error(`no storage state for ${role}`);
      const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: join(dir, state), ...options })).newPage();
      await page.route("**/*", (r: { request(): { method(): string; url(): string }; abort(): Promise<void>; fallback(): Promise<void> }) => (r.request().method() === "POST" && !/_next/.test(r.request().url()) ? r.abort() : r.fallback()));
      await page.goto(BASE + path, { waitUntil: "load", timeout: 60000 });
      await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => Object.keys(b).some((k) => k.startsWith("__reactProps"))), null, { timeout: 60000 });
      await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      await page.waitForTimeout(900);
      if (/\/(masuk|terkunci)($|\?)/.test(page.url())) throw new Error(`the session of ${role} has ended or is locked: ${path}`);
      return page;
    };
    type P = Awaited<ReturnType<typeof at>>;
    const box = (page: P, selector: string): Promise<string> => page.locator(selector).first().evaluate((e: Element) => {
      const b = e.getBoundingClientRect(), c = getComputedStyle(e);
      return [b.x, b.y + scrollY, b.width, b.height, c.borderRadius, c.borderTopWidth, c.fontSize, c.fontWeight].join();
    });

    // Fields: one box at rest, under the pointer and in focus
    for (const [role, path, selector] of [["owner", "/stok/item", 'main input[type="search"]'], ["fo_cashier", "/pasien/baru", "main input:not([type=hidden])"], ["fo_cashier", "/jadwal/baru", "main [role=combobox]"], ["owner", "/keuangan/ringkasan", '[data-slot="date-range-trigger"]']]) {
      const page = await at(role, path);
      const rest = await box(page, selector);
      await page.locator(selector).first().hover();
      await page.waitForTimeout(220);
      const hover = await box(page, selector);
      await page.locator(selector).first().focus();
      await page.waitForTimeout(220);
      check(`field keeps its box: ${path}`, rest === hover && hover === (await box(page, selector)), [rest, hover, await box(page, selector)]);
      await page.context().close();
    }

    // Figures, chart, sheet
    let page = await at("owner", "/ringkasan/owner");
    check("at most four coloured figure cards", (await page.locator(".figure:not(.f0)").count()) <= 4);
    const value = '[data-kpi="value"]';
    const still = await box(page, value);
    await page.locator(value).first().hover({ force: true }); // the link lies over the whole card
    await page.mouse.down();
    await page.waitForTimeout(150);
    check("a figure stands still while its card is pointed at and pressed", still === (await box(page, value)));
    await page.mouse.move(700, 5);
    await page.mouse.up();
    const second = () => page.locator('[data-slot="chart-reader"] li').nth(1).evaluate((e: Element) => Math.round(e.getBoundingClientRect().x));
    const column = await second();
    const slider = page.locator('[data-slot="chart-reader"] [role=slider]').first();
    const said = await slider.getAttribute("aria-valuetext");
    await slider.focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    check("the chart is read by key; the second figure keeps its place", (await slider.getAttribute("aria-valuetext")) !== said && (await second()) === column, [said, column]);

    const quick = page.locator('button[aria-label^="Rincian cepat"]').first();
    await quick.focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector('[data-slot="drawer-content"]');
    const title = () => page.locator('[data-slot="drawer-title"]').evaluate((e: Element) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].join(); });
    const first = await title();
    await page.waitForTimeout(700);
    check("sheet: its content is at its final place and size from the start", first === (await title()), [first, await title()]);
    check("sheet: the focus is in it", await page.locator('[data-slot="drawer-content"]').evaluate((e: Element) => e.contains(document.activeElement)));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    check("sheet: Escape gives the focus back", await quick.evaluate((e: Element) => e === document.activeElement));
    await quick.dblclick({ delay: 40 });
    await page.waitForTimeout(700);
    check("sheet: a double press opens it and does not close it", (await page.locator('[data-slot="drawer-content"]').count()) === 1);
    await page.keyboard.press("Escape");
    const month = page.locator("main:visible a", { hasText: "Bulan ini" }).first();
    const m = (await month.boundingBox())!;
    await page.mouse.click(m.x + m.width / 2, m.y + m.height / 2);
    await page.waitForTimeout(60);
    check("a press right after it closed is received", (await month.getAttribute("data-pressed")) !== null || /bulan/.test(page.url()));

    // Shift+Tab: a control stops under the header, not behind it
    await page.waitForTimeout(1500);
    await page.evaluate(() => { scrollTo(0, document.body.scrollHeight); [...document.querySelectorAll<HTMLElement>("main a, main button")].at(-1)!.focus(); });
    const hidden: string[] = [];
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press("Shift+Tab");
      await page.waitForTimeout(30);
      const under = await page.evaluate(() => {
        const e = document.activeElement!;
        const b = e.getBoundingClientRect(), h = document.querySelector('[data-slot="shell-header"]')!.getBoundingClientRect();
        return e.closest("main") && b.top < h.bottom - 1 && b.bottom > 0 ? (e.textContent || e.tagName).slice(0, 30) : "";
      });
      if (under) hidden.push(under);
    }
    check("Shift+Tab: nothing in focus behind the header", hidden.length === 0, hidden);

    // Two quick page changes, and the search
    const menu = (href: string) => page.locator(`[data-slot="sidebar-container"] a[href="${href}"]`);
    await page.goto(`${BASE}/persetujuan`, { waitUntil: "load" });
    await page.waitForTimeout(900);
    await menu("/ringkasan/owner").click({ noWaitAfter: true });
    await page.waitForTimeout(40);
    await page.keyboard.press("Control+k");
    await page.waitForTimeout(300);
    await page.keyboard.type("Log Audit");
    await page.waitForTimeout(250);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(60);
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/audit$/, { timeout: 40000 });
    await page.waitForTimeout(1200);
    check("two quick page changes end on the second; Enter twice in the search presses nothing", /\/audit$/.test(page.url()) && (await page.evaluate(() => document.querySelectorAll('[role="dialog"]').length)) === 0 && (await page.evaluate(() => document.activeElement!.id)) === "konten", [page.url(), await page.evaluate(() => document.activeElement!.outerHTML.slice(0, 80))]);
    check("one chip, on the page that is open", (await page.locator('[data-slot="sidebar-container"] [data-here]').count()) === 1 && !(await page.evaluate(() => document.documentElement.hasAttribute("data-going"))));
    await page.context().close();

    // Widths, 200% text and touch: each page once per size
    const PAGES = [["owner", "/ringkasan/owner"], ["owner", "/stok/item"], ["owner", "/pengaturan"], ["fo_cashier", "/hari-ini"], ["fo_cashier", "/kasir"], ["fo_cashier", "/pasien/baru"]];
    for (const [role, path] of PAGES) {
      page = await at(role, path);
      const wide: string[] = [];
      for (const width of [320, 390, 768, 820, 1024, 1180, 1280, 1440, 1920, 2560]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(120);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth);
        if (over > 0) wide.push(`${width}: ${over}`);
      }
      await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      for (const width of [390, 820, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(200);
        const bad: string[] = await page.evaluate(() => {
          const out = document.documentElement.scrollWidth > document.documentElement.offsetWidth ? ["sideways"] : [];
          for (const e of document.querySelectorAll<HTMLElement>("main button, main h1, main h2, main [data-slot=badge], main [data-kpi=value]")) {
            if (e.checkVisibility() && getComputedStyle(e).overflowX === "hidden" && getComputedStyle(e).textOverflow !== "ellipsis" && e.scrollWidth > e.clientWidth + 2) out.push(`cut: ${e.textContent!.slice(0, 24)}`);
          }
          return out;
        });
        wide.push(...bad.map((b) => `200% ${width}: ${b}`));
      }
      check(`${path}: no sideways scroll at ten widths, nothing cut at 200% text`, wide.length === 0, wide);
      await page.context().close();
      for (const width of [390, 820, 1180]) {
        page = await at(role, path, { viewport: { width, height: 844 }, hasTouch: true, isMobile: true });
        const small: string[] = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("header button, header a, nav a, nav button, main button, main a, main summary")]
          .filter((e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !(e as HTMLButtonElement).disabled && getComputedStyle(e).display !== "inline" && !e.closest('[aria-hidden="true"]') && e.getAttribute("href") !== "#konten")
          .flatMap((e) => {
            const b = e.getBoundingClientRect(), a = getComputedStyle(e, "::after");
            const more = (side: "top" | "right" | "bottom" | "left") => (a.content !== "none" && a.position === "absolute" ? Math.max(0, -parseFloat(a[side]) || 0) : 0);
            const [w, h] = [b.width + more("left") + more("right"), b.height + more("top") + more("bottom")];
            return w < 43.5 || h < 43.5 ? [`${(e.innerText || e.ariaLabel || "").slice(0, 20)} ${Math.round(w)}x${Math.round(h)}`] : [];
          }));
        check(`${path}: touch targets of 44 px at ${width}`, small.length === 0, small);
        await page.context().close();
      }
    }

    page = await at("owner", "/ringkasan/owner", { reducedMotion: "reduce" });
    await page.locator('[data-slot="sidebar-container"] button', { hasText: "Kasir" }).first().click();
    await page.locator('button[aria-label^="Rincian cepat"]').first().click();
    await page.waitForTimeout(40);
    const moving: string[] = await page.evaluate(() => [...new Set(document.getAnimations().filter((a) => a.playState === "running" && a.timeline === document.timeline).flatMap((a) => (a as CSSTransition).transitionProperty ?? (a.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k))))]);
    check("reduced motion on a real page: only colour and opacity", !moving.some((n) => /translate|scale|rotate|transform|clip|^(top|left|width|height|inset)/i.test(n)), moving);
    await page.context().close();
  }
}
