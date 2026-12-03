// HYG-AUDIT-34 browser evidence (PR-49, UX-29, NEEDS-REVIEW #3): the Profil Pasien 360° tabs for the doctor, FO/cashier and owner at
// 390 (touch), 820, 1180 and 1440 (mouse), each also at 200 % text (HYG-AUDIT-39, REVIEW-Q6 M2: no horizontal scroll). Done when: every tab shows rows or a truthful empty line (no "belum ditampilkan" placeholder); the
// doctor gets Rekam Medis and Resep but no Tagihan or Komunikasi; FO and owner get Tagihan and Komunikasi but no Rekam Medis, Resep
// or any clinical label (Asesmen, ICD-10, Rencana); one prominent (filled) action at most; no horizontal scroll; at 390 touch every
// control in <main> is at least 44 px tall (inline links in running text exempt, WCAG 2.5.8); no console error.
// Runs on request against a running build with the demo accounts (synthetic data only):
//   RUN_UI=1 BASE_URL=... DEMO_CREDENTIALS_FILE=... [PATIENT_ID=<uuid>] [TRUSTED_IP_HEADER=x-real-ip] PLAYWRIGHT_CORE=... node tests/ui/pasien-360.spec.ts out-dir
// Without PATIENT_ID the first /pasien/<id> link the owner sees on Daftar Pasien is used.
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

