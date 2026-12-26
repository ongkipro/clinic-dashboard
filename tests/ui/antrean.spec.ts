// Antrean browser evidence (UX-6 ▸ Antrean, PR-71, T-048; HYG-AUDIT-48 follow-up, HYG-AUDIT-56) at 390/820/1180/1440 and 200 % text.
// The owner (DISPLAY, not a registrar) gets no Pendaftaran Pasien link and the "registered by FO or CS Pusat" copy; pairs a TV
// display (the link is shown once) and the TV shows numbers only, never a patient name, the time, and a lost connection; "Cabut" asks first, Batal keeps the display
// and returns focus to Cabut, "Ya, Cabut" revokes it and the TV goes blank. FO/cashier (a registrar) gets the Pendaftaran Pasien
// link to /pasien/baru and no Layar TV section. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/antrean.spec.ts out-dir
// Seed: tests/ui/seeds/antrean.seed.ts — run: pnpm ui:run tests/ui/antrean.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
  password: string; people: Record<string, { email: string }>; patientName: string; number: string;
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
  first(): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string, o?: { exact?: boolean }): Locator; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
  getAttribute(n: string): Promise<string | null>; waitFor(o?: { state?: "attached" | "detached" | "visible" | "hidden"; timeout?: number }): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>;
  innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  reload(): Promise<unknown>;
  route(u: string, f: (r: { fulfill(o: { status: number; body: string }): Promise<void> }) => Promise<void>): Promise<void>; unroute(u: string): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator; locator(s: string): Locator; url(): string;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};
// Wait for where sign-in ends, never a page it only passes through: a TOTP role without TOTP (the owner here) goes on from "/" to
// /aktifkan-2fa, and waiting for "/" times out when the wait starts after that (the vendor.spec flake, W16).
async function signIn(page: Page, email: string, totpRole: boolean) {
  await page.goto(`${BASE}/masuk`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi").fill(seed.password);
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL(totpRole ? `${BASE}/aktifkan-2fa` : new RegExp(`^${BASE}/(?!masuk|verifikasi|aktifkan-2fa)[^?#]`)); // the landing page, never "/" (HYG-AUDIT-74)
  if (!totpRole) return;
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
    // aria-hidden controls are not targets: Radix's 1 px native <select> behind FormSelect (Ruang) is aria-hidden and tabindex -1.
    const ctl = [...document.querySelectorAll("main a, main button, main input:not([type=hidden]), main textarea, main select, main summary")]
      .filter((e) => vis(e) && !e.closest("[aria-hidden=true]"));
    return {
      overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
      // Which control is the smallest.
      minEl: ctl.map((e) => [Math.round(e.getBoundingClientRect().height), `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}${e.getAttribute("aria-hidden") ? "[aria-hidden]" : ""}`] as const)
        .sort((a, b) => a[0] - b[0])[0]?.[1] ?? null,
      squeezed: [...document.querySelectorAll("main dd, main p")].filter((e) => {
        const r = e.getBoundingClientRect();
        const em = parseFloat(getComputedStyle(e).fontSize);
        return r.width > 0 && r.width < 4 * em && (e.textContent ?? "").trim().length > 4;
      }).length,
      wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 40)}:${(e.textContent || "").slice(0, 30)}`),
    };
  });
  Object.assign((report.layout as Record<string, object>)[key], await targets(page));
  if (shot) await page.screenshot({ path: `${OUT}/${shot}.png`, fullPage: true });
}
async function layouts(page: Page, path: string, name: string) {
  for (const w of [390, 820, 1180, 1440]) {
    for (const zoom of [1, 2]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`${BASE}${path}`);
      await page.getByRole("heading", { level: 1, name: "Antrean" }).waitFor(); await loaded(page);
      if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(150);
      const shoot = (zoom === 1 && (w === 390 || w === 1440)) || (zoom === 2 && w === 390);
      await measure(page, `${name}-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `${name}-${w}${zoom === 2 ? "-200" : ""}` : undefined);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));

