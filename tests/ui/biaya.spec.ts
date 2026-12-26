// T-084 browser evidence (Biaya Operasional & Kas Kecil, UX-22 ▸ Biaya, PR-79) at 390/820/1180/1440 and 200 % text: finance reads the
// period's expenses with totals per branch, filters by funding (rows, filtered-empty) and branch; records a petty-cash expense with a
// receipt (a missing receipt refused first) and an unpaid expense (one payable, visible in Pembelian › Utang); reverses the unpaid one
// (its payable with it); a paid one cannot be reversed; the manager records at the active branch and reads only it; the receipt preview
// renders; the auditor reads without forms; admin pusat has no access; a clinic without categories shows the blocked state and its
// owner adds the first category. No console error. HYG-AUDIT-96: Bank chosen as Sumber dana survives the form reset after a zero
// amount is refused before the database: the expense is recorded from Bank, not Kas Kecil.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/biaya.spec.ts out-dir
// Seed: tests/ui/seeds/biaya.seed.ts — run: pnpm ui:run tests/ui/biaya.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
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
  password: string; people: Record<string, { email: string; staffId: string }>; branches: Record<string, string>; categories: Record<string, string>;
  expenses: { bsd: string; petty: string; paid: string }; early: string; today: string;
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
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  check(): Promise<void>; getAttribute(n: string): Promise<string | null>; selectOption(v: string | object): Promise<unknown>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
  isChecked(): Promise<boolean>;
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
        if (e.closest("details:not([open])")) return false; // Chrome gives the closed filter panel a box; it is measured open below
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