type Page = {
  goto(u: string, o?: object): Promise<unknown>; waitForURL(u: RegExp | ((u: URL) => boolean), o?: object): Promise<void>; waitForTimeout(ms: number): Promise<void>; addStyleTag(o: { content: string }): Promise<unknown>;
  url(): string; fill(s: string, v: string): Promise<void>; click(s: string): Promise<void>; waitForLoadState(s: string): Promise<void>;
  waitForSelector(s: string): Promise<unknown>;
  evaluate<T, A>(f: (a: A) => T, a: A): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const BASE = process.env.BASE_URL!;
  const OUT = process.argv[2];
  mkdirSync(OUT, { recursive: true });
  const accounts = JSON.parse(readFileSync(process.env.DEMO_CREDENTIALS_FILE!, "utf8")).accounts as { role: string; email: string; password: string; totpSecret?: string }[];
  const report: Record<string, unknown> = { pages: {}, flow: [], console: [] };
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
    await Promise.all([page.waitForURL((u) => !/\/masuk$/.test(u.pathname), { timeout: 20_000 }), page.click("button[type=submit]")]);
    for (let i = 0; i < 2 && /\/verifikasi$/.test(new URL(page.url()).pathname); i++) {
      const ms = Date.now() % 30_000;
      if (ms > 26_000) await page.waitForTimeout(30_500 - ms);
      await page.fill("#code", totp(acc.totpSecret!));
      await Promise.all([page.waitForURL((u) => !/\/verifikasi$/.test(u.pathname), { timeout: 15_000 }).catch(() => {}), page.click("button[type=submit]")]);
    }
    // A clinical account without an authenticator (a seeded browser-check account, not a demo one) enrols here once; the secret is
    // kept so the next sign-in of that role goes through /verifikasi. The enrolment gate shows on the first staff page, not on "/".
    if (!acc.totpSecret && !/\/(masuk|verifikasi)$/.test(new URL(page.url()).pathname)) {
      await page.goto(`${BASE}/pasien`, { waitUntil: "load" });
      for (let i = 0; i < 20 && !/\/aktifkan-2fa$/.test(new URL(page.url()).pathname); i++) await page.waitForTimeout(250);
    }
    if (/\/aktifkan-2fa$/.test(new URL(page.url()).pathname) && !acc.totpSecret) {
      await page.fill("#password", acc.password);
      await page.click("button:has-text('Lanjut')");
      await page.waitForSelector("[aria-label='Kunci autentikator']");
      acc.totpSecret = (await page.evaluate(() => document.querySelector("[aria-label='Kunci autentikator']")!.textContent!, null)).replace(/\s/g, "");
      const ms = Date.now() % 30_000;
      if (ms > 26_000) await page.waitForTimeout(30_500 - ms);
      await page.fill("#code", totp(acc.totpSecret));
      await Promise.all([page.waitForURL((u) => !/\/aktifkan-2fa$/.test(u.pathname), { timeout: 15_000 }).catch(() => {}), page.click("button:has-text('Aktifkan')")]);
    }
    await page.waitForLoadState("load");
    return !/\/(masuk|verifikasi|aktifkan-2fa|terkunci)$/.test(new URL(page.url()).pathname);
  }
  const settle = async (page: Page) => {
    for (let i = 0; i < 40; i++) {
      if (await page.evaluate(() => !!document.querySelector("main h1") && !document.querySelector("[data-slot=skeleton], .animate-pulse"), null)) break;
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(300);
  };
  // What the profile shows: section headings, placeholder copy, clinical labels, filled buttons, overflow and small controls.
  const inspect = (page: Page) =>
    page.evaluate(() => {
      const main = document.querySelector("main")!;
      const text = main.innerText;
      const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
      const small = [...main.querySelectorAll<HTMLElement>("a[href], button, input:not([type=hidden]), select, textarea, summary")].filter(vis).filter((e) => {
        const cs = getComputedStyle(e);
        if (e.tagName === "A" && cs.display === "inline" && (e.parentElement?.textContent ?? "").trim().length > (e.textContent ?? "").trim().length + 20) return false;
        return e.getBoundingClientRect().height < 44;
      }).map((e) => `${e.tagName.toLowerCase()} "${(e.textContent ?? "").trim().slice(0, 30)}" ${Math.round(e.getBoundingClientRect().height)}`);
      return {
        headings: [...main.querySelectorAll("h2")].filter(vis).map((h) => h.textContent!.trim()),
        placeholder: /belum ditampilkan/i.test(text),
        clinicalLabels: /\b(Asesmen|ICD-10)\b/.test(text),
        filled: [...main.querySelectorAll(".bg-primary")].filter(vis).length,
        overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth),
        small,
      };
    }, null);

  const browser = await chromium.launch();
  try {
    let ip = 40;
    const ctx = async (role: string, width: number) => {
      const touch = width < 768;
      const c = await browser.newContext({
        viewport: { width, height: touch ? 844 : 900 }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1,
        extraHTTPHeaders: { [process.env.TRUSTED_IP_HEADER ?? "x-real-ip"]: `198.51.100.${ip++}` },
      });
      const page: Page = await c.newPage();
      page.on("console", (m) => { if (m.type() === "error") (report.console as string[]).push(`${role}@${width}: ${m.text().slice(0, 200)}`); });
      flow.push([`${role}@${width} sign-in`, await signIn(page, role)]);
      return page;
    };

    const ownerWide = await ctx("owner", 1440);
    let id = process.env.PATIENT_ID ?? null;
    if (!id) {
      await ownerWide.goto(`${BASE}/pasien`, { waitUntil: "load" });
      await settle(ownerWide);
      id = await ownerWide.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>("main a[href^='/pasien/']")].map((a) => a.getAttribute("href")!)
        .map((h) => /^\/pasien\/([0-9a-f-]{36})$/.exec(h)?.[1]).find(Boolean) ?? null, null);
    }
    flow.push(["patient found", id ?? false]);
    if (!id) throw new Error("no patient: set PATIENT_ID");

    const want: Record<string, { has: string[]; not: string[]; clinical: boolean }> = {
      doctor: { has: ["Kunjungan", "Rekam Medis", "Resep", "Paket & Saldo"], not: ["Tagihan", "Komunikasi"], clinical: true },
      fo_cashier: { has: ["Kunjungan", "Paket & Saldo", "Tagihan", "Komunikasi"], not: ["Rekam Medis", "Resep", "Foto & Dokumen"], clinical: false },
      owner: { has: ["Kunjungan", "Paket & Saldo", "Tagihan", "Komunikasi"], not: ["Rekam Medis", "Resep", "Foto & Dokumen"], clinical: false },
    };
    for (const role of Object.keys(want)) {
      for (const width of [390, 820, 1180, 1440]) {
        const page = role === "owner" && width === 1440 ? ownerWide : await ctx(role, width);
        await page.goto(`${BASE}/pasien/${id}`, { waitUntil: "load" });
        await settle(page);
        const r = await inspect(page);
        (report.pages as Record<string, unknown>)[`${role}@${width}`] = { landed: new URL(page.url()).pathname, ...r };
        const w = want[role];
        flow.push([`${role}@${width}: tabs ${w.has.join(", ")}`, w.has.every((h) => r.headings.includes(h))]);
        flow.push([`${role}@${width}: no ${w.not.join(", ")}`, w.not.every((h) => !r.headings.includes(h))]);
        flow.push([`${role}@${width}: no "belum ditampilkan"`, !r.placeholder]);
        if (!w.clinical) flow.push([`${role}@${width}: no clinical labels`, !r.clinicalLabels]);
        flow.push([`${role}@${width}: at most one prominent action`, r.filled <= 1]);
        flow.push([`${role}@${width}: no horizontal scroll`, r.overflowX === 0]);
        if (width === 390) flow.push([`${role}@390 touch: controls ≥ 44 px`, r.small.length === 0]);
        await page.screenshot({ path: `${OUT}/pasien-360-${role}-${width}.png`, fullPage: true });
        await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
        await page.waitForTimeout(150);
        const z = await inspect(page);
        (report.pages as Record<string, unknown>)[`${role}@${width}@200%`] = { overflowX: z.overflowX };
        flow.push([`${role}@${width}@200%: no horizontal scroll`, z.overflowX === 0]);
        if (width === 390 || width === 820) await page.screenshot({ path: `${OUT}/pasien-360-${role}-${width}-200.png`, fullPage: true });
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
