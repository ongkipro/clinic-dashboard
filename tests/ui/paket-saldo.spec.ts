// T-076 browser evidence (Paket & Saldo UX-13, PR-20/21) at 390/820/1180/1440 and 200 % text: the cashier searches a
// patient (a POST form, HYG-AUDIT-106: too short, no match, rows, an old ?cari= link, sent before the scripts load, no text in any request address); the patient's page shows the packages (paid, Terpakai, Dipesan, expiry) and the
// balance with its entries; Pesan Sesi reserves on today's visit, then the next session is blocked with "Perlu bayar
// RpX lagi"; Batal Pesan returns it; Isi Saldo issues a KW receipt and the balance grows; Bayar Cicilan opens the
// package tagihan; the manager cancels a package (paid-unused to balance); admin pusat edits Isi Paket of an unsold
// version and reads a sold one; the auditor sees the page masked with no actions. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/paket-saldo.spec.ts out-dir
// Seed: tests/ui/seeds/paket-saldo.seed.ts — run: pnpm ui:run tests/ui/paket-saldo.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pickOption } from "./_select.ts";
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string }>; branches: Record<string, string>; visit: string; dewi: string; ayu: string; saldo20: string; saldo21: string; draft: string; p5: string };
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
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: { exact?: boolean }): Locator; uncheck(): Promise<void>;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  inputValue(): Promise<string>; check(): Promise<void>; getAttribute(n: string): Promise<string | null>; selectOption(v: string | object): Promise<unknown>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; locator(s: string): Locator;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>; reload(): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void; on(e: "request", f: (r: { url(): string }) => void): void; url(): string;
  route(u: (url: URL) => boolean, h: (r: Route) => Promise<void>): Promise<void>; unroute(u: (url: URL) => boolean): Promise<void>;
};
type Route = { request(): { method(): string; headers(): Record<string, string> }; fetch(): Promise<unknown>; abort(code?: string): Promise<void>; fulfill(o: { status: number; contentType?: string; body?: string }): Promise<void>; continue(): Promise<void> };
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
    return {
      overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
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
      const shoot = (zoom === 1 && (w === 390 || w === 820 || w === 1440)) || (zoom === 2 && w === 390);
      await measure(page, `${name}-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `${name}-${w}${zoom === 2 ? "-200" : ""}` : undefined);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}${path}`);
  await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
}
// HYG-AUDIT-95: while the Isi Saldo answer is dropped on purpose, the network failure it causes is expected (kept as flow detail);
// any other error still fails the run.
let lostWindow = false;
const lostConsole: string[] = [];
const LOST = /ERR_CONNECTION_RESET|status of 500|jawaban hilang|Failed to fetch|fetch failed|NetworkError|network error|Connection closed/i;
const onConsole = (m: { type(): string; text(): string }) => {
  if (m.type() !== "error" || m.text().includes("caret-color") || m.text().includes("status of 404")) return;
  if (lostWindow && LOST.test(m.text())) return void lostConsole.push(m.text().slice(0, 200));
  (report.console as string[]).push(m.text().slice(0, 200));
};

