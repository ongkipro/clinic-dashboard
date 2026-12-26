// HYG-AUDIT-37 browser evidence (Piutang & Kewajiban Layanan ▸ Rincian saldo; migration 0174) at 390/820/1180/1440 and 200 %
// text: finance sees Kliring gateway Rp800.000 (manual QRIS + EDC), opens Catat Setoran QRIS/EDC, sees the MDR fee as it types, is asked
// once with the figures before saving (Enter only asks), a payout above the open clearing is refused with the form kept, then records
// the manual-QRIS payout (Rp300.000 cleared, Rp297.900 in the bank, MDR Rp2.100): Kliring gateway shows the Setoran QRIS/EDC term and
// closes at Rp500.000, Kas & Bank shows Rp297.900. The owner and the auditor read the page without the form. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/setoran.spec.ts out-dir
// Seed: tests/ui/seeds/setoran.seed.ts — run: pnpm ui:run tests/ui/setoran.spec.ts (scripts/ui-run.sh).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as {
  password: string; people: Record<string, { email: string; staffId: string }>; branches: { b1: string }; today: string;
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
    const ctl = [...document.querySelectorAll(":is(main, [role=dialog]) :is(a, button, input:not([type=hidden]), textarea, select, summary)")].filter(vis);
    return {
      overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
      smallest: ctl.map((e) => { const t = (["checkbox", "radio"].includes((e as HTMLInputElement).type) && (e.closest("label") ?? e.closest("li")) ? (e.closest("label") ?? e.closest("li"))! : e); return [Math.round(t.getBoundingClientRect().height), `${t.tagName}.${(t.getAttribute("type") ?? "")}:${(t.textContent ?? "").trim().slice(0, 30)}`] as const; })
        .filter(([hgt]) => hgt < 44).slice(0, 4).map(([hgt, d]) => `${hgt}:${d}`),
      // Text squeezed to a sliver: a block narrower than four characters of its own font that breaks onto more than
      // three lines (one letter per line at 200 %); visually hidden text (sr-only) is not laid out for reading.
      squeezed: [...document.querySelectorAll(":is(main, [role=dialog]) :is(dd, p, span)")].filter((e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        const em = parseFloat(cs.fontSize);
        const lh = parseFloat(cs.lineHeight) || em * 1.2;
        return e.checkVisibility() && !e.classList.contains("sr-only") && // the fields of a closed Filter have a box but are not shown
          cs.display !== "inline" && r.width > 0 && r.width < 4 * em && r.height > 3 * lh && (e.textContent ?? "").trim().length > 4;
      }).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 30)}:${(e.textContent || "").trim().slice(0, 30)}`),
      // when the page scrolls sideways, name what sticks out anywhere in the document (no tolerance)
      overflowBy: document.documentElement.scrollWidth > document.documentElement.offsetWidth
        ? [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth).slice(0, 4).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 50)}@${e.getBoundingClientRect().right.toFixed(1)}`)
        : [],
      wide: [...document.querySelectorAll(":is(main, [role=dialog]) *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 40)}:${(e.textContent || "").slice(0, 30)}@${Math.round(e.getBoundingClientRect().left)}-${Math.round(e.getBoundingClientRect().right)}/${innerWidth}`),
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
  const ctxOf = (ip: string) => browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
  const open = async (who: string, ip: string, totpRole = false) => {
    const c = await ctxOf(ip);
    const p = await c.newPage();
    current = p;
    p.on("console", onConsole);
    await signIn(p, seed.people[who].email, totpRole);
    return { c, p };
  };
  const L = "/keuangan/kewajiban";
  const FORM = "Catat Setoran QRIS/EDC";
  // a ledger is one row of the list that opens to its movements: open it, then read the whole of it
  const row = async (p: Page, ledger: string) => {
    const r = p.locator(`details#${ledger}`);
    await r.waitFor();
    if ((await r.getAttribute("open")) === null) await r.locator("summary").click();
    return r.innerText();
  };
  const openForm = async (p: Page) => {
    if ((await p.getByRole("form", { name: FORM }).count()) === 0) await p.getByRole("button", { name: FORM }).click();
    await p.getByRole("form", { name: FORM }).waitFor();
    return p.getByRole("form", { name: FORM });
  };

  const fin = await open("fin", "203.0.113.251", true);
  await fin.p.goto(`${BASE}${L}`);
  const c0 = await row(fin.p, "gateway_clearing");
  flow.push(["finance: Kliring gateway closes at Rp800.000 with QRIS Rp300.000 and EDC Rp500.000; the settlement button is offered",
    /Saldo akhir\s*Rp800\.000/.test(c0) && /QRIS\s*Rp300\.000/.test(c0) && /EDC\s*Rp500\.000/.test(c0) && (await fin.p.getByRole("button", { name: FORM }).count()) === 1]);
  await layouts(fin.p, L, "kewajiban");
  await layouts(fin.p, L, "setoran-form", async () => { await openForm(fin.p); });

  // the fee as typed; Enter in a field only asks (ConfirmSubmit step 1), naming the figures
  let f = await openForm(fin.p);
  // d-money: an unfinished form is pointed at by the browser; it was asked "Rp0 dicairkan, Rp0 masuk rekening?" before
  await f.getByRole("button", { name: "Simpan Setoran" }).click();
  flow.push(["an empty form asks nothing", (await fin.p.getByRole("button", { name: "Ya, Simpan Setoran" }).count()) === 0]);
  await pickOption(f.getByLabel("Cabang"), seed.branches.b1);
  await pickOption(f.getByLabel("Metode"), "qris_manual");
  await f.getByLabel("Nomor referensi di rekening koran").fill("STL-UI-0001");
  await f.getByLabel("Jumlah transaksi yang dicairkan (Rp)").fill("400000");
  await f.getByLabel("Masuk rekening (Rp)").fill("397200");
  const fee1 = /Biaya MDR: Rp2\.800/.test(await f.innerText());
  await f.getByLabel("Masuk rekening (Rp)").press("Enter");
  const q1 = await fin.p.getByRole("alert").filter({ hasText: "Catat setoran QRIS Cabang Kemang" }).first().innerText();
  flow.push(["the MDR fee shows as typed (Rp2.800); Enter only asks, naming method, branch, cleared, received and fee",
    fee1 && /Rp400\.000 dicairkan, Rp397\.200 masuk rekening, biaya MDR Rp2\.800/.test(q1)]);
  await measure(fin.p, "setoran-confirm-1440", "setoran-confirm-1440");
  await fin.p.setViewportSize({ width: 390, height: 900 });
  await measure(fin.p, "setoran-confirm-390", "setoran-confirm-390");
  await fin.p.setViewportSize({ width: 1440, height: 900 });
  // above the open manual-QRIS clearing (Rp300.000): refused, the form keeps what was typed
  await fin.p.getByRole("button", { name: "Ya, Simpan Setoran" }).click();
  await fin.p.getByRole("alert").filter({ hasText: "melebihi uang yang masih menunggu cair" }).first().waitFor();
  f = await openForm(fin.p);
  flow.push(["a payout above the open clearing is refused in Bahasa Indonesia; the reference is kept",
    (await f.getByLabel("Nomor referensi di rekening koran").inputValue()) === "STL-UI-0001"]);
  await measure(fin.p, "setoran-error-1440", "setoran-error-1440");

  // the real payout: Rp300.000 cleared, Rp297.900 in the bank, MDR Rp2.100
  await pickOption(f.getByLabel("Cabang"), seed.branches.b1);
  await pickOption(f.getByLabel("Metode"), "qris_manual");
  await f.getByLabel("Jumlah transaksi yang dicairkan (Rp)").fill("300.000");
  await f.getByLabel("Masuk rekening (Rp)").fill("297.900");
  await f.getByRole("button", { name: "Simpan Setoran" }).click();
  await fin.p.getByRole("button", { name: "Ya, Simpan Setoran" }).click();
  await fin.p.getByRole("status").filter({ hasText: "Setoran dicatat" }).first().waitFor();
  const ok = await fin.p.getByRole("status").filter({ hasText: "Setoran dicatat" }).first().innerText();
  const c1 = await row(fin.p, "gateway_clearing");
  const b1 = await row(fin.p, "cash_bank");
  flow.push(["recorded: Setoran dicatat with the MDR; Kliring gateway shows Setoran QRIS/EDC −Rp300.000 and closes at Rp500.000; Kas & Bank Rp297.900",
    /Rp300\.000 dicairkan, biaya MDR Rp2\.100/.test(ok) && /Setoran QRIS\/EDC\s*-?−?Rp300\.000/.test(c1) && /Saldo akhir\s*Rp500\.000/.test(c1)
      && /Setoran QRIS\/EDC\s*Rp297\.900/.test(b1)]);
  await layouts(fin.p, L, "kewajiban-after");
  await fin.c.close();

  // owner and auditor: read, no settlement form (finance only)
  for (const [who, ip] of [["own", "203.0.113.252"], ["au", "203.0.113.253"]] as const) {
    const x = await open(who, ip, true);
    await x.p.goto(`${BASE}${L}`);
    const t = await row(x.p, "gateway_clearing");
    flow.push([`${who}: reads Kliring gateway Rp500.000 without the settlement button`, /Saldo akhir\s*Rp500\.000/.test(t) && (await x.p.getByRole("button", { name: FORM }).count()) === 0]);
    await x.c.close();
  }
} catch (e) {
  report.error = String(e).slice(0, 400);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
}
