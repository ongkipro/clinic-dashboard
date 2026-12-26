// T-060 browser evidence (Stok, UX-11, 17:50, 17:294–296, 19 §2.9, PR-17, CLIN-019, PR-44) at 390/820/1180/1440 and
// 200 % text. The pharmacist lands on Kartu, sees the item list with the low and near-expiry flags, opens the toxin
// (batches in FEFO order, the next batch marked), receives stock, opens a vial, quarantines the near-expiry batch
// (Batch & Kedaluwarsa lists it and the vial), sets a level; purchasing adds Serum from the catalog; the pharmacist
// runs a blind count that exceeds the threshold, which waits in Persetujuan; the owner approves it there and the
// card shows the adjustment. No console error.
// HYG-AUDIT-20 (wave 18, seed stok-w18 = the T-060 seed, no supplier): a "Penerimaan dari pemasok" without a supplier shows the
// supplier_required copy and receives nothing; Stok awal still receives.
// HYG-AUDIT-61: at 390 px the Kedaluwarsa date sheet and the Asal select sheet open and are measured on their own (sheet-*-390).
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/stok.spec.ts out-dir
// Seed: tests/ui/seeds/stok.seed.ts — run: pnpm ui:run tests/ui/stok.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string }>; branches: Record<string, string>; items: Record<string, string> };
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
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: { exact?: boolean }): Locator; getAttribute(n: string): Promise<string | null>; evaluate<T>(f: (e: Element) => T): Promise<T>;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  check(): Promise<void>; uncheck(): Promise<void>; isChecked(): Promise<boolean>; isDisabled(): Promise<boolean>; nth(i: number): Locator; inputValue(): Promise<string>; selectOption(v: string | object): Promise<unknown>; evaluateAll<T>(f: (e: Element[]) => T): Promise<T>; allInnerTexts(): Promise<string[]>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
  evaluate<T>(f: (e: Element) => T): Promise<T>;
  focus(): Promise<void>;
  boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null>;
  scrollIntoViewIfNeeded(): Promise<void>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp, o?: { waitUntil?: "load" | "commit" }): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator; locator(s: string): Locator; url(): string;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  keyboard: { press(k: string): Promise<void> };
  mouse: { move(x: number, y: number, o?: { steps?: number }): Promise<void>; down(): Promise<void>; up(): Promise<void> };
};
async function signIn(page: Page, email: string, totpRole = true) {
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
      // A checkbox's target is its label (clicking the label toggles it; the label is 44 px high).
      // Text squeezed to a sliver (one letter per line at 200 %): a value cell narrower than four
      // characters of its own font while holding more text than that.
      // Text squeezed to a sliver: a block narrower than four characters of its own font holding more text
      // than that (inline spans are measured by their line box, so only block-level spans count).
      squeezed: [...document.querySelectorAll("main dd, main p, main span")].filter((e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        const em = parseFloat(cs.fontSize);
        // HYG-AUDIT-70: squeezed means wrapped to a sliver (more than three lines in under four characters of width), as in the
        // other specs; a short word in a badge ("Merah", "Aktif") is narrower than 4 em on one line and is not squeezed.
        const lh = parseFloat(cs.lineHeight) || em * 1.2;
        return cs.display !== "inline" && r.width > 0 && r.width < 4 * em && r.height > 3 * lh && (e.textContent ?? "").trim().length > 4;
      }).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 30)}:${(e.textContent || "").trim().slice(0, 30)}`),
      wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 40)}:${(e.textContent || "").slice(0, 30)}@${Math.round(e.getBoundingClientRect().left)}-${Math.round(e.getBoundingClientRect().right)}/${innerWidth}`),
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
      await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
      if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(150);
      const shoot = (zoom === 1 && (w === 390 || w === 1440)) || (zoom === 2 && w === 390);
      await measure(page, `${name}-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `${name}-${w}${zoom === 2 ? "-200" : ""}` : undefined);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}${path}`); // drop the injected 200 % style before the next step (review r1 P2-3)
  await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
}
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));

