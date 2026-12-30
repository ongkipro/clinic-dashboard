// GAP-17 browser evidence (Ringkasan Owner › Persiapan klinik) at 390/820/1180/1440 and 200 % text: a new clinic with nothing configured.
// The owner sees "Persiapan klinik" listing the clinic-level gaps (tax profile, payment methods, empty catalog, no stock items) and the
// branch gaps (hours, rooms, services, licence), each with Lengkapi to its page; Lengkapi on the tax profile opens Pengaturan › Pajak;
// a branch filter (?cabang=) shows no card; the manager cannot open the Owner home. Read-only: no button in the card. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/persiapan.spec.ts out-dir
// Seed: tests/ui/seeds/persiapan.seed.ts — run: pnpm ui:run tests/ui/persiapan.spec.ts (scripts/ui-run.sh).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";
import { loaded } from "./support/loaded.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
const BASE = process.env.BASE_URL!;
const OUT = process.argv[2];
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as {
  password: string; people: Record<string, { email: string; staffId: string }>; branches: { b1: string };
};
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const flow = report.flow as [string, unknown][];
function totp(secret: string): string {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.toUpperCase()].map((c) => a.indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const ctr = Buffer.alloc(8);
  ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const m = createHmac("sha1", key).update(ctr).digest();
  const o = m[m.length - 1] & 15;
  return String((((m[o] & 0x7f) << 24) | (m[o + 1] << 16) | (m[o + 2] << 8) | m[o + 3]) % 1e6).padStart(6, "0");
}
type Locator = {
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: { exact?: boolean }): Locator; uncheck(): Promise<void>; inputValue(): Promise<string>; setInputFiles(f: { name: string; mimeType: string; buffer: Buffer }): Promise<void>;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; press(k: string): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  check(): Promise<void>; getAttribute(n: string): Promise<string | null>; selectOption(v: string | object): Promise<unknown>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; locator(s: string): Locator;
  evaluate<T>(f: () => T): Promise<T>; url(): string; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>; reload(): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};