const browser = await chromium.launch();
let current: Page | null = null;
try {
  const ctxOf = (ip: string) => browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
  const main = (p: Page) => p.locator("main:visible");
  const regLink = (p: Page) => main(p).getByRole("link", { name: "Pendaftaran Pasien", exact: true });

  // Owner: TV display pairing and revoking; no Pendaftaran Pasien link.
  const oCtx = await ctxOf("203.0.113.81");
  const o = (await oCtx.newPage()) as Page;
  current = o;
  o.on("console", onConsole);
  await signIn(o, seed.people.own.email, true);
  await o.goto(`${BASE}/antrean`);
  await o.getByRole("heading", { level: 1, name: "Antrean" }).waitFor(); await loaded(o);
  const ownerText = await main(o).innerText();
  flow.push(["owner: no Pendaftaran Pasien link, the FO/CS Pusat copy instead",
    (await regLink(o).count()) === 0 && ownerText.includes("Pasien baru didaftarkan oleh front office atau CS pusat")]);
  flow.push(["owner: today's number is on the board with the patient name", ownerText.includes(seed.number) && ownerText.includes(seed.patientName)]);
  flow.push(["owner: Layar TV section shown", (await o.getByRole("heading", { level: 2, name: "Layar TV" }).count()) === 1]);
  await layouts(o, "/antrean", "owner");

  // Pair a display: the link is shown once.
  await o.goto(`${BASE}/antrean`);
  const pair = main(o).locator("form[aria-label='Pasangkan layar TV']");
  await pair.getByLabel("Nama layar").fill("TV Lobi");
  await pair.getByRole("button", { name: "Pasangkan Layar TV" }).click();
  const linkBox = main(o).getByText(/\/layar-antrean\/[A-Za-z0-9_-]{43}$/);
  await linkBox.waitFor();
  const tvUrl = (await linkBox.innerText()).trim();
  flow.push(["pairing shows the display link once", tvUrl.startsWith(`${BASE}/layar-antrean/`)]);
  const cabut = main(o).locator("form[aria-label='Cabut TV Lobi']");
  await cabut.waitFor();
  flow.push(["the paired display is listed with Cabut", (await cabut.getByRole("button", { name: "Cabut", exact: true }).count()) === 1]);

  // The TV: numbers and rooms only, no patient name, no staff session.
  const tvCtx = await ctxOf("203.0.113.82");
  const tv = (await tvCtx.newPage()) as Page;
  tv.on("console", onConsole);
  await tv.goto(tvUrl);
  await tv.getByRole("heading", { level: 1, name: "Cabang Kemang" }).waitFor();
  const tvText = await tv.locator("main:visible").innerText();
  flow.push(["TV shows the waiting number and never the patient name", tvText.includes(seed.number) && !tvText.includes(seed.patientName)]);
  flow.push(["TV shows the time in WIB and no connection warning", /\d{2}\.\d{2} WIB/.test(tvText) && !tvText.includes("Sambungan terputus")]);
  await tv.setViewportSize({ width: 1920, height: 1080 });
  await tv.screenshot({ path: `${OUT}/tv-paired.png` });
  // A TV whose server stops answering keeps its page, says so, and goes on by itself (a page of its own: the refused checks log errors).
  const lost = (await tvCtx.newPage()) as Page;
  await lost.goto(tvUrl);
  await lost.getByRole("heading", { level: 1, name: "Cabang Kemang" }).waitFor();
  await lost.route("**/api/health", (r) => r.fulfill({ status: 503, body: "" }));
  await lost.getByText("Sambungan terputus. Nomor di layar mungkin sudah berubah.").waitFor({ timeout: 40_000 });
  const lostText = await lost.locator("main:visible").innerText();
  await lost.unroute("**/api/health");
  await lost.getByText("Sambungan terputus. Nomor di layar mungkin sudah berubah.").waitFor({ state: "detached", timeout: 40_000 });
  flow.push(["a lost connection is said on the board, which stays, and the notice goes when the server answers again", lostText.includes(seed.number)]);

  // Cabut asks first; Batal keeps the display and returns focus to Cabut.
  await o.setViewportSize({ width: 390, height: 844 });
  await cabut.getByRole("button", { name: "Cabut", exact: true }).click();
  const ask = cabut.getByRole("alert");
  await ask.waitFor();
  const asked = (await ask.innerText()).trim();
  flow.push(["Cabut asks first, naming the display and the effect", asked === "Cabut TV Lobi? Layar langsung kosong sampai dipasangkan lagi."]);
  flow.push(["the question offers Ya, Cabut and Batal, with focus on Batal",
    (await cabut.getByRole("button", { name: "Ya, Cabut" }).count()) === 1 && (await o.evaluate(() => document.activeElement?.textContent?.trim() ?? "")) === "Batal"]);
  await measure(o, "owner-cabut-confirm-390", "owner-cabut-confirm-390");
  await cabut.getByRole("button", { name: "Batal" }).click();
  await ask.waitFor({ state: "detached" });
  flow.push(["Batal closes the question, keeps the display and returns focus to Cabut",
    (await cabut.count()) === 1 && (await o.evaluate(() => document.activeElement?.textContent?.trim() ?? "")) === "Cabut"]);
  await tv.reload();
  await tv.getByRole("heading", { level: 1, name: "Cabang Kemang" }).waitFor();
  flow.push(["after Batal the TV still shows the board", true]);

  // Ya, Cabut revokes: the display leaves the list and the TV goes blank.
  await cabut.getByRole("button", { name: "Cabut", exact: true }).click();
  await cabut.getByRole("button", { name: "Ya, Cabut" }).click();
  await cabut.waitFor({ state: "detached" });
  await o.reload();
  await o.getByRole("heading", { level: 2, name: "Layar TV" }).waitFor();
  flow.push(["Ya, Cabut removes the display from the list", (await main(o).locator("form[aria-label='Cabut TV Lobi']").count()) === 0]);
  await tv.reload();
  await tv.getByText("Layar ini belum dipasangkan atau sudah dicabut.").waitFor();
  const revoked = await tv.locator("main:visible").innerText();
  flow.push(["the revoked TV shows the neutral not-paired message and where staff pair it again",
    !revoked.includes(seed.number) && revoked.includes("Buka Antrean › Layar TV di komputer staf, lalu pasangkan layar ini lagi.")]);
  await tv.screenshot({ path: `${OUT}/tv-revoked.png` });
  await tvCtx.close();
  await oCtx.close();

  // FO/cashier: the Pendaftaran Pasien link (registrar), no Layar TV.
  const fCtx = await ctxOf("203.0.113.83");
  const f = (await fCtx.newPage()) as Page;
  current = f;
  f.on("console", onConsole);
  await signIn(f, seed.people.fo.email, false);
  await f.goto(`${BASE}/antrean`);
  await f.getByRole("heading", { level: 1, name: "Antrean" }).waitFor(); await loaded(f);
  flow.push(["FO: Pendaftaran Pasien link to /pasien/baru", (await regLink(f).count()) === 1 && (await regLink(f).getAttribute("href")) === "/pasien/baru"]);
  flow.push(["FO: no Layar TV section", (await f.getByRole("heading", { level: 2, name: "Layar TV" }).count()) === 0]);
  await layouts(f, "/antrean", "fo");
  await f.goto(`${BASE}/antrean`);
  await regLink(f).click();
  await f.waitForURL(`${BASE}/pasien/baru`);
  await f.getByRole("heading", { level: 1, name: "Pendaftaran Pasien" }).waitFor();
  flow.push(["FO: the link opens Pendaftaran Pasien", true]);
  await fCtx.close();
} catch (e) {
  report.error = String(e).split("\n").slice(0, 3).join(" ");
  if (current) {
    report.failedAt = current.url();
    await current.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => {});
  }
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
const bad = flow.filter(([, ok]) => ok !== true);
console.log(JSON.stringify({ flows: flow.length, bad, error: report.error ?? null, console: report.console }, null, 2));
if (report.error || bad.length || (report.console as string[]).length) process.exit(1);
}