const browser = await chromium.launch();
let current: Page | null = null;
try {
  const ctxOf = (ip: string) => browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
  const main = (p: Page) => p.locator("main:visible").innerText();
  const open = async (who: string, totpRole: boolean, ip: string) => {
    const c = await ctxOf(ip);
    const p = await c.newPage();
    current = p;
    p.on("console", onConsole);
    await signIn(p, seed.people[who].email, totpRole);
    return { c, p };
  };
  const ok = async (p: Page, text: string | RegExp) => p.getByRole("status").filter({ hasText: text }).first().waitFor();

  const rested = async (p: Page) => { await p.waitForTimeout(500); await p.locator("[data-rest]").first().waitFor({ state: "detached" }); }; // what comes to the place of a press rests 1.6 s (ui/layer-press.ts)

  // Pharmacist: /stok lands on Master Item; Kartu with its movements; the item list with flags.
  const ph = await open("ph", false, "203.0.113.241");
  await ph.p.goto(`${BASE}/stok`);
  await ph.p.waitForURL(`${BASE}/stok/item`);
  flow.push(["pharmacist: /stok lands on Master Item", await ph.p.getByRole("heading", { name: "Master Item", level: 1 }).waitFor().then(() => true)]);
  await ph.p.goto(`${BASE}/stok/kartu`);
  await ph.p.getByRole("heading", { name: /^Kartu Stok/, level: 1 }).waitFor();
  flow.push(["pharmacist: Kartu Stok with the receive movements", /Kasa Steril[\s\S]*Terima[\s\S]*KAS-1/.test(await main(ph.p))]);
  await layouts(ph.p, "/stok/kartu", "kartu");
  await ph.p.goto(`${BASE}/stok/item`);
  await ph.p.getByRole("heading", { name: "Master Item", level: 1 }).waitFor();
  const list = await main(ph.p);
  flow.push(["item list: gauze low, toxin near expiry, fit and total quantities", /Kasa Steril[^\n]*[\s\S]*?Rendah\s+50 pcs/.test(list) && /Toksin Botulinum 100U[^\n]*[\s\S]*?Hampir kedaluwarsa\s+400 U/.test(list)]);
  await layouts(ph.p, "/stok/item", "item");

  // Toxin detail: FEFO order, receive, open a vial, quarantine the near-expiry batch.
  await ph.p.goto(`${BASE}/stok/item/${seed.items.toxin}`);
  await ph.p.getByRole("heading", { name: "Toksin Botulinum 100U", level: 1 }).waitFor();
  const det = await main(ph.p);
  flow.push(["detail: batches in FEFO order, the earliest marked next", det.indexOf("TOX-B") >= 0 && det.indexOf("TOX-B") < det.indexOf("TOX-A") && /TOX-B\s+Dipakai berikutnya/.test(det)]);
  await layouts(ph.p, `/stok/item/${seed.items.toxin}`, "rincian");
  await ph.p.getByRole("button", { name: "Terima Stok" }).click();
  const recv = ph.p.getByRole("form", { name: "Terima stok" });
  // HYG-AUDIT-20 (wave 18): the seed has no supplier, so a "Penerimaan dari pemasok" (the form's default) cannot name one; pressing
  // Terima shows the supplier_required copy and receives nothing. Then the receipt is opening stock.
  flow.push(["HYG-AUDIT-20: no supplier → the hint to add one in Pembelian › Pemasok", (await recv.getByText("Belum ada pemasok aktif. Tambahkan dulu di Pembelian › Pemasok.").count()) === 1]);
  await recv.getByLabel("Nomor batch").fill("TOX-S");
  await recv.getByLabel("Kedaluwarsa").fill(new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10));
  await recv.getByLabel("Jumlah (U)").fill("10");
  await recv.getByLabel(/Harga satuan/).fill("12500");
  await recv.getByRole("button", { name: "Terima" }).click();
  // The Pemasok field's own required guard answers first (FormCombobox requiredMessage, W18 round 2; nothing is posted). The server's
  // supplier_required copy stays for a request that skips the browser.
  const FIELD_COPY = "Pilih pemasok. Untuk stok awal, ubah Asal menjadi Stok awal.";
  const refusal = recv.getByRole("alert").filter({ hasText: FIELD_COPY }).first();
  const refused = await refusal.waitFor({ timeout: 10_000 }).then(() => true, () => false);
  report.supplierRefusalCopy = refused ? (await refusal.innerText()).trim() : await recv.getByRole("alert").allInnerTexts().catch(() => null);
  flow.push(["HYG-AUDIT-20: Penerimaan dari pemasok without a supplier → \"Pilih pemasok. Untuk stok awal, ubah Asal menjadi Stok awal.\"", refused && report.supplierRefusalCopy === FIELD_COPY]);
  await ph.p.screenshot({ path: `${OUT}/w18-penerimaan-tanpa-pemasok-1440.png`, fullPage: true });
  flow.push(["HYG-AUDIT-20: nothing received (no batch TOX-S)", (await ph.p.getByText("Batch TOX-S").count()) === 0]);
  await pickOption(recv.getByLabel("Asal"), { label: "Stok awal" });
  await recv.getByLabel("Nomor batch").fill("TOX-C");
  await recv.getByLabel("Kedaluwarsa").fill(new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10));
  await recv.getByLabel("Jumlah (U)").fill("200");
  // Stok awal is costed since HYG-AUDIT-46 (receiveCosted): the unit cost is required.
  await recv.getByLabel(/Harga satuan/).fill("12500");
  await recv.getByRole("button", { name: "Terima" }).click();
  await ok(ph.p, "Stok awal dicatat.");
  await ph.p.getByText("Batch TOX-C").first().waitFor();
  await recv.waitFor({ state: "detached" });
  flow.push(["receive: the new batch appears; the sheet closes and the result stays by the button", (await ph.p.getByRole("status").filter({ hasText: "Stok awal dicatat." }).count()) === 1]);
  await ph.p.getByRole("button", { name: "Terima Stok" }).click();
  await recv.waitFor();
  // HYG-AUDIT-61 (W18-layout review R2-1): below 768 px FormDatePicker and FormSelect open bottom sheets (Radix portals outside
  // <main>). Open each at 390 px, measure only the sheet with the shared rule (44 px floor, names), screenshot it, close it.
  await ph.p.setViewportSize({ width: 390, height: 900 });
  for (const [key, field, slot] of [["sheet-date-390", "Kedaluwarsa", "date-sheet"], ["sheet-select-390", "Asal", "picker-sheet"]] as const) {
    await recv.getByLabel(field).click();
    const sheet = ph.p.locator(`[data-slot=${slot}]`);
    const opened = await sheet.waitFor({ timeout: 10_000 }).then(() => true, () => false);
    const t = opened ? await targets(ph.p, `[data-slot=${slot}]`) : null;
    (report.layout as Record<string, unknown>)[key] = t ?? { error: `${slot} did not open` };
    if (opened) await ph.p.screenshot({ path: `${OUT}/${key}.png` });
    flow.push([`390: ${field} opens its ${slot}; every sheet control is at least 44 px and named`, opened && t!.minTarget !== null && t!.under.length === 0 && t!.unnamed === 0]);
    await ph.p.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
  }
  await ph.p.setViewportSize({ width: 1440, height: 900 });
  await recv.getByLabel("Nomor batch").fill("TOX-X");
  await recv.getByLabel("Kedaluwarsa").fill(new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10));
  await recv.getByLabel("Jumlah (U)").fill("5");
  await recv.getByLabel(/Harga satuan/).fill("12500");
  await recv.getByRole("button", { name: "Terima" }).click();
  await ph.p.getByRole("alert").filter({ hasText: "kedaluwarsa" }).first().waitFor();
  flow.push(["CLIN-019: an expired batch is refused at receipt", true]);
  await recv.getByRole("button", { name: "Tutup" }).click();
  await recv.waitFor({ state: "detached" });
  // HYG-AUDIT-47: a second tab keeps the Buka Vial form of TOX-A from before the opening (a stale page).
  const stale = await ph.c.newPage();
  stale.on("console", onConsole);
  await stale.goto(`${BASE}/stok/item/${seed.items.toxin}`);
  await stale.getByRole("form", { name: "Buka vial TOX-A" }).waitFor();
  await ph.p.getByRole("form", { name: "Buka vial TOX-A" }).getByRole("button", { name: "Buka Vial" }).click();
  await ok(ph.p, "Vial dibuka");
  await ph.p.getByText(/Vial terbuka( di [^:]+)?: sisa 100 U/).first().waitFor();
  flow.push(["vial: opened with its use-by", true]);
  // HYG-AUDIT-47: the open TOX-A vial lapses (fixture: its use-by moved into the past on the throwaway database); Buka Vial from the
  // stale tab is refused with the Buang Sisa Vial copy and opens nothing; the use-by is restored afterwards.
  if (process.env.BOOKING_OTP_DB_URL) {
    const pg = (await import("pg")).default;
    const db = new pg.Client({ connectionString: process.env.BOOKING_OTP_DB_URL });
    db.on("error", () => {});
    await db.connect();
    const sql = async (q: string) => {
      try { await db.query(`begin; alter table opened_vials disable trigger opened_vials_guard; ${q}; alter table opened_vials enable always trigger opened_vials_guard; commit`); }
      catch (e) { await db.query("rollback"); throw e; }
    };
    const vialOf = `select ov.id from opened_vials ov join stock_batches sb on sb.tenant_id = ov.tenant_id and sb.id = ov.batch_id where sb.batch_no = 'TOX-A' and ov.state = 'open'`;
    try {
      const before = (await db.query(`select ov.opened_at::text a, ov.use_by::text u, (select count(*) from opened_vials x join stock_batches y on y.id = x.batch_id where y.batch_no = 'TOX-A')::int n from opened_vials ov where ov.id = (${vialOf})`)).rows[0];
      // opened_vials_check: use_by > opened_at, so the opening moves back a day too
      await sql(`update opened_vials set opened_at = now() - interval '25 hours', use_by = now() - interval '1 hour' where id = (${vialOf})`);
      try {
        await stale.getByRole("form", { name: "Buka vial TOX-A" }).getByRole("button", { name: "Buka Vial" }).click();
        await stale.getByRole("alert").filter({ hasText: "sudah lewat batas pakai. Tekan Buang Sisa Vial dulu" }).first().waitFor();
        const after = (await db.query(`select count(*)::int n, bool_and(ov.state = 'open') o from opened_vials ov join stock_batches sb on sb.id = ov.batch_id where sb.batch_no = 'TOX-A'`)).rows[0];
        flow.push(["HYG-AUDIT-47: Buka Vial over a lapsed open vial is refused (Buang Sisa Vial first); nothing opened or closed", after.n === before.n && after.o === true]);
        await stale.setViewportSize({ width: 390, height: 900 });
        await measure(stale, "vial-lapsed-390", "vial-lapsed-390");
      } finally {
        await sql(`update opened_vials set opened_at = '${before.a}'::timestamptz, use_by = '${before.u}'::timestamptz where id = (${vialOf})`);
      }
    } finally {
      await db.end();
    }
  }
  await stale.close();
  // HYG-AUDIT-45: the pharmacist sees Buang Sisa Vial on each open vial (the waste itself is covered in tests/inventory/disposal.test.ts).
  flow.push(["vial: Buang Sisa Vial offered to the pharmacist", (await ph.p.getByRole("button", { name: "Buang Sisa Vial" }).count()) >= 1]);
  const hold = ph.p.getByRole("form", { name: "Status batch TOX-B" });
  await ph.p.getByRole("button", { name: "Tahan atau Tarik batch TOX-B" }).click(); // the sheet asks the step and the reason
  await hold.getByLabel("Alasan karantina").fill("Suhu kulkas tidak tercatat");
  await hold.getByRole("button", { name: "Karantina", exact: true }).click();
  await ok(ph.p, "Batch dikarantina.");
  await ph.p.goto(`${BASE}/stok/item/${seed.items.toxin}`);
  await ph.p.getByRole("heading", { name: "Toksin Botulinum 100U", level: 1 }).waitFor();
  const det2 = await main(ph.p);
  flow.push(["CLIN-019: the quarantined batch is not next; the open vial is", /TOX-B[\s\S]*Karantina/.test(det2) && /TOX-A[\s\S]*Dipakai berikutnya/.test(det2)]);
  await ph.p.goto(`${BASE}/stok/batch`);
  await ph.p.getByRole("heading", { name: /^Batch & Kedaluwarsa/, level: 1 }).waitFor();
  const watch = await main(ph.p);
  flow.push(["watch: the open vial and the quarantined batch", /Vial terbuka[\s\S]*Toksin Botulinum 100U/.test(watch) && /TOX-B[\s\S]*Suhu kulkas tidak tercatat/.test(watch)]);
  await layouts(ph.p, "/stok/batch", "batch");

  // HYG-AUDIT-46 Buka Vial depot choice: a room depot holding part of TOX-C, then the vial is opened there (stock_vial_open_in).
  await ph.p.goto(`${BASE}/stok/depot`);
  await ph.p.getByRole("heading", { name: "Gudang & Depot", level: 1 }).waitFor();
  await ph.p.getByRole("button", { name: "Tambah Depot" }).click();
  const nd = ph.p.getByRole("form", { name: "Tambah depot" });
  await nd.getByLabel("Nama depot").fill("Ruang Tindakan 1");
  await pickOption(nd.getByLabel("Jenis"), { label: "Ruang Tindakan" });
  await nd.getByRole("button", { name: "Tambah Depot" }).click();
  await ok(ph.p, "Depot ditambahkan.");
  await ph.p.goto(`${BASE}/stok/depot`);
  await ph.p.getByRole("button", { name: "Pindah Stok" }).click();
  const mv = ph.p.getByRole("form", { name: "Pindah antar depot" });
  await mv.waitFor();
  await pickOption(mv.getByLabel("Batch"), { label: "Toksin Botulinum 100U · TOX-C · sisa 200 U" });
  await mv.getByLabel("Jumlah").fill("50");
  await ph.p.waitForTimeout(600); // one place pressed twice within 450 ms is one press (components/ui/layer-press.ts)
  await mv.getByRole("button", { name: "Pindahkan" }).click();
  await ok(ph.p, "Stok dipindahkan.");
  await ph.p.goto(`${BASE}/stok/item/${seed.items.toxin}`);
  await ph.p.getByRole("heading", { name: "Toksin Botulinum 100U", level: 1 }).waitFor();
  await ph.p.getByRole("button", { name: "Buka Vial batch TOX-C" }).click();
  const ov = ph.p.getByRole("form", { name: "Buka vial TOX-C" });
  flow.push(["Buka Vial: a depot choice when the batch sits in two depots", (await ov.getByLabel("Buka vial di depot").count()) === 1]);
  await pickOption(ov.getByLabel("Buka vial di depot"), { label: "Ruang Tindakan 1" });
  await ov.getByRole("button", { name: "Buka Vial" }).click();
  await ok(ph.p, "Vial dibuka");
  await ph.p.getByText(/Vial terbuka di Ruang Tindakan 1: sisa 50 U/).first().waitFor();
  flow.push(["Buka Vial: opened in the chosen room depot", true]);

  // HYG-AUDIT-45 Buang Sisa Vial: witness + reason, the two-step confirm, then pending (CD-21 second approval; nothing moves yet).
  const tc = ph.p.locator("li").filter({ hasText: "Batch TOX-C" });
  await tc.getByRole("button", { name: "Buang Sisa Vial" }).click();
  const bv = ph.p.getByRole("form", { name: "Buang sisa vial TOX-C" });
  await pickOption(bv.getByLabel("Saksi"), { label: "Rina Manajer" });
  await bv.getByLabel("Alasan").fill("Terkontaminasi saat rekonstitusi");
  await bv.getByRole("button", { name: "Ajukan Buang Sisa Vial", exact: true }).click();
  flow.push(["Buang Sisa Vial: the first press only asks, naming batch and depot", await bv.getByRole("alert").filter({ hasText: /Ajukan buang sisa vial batch TOX-C \(50 U\) di Ruang Tindakan 1/ }).isVisible()]);
  await bv.getByRole("button", { name: "Ya, Ajukan Buang Sisa Vial" }).click();
  await ok(ph.p, "Diajukan");
  await ph.p.goto(`${BASE}/stok/item/${seed.items.toxin}`);
  await ph.p.getByRole("heading", { name: "Toksin Botulinum 100U", level: 1 }).waitFor();
  const det3 = await main(ph.p);
  flow.push(["Buang Sisa Vial: pending on the item, the vial and stock unchanged", /Vial terbuka di Ruang Tindakan 1: sisa 50 U[\s\S]*Buang sisa vial menunggu persetujuan/.test(det3) && /TOX-C[\s\S]*200 U/.test(det3)]);

  // Level for the toxin.
  await ph.p.goto(`${BASE}/stok/item/${seed.items.toxin}`);
  await ph.p.getByRole("heading", { name: "Toksin Botulinum 100U", level: 1 }).waitFor();
  await ph.p.getByRole("button", { name: "Atur Min/Target" }).click();
  const lv = ph.p.getByRole("form", { name: "Atur batas stok" });
  await lv.getByLabel("Minimum (U)").fill("100");
  await lv.getByLabel("Target (U)").fill("500");
  await lv.getByRole("button", { name: "Simpan Batas" }).click();
  await ok(ph.p, "Batas stok disimpan.");
  flow.push(["level: saved", (await main(ph.p)).includes("Minimum 100 U · Target 500 U")]);

  // Blind count of gauze above the threshold → Persetujuan.
  await ph.p.goto(`${BASE}/stok/opname`);
  await ph.p.getByRole("heading", { name: /^Hitung Stok/, level: 1 }).waitFor();
  await layouts(ph.p, "/stok/opname", "hitung");
  await ph.p.getByRole("button", { name: "Hitung Stok", exact: true }).click();
  const start = ph.p.getByRole("form", { name: "Mulai hitung stok" });
  await start.getByLabel("Kasa Steril").check();
  await start.getByRole("button", { name: "Mulai Hitung" }).click();
  await ph.p.waitForURL(/\/stok\/opname\/[0-9a-f-]{36}$/);
  await ph.p.getByRole("heading", { name: /^Hitung /, level: 1 }).waitFor();
  const countUrl = ph.p.url().replace(BASE, "");
  const blind = await main(ph.p);
  flow.push(["blind count: the system quantity is hidden", blind.includes("Kasa Steril · Batch KAS-1") && !/angka sistem \d/.test(blind)]);
  await layouts(ph.p, countUrl, "hitungan");
  await ph.p.getByLabel(/^Terhitung \(pcs\), Kasa Steril batch KAS-1/).fill("40");
  await ph.p.getByRole("button", { name: "Simpan Dulu" }).click();
  await ok(ph.p, "1 batch tercatat.");
  await ph.p.goto(`${BASE}${countUrl}`);
  await ph.p.getByRole("heading", { name: /^Hitung /, level: 1 }).waitFor();
  await ph.p.getByRole("form", { name: "Ajukan hitungan" }).getByLabel("Keterangan").fill("Opname bulanan gudang");
  await ph.p.getByRole("button", { name: "Ajukan Hitungan" }).click();
  await ok(ph.p, "menunggu persetujuan");
  await ph.p.goto(`${BASE}${countUrl}`);
  await ph.p.getByRole("heading", { name: /^Hitung /, level: 1 }).waitFor();
  const sub = await main(ph.p);
  flow.push(["after submit the counter still sees neither the system quantity nor the difference (0217); waiting for approval", sub.includes("Angka sistem dan selisihnya disembunyikan sampai ada keputusan.") && !/50 pcs|-10 pcs/.test(sub) && sub.includes("Menunggu persetujuan")]);

  // HYG-AUDIT-25 (0175): Tandai Obat Khusus on the gauze, then Cabut Tanda Khusus with a reason (two-step confirm naming the item and
  // the reason); the badge goes and Tandai is offered again (the mark is re-addable; its history stays in the database).
  const gauzeUrl = `/stok/item/${seed.items.gauze}`;
  await ph.p.goto(`${BASE}${gauzeUrl}`);
  await ph.p.getByRole("heading", { name: /Kasa Steril/, level: 1 }).waitFor();
  await ph.p.getByRole("button", { name: "Tandai Obat Khusus" }).click();
  await rested(ph.p);
  const mark = ph.p.getByRole("form", { name: /^Tandai Kasa Steril sebagai obat khusus/ });
  await mark.getByLabel("Alasan").fill("Uji: tanda keliru");
  await mark.getByRole("button", { name: "Lanjut" }).click();
  await rested(ph.p);
  await mark.getByRole("button", { name: "Tandai Obat Khusus" }).click();
  await ok(ph.p, "ditandai sebagai obat khusus");
  await ph.p.goto(`${BASE}${gauzeUrl}`);
  await ph.p.getByText("Obat khusus", { exact: true }).waitFor();
  flow.push(["HYG-AUDIT-25: marked → the badge and Cabut Tanda Khusus for the pharmacist", (await ph.p.getByRole("button", { name: "Cabut Tanda Khusus" }).count()) === 1]);
  await ph.p.getByRole("button", { name: "Cabut Tanda Khusus" }).click();
  const unmark = ph.p.getByRole("form", { name: /^Cabut tanda obat khusus Kasa Steril/ });
  await unmark.getByLabel("Alasan pencabutan").fill("Salah tandai, kasa bukan obat");
  await unmark.getByRole("button", { name: "Cabut Tanda Khusus", exact: true }).click();
  flow.push(["HYG-AUDIT-25: the first press only asks, naming the item and the reason",
    await unmark.getByRole("alert").filter({ hasText: /Cabut tanda obat khusus Kasa Steril[\s\S]*"Salah tandai, kasa bukan obat"/ }).isVisible()]);
  await measure(ph.p, "cabut-tanda-ask");
  await unmark.getByRole("button", { name: "Ya, Cabut Tanda Khusus" }).click();
  await ok(ph.p, "Tanda obat khusus dicabut");
  await ph.p.goto(`${BASE}${gauzeUrl}`);
  await ph.p.getByRole("heading", { name: /Kasa Steril/, level: 1 }).waitFor();
  flow.push(["HYG-AUDIT-25: retired → no badge; Tandai Obat Khusus offered again",
    (await ph.p.getByText("Obat khusus", { exact: true }).count()) === 0 && (await ph.p.getByRole("button", { name: "Tandai Obat Khusus" }).count()) === 1]);
  await ph.c.close();

  // Purchasing: adds Serum from the catalog; lands on Kartu; picks the branch.
  const pu = await open("pu", false, "203.0.113.242");
  await pu.p.goto(`${BASE}/stok/item/baru`);
  await pu.p.getByRole("heading", { name: "Tambah Item", level: 1 }).waitFor();
  await layouts(pu.p, "/stok/item/baru", "tambah");
  await pickOption(pu.p.getByLabel("Item katalog"), { label: "Serum Vitamin C (SRM-01)" });
  await pu.p.getByLabel("Satuan pakai", { exact: true }).fill("ml");
  await pu.p.getByRole("button", { name: "Tambah Item" }).click();
  await ok(pu.p, "Item ditambahkan ke Master Item.");
  await pu.p.goto(`${BASE}/stok/item?cabang=${seed.branches.b1}`);
  await pu.p.getByRole("heading", { name: "Master Item", level: 1 }).waitFor();
  flow.push(["purchasing: Serum in Master Item; the branch picker names the branch shown", (await main(pu.p)).includes("Serum Vitamin C") && (await pu.p.getByRole("button", { name: "Cabang: Cabang Kemang" }).count()) === 1]);
  await pu.c.close();

  // Owner: approves the count in Persetujuan; the card shows the adjustment.
  const own = await open("own", true, "203.0.113.243");
  await own.p.goto(`${BASE}/persetujuan`);
  await own.p.getByRole("heading", { level: 1 }).first().waitFor(); await loaded(own.p);
  const inbox = await main(own.p);
  flow.push(["PR-44: Persetujuan lists the stock adjustment with requester and reason", inbox.includes("Penyesuaian stok") && inbox.includes("Sari Apoteker") && inbox.includes("Opname bulanan gudang")]);
  await own.p.getByRole("table", { name: "Permintaan menunggu" }).getByRole("link", { name: /Penyesuaian stok/ }).first().click();
  await own.p.waitForURL(/\/persetujuan\/[0-9a-f-]{36}$/);
  await own.p.getByRole("button", { name: "Setujui" }).waitFor(); await rested(own.p);
  await pickOption(own.p.getByLabel("Sebab selisih"), { label: "Terpakai, belum dicatat" }); // asked before a difference is approved
  await own.p.getByRole("button", { name: "Setujui" }).click();
  // FLOW-01: a second request waits, so it opens next, saying what was just decided.
  await own.p.getByRole("status").getByText(/Penyesuaian stok disetujui\. Ini permintaan berikutnya\./).waitFor();
  await own.p.getByRole("link", { name: "Lihat yang tadi" }).click();
  await own.p.getByText(/Disetujui oleh Ibu Pemilik sebagai Owner/).waitFor();
  await own.p.goto(`${BASE}/stok/kartu?item=${seed.items.gauze}&cabang=${seed.branches.b1}`);
  await own.p.getByRole("heading", { name: /^Kartu Stok/, level: 1 }).waitFor();
  flow.push(["after approval: the card shows Penyesuaian -10 and 40 left", /Penyesuaian[\s\S]*?−10 pcs\s+40 pcs/.test(await main(own.p))]);
  // HYG-AUDIT-45: the owner approves the Buang Sisa Vial request; the vial's 50 U leave the room depot as Terbuang.
  await own.p.goto(`${BASE}/persetujuan`);
  await own.p.getByRole("table", { name: "Permintaan menunggu" }).getByRole("link", { name: /Pemusnahan/ }).first().click();
  await own.p.waitForURL(/\/persetujuan\/[0-9a-f-]{36}$/);
  await own.p.getByRole("button", { name: "Setujui" }).waitFor(); await rested(own.p);
  await own.p.getByRole("button", { name: "Setujui" }).click();
  await own.p.getByText(/Disetujui oleh Ibu Pemilik sebagai Owner/).waitFor();
  await own.p.goto(`${BASE}/stok/kartu?item=${seed.items.toxin}&cabang=${seed.branches.b1}`);
  await own.p.getByRole("heading", { name: /^Kartu Stok/, level: 1 }).waitFor();
  flow.push(["after approval: the vial remainder is wasted (Terbuang -50)", /Terbuang[\s\S]*−50 U/.test(await main(own.p))]);
  await own.c.close();
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