async function signIn(page: Page, email: string, totpRole: boolean) {
  await page.goto(`${BASE}/masuk`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi").fill(seed.password);
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
  if (!totpRole) return;
  await page.goto(`${BASE}/staf`);
  await page.waitForURL(`${BASE}/aktifkan-2fa`);
  await page.getByLabel("Kata sandi").fill(seed.password);
  await page.getByRole("button", { name: "Lanjut" }).click();
  const secret = (await page.getByLabel("Kunci autentikator").textContent())!.trim();
  await page.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
  await page.getByRole("button", { name: "Aktifkan" }).click();
  await page.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
  await page.getByRole("button", { name: "Selesai" }).click();
  await page.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
}
async function measure(page: Page, key: string, shot?: string) {
  (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => {
    const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const ctl = [...document.querySelectorAll("main a, main button, main input:not([type=hidden]), main textarea, main select, main summary")].filter(vis);
    return {
      overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
      smallest: ctl.map((e) => { const t = (["checkbox", "radio"].includes((e as HTMLInputElement).type) && (e.closest("label") ?? e.closest("li")) ? (e.closest("label") ?? e.closest("li"))! : e); return [Math.round(t.getBoundingClientRect().height), `${t.tagName}.${(t.getAttribute("type") ?? "")}:${(t.textContent ?? "").trim().slice(0, 30)}`] as const; })
        .filter(([hgt]) => hgt < 44).slice(0, 4).map(([hgt, d]) => `${hgt}:${d}`),
      // Text squeezed to a sliver: a block narrower than four characters of its own font that breaks onto more than
      // three lines (one letter per line at 200 %); visually hidden text (sr-only) is not laid out for reading.
      squeezed: [...document.querySelectorAll("main dd, main p, main span")].filter((e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        const em = parseFloat(cs.fontSize);
        const lh = parseFloat(cs.lineHeight) || em * 1.2;
        return !e.classList.contains("sr-only") && cs.display !== "inline" && r.width > 0 && r.width < 4 * em && r.height > 3 * lh && (e.textContent ?? "").trim().length > 4;
      }).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 30)}:${(e.textContent || "").trim().slice(0, 30)}`),
      // when the page scrolls sideways, name what sticks out anywhere in the document (no tolerance)
      overflowBy: document.documentElement.scrollWidth > document.documentElement.offsetWidth
        ? [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth).slice(0, 4).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 50)}@${e.getBoundingClientRect().right.toFixed(1)}`)
        : [],
      wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 40)}:${(e.textContent || "").slice(0, 30)}@${Math.round(e.getBoundingClientRect().left)}-${Math.round(e.getBoundingClientRect().right)}/${innerWidth}`),
    };
  });
  Object.assign((report.layout as Record<string, object>)[key], await targets(page));
  if (shot) await page.screenshot({ path: `${OUT}/${shot}.png`, fullPage: true });
}
async function layouts(page: Page, path: string, name: string, prep?: () => Promise<void>) {
  for (const w of [390, 820, 1180, 1440]) {
    for (const zoom of [1, 2]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`${BASE}${path}`);
      await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
      if (prep) await prep();
      if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(150);
      const shoot = (zoom === 1 && (w === 390 || w === 1440)) || (zoom === 2 && w === 390);
      await measure(page, `${name}-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `${name}-${w}${zoom === 2 ? "-200" : ""}` : undefined);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}${path}`);
  await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
}
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));

const browser = await chromium.launch();
let current: Page | null = null;
try {
  const open = async (who: string, ip: string) => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
    const p = await c.newPage();
    current = p;
    p.on("console", onConsole);
    await signIn(p, seed.people[who].email, true);
    return { c, p };
  };
  const L = "/ringkasan/owner";
  const card = (p: Page) => p.locator("section[data-setup]");

  const own = await open("own", "203.0.113.241");
  await own.p.goto(`${BASE}${L}`);
  await card(own.p).waitFor();
  const summary = card(own.p).locator("summary");
  flow.push(["one closed line with the count; its items are hidden until opened", /Persiapan klinik: 12 hal belum lengkap/.test(await summary.innerText()) && !/Profil pajak/.test(await card(own.p).innerText())]);
  await summary.press("Enter"); // native details: opens by keyboard
  const t = await card(own.p).innerText();
  const items = await card(own.p).locator("li[data-setup-item]").count();
  flow.push(["owner: Persiapan klinik lists the clinic gaps (pajak, metode bayar, katalog, barang stok, teks persetujuan, teks foto, jadwal staf) and the branch gaps (jam, ruang, layanan, izin, peran; the manager is the branch's staff)",
    /Persiapan klinik/.test(t) && /Profil pajak/.test(t) && /Metode bayar belum dikonfirmasi/.test(t) && /Katalog layanan masih kosong/.test(t)
      && /Barang stok belum didaftarkan/.test(t) && /Jam buka belum diisi/.test(t) && /Ruang belum diisi/.test(t)
      && /Data izin belum lengkap/.test(t) && !/Belum ada staf/.test(t) && /Belum ada .*Dokter/.test(t) && items === 12
      && /Teks persetujuan pasien belum diterbitkan/.test(t) && /Teks persetujuan foto klinis belum diterbitkan/.test(t) && /Jadwal kerja staf belum diisi/.test(t) && /Layanan belum dipilih/.test(t)]);
  flow.push(["read-only: the card has no button or form", (await card(own.p).locator("button, form, input").count()) === 0]);
  await layouts(own.p, L, "persiapan", async () => { await card(own.p).waitFor(); await card(own.p).locator("summary").click(); });
  await card(own.p).locator("summary").click();
  await card(own.p).getByRole("link", { name: /Profil pajak/ }).click();
  await own.p.waitForURL(`${BASE}/pengaturan/pajak`);
  flow.push(["Lengkapi on the tax profile opens Pengaturan › Pajak", own.p.url() === `${BASE}/pengaturan/pajak`]);
  await own.p.goto(`${BASE}${L}?cabang=${seed.branches.b1}`);
  await own.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(own.p);
  flow.push(["a branch filter shows no setup card", (await card(own.p).count()) === 0]);
  await own.c.close();

  const mgr = await open("mgr", "203.0.113.242");
  await mgr.p.goto(`${BASE}${L}`);
  await mgr.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(mgr.p);
  flow.push(["manager: no access to the Owner home and no setup card", (await card(mgr.p).count()) === 0 && /tidak memiliki akses/.test(await mgr.p.locator("main:visible").innerText())]);
  await mgr.c.close();
} catch (e) {
  report.error = String(e).slice(0, 400);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
}
