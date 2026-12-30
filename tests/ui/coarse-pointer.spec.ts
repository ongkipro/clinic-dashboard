// HYG-AUDIT-16 browser evidence (NFR-4, DEC-138 (9), DESIGN.md Spacing): on a coarse pointer (touch tablet, 820 px)
// every visible interactive control on seven representative clinic pages has a hit area of at least 44 × 44 px; with a
// fine pointer (mouse, 1440 px) the DEC-135 desktop precision stays (36 px fields and buttons, 32 px toolbar chips and the search of a list's toolbar).
// Hit area = the control's box, grown by an absolutely positioned ::before/::after (the checkbox pattern); a native
// checkbox or radio is measured by its <label>. Inline text links inside a sentence are exempt (WCAG 2.5.8 "inline").
// Runs on request against a running build with the demo accounts (synthetic data only):
//   RUN_UI=1 BASE_URL=... DEMO_CREDENTIALS_FILE=... [TRUSTED_IP_HEADER=x-real-ip] PLAYWRIGHT_CORE=... node tests/ui/coarse-pointer.spec.ts out-dir
// Seed: tests/ui/seeds/pasien-360.seed.ts — run: pnpm ui:run tests/ui/coarse-pointer.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

type Page = {
  goto(u: string, o?: object): Promise<unknown>; waitForURL(u: RegExp | ((u: URL) => boolean), o?: object): Promise<void>; waitForTimeout(ms: number): Promise<void>;
  url(): string; fill(s: string, v: string): Promise<void>; click(s: string): Promise<void>; waitForLoadState(s: string): Promise<void>;
  evaluate<T, A>(f: (a: A) => T | Promise<T>, a: A): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; close(): Promise<void>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  getByLabel(t: string): { fill(v: string): Promise<void>; textContent(): Promise<string | null> };
  getByRole(r: string, o: { name: string }): { click(): Promise<void> };
  locator(s: string): { count(): Promise<number>; first(): { click(): Promise<void> } };
};

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const BASE = process.env.BASE_URL!;
  const OUT = process.argv[2];
  mkdirSync(OUT, { recursive: true });
  const accounts = JSON.parse(readFileSync(process.env.DEMO_CREDENTIALS_FILE!, "utf8")).accounts as { role: string; email: string; password: string; totpSecret?: string }[];
  const report: Record<string, unknown> = { coarse: {}, fine: {}, flow: [], console: [] };
  const flow = report.flow as [string, unknown][];

  function totp(secret: string): string {
    const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const bits = [...secret.replace(/=+$/, "").toUpperCase()].map((c) => a.indexOf(c).toString(2).padStart(5, "0")).join("");
    const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
    const ctr = Buffer.alloc(8);
    ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
    const m = createHmac("sha1", key).update(ctr).digest();
    const o = m[m.length - 1] & 15;
    return String((((m[o] & 0x7f) << 24) | (m[o + 1] << 16) | (m[o + 2] << 8) | m[o + 3]) % 1e6).padStart(6, "0");
  }

  async function signIn(page: Page, role: string) {
    const acc = accounts.find((a) => a.role === role)!;
    await page.goto(`${BASE}/masuk`, { waitUntil: "load" });
    await page.fill("#email", acc.email);
    await page.fill("#password", acc.password);
    await Promise.all([page.waitForURL((u) => u.pathname !== "/" && !u.pathname.startsWith("/masuk"), { timeout: 20_000 }), page.click("button[type=submit]")]);
    for (let i = 0; i < 2 && /\/verifikasi$/.test(new URL(page.url()).pathname); i++) {
      const ms = Date.now() % 30_000;
      if (ms > 26_000) await page.waitForTimeout(30_500 - ms);
      await page.fill("#code", totp(acc.totpSecret!));
      await Promise.all([page.waitForURL((u) => u.pathname !== "/" && !/\/verifikasi$/.test(u.pathname), { timeout: 15_000 }).catch(() => {}), page.click("button[type=submit]")]);
    }
    await page.waitForLoadState("load");
    // HYG-AUDIT-70: the runner's seed accounts (pasien-360 credentials.json) have no TOTP yet, so an owner or doctor lands on
    // "/" and is sent to /aktifkan-2fa (DEC-135 role 2FA). Enrol there and keep the secret, so the role's second context
    // passes /verifikasi above. Without this every page below measured the enrolment form, not the clinic page.
    if (!acc.totpSecret) {
      // sign-in passes /masuk/dipulihkan and "/" before the gate or the landing page
      await page.waitForURL((u) => u.pathname !== "/" && !u.pathname.startsWith("/masuk"), { timeout: 20_000 }).catch(() => {});
      if (/\/aktifkan-2fa$/.test(new URL(page.url()).pathname)) {
        await page.getByLabel("Kata sandi").fill(acc.password);
        await page.getByRole("button", { name: "Lanjut" }).click();
        acc.totpSecret = (await page.getByLabel("Kunci autentikator").textContent())!.trim();
        await page.getByLabel("Masukkan kode 6 digit").fill(totp(acc.totpSecret));
        await page.getByRole("button", { name: "Aktifkan" }).click();
        await page.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
        await Promise.all([page.waitForURL((u) => u.pathname !== "/" && !/\/aktifkan-2fa$/.test(u.pathname), { timeout: 20_000 }), page.getByRole("button", { name: "Selesai" }).click()]);
        await page.waitForLoadState("load");
      }
    }
    return !/\/(masuk|verifikasi|aktifkan-2fa|terkunci)$/.test(new URL(page.url()).pathname);
  }

  // Every visible interactive control on the page (shell included) with its hit area.
  const hits = (page: Page) =>
    page.evaluate(() => {
      const sel = "a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=tab], [role=combobox], [role=checkbox], [role=radio], [role=switch], [tabindex]:not([tabindex='-1'])";
      const out: { what: string; h: number; w: number }[] = [];
      for (const e of document.querySelectorAll<HTMLElement>(sel)) {
        if (e.closest("[aria-hidden=true], [inert], .sr-only")) continue;
        if (e.closest("details:not([open])") && !e.closest("summary")) continue; // not on the screen, though Chrome gives it a box (as in support/layout.ts)
        const r0 = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        if (r0.width === 0 || r0.height === 0 || cs.visibility === "hidden" || (e as HTMLInputElement).disabled) continue;
        if (r0.right <= 0 || r0.left >= innerWidth) continue; // off-screen until focused (skip link)
        // Inline text links inside running text are exempt (WCAG 2.5.8 inline exception).
        if (e.tagName === "A" && cs.display === "inline" && (e.parentElement?.textContent ?? "").trim().length > (e.textContent ?? "").trim().length + 20) continue;
        const input = e as HTMLInputElement;
        const box = ["checkbox", "radio"].includes(input.type) && input.closest("label") ? input.closest("label")! : e;
        const r = box.getBoundingClientRect();
        let [top, left, bottom, right] = [r.top, r.left, r.bottom, r.right];
        for (const p of ["::before", "::after"]) {
          const ps = getComputedStyle(box, p);
          if (ps.content === "none" || ps.position !== "absolute") continue;
          const px = (v: string) => (v.endsWith("px") ? parseFloat(v) : 0);
          top = Math.min(top, r.top + px(ps.top));
          bottom = Math.max(bottom, r.bottom - px(ps.bottom));
          left = Math.min(left, r.left + px(ps.left));
          right = Math.max(right, r.right - px(ps.right));
        }
        const name = (e.getAttribute("aria-label") || e.textContent || input.placeholder || input.name || "").trim().replace(/\s+/g, " ").slice(0, 40);
        out.push({ what: `${e.tagName.toLowerCase()}${e.dataset.slot ? `[${e.dataset.slot}]` : ""}${input.type && e.tagName === "INPUT" ? `[${input.type}]` : ""} "${name}"`, h: Math.round(bottom - top), w: Math.round(right - left) });
      }
      return out;
    }, null);

  const browser = await chromium.launch();
  try {
    // Coarse pointer: touch tablet at 820 (above the 768 px compact breakpoint, so only pointer: coarse makes it 44 px).
    // Owner for the operational pages, the doctor for one clinical examination (/pemeriksaan/<visit>).
    // Each context signs in from its own synthetic client IP so the sign-in rate limit does not pool them.
    let ip = 10;
    const headers = () => ({ [process.env.TRUSTED_IP_HEADER ?? "x-real-ip"]: `198.51.100.${ip++}` });
    const pair = async (role: string) => {
      const touch = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, extraHTTPHeaders: headers() });
      const mouse = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: headers() });
      const tp: Page = await touch.newPage();
      const mp: Page = await mouse.newPage();
      for (const p of [tp, mp]) p.on("console", (m) => { if (m.type() === "error") (report.console as string[]).push(m.text().slice(0, 200)); });
      flow.push([`${role} touch sign-in`, await signIn(tp, role)]);
      flow.push([`${role} mouse sign-in`, await signIn(mp, role)]);
      return { tp, mp };
    };
    // Wait for streamed content: the loading skeleton gone and the page's main region rendered.
    const settle = async (page: Page) => {
      for (let i = 0; i < 40; i++) {
        const ready = await page.evaluate(() => !!document.querySelector("main") && !document.querySelector("[data-slot=skeleton], .animate-pulse"), null);
        if (ready) break;
        await page.waitForTimeout(250);
      }
      await page.waitForTimeout(300);
    };
    // The filters of a list stand in a closed panel (scaled down while it is shut): open it as a person does.
    const openPanel = async (page: Page) => {
      const panel = page.locator("main:visible details:not([open]):has([data-slot=select-trigger], [data-slot=combobox-trigger]) > summary");
      if (!(await panel.count())) return false;
      await panel.first().click();
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))).then(() => null), null);
      return true;
    };
    const owner = await pair("owner");
    const doctor = await pair("doctor");
    flow.push(["touch: matchMedia(pointer: coarse)", await owner.tp.evaluate(() => matchMedia("(pointer: coarse)").matches, null)]);
    flow.push(["mouse: matchMedia(pointer: fine)", await owner.mp.evaluate(() => matchMedia("(pointer: fine)").matches, null)]);

    // One clinical examination to open: EXAM_PATH, else the first /pemeriksaan/<id> link on the doctor's queue.
    await doctor.tp.goto(`${BASE}/pemeriksaan`, { waitUntil: "load" });
    await settle(doctor.tp);
    const exam = process.env.EXAM_PATH ?? (await doctor.tp.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>("main a[href^='/pemeriksaan/']")].map((a) => a.getAttribute("href")).find((h) => /^\/pemeriksaan\/[0-9a-f-]{8,}/.test(h ?? "")) ?? null, null));
    flow.push(["exam page found", exam ?? false]);
    const pages: [string, { tp: Page; mp: Page }][] = [["/ringkasan/owner", owner], ["/hari-ini", owner], ["/kasir", owner], ...(exam ? [[exam, doctor] as [string, { tp: Page; mp: Page }]] : []), ["/stok", owner], ["/pengaturan/umum", owner], ["/pasien", owner]];

    for (const [path, { tp, mp }] of pages) {
      const key = path.replace(/^\//, "").replace(/\//g, "_").slice(0, 40);
      await tp.goto(`${BASE}${path}`, { waitUntil: "load" });
      await settle(tp);
      const c = await hits(tp);
      const small = c.filter((x) => x.h < 44 || x.w < 44);
      (report.coarse as Record<string, unknown>)[path] = { landed: new URL(tp.url()).pathname, controls: c.length, under44: small };
      flow.push([`coarse 820 ${path}: ${c.length} controls, none under 44 px`, c.length > 0 && small.length === 0]);
      await tp.screenshot({ path: `${OUT}/coarse-820-${key}.png`, fullPage: true });
      // Open the first select/combobox at 820 (a popover, not the < 768 px sheet): its rows are 44 px tall too.
      const trigger = "main:visible :is([data-slot=select-trigger], [data-slot=combobox-trigger]):visible";
      // The fields of a closed filter panel are measured too.
      if (await openPanel(tp)) {
        const open = await hits(tp);
        const low = open.filter((x) => x.h < 44 || x.w < 44);
        Object.assign((report.coarse as Record<string, object>)[path], { filterOpen: { controls: open.length, under44: low } });
        flow.push([`coarse 820 ${path}: ${open.length} controls with the filter open, none under 44 px`, open.length > c.length && low.length === 0]);
      }
      if (await tp.locator(trigger).count()) {
        await tp.locator(trigger).first().click();
        await tp.waitForTimeout(400);
        const rows = await tp.evaluate(() => [...document.querySelectorAll("[data-slot=popover-content], [data-slot=select-content]")].flatMap((c) => [...c.querySelectorAll("[role=option], button")]).map((e) => Math.round(e.getBoundingClientRect().height)).filter((v) => v > 0), null);
        (report.coarse as Record<string, Record<string, unknown>>)[path].popoverRows = rows;
        flow.push([`coarse 820 ${path}: popover rows ≥ 44 px`, rows.length > 0 && rows.every((v) => v >= 44)]);
        await tp.screenshot({ path: `${OUT}/coarse-820-${key}-popover.png` });
      }

      await mp.goto(`${BASE}${path}`, { waitUntil: "load" });
      await settle(mp);
      await openPanel(mp);
      // Fine pointer keeps DEC-135 precision: fields 36 px (clinical 52 px), the search in a list's toolbar 32 px (DESIGN.md, List page order), buttons at most 40 px, shell menu rows 32 px
      // (a two-line menu label wraps taller, so the shortest row is checked).
      // Only the current page's group starts open (UX4D-03), and a page outside the role's menu has none: open the first group.
      if (await mp.evaluate(() => !document.querySelector("nav[aria-label='Menu utama'] section a[href]"), null)) await mp.click("nav[aria-label='Menu utama'] section > button");
      const f = await mp.evaluate(() => {
        // the search row of a ListPage, and the same row of Pasien, which stands in its filter form
        const search = "main :is([data-slot=list-toolbar] > form[role=search], form[aria-label='Cari pasien']) [data-slot=form-input][type=search]";
        const h = (sel: string, not = "") => [...document.querySelectorAll(sel)].filter((e) => !not || !e.matches(not)).map((e) => Math.round(e.getBoundingClientRect().height)).filter((v) => v > 0);
        return {
          fields: h("main :is([data-slot=input], [data-slot=form-input], [data-slot=select-trigger], [data-slot=combobox-trigger], [data-slot=native-select], [data-slot=form-date-wrapper], [data-slot=date-range-trigger])", search),
          search: h(search),
          buttons: h("main [data-slot=button]"),
          menu: h("nav[aria-label='Menu utama'] a[href]"),
          coarse: matchMedia("(pointer: coarse)").matches,
        };
      }, null);
      (report.fine as Record<string, unknown>)[path] = f;
      flow.push([`fine 1440 ${path}: fields 36 px, search of the list 32 px, buttons ≤ 40 px, menu 32 px`, !f.coarse && f.fields.every((v) => v === 36 || v === 52) && f.search.every((v) => v === 32) && (!["/stok", "/pasien"].includes(path) || f.search.length === 1) && f.buttons.every((v) => v <= 40) && f.menu.length > 0 && Math.min(...f.menu) === 32]);
      await mp.screenshot({ path: `${OUT}/fine-1440-${key}.png` });
    }
  } catch (e) {
    report.error = String((e as Error).message).split("\n")[0].slice(0, 300);
  } finally {
    await browser.close();
    writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  }
  const bad = flow.filter(([, v]) => v === false || v === null);
  console.log(JSON.stringify({ flows: flow.length, bad, error: report.error ?? null, console: (report.console as string[]).length }));
  if (bad.length || report.error) process.exitCode = 1;
}