function png(): Buffer {
  const w = 48, h = 32;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.fill(y % 8 < 2 ? 140 : 240, y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3);
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([Buffer.from(t), d]))); return Buffer.concat([l, Buffer.from(t), d, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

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
    await signIn(p, seed.people[who].email, totpRole);
    return { c, p };
  };
  const L = "/keuangan/biaya";
  const openSheet = async (p: Page) => {
    if ((await p.getByRole("form", { name: "Catat biaya" }).count()) === 0) await p.getByRole("button", { name: "Catat Biaya" }).click();
    await p.getByRole("form", { name: "Catat biaya" }).waitFor();
    return p.getByRole("form", { name: "Catat biaya" });
  };

  // Finance: the period's expenses (both branches), the totals, funding and branch filters.
  const fin = await open("fin", "203.0.113.241", true);
  await fin.p.goto(`${BASE}${L}`);
  await fin.p.getByRole("region", { name: "Total biaya periode" }).waitFor();
  const l0 = await main(fin.p);
  flow.push(["finance reads the period: three expenses of both branches, total Rp980.000 with per-branch totals",
    /Rp980\.000/.test(l0) && /Cabang Kemang\s+Rp735\.000/.test(l0) && /Cabang BSD\s+Rp245\.000/.test(l0) && /Ongkos kurir/.test(l0) && /Kertas dan tinta/.test(l0) && /Utang lunas/.test(l0)]);
  await layouts(fin.p, L, "biaya");
  await fin.p.setViewportSize({ width: 390, height: 900 });
  await fin.p.locator("main:visible summary").filter({ hasText: "Filter" }).first().click();
  await fin.p.waitForTimeout(600);
  await measure(fin.p, "biaya-filter-390", "biaya-filter-390");
  await fin.p.setViewportSize({ width: 1440, height: 900 });
  await fin.p.goto(`${BASE}${L}?dana=petty_cash`);
  await fin.p.getByRole("region", { name: "Total biaya periode" }).waitFor();
  const l1 = await main(fin.p);
  await fin.p.goto(`${BASE}${L}?dana=cash`);
  await fin.p.getByText("Tidak ada biaya yang cocok dengan filter.").waitFor();
  const emptyReset = await fin.p.getByRole("link", { name: "Hapus Filter" }).count();
  await layouts(fin.p, `${L}?dana=cash`, "biaya-filtered-empty");
  await fin.p.goto(`${BASE}${L}?cabang=${seed.branches.b2}`);
  await fin.p.getByRole("region", { name: "Total biaya periode" }).waitFor();
  const l2 = await main(fin.p);
  flow.push(["funding and branch filters: Kas Kecil only the courier fare; Tunai filtered-empty with Hapus Filter; BSD only its paper",
    /Ongkos kurir/.test(l1) && !/Kertas dan tinta/.test(l1) && emptyReset === 1 && (await fin.p.getByRole("button", { name: "Cabang: Cabang BSD" }).count()) === 1
    && /Kertas dan tinta/.test(l2) && !/Ongkos kurir/.test(l2)]);

  // Catat Biaya: petty cash without a receipt refused; then with the receipt.
  await fin.p.goto(`${BASE}${L}`);
  let f = await openSheet(fin.p);
  await layouts(fin.p, L, "biaya-form", async () => { await openSheet(fin.p); });
  f = await openSheet(fin.p);
  await pickOption(f.getByLabel("Cabang"), seed.branches.b1);
  await pickOption(f.getByLabel("Kategori"), seed.categories.transport);
  await f.getByLabel("Jumlah (Rp)").fill("120.000");
  await f.getByLabel("Keterangan").fill("Parkir dan tol antar sampel lab");
  // The browser's own required check would stop the submit: drop it to prove the server refuses too.
  await fin.p.evaluate(() => document.querySelectorAll("input[name=receipt]").forEach((e) => e.removeAttribute("required")));
  // UX4D-10: the post is held for a second, so the pressed button is seen pending.
  await fin.p.route("**/keuangan/biaya*", async (r: { request(): { method(): string }; continue(): Promise<void> }) => { if (r.request().method() === "POST") await new Promise((d) => setTimeout(d, 1000)); await r.continue(); });
  await f.getByRole("button", { name: "Simpan Biaya" }).click();
  const busy = f.getByRole("button", { name: "Menyimpan…" });
  await busy.waitFor();
  flow.push(["UX4D-10: while the save runs the button says Menyimpan…, aria-busy and aria-disabled",
    (await busy.getAttribute("aria-busy")) === "true" && (await busy.getAttribute("aria-disabled")) === "true"]);
  await fin.p.getByRole("alert").filter({ hasText: "wajib dilampiri bukti" }).first().waitFor();
  await fin.p.unroute("**/keuangan/biaya*");
  await f.getByRole("button", { name: "Simpan Biaya" }).waitFor();
  // UX4D-01: the refusal is an alert with an icon. Here the field says the same sentence itself, so the panel is only read aloud (form-notice.tsx,
  // data-twice); its border is seen at the refused Batalkan Biaya below. UX4D-10: the file input is invalid, described by the message and focused.
  const refused = await fin.p.evaluate(() => {
    const form = document.querySelector('form[aria-label="Catat biaya"]')!;
    const panel = form.querySelector('[data-slot="form-error"]');
    const file = form.querySelector<HTMLInputElement>("input[name=receipt]")!;
    const by = (file.getAttribute("aria-describedby") ?? "").split(" ").map((i) => document.getElementById(i)?.textContent ?? "");
    const field = (n: string) => form.querySelector<HTMLInputElement>(`[name=${n}]`)?.value ?? "";
    return {
      panel: panel?.getAttribute("role") === "alert" && /wajib dilampiri bukti/.test(panel.textContent ?? "") && !!panel.querySelector("svg[aria-hidden=true]"),
      once: [...form.querySelectorAll("p")].filter((e) => /wajib dilampiri bukti/.test(e.textContent ?? "") && e.getBoundingClientRect().width > 1).length === 1,
      fileInvalid: file.getAttribute("aria-invalid") === "true", described: /wajib dilampiri bukti/.test(by[0] ?? "") && /maksimal 5 MB/.test(by[1] ?? ""), focused: document.activeElement === file,
      othersValid: form.querySelectorAll("[aria-invalid=true]").length === 1, amount: field("amount"), description: field("description"), branch: field("branch"), category: field("category"),
    };
  });
  flow.push(["UX4D-01: a refused Catat Biaya answers in [data-slot=form-error]: role=alert and an icon; the sentence is seen once, at its field", refused.panel && refused.once]);
  flow.push(["UX4D-10: the missing receipt marks only its input: aria-invalid, described by the message then the help, focused",
    { invalid: refused.fileInvalid, described: refused.described, focused: refused.focused, onlyIt: refused.othersValid }]);
  flow.push(["UX4D-10: the typed values stay after the refusal", {
    amount: refused.amount.replace(/\D/g, "") === "120000", description: refused.description === "Parkir dan tol antar sampel lab",
    branch: refused.branch === seed.branches.b1, category: refused.category === seed.categories.transport,
  }]);
  await measure(fin.p, "biaya-form-error-1440", "biaya-form-error-1440");
  flow.push(["a petty-cash expense without a receipt is refused; the sheet stays open with the description kept",
    (await fin.p.getByRole("form", { name: "Catat biaya" }).getByLabel("Keterangan").inputValue()) === "Parkir dan tol antar sampel lab"]);
  // HYG-AUDIT-95: Tutup closes the sheet, but its idempotency key and what was typed stay: opened again, it holds both.
  const keyOf = () => fin.p.getByRole("form", { name: "Catat biaya" }).locator("input[name=key]").inputValue();
  const keyBefore = await keyOf();
  await fin.p.getByRole("dialog", { name: "Catat Biaya" }).getByRole("button", { name: "Tutup" }).click();
  await fin.p.getByRole("form", { name: "Catat biaya" }).waitFor({ state: "detached" });
  f = await openSheet(fin.p);
  flow.push(["HYG-AUDIT-95: after a refusal and Tutup, Catat Biaya opens again with the same idempotency key and the typed description",
    (await keyOf()) === keyBefore && (await f.getByLabel("Keterangan").inputValue()) === "Parkir dan tol antar sampel lab"]);
  await pickOption(f.getByLabel("Cabang"), seed.branches.b1);
  await pickOption(f.getByLabel("Kategori"), seed.categories.transport);
  await f.getByLabel("Jumlah (Rp)").fill("120.000");
  await f.getByLabel("Keterangan").fill("Parkir dan tol antar sampel lab");
  await f.getByLabel("Bukti (wajib)").setInputFiles({ name: "parkir.png", mimeType: "image/png", buffer: png() });
  await f.getByRole("button", { name: "Simpan Biaya" }).click();
  await fin.p.waitForURL(/\/keuangan\/biaya\/[0-9a-f-]{36}\?tanggal=.*&baru=1/);
  await fin.p.getByRole("img", { name: /Bukti biaya Transportasi/ }).waitFor();
  const d1 = await main(fin.p);
  const ok1 = await fin.p.evaluate(() => { const i = document.querySelector("main img") as HTMLImageElement | null; return !!i && i.complete && i.naturalWidth === 48; });
  flow.push(["recorded with its receipt: the detail shows Biaya dicatat, Kas Kecil, the receipt preview rendered", /Biaya dicatat/.test(d1) && /Kas Kecil/.test(d1) && ok1]);
  await layouts(fin.p, fin.p.url().replace(BASE, "").replace("&baru=1", ""), "biaya-detail");

  // Belum Dibayar: one payable, visible in Pembelian › Utang; then reversed with it.
  await fin.p.goto(`${BASE}${L}`);
  f = await openSheet(fin.p);
  await pickOption(f.getByLabel("Cabang"), seed.branches.b1);
  await pickOption(f.getByLabel("Kategori"), seed.categories.ac);
  await f.getByLabel("Jumlah (Rp)").fill("430000");
  await f.getByLabel("Belum Dibayar").check();
  await f.getByLabel("Pemasok", { exact: true }).waitFor();
  await f.getByLabel("No. faktur pemasok (opsional)").fill("SAS/2026/131");
  await f.getByLabel("Keterangan").fill("Ganti freon AC ruang tunggu");
  await layouts(fin.p, L, "biaya-form-unpaid", async () => { const g = await openSheet(fin.p); await g.getByLabel("Belum Dibayar").check(); await g.getByLabel("Pemasok", { exact: true }).waitFor(); });
  f = await openSheet(fin.p);
  await pickOption(f.getByLabel("Cabang"), seed.branches.b1);
  await pickOption(f.getByLabel("Kategori"), seed.categories.ac);
  await f.getByLabel("Jumlah (Rp)").fill("430000");
  await f.getByLabel("Belum Dibayar").check();
  await f.getByLabel("No. faktur pemasok (opsional)").fill("SAS/2026/131");
  await f.getByLabel("Keterangan").fill("Ganti freon AC ruang tunggu");
  await f.getByRole("button", { name: "Simpan Biaya" }).click();
  await fin.p.waitForURL(/\/keuangan\/biaya\/[0-9a-f-]{36}\?tanggal=.*&baru=1/);
  await fin.p.getByRole("heading", { name: "Utang pemasok" }).waitFor();
  const d2 = await main(fin.p);
  const unpaidUrl = fin.p.url().replace("&baru=1", "");
  await fin.p.goto(`${BASE}/pembelian/utang?cabang=${seed.branches.b1}`);
  await fin.p.locator("main:visible").getByText(/SAS\/2026\/131/).filter({ visible: true }).first().waitFor();
  const u1 = await main(fin.p);
  flow.push(["an unpaid expense creates exactly one payable (Faktur SAS/2026/131, Utang terbuka) listed once in Pembelian › Utang",
    /Faktur SAS\/2026\/131/.test(d2) && /Utang terbuka/.test(d2) && (u1.match(/SAS\/2026\/131/g) ?? []).length === 1]);
  await fin.p.goto(unpaidUrl);
  await fin.p.getByRole("form", { name: "Batalkan biaya" }).waitFor();
  // HYG-AUDIT-95: a refused answer (reason too short) keeps the form mounted, and the open question closes with focus on its button.
  await fin.p.getByRole("form", { name: "Batalkan biaya" }).getByLabel("Alasan").fill("ab");
  await fin.p.getByRole("button", { name: "Batalkan Biaya Rp430.000" }).click();
  await fin.p.getByRole("button", { name: "Ya, Batalkan Biaya Rp430.000" }).click();
  await fin.p.getByRole("form", { name: "Batalkan biaya" }).getByRole("alert").filter({ hasText: "Tulis alasan (3 sampai 300 huruf)." }).waitFor();
  flow.push(["UX4D-01: a refusal that no field repeats is seen as a panel: role=alert, a border and an icon", await fin.p.evaluate(() => {
    const panel = document.querySelector('form[aria-label="Batalkan biaya"] [data-slot="form-error"]');
    return panel?.getAttribute("role") === "alert" && panel.getBoundingClientRect().width > 100 && parseFloat(getComputedStyle(panel).borderTopWidth) >= 1 && !!panel.querySelector("svg[aria-hidden=true]");
  })]);
  await fin.p.getByRole("button", { name: "Batalkan Biaya Rp430.000", exact: true }).waitFor();
  let focused = false; // the focus moves in an effect after the question closes
  for (let i = 0; i < 20 && !focused; i++) {
    focused = (await fin.p.evaluate(() => document.activeElement?.textContent ?? "")) === "Batalkan Biaya Rp430.000";
    if (!focused) await fin.p.waitForTimeout(100);
  }
  flow.push(["HYG-AUDIT-95: a refused Batalkan Biaya closes its question; focus is back on Batalkan Biaya",
    (await fin.p.getByRole("button", { name: "Ya, Batalkan Biaya Rp430.000" }).count()) === 0 && focused]);
  await fin.p.getByRole("form", { name: "Batalkan biaya" }).getByLabel("Alasan").fill("Salah pemasok, dicatat ulang");
  await fin.p.waitForTimeout(600); // one place pressed twice within 450 ms is one press (components/ui/layer-press.ts)
  await fin.p.locator("[data-rest]").first().waitFor({ state: "detached" });
  await fin.p.getByRole("button", { name: "Batalkan Biaya Rp430.000" }).click();
  await fin.p.getByRole("button", { name: "Ya, Batalkan Biaya Rp430.000" }).click(); // HYG-AUDIT-39 confirm step
  await fin.p.getByRole("form", { name: "Batalkan biaya" }).waitFor({ state: "detached" });
  await fin.p.goto(unpaidUrl);
  await fin.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(fin.p);
  const d3 = await main(fin.p);
  await fin.p.goto(`${BASE}/pembelian/utang?cabang=${seed.branches.b1}`);
  await fin.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(fin.p);
  await fin.p.waitForTimeout(300);
  const u2 = await fin.p.getByRole("table", { name: "Faktur pemasok" }).getByRole("row").filter({ hasText: "SAS/2026/131" }).first().innerText();
  flow.push(["reversing the unpaid expense reverses its payable: Dibatalkan, no Batalkan form, no longer open in Pembelian › Utang",
    /Dibatalkan/.test(d3) && (await fin.p.getByRole("form", { name: "Batalkan biaya" }).count()) === 0 && /Dibatalkan/.test(u2) && !/Belum lunas|Lewat jatuh tempo/.test(u2)]);
  // A paid expense: no reverse form, the reason shown.
  await fin.p.goto(`${BASE}${L}/${seed.expenses.paid}?tanggal=${seed.early}`);
  await fin.p.getByRole("heading", { name: "Utang pemasok" }).waitFor();
  const d4 = await main(fin.p);
  flow.push(["a paid expense cannot be reversed: Utang lunas and the reason, no form", /Utang lunas/.test(d4) && /tidak dapat dibatalkan/.test(d4) && (await fin.p.getByRole("form", { name: "Batalkan biaya" }).count()) === 0]);

  // HYG-AUDIT-96 (form reset): Bank chosen, a zero amount refused before the database, so the form keeps n (not remounted) and React
  // resets it in place: the funding must survive, or the resend records the expense from Kas Kecil (the mount-time choice).
  await fin.p.goto(`${BASE}${L}`);
  f = await openSheet(fin.p);
  await pickOption(f.getByLabel("Cabang"), seed.branches.b1);
  await pickOption(f.getByLabel("Kategori"), seed.categories.transport);
  await f.getByLabel("Bank").check();
  await f.getByLabel("Jumlah (Rp)").fill("0");
  await f.getByLabel("Keterangan").fill("Biaya administrasi transfer bank");
  await f.getByRole("button", { name: "Simpan Biaya" }).click();
  await f.getByRole("alert").filter({ hasText: "Isi jumlah biaya." }).waitFor();
  const bankKept = await f.getByLabel("Bank").isChecked() && !(await f.getByLabel("Kas Kecil").isChecked());
  await f.getByLabel("Jumlah (Rp)").fill("6500");
  await f.getByRole("button", { name: "Simpan Biaya" }).click();
  await fin.p.waitForURL(/\/keuangan\/biaya\/[0-9a-f-]{36}\?tanggal=.*&baru=1/);
  await fin.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(fin.p);
  // The list beside the record names other expenses from Kas Kecil; in the record itself, from Rincian on, it means the wrong funding.
  const whole = await main(fin.p);
  const d5 = whole.slice(whole.search(/^Rincian$/m));
  flow.push(["HYG-AUDIT-96: Bank survives the refused zero amount; the expense is recorded from Bank (not Kas Kecil)", {
    bankKept, recordedFromBank: /Biaya dicatat/.test(d5) && /Sumber dana\s+Bank/.test(d5) && !/Kas Kecil/.test(d5) && /Biaya administrasi transfer bank/.test(d5),
  }]);
  await fin.c.close();

  // Manager: the active branch only; records there (no branch picker).
  const mgr = await open("mgr", "203.0.113.242", true);
  await mgr.p.goto(`${BASE}${L}`);
  await mgr.p.getByRole("region", { name: "Total biaya periode" }).waitFor();
  const m1 = await main(mgr.p);
  f = await openSheet(mgr.p);
  const pickers = await f.getByLabel("Cabang").count();
  await pickOption(f.getByLabel("Kategori"), seed.categories.atk);
  await f.getByLabel("Jumlah (Rp)").fill("35000");
  const noDrawer = (await f.getByLabel("Tunai", { exact: true }).count()) === 0; // 0273: a new cost is never paid from the drawer
  await f.getByLabel("Kas Kecil").check();
  await f.getByLabel("Keterangan").fill("Map dan klip berkas");
  await f.getByLabel("Bukti (wajib)").setInputFiles({ name: "atk.png", mimeType: "image/png", buffer: png() });
  await f.getByRole("button", { name: "Simpan Biaya" }).click();
  await mgr.p.waitForURL(/baru=1/);
  await mgr.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(mgr.p);
  const m2 = await main(mgr.p);
  flow.push(["the manager reads only Kemang (not BSD's paper), is not offered Tunai, records petty cash at the active branch without a branch picker",
    !/Kertas dan tinta/.test(m1) && /Ongkos kurir/.test(m1) && pickers === 0 && noDrawer && /Cabang Kemang/.test(m2) && /Sumber dana\s+Kas Kecil/.test(m2)]);
  await layouts(mgr.p, L, "biaya-manager");
  await mgr.c.close();

  // Auditor: reads both branches, no form, no category sheet.
  const au = await open("au", "203.0.113.243", true);
  await au.p.goto(`${BASE}${L}`);
  await au.p.getByRole("region", { name: "Total biaya periode" }).waitFor();
  const a1 = await main(au.p);
  flow.push(["the auditor reads both branches read-only (no Catat Biaya, no Kategori Biaya)", /Kertas dan tinta/.test(a1) && /Mode baca/.test(a1)
    && (await au.p.getByRole("button", { name: "Catat Biaya" }).count()) === 0 && (await au.p.getByRole("button", { name: "Kategori Biaya" }).count()) === 0]);
  await au.p.goto(`${BASE}${L}/${seed.expenses.petty}`);
  await au.p.getByRole("img", { name: /Bukti biaya/ }).waitFor();
  flow.push(["the auditor opens one expense by its address alone (no date): the receipt preview, no reverse form",
    (await au.p.getByRole("form", { name: "Batalkan biaya" }).count()) === 0 && (await au.p.getByRole("button", { name: /Batalkan|Simpan|Catat/ }).count()) === 0]);
  await au.c.close();

  // Admin pusat: no access (DEC-097).
  const ap = await open("ap", "203.0.113.244", true);
  await ap.p.goto(`${BASE}${L}`);
  await ap.p.getByText("Anda tidak memiliki akses ke biaya operasional.").filter({ visible: true }).waitFor();
  await layouts(ap.p, L, "biaya-blocked-role");
  await ap.p.evaluate(new Function(`document.documentElement.dataset.probe = "${seed.expenses.petty}"`) as () => void);
  const r = await ap.p.evaluate(async () => (await fetch(location.origin + "/keuangan/biaya/bukti/" + document.documentElement.dataset.probe)).status).catch(() => -1);
  flow.push(["admin pusat: no access to the list, the receipt route answers 404", !/Ongkos kurir/.test(await main(ap.p)) && r === 404]);
  await ap.c.close();

  // A clinic without categories: the blocked state; its owner adds the first category, then may record.
  const o2 = await open("own2", "203.0.113.245", true);
  await o2.p.goto(`${BASE}${L}`);
  await o2.p.getByText("Belum ada kategori biaya.").waitFor();
  await layouts(o2.p, L, "biaya-no-category");
  await o2.p.getByRole("button", { name: "Kategori Biaya" }).click();
  const c = o2.p.getByRole("form", { name: "Tambah kategori biaya" });
  await c.getByLabel("Kategori baru").fill("Listrik & Air");
  await c.getByRole("button", { name: "Tambah Kategori" }).click();
  const sheet = o2.p.getByRole("dialog", { name: "Kategori Biaya" });
  await sheet.getByRole("status").filter({ hasText: "Kategori ditambahkan." }).waitFor();
  // The category list edits names in place (an input's value is not in innerText), so the new one is found by its input.
  await sheet.locator("input[value='Listrik & Air']").waitFor();
  await sheet.getByRole("button", { name: "Tutup" }).click();
  await o2.p.getByRole("button", { name: "Catat Biaya" }).waitFor();
  const n1 = await main(o2.p);
  flow.push(["no category: blocked state, the owner adds Listrik & Air, Catat Biaya appears, the empty state reads Belum ada biaya di periode ini",
    /Belum ada biaya di periode ini/.test(n1) && !/Belum ada kategori biaya/.test(n1)]);
  await o2.c.close();
} catch (e) {
  report.error = String(e).slice(0, 400);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
}
