// HYG-AUDIT-36 browser evidence (BILL-19, NEEDS-REVIEW #7): the receipt page /kasir/struk/<id> under print emulation at
// the width of a 58 mm and an 80 mm thermal roll and of A4. In each: no horizontal overflow (document and every element
// of the receipt inside the page), the app chrome (sidebar, header, tab bar) and the screen-only parts of the page
// (title, buttons, note) are not printed, and the receipt text box fits the head's printable width (48 / 72 mm) or the
// 80 mm slip on A4. A PDF of each width is saved for the reviewer. The ?lebar=58|80 hook (data-lebar on the receipt
// section) is checked too: forced on A4 paper, the text box is 48 / 72 mm with no overflow.
// Runs on request against a running build with the demo accounts (synthetic data only):
//   RUN_UI=1 BASE_URL=... DEMO_CREDENTIALS_FILE=... [STRUK_PATH=/kasir/struk/<id>] [STRUK_ROLE=fo_cashier]
//   [TRUSTED_IP_HEADER=x-real-ip] PLAYWRIGHT_CORE=... node tests/ui/struk-print.spec.ts out-dir
// Seed: tests/ui/seeds/pasien-360.seed.ts — run: pnpm ui:run tests/ui/struk-print.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
  evaluate<T, A>(f: (a: A) => T, a: A): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>;
  emulateMedia(o: { media: "print" | "screen" }): Promise<void>; pdf(o: object): Promise<unknown>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const BASE = process.env.BASE_URL!;
  const OUT = process.argv[2];
  const ROLE = process.env.STRUK_ROLE ?? "fo_cashier";
  mkdirSync(OUT, { recursive: true });
  const accounts = JSON.parse(readFileSync(process.env.DEMO_CREDENTIALS_FILE!, "utf8")).accounts as { role: string; email: string; password: string; totpSecret?: string }[];
  const report: Record<string, unknown> = { widths: {}, flow: [], console: [] };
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
  async function signIn(page: Page) {
    const acc = accounts.find((a) => a.role === ROLE)!;
    await page.goto(`${BASE}/masuk`, { waitUntil: "load" });
    await page.fill("#email", acc.email);
    await page.fill("#password", acc.password);
    await Promise.all([page.waitForURL((u) => u.pathname !== "/" && !/^\/masuk/.test(u.pathname), { timeout: 20_000 }), page.click("button[type=submit]")]);
    for (let i = 0; i < 2 && /\/verifikasi$/.test(new URL(page.url()).pathname); i++) {
      const ms = Date.now() % 30_000;
      if (ms > 26_000) await page.waitForTimeout(30_500 - ms);
      await page.fill("#code", totp(acc.totpSecret!));
      await Promise.all([page.waitForURL((u) => u.pathname !== "/" && !/\/verifikasi$/.test(u.pathname), { timeout: 15_000 }).catch(() => {}), page.click("button[type=submit]")]);
    }
    await page.waitForLoadState("load");
    return !/\/(masuk|verifikasi|aktifkan-2fa|terkunci)$/.test(new URL(page.url()).pathname);
  }
  const settle = async (page: Page) => {
    for (let i = 0; i < 40; i++) {
      if (await page.evaluate(() => !!document.querySelector("main") && !document.querySelector("[data-slot=skeleton], .animate-pulse"), null)) break;
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(300);
  };
  const links = (page: Page, prefix: string) =>
    page.evaluate((p) => [...document.querySelectorAll<HTMLAnchorElement>(`main a[href^='${p}']`)].map((a) => a.getAttribute("href")!), prefix);

  // CSS px per mm at 96 dpi; print emulation lays the page out at the viewport width (the paper width, margin 0).
  const px = (mm: number) => Math.round((mm * 96) / 25.4);
  const PAPERS: { key: string; mm: number; box: number; pdf: { width: string; height: string } }[] = [
    { key: "58", mm: 58, box: 48, pdf: { width: "58mm", height: "200mm" } },
    { key: "80", mm: 80, box: 72, pdf: { width: "80mm", height: "200mm" } },
    { key: "a4", mm: 210, box: 80, pdf: { width: "210mm", height: "297mm" } },
  ];

  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { [process.env.TRUSTED_IP_HEADER ?? "x-real-ip"]: "198.51.100.36" } });
    const page: Page = await ctx.newPage();
    page.on("console", (m) => { if (m.type() === "error") (report.console as string[]).push(m.text().slice(0, 200)); });
    flow.push([`${ROLE} sign-in`, await signIn(page)]);

    // One receipt: STRUK_PATH, else a struk link on /kasir or on one of its first tagihan pages.
    let struk = process.env.STRUK_PATH ?? null;
    if (!struk) {
      await page.goto(`${BASE}/kasir`, { waitUntil: "load" });
      await settle(page);
      struk = (await links(page, "/kasir/struk/"))[0] ?? null;
      const bills = (await links(page, "/kasir/")).filter((h) => /^\/kasir\/[0-9a-f-]{36}$/.test(h)).slice(0, 8);
      for (const b of bills) {
        if (struk) break;
        await page.goto(`${BASE}${b}`, { waitUntil: "load" });
        await settle(page);
        struk = (await links(page, "/kasir/struk/")).find((h) => !h.endsWith("/pdf")) ?? null;
      }
    }
    flow.push(["receipt found", struk ?? false]);
    if (!struk) throw new Error("no receipt: set STRUK_PATH");

    await page.emulateMedia({ media: "print" });
    const measure = (boxMm: number) =>
      page.evaluate((box) => {
        const sec = document.querySelector<HTMLElement>("section[data-print='struk']");
        const shown = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].filter((e) => e.getClientRects().length > 0 && getComputedStyle(e).display !== "none").length;
        const r = sec?.getBoundingClientRect();
        const pre = sec?.querySelector("pre");
        const mm = (v: number) => Math.round(((v * 25.4) / 96) * 10) / 10;
        // Text box: the section's content box (its padding is the blank edge of the roll).
        const cs = sec ? getComputedStyle(sec) : null;
        const content = r && cs ? r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) : 0;
        const outside = sec ? [...sec.querySelectorAll<HTMLElement>("*")].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > innerWidth + 0.5 || b.left < -0.5); }).length : -1;
        return {
          found: !!sec,
          overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
          sectionOverflow: sec ? Math.max(0, sec.scrollWidth - sec.clientWidth) : -1,
          preOverflow: pre ? Math.max(0, pre.scrollWidth - pre.clientWidth) : -1,
          outside,
          textBoxMm: mm(content),
          fitsBox: mm(content) <= box + 0.5,
          sectionLeftMm: r ? mm(r.left) : null,
          chrome: shown("[data-slot='sidebar-container'], [data-slot='shell-header'], nav[aria-label='Tab']"),
          screenOnly: shown("main > h1, main a[href$='/pdf']"),
          lebar: sec?.dataset.lebar ?? null,
        };
      }, boxMm);

    for (const p of PAPERS) {
      await page.setViewportSize({ width: px(p.mm), height: 1200 });
      await page.goto(`${BASE}${struk}`, { waitUntil: "load" });
      await settle(page);
      const m = await measure(p.box);
      (report.widths as Record<string, unknown>)[p.key] = m;
      flow.push([`print ${p.key}: receipt rendered`, m.found]);
      flow.push([`print ${p.key}: no horizontal overflow (page, receipt, any receipt line)`, m.overflowX === 0 && m.sectionOverflow === 0 && m.preOverflow === 0 && m.outside === 0]);
      flow.push([`print ${p.key}: text box ${m.textBoxMm} mm ≤ ${p.box} mm`, m.fitsBox]);
      flow.push([`print ${p.key}: no app chrome, no screen-only parts`, m.chrome === 0 && m.screenOnly === 0]);
      await page.screenshot({ path: `${OUT}/print-${p.key}.png`, fullPage: true });
      await page.pdf({ path: `${OUT}/struk-${p.key}.pdf`, ...p.pdf, preferCSSPageSize: false, printBackground: true });

      // Forced width (?lebar=58|80) on A4 paper.
      if (p.key !== "a4") {
        await page.setViewportSize({ width: px(210), height: 1200 });
        await page.goto(`${BASE}${struk}?lebar=${p.key}`, { waitUntil: "load" });
        await settle(page);
        const f = await measure(p.box);
        (report.widths as Record<string, unknown>)[`lebar-${p.key}`] = f;
        flow.push([`?lebar=${p.key} sets data-lebar`, f.lebar === p.key]);
        flow.push([`?lebar=${p.key} on A4: text box ${f.textBoxMm} mm = ${p.box} mm, no overflow`, Math.abs(f.textBoxMm - p.box) <= 0.5 && f.overflowX === 0 && f.outside === 0]);
      }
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