const urls: string[] = []; // every request address of the run
const browser = await chromium.launch();
let current: Page | null = null;
try {
  const ctxOf = (ip: string) => browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
  const main = (p: Page) => p.locator("main:visible").innerText();
  const open = async (who: string, ip: string, totpRole = false) => {
    const c = await ctxOf(ip);
    const p = await c.newPage();
    current = p;
    p.on("console", onConsole);
    p.on("request", (r: { url(): string }) => urls.push(decodeURIComponent(r.url())));
    await signIn(p, seed.people[who].email, totpRole);
    return { c, p };
  };
  const ok = async (p: Page, text: string | RegExp) => p.getByRole("status").filter({ hasText: text }).first().waitFor();
  const page = `/kasir/paket-saldo/${seed.dewi}`;

  // FO: the search — empty, filtered-empty, a hit with the balance and active packages.
  const fo = await open("fo", "203.0.113.221");
  await fo.p.goto(`${BASE}/kasir/paket-saldo`);
  await fo.p.getByRole("heading", { name: "Paket & Saldo", level: 1 }).waitFor();
  flow.push(["the search asks for a patient first", /Cari pasien dulu untuk membuka paket dan saldonya/.test(await main(fo.p))]);
  await layouts(fo.p, "/kasir/paket-saldo", "cari");
  // UX4D-02: a cut list says so; a complete one does not.
  const entries = async (id: string) => {
    await fo.p.goto(`${BASE}/kasir/paket-saldo/${id}`);
    await fo.p.getByText("Isi saldo").first().waitFor();
    return { rows: await fo.p.locator("main:visible li", { hasText: "Isi saldo" }).count(), cut: (await main(fo.p)).match(/Menampilkan .*/)?.[0] ?? "" };
  };
  const e20 = await entries(seed.saldo20), e21 = await entries(seed.saldo21);
  report.saldo = { e20, e21 };
  flow.push(["UX4D-02: 21 entries show 20 rows and 'Menampilkan 20 mutasi terbaru dari 21.'; 20 entries show 20 rows and no line",
    e21.rows === 20 && e21.cut === "Menampilkan 20 mutasi terbaru dari 21." && e20.rows === 20 && e20.cut === ""]);
  await fo.p.screenshot({ path: `${OUT}/saldo-21-1440.png`, fullPage: true });
  // HYG-AUDIT-106: the search is a POST form; its text and its hits stay out of every address.
  const search = async (text: string, p: Page = fo.p) => {
    await p.getByRole("form", { name: "Cari pasien" }).getByLabel("Cari pasien (nama atau No. RM)").fill(text);
    await p.getByRole("form", { name: "Cari pasien" }).getByRole("button", { name: "Cari" }).click();
  };
  await fo.p.goto(`${BASE}/kasir/paket-saldo`);
  await search("D");
  await fo.p.getByRole("alert").filter({ hasText: "Tulis minimal 2 huruf nama atau No. RM." }).waitFor();
  flow.push(["one letter: asked for two", true]);
  await search("Tidak Ada Pasien");
  await fo.p.getByText("Tidak ada pasien yang cocok.").waitFor();
  flow.push(["no match says so and keeps the text", (await fo.p.getByLabel("Cari pasien (nama atau No. RM)").inputValue()) === "Tidak Ada Pasien"]);
  const found = async () => {
    await search("Dewi");
    await fo.p.getByRole("link", { name: /Dewi Lestari[\s\S]*Saldo/ }).first().waitFor();
  };
  await found();
  const hits = await main(fo.p);
  flow.push(["Dewi is found with her balance and 2 active packages", /Dewi Lestari\s+RM-0000000076001 · Saldo Rp250\.000 · 2 paket aktif/.test(hits)]);
  await layouts(fo.p, "/kasir/paket-saldo", "cari-hasil", found);
  await search("RM-0000000076001");
  await fo.p.getByRole("link", { name: /Dewi Lestari[\s\S]*Saldo/ }).first().waitFor();
  flow.push(["found by No. RM; the address stays /kasir/paket-saldo", fo.p.url() === `${BASE}/kasir/paket-saldo`]);
  await fo.p.goto(`${BASE}/kasir/paket-saldo?cari=${encodeURIComponent("Kata Lama")}`);
  await fo.p.getByText(/Cari pasien dulu untuk membuka paket dan saldonya/).waitFor();
  flow.push(["an old link with cari searches nothing", (await fo.p.getByLabel("Cari pasien (nama atau No. RM)").inputValue()) === ""]);
  // Sent before the page's scripts load (they never do here): the browser posts the form itself. Its answer is recorded as seen.
  const early = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": "203.0.113.221" }, storageState: await fo.c.storageState() });
  const ep = await early.newPage();
  await ep.route("**/_next/static/**/*.js", (r: { abort(): Promise<void> }) => r.abort());
  await ep.goto(`${BASE}/kasir/paket-saldo`);
  const answer = ep.waitForResponse((r: { request(): { isNavigationRequest(): boolean } }) => r.request().isNavigationRequest());
  await search("Dewi", ep);
  const res = await answer;
  const sent = res.request();
  flow.push(["before the scripts load: a POST to the page's own address, the text in the body only",
    sent.method() === "POST" && sent.url() === `${BASE}/kasir/paket-saldo` && (sent.postData() ?? "").includes("Dewi")]);
  await ep.waitForTimeout(1000);
  flow.push(["before the scripts load: the answer (detail)", `${res.status()} origin ${sent.headers().origin ?? "none"}, patient shown: ${(await ep.locator("body").innerText()).includes("Dewi Lestari")}`]);
  await early.close();
  const leaked = urls.filter((u) => /Dewi|Lestari|76001|Tidak Ada/i.test(u));
  flow.push(["HYG-AUDIT-106: no request address holds a search text", leaked.length === 0]);
  await found();

  // The patient's page: packages and balance.
  await fo.p.getByRole("link", { name: /Dewi Lestari[\s\S]*Saldo/ }).first().click();
  await fo.p.getByRole("heading", { name: /Dewi Lestari/, level: 1 }).waitFor();
  const d0 = await main(fo.p);
  flow.push(["the 5x package: Dibayar Rp1.200.000 dari Rp3.000.000, Terpakai · Dipesan 0 · 0; the balance Rp250.000 with its top-up entry",
    /Paket 5x Facial Brightening[\s\S]*Rp1\.200\.000 dari Rp3\.000\.000/.test(d0) && /Rp250\.000/.test(d0) && /Isi saldo/.test(d0)]);
  await layouts(fo.p, page, "pasien");
  // Pesan Sesi twice on today's visit (Rp1.200.000 unlocks two sessions of Rp600.000), then the third is blocked.
  const card5 = fo.p.locator("article").filter({ hasText: "Paket 5x Facial Brightening" });
  await card5.getByRole("button", { name: "Pesan Sesi" }).click();
  await ok(fo.p, "Sesi dipesan untuk kunjungan ini.");
  await fo.p.goto(`${BASE}${page}`);
  // The second reservation uses the last unlocked value: the form is replaced by the blocked copy on revalidation.
  await fo.p.locator("article").filter({ hasText: "Paket 5x Facial Brightening" }).getByRole("button", { name: "Pesan Sesi" }).click();
  await fo.p.locator("article").filter({ hasText: "Paket 5x Facial Brightening" }).getByText(/Perlu bayar Rp600\.000 lagi/).waitFor();
  await fo.p.goto(`${BASE}${page}`);
  const c2 = await fo.p.locator("article").filter({ hasText: "Paket 5x Facial Brightening" }).innerText();
  flow.push(["after two reservations the next session says Perlu bayar Rp600.000 lagi and offers no Pesan Sesi",
    /Perlu bayar Rp600\.000 lagi/.test(c2) && (await fo.p.locator("article").filter({ hasText: "Paket 5x Facial Brightening" }).getByRole("button", { name: "Pesan Sesi" }).count()) === 0
    && (c2.match(/Dipesan/g) ?? []).length >= 2]);
  await layouts(fo.p, page, "pasien-dipesan");
  // Batal Pesan returns a session.
  // The released row's form unmounts on revalidation (the session is Tersedia again): wait for the Pesan Sesi it brings back.
  await fo.p.locator("article").filter({ hasText: "Paket 5x Facial Brightening" }).getByRole("button", { name: "Batal Pesan" }).first().click();
  await fo.p.locator("article").filter({ hasText: "Paket 5x Facial Brightening" }).getByRole("button", { name: "Pesan Sesi" }).waitFor();
  await fo.p.goto(`${BASE}${page}`);
  await fo.p.getByRole("heading", { name: /Dewi Lestari/, level: 1 }).waitFor(); // count() does not wait for the page
  flow.push(["Batal Pesan returns a session (Pesan Sesi offered again)",
    (await fo.p.locator("article").filter({ hasText: "Paket 5x Facial Brightening" }).getByRole("button", { name: "Pesan Sesi" }).count()) === 1]);
  // Isi Saldo in cash: a KW receipt; the balance grows.
  const tf = fo.p.getByRole("form", { name: "Isi saldo" });
  await tf.getByLabel("Jumlah").fill("100000");
  await tf.getByLabel("Uang diterima").fill("150000");
  await tf.getByRole("button", { name: "Isi Saldo" }).click();
  await ok(fo.p, /Saldo diisi\. Struk KW-KMG-.*Kembalian Rp50\.000/);
  // The Isi Saldo receipt opens (no tagihan link: a top-up has none).
  await fo.p.getByRole("link", { name: "Lihat Struk", exact: true }).click();
  await fo.p.getByRole("heading", { name: /^Struk KW-KMG-/, level: 1 }).waitFor();
  flow.push(["the Isi Saldo struk names the top-up and has no Lihat Tagihan link", /Pasien Dewi Lestari · RM-0000000076001/.test(await main(fo.p)) && /Isi Saldo\s+Rp100\.000/.test(await main(fo.p))
    && (await fo.p.getByRole("link", { name: "Lihat Tagihan" }).count()) === 0]);
  await fo.p.goto(`${BASE}${page}`);
  await fo.p.getByText("Rp350.000", { exact: true }).first().waitFor();
  flow.push(["Isi Saldo: the balance is Rp350.000", /Rp350\.000/.test(await main(fo.p))]);
  // Bayar Cicilan opens the package tagihan with its outstanding.
  await fo.p.getByRole("link", { name: /Bayar Cicilan · sisa Rp1\.800\.000/ }).click();
  await fo.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor();
  flow.push(["Bayar Cicilan opens the package tagihan (Sisa Rp1.800.000; Saldo pasien shown)", /Sisa\s+Rp1\.800\.000/.test(await main(fo.p)) && /Saldo pasien\s+Rp350\.000/.test(await main(fo.p))]);
  // HYG-AUDIT-95 (B): the answer to a committed Isi Saldo is lost on the way back (the request reaches the server, which commits).
  // 1. The connection breaks: the app sends the same form again by itself (next.config useOffline) with the same key: one top-up.
  // 2. A broken answer comes back (500): the route's error state must not claim that nothing changed, and Coba Lagi shows one top-up.
  await fo.p.goto(`${BASE}${page}`);
  await fo.p.getByText("Rp350.000", { exact: true }).first().waitFor();
  const actionPost = (u: URL) => u.pathname === page;
  let lost = 0, sent2 = 0;
  await fo.p.route(actionPost, async (route: Route) => {
    if (route.request().method() !== "POST" || !route.request().headers()["next-action"]) return route.continue();
    if (sent2++ > 0) return route.continue();
    await route.fetch();
    await route.abort("connectionreset");
  });
  lostWindow = true;
  const tr = fo.p.getByRole("form", { name: "Isi saldo" });
  await tr.getByLabel("Jumlah").fill("40000");
  await tr.getByLabel("Uang diterima").fill("40000");
  await tr.getByRole("button", { name: "Isi Saldo" }).click();
  await ok(fo.p, /Saldo diisi\. Struk KW-KMG-/);
  await fo.p.unroute(actionPost);
  await fo.p.goto(`${BASE}${page}`);
  await fo.p.getByText("Rp390.000", { exact: true }).first().waitFor();
  flow.push(["HYG-AUDIT-95: a dropped connection sends the same Isi Saldo again by itself; one top-up is recorded (Rp390.000, not Rp430.000)",
    sent2 >= 2 && !/Rp430\.000/.test(await main(fo.p))]);
  await fo.p.route(actionPost, async (route: Route) => {
    if (lost > 0 || route.request().method() !== "POST" || !route.request().headers()["next-action"]) return route.continue();
    lost++;
    await route.fetch(); // the server commits the top-up
    await route.fulfill({ status: 500, contentType: "text/plain", body: "jawaban hilang" });
  });
  const tl = fo.p.getByRole("form", { name: "Isi saldo" });
  await tl.getByLabel("Jumlah").fill("60000");
  await tl.getByLabel("Uang diterima").fill("60000");
  await tl.getByRole("button", { name: "Isi Saldo" }).click();
  await fo.p.getByText(/mungkin sudah tersimpan/).first().waitFor({ timeout: 20_000 });
  const lostText = await main(fo.p);
  await fo.p.unroute(actionPost);
  flow.push(["HYG-AUDIT-95: a lost Isi Saldo answer says the change may have been saved, not that nothing changed",
    lost === 1 && /Yang baru Anda kirim mungkin sudah tersimpan\. Periksa dulu sebelum mengulang/.test(lostText) && !/Tidak ada yang berubah/.test(lostText)]);
  // The error state at every width and at 200% text (it stays until Coba Lagi, so no navigation between the measurements). The
  // switch is an attribute, not a class: Tailwind reads class-like words in this file as utilities (a zoom utility would ship).
  await fo.p.addStyleTag({ content: "html[data-text200] { font-size: 200% !important; }" });
  for (const w of [390, 820, 1180, 1440]) {
    for (const zoom of [1, 2]) {
      await fo.p.setViewportSize({ width: w, height: 900 });
      await fo.p.evaluate(zoom === 2 ? () => document.documentElement.setAttribute("data-text200", "") : () => document.documentElement.removeAttribute("data-text200"));
      await fo.p.waitForTimeout(150);
      const shoot = (zoom === 1 && (w === 390 || w === 820 || w === 1440)) || (zoom === 2 && w === 390);
      await measure(fo.p, `lost-answer-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `lost-answer-${w}${zoom === 2 ? "-200" : ""}` : undefined);
    }
  }
  await fo.p.evaluate(() => document.documentElement.removeAttribute("data-text200"));
  await fo.p.getByRole("button", { name: "Coba Lagi" }).click();
  await fo.p.getByText("Rp450.000", { exact: true }).first().waitFor();
  lostWindow = false; // a late report of the dropped answer still counts as expected until the page has re-fetched
  const afterRetry = await main(fo.p);
  flow.push(["HYG-AUDIT-95: after Coba Lagi the balance shows the one committed top-up (Rp450.000, not Rp510.000)", /Rp450\.000/.test(afterRetry) && !/Rp510\.000/.test(afterRetry)]);
  flow.push(["HYG-AUDIT-95 lost-answer console (detail)", lostConsole.length ? lostConsole : "none"]);
  await fo.c.close();

  // Manager: Batalkan Paket on the mixed package (paid in full, nothing used): Rp2.400.000 to the balance, which holds
  // Rp450.000 after the one committed HYG-AUDIT-95 top-up (Rp2.850.000; a second credit would show Rp2.950.000).
  const mgr = await open("mgr", "203.0.113.222", true);
  await mgr.p.goto(`${BASE}${page}`);
  await mgr.p.getByRole("heading", { name: /Dewi Lestari/, level: 1 }).waitFor();
  const mix = mgr.p.locator("article").filter({ hasText: "Paket Glow Campuran" });
  await mix.getByRole("button", { name: "Batalkan Paket" }).click();
  await mix.getByLabel("Alasan").fill("Pasien pindah kota");
  // The cancelled package leaves the active list on revalidation (its form unmounts): wait for Paket selesai.
  await mix.getByRole("form", { name: "Batalkan paket" }).getByRole("button", { name: "Batalkan Paket" }).click();
  await mgr.p.getByRole("region", { name: "Paket selesai" }).waitFor();
  await mgr.p.goto(`${BASE}${page}`);
  await mgr.p.getByRole("region", { name: "Paket selesai" }).waitFor();
  const m1 = await main(mgr.p);
  flow.push(["the cancelled package moves to Paket selesai; the balance is Rp2.850.000", /Paket selesai[\s\S]*Paket Glow Campuran[\s\S]*Dibatalkan/.test(m1) && /Rp2\.850\.000/.test(m1)]);
  await layouts(mgr.p, page, "pasien-manajer");
  await mgr.c.close();

  // Admin pusat: Paket & Saldo offers only Isi Paket; edits the unsold version; a sold one is read only.
  const ap = await open("ap", "203.0.113.223", true);
  await ap.p.goto(`${BASE}/kasir/paket-saldo/isi-paket?versi=${seed.draft}`);
  await ap.p.getByRole("heading", { name: "Isi Paket", level: 1 }).waitFor();
  const cf = ap.p.getByRole("form", { name: "Isi paket" });
  const other = await ap.c.newPage(); // a second screen opened before the first one saves
  await other.goto(`${BASE}/kasir/paket-saldo/isi-paket?versi=${seed.draft}`);
  const of = other.getByRole("form", { name: "Isi paket" });
  await of.waitFor();
  await pickOption(cf.getByLabel("Layanan 1"), { label: "Facial Brightening" }); // an empty package starts without a chosen service
  await cf.getByLabel("Sesi").first().fill("4");
  await cf.getByRole("button", { name: "Simpan Isi Paket" }).click();
  await ok(ap.p, "Isi paket disimpan.");
  await pickOption(of.getByLabel("Layanan 1"), { label: "Facial Brightening" });
  await of.getByLabel("Sesi").first().fill("6");
  await of.getByRole("button", { name: "Simpan Isi Paket" }).click();
  await other.getByText("Orang lain baru saja mengubah isi paket ini menjadi: Facial Brightening 4 sesi.").waitFor();
  const kept = await of.getByLabel("Sesi").first().inputValue();
  await of.getByRole("button", { name: "Simpan Isi Paket" }).click();
  await ok(other, "Isi paket disimpan.");
  flow.push(["a second person's save of the contents warns first, keeps what was typed, and saves when pressed again", kept === "6"]);
  await other.close();
  await layouts(ap.p, `/kasir/paket-saldo/isi-paket?versi=${seed.draft}`, "isi-paket");
  // N12: a new package leads to its contents, and is no longer marked as empty once they are saved.
  await ap.p.goto(`${BASE}/katalog/baru?jenis=package`);
  const nf = ap.p.getByRole("form", { name: "Item katalog baru" });
  await nf.getByLabel("Kode").fill("PKT-SPEC");
  await nf.getByLabel("Nama", { exact: true }).fill("Paket Dari Spec");
  await nf.getByLabel("Harga normal (Rp)").fill("900000");
  await pickOption(nf.getByLabel("Kategori pajak", { exact: true }), { label: "Jasa medis (bebas PPN)" });
  await nf.getByLabel("Dasar kategori pajak").fill("Jasa medis");
  await nf.getByRole("button", { name: "Simpan" }).click();
  await ap.p.waitForURL(/isi-paket\?versi=/);
  await ap.p.getByText("Isi paket ini belum diatur").waitFor();
  await cf.getByRole("button", { name: "Simpan Isi Paket" }).click();
  await ap.p.getByText("Pilih layanan di baris 1, atau hapus baris itu.").waitFor();
  await pickOption(cf.getByLabel("Layanan 1"), { label: "Laser Toning" });
  await cf.getByLabel("Sesi").first().fill("3");
  await cf.getByRole("button", { name: "Simpan Isi Paket" }).click();
  await ok(ap.p, "Isi paket disimpan.");
  await ap.p.getByRole("link", { name: "Lihat Paket di Katalog" }).click();
  await ap.p.getByRole("heading", { name: "Paket Dari Spec", level: 1 }).waitFor();
  const np = await main(ap.p);
  flow.push(["a new package leads to Isi Paket; filled, it is sold with its sessions", /Laser Toning\s+3 sesi/.test(np) && !np.includes("Isi paket belum diatur")]);
  await ap.p.goto(`${BASE}/kasir/paket-saldo/isi-paket?versi=${seed.p5}`);
  await ap.p.getByText("Paket ini sudah terjual: isinya tidak dapat diubah.").waitFor();
  flow.push(["a sold package's contents are read only", /Paket ini sudah terjual: isinya tidak dapat diubah/.test(await main(ap.p)) && (await ap.p.getByRole("form", { name: "Isi paket" }).count()) === 0]);
  await ap.p.goto(`${BASE}/kasir/paket-saldo/${seed.dewi}`);
  await ap.p.getByText("Anda tidak memiliki akses ke kasir.").waitFor();
  flow.push(["admin pusat cannot open a patient's packages", !/Dewi Lestari/.test(await main(ap.p))]);
  await ap.c.close();

  // Auditor: masked, no actions.
  const au = await open("au", "203.0.113.224", true);
  await au.p.goto(`${BASE}${page}`);
  await au.p.getByRole("heading", { level: 1 }).waitFor();
  await au.p.getByText("Rp2.850.000", { exact: true }).first().waitFor();
  const a1 = await main(au.p);
  flow.push(["the auditor reads amounts with the patient masked and no action", !/Dewi Lestari/.test(a1) && /\*\*\*001/.test(a1) && /Rp2\.850\.000/.test(a1)
    && (await au.p.getByRole("button", { name: /Pesan Sesi|Isi Saldo|Batalkan Paket/ }).count()) === 0]);
  await layouts(au.p, page, "pasien-auditor");
  await au.c.close();
} catch (e) {
  report.error = String(e).slice(0, 400);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
}
