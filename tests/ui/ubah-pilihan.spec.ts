// CF-4 "Ubah Pilihan" (0615) and CF-8, several templates in one examination (0612), in the browser at 390/820/1180/1440 and 200 % text. The BC sends two of
// three treatments of Dewi's plan, takes one back with a double press, takes it again and adds the third; the cashier takes one off after naming the price,
// bills the rest, and then nothing of the choice can be changed. The doctor ticks three templates for Citra and fills
// two: those two stand after a reload, the empty one holds nothing and is not kept. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/ubah-pilihan.spec.ts out-dir
// Seed: tests/ui/seeds/jalur-kasir.seed.ts — run: pnpm ui:run tests/ui/ubah-pilihan.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string }>; visits: Record<string, string> };
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const check = (name: string, pass: boolean) => (report.flow as [string, boolean][]).push([name, pass]);
type Locator = {
  first(): Locator; filter(o: object): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: object): Locator; getByText(t: string | RegExp, o?: object): Locator;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; count(): Promise<number>; check(): Promise<void>; isChecked(): Promise<boolean>; textContent(): Promise<string | null>; inputValue(): Promise<string>; dblclick(): Promise<void>; locator(s: string): Locator; nth(i: number): Locator; selectOption(v: string): Promise<unknown>;
};
type Page = {
  goto(u: string): Promise<unknown>; url(): string; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string | RegExp, o?: object): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: object): Locator; locator(s: string): Locator; evaluate<T>(f: () => T): Promise<T>;
  screenshot(o: object): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>; on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};
const browser = await chromium.launch();
let current: Page | null = null;
let ip = 210;
async function open(key: string): Promise<Page> {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": `203.0.113.${ip++}` } });
  const p: Page = await c.newPage();
  current = p;
  p.on("console", (m) => { if (m.type() === "error" && !m.text().includes("caret-color")) (report.console as string[]).push(`${key}: ${m.text().slice(0, 200)}`); });
  await p.goto(`${BASE}/masuk`);
  await p.getByLabel("Email").fill(seed.people[key].email);
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Masuk" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
  return p;
}
const main = (p: Page) => p.locator("main:visible").first().innerText();
async function layouts(page: Page, path: string, name: string) {
  for (const w of [390, 820, 1180, 1440]) {
    for (const zoom of [1, 2]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`${BASE}${path}`);
      await page.getByRole("heading", { level: 1 }).first().waitFor(); await loaded(page as never);
      if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(150);
      const key = `${name}-${w}${zoom === 2 ? "-200" : ""}`;
      (report.layout as Record<string, unknown>)[key] = { overflowX: await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth)), ...(await targets(page as never)) };
      await page.screenshot({ path: `${OUT}/${key}.png`, fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}${path}`);
  await page.getByRole("heading", { level: 1 }).first().waitFor(); await loaded(page as never);
}
function totp(secret: string): string {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.toUpperCase()].map((c) => a.indexOf(c).toString(2).padStart(5, "0")).join("");
  const ctr = Buffer.alloc(8);
  ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const m = createHmac("sha1", Buffer.from(bits.match(/.{8}/g)!.map((x) => parseInt(x, 2)))).update(ctr).digest();
  const o = m[m.length - 1] & 15;
  return String((m.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}
try {
  const path = `/pendampingan/${seed.visits.dewi}`;
  const b = await open("bc");
  await b.goto(`${BASE}${path}`);
  const send = b.getByRole("form", { name: "Konfirmasi pilihan pasien" });
  const tick = async (form: Locator, name: string, on: boolean) => { const c = form.getByRole("checkbox", { name: new RegExp(name) }).first(); if ((await c.isChecked()) !== on) await c.click(); };
  for (const [n, on] of [["Facial Hidrasi", true], ["Peeling Ringan", true], ["Masker Kolagen", false]] as const) await tick(send, n, on);
  await send.getByRole("button", { name: "Konfirmasi & Kirim ke Kasir" }).click();
  await send.getByText(/Selama belum ditagih, pilihan masih bisa diubah/).first().waitFor();
  await send.getByRole("button", { name: /^Ya/ }).first().click();
  const list = b.getByRole("list", { name: "Pilihan pasien" });
  await list.waitFor();
  const row = (name: string) => list.getByRole("listitem").filter({ hasText: name }).first();
  await layouts(b, path, "terpilih");
  await row("Peeling Ringan").getByRole("button", { name: "Tidak Jadi" }).dblclick();
  await row("Peeling Ringan").getByRole("button", { name: "Pilih Lagi" }).waitFor();
  check("a double press takes the treatment back once and shows no refusal", /Tidak jadi/.test(await row("Peeling Ringan").innerText()) && (await row("Peeling Ringan").getByRole("alert").count()) === 0);
  await layouts(b, path, "tidak-jadi");
  await row("Peeling Ringan").getByRole("button", { name: "Pilih Lagi" }).click();
  await row("Peeling Ringan").getByRole("button", { name: "Tidak Jadi" }).waitFor();
  check("taken again", !/Tidak jadi$/m.test((await row("Peeling Ringan").innerText()).replace(/Tidak Jadi/g, "")));
  await b.locator("main:visible summary").filter({ hasText: "Tambah Pilihan" }).first().click();
  const more = b.getByRole("form", { name: "Tambah pilihan pasien" });
  check("only the treatment that is not chosen yet is offered, unticked", (await more.getByRole("checkbox").count()) === 1 && !(await more.getByRole("checkbox").first().isChecked()));
  await tick(more, "Masker Kolagen", true);
  await b.screenshot({ path: `${OUT}/tambah-1440.png`, fullPage: true });
  await more.getByRole("button", { name: "Tambahkan & Kirim ke Kasir" }).click();
  await more.getByRole("button", { name: /^Ya/ }).first().click();
  await row("Masker Kolagen").waitFor();
  check("the third treatment is on the same choice; nothing is left to add", (await list.getByRole("listitem").count()) === 3 && (await b.getByText("Tambah Pilihan", { exact: true }).count()) === 0);

  const f = await open("fo");
  const desk = `/kasir/kunjungan/${seed.visits.dewi}`;
  await layouts(f, desk, "kasir");
  const at = f.getByRole("list", { name: "Pilihan pasien" });
  const frow = (name: string) => at.getByRole("listitem").filter({ hasText: name }).first();
  await frow("Facial Hidrasi").getByRole("button", { name: "Tidak Jadi" }).click();
  await frow("Facial Hidrasi").getByRole("button", { name: "Pilih Lagi" }).waitFor();
  await f.goto(`${BASE}${desk}`);
  await f.getByRole("heading", { level: 1 }).first().waitFor(); await loaded(f as never);
  await f.screenshot({ path: `${OUT}/kasir-tidak-jadi-1440.png`, fullPage: true });
  check("the cashier's total no longer has the facial", /Rp550\.000/.test(await main(f)) && !/Rp800\.000/.test(await main(f)));
  await f.getByRole("button", { name: /Terbitkan|Buat Tagihan/ }).first().click();
  await f.waitForTimeout(400);
  const yes = f.getByRole("button", { name: /^Ya/ }).first();
  if (await yes.count()) await yes.click();
  await f.waitForURL(/\/kasir\/[0-9a-f-]{36}$/);
  await f.getByRole("heading", { level: 1 }).first().waitFor(); await loaded(f as never);
  check("the bill holds the two that stay", /Peeling Ringan/.test(await main(f)) && /Masker Kolagen/.test(await main(f)) && !/Facial Hidrasi/.test(await main(f)));
  await b.goto(`${BASE}${path}`);
  await list.waitFor();
  check("after the bill nothing of the choice can be pressed, and the page says why", (await list.getByRole("button").count()) === 0 && /Tagihannya sudah terbit/.test(await main(b)));

  const d = await open("doc");
  if (!/aktifkan-2fa/.test(d.url())) { await d.goto(`${BASE}/aktifkan-2fa`); }
  await d.getByLabel("Kata sandi").fill(seed.password);
  await d.getByRole("button", { name: "Lanjut" }).click();
  const secret = (await d.getByLabel("Kunci autentikator").textContent())!.trim();
  await d.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
  await d.getByRole("button", { name: "Aktifkan" }).click();
  await d.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click();
  await d.getByRole("button", { name: "Selesai" }).click();
  await d.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`));
  const sheet = `/pemeriksaan/${seed.visits.citra}`;
  await d.goto(`${BASE}${sheet}`);
  const group = d.getByRole("group", { name: "Templat pemeriksaan" }).first();
  await group.waitFor();
  await group.getByLabel("Jerawat").check();
  await group.getByLabel("Pigmentasi").check();
  await group.getByLabel("Penuaan").check();
  await d.getByLabel("Lesi inflamasi").first().fill("7");
  await pickOption(d.getByLabel(/^Intensitas/).first(), "3");
  check("two templates show the fields of both, the shared one once", (await d.getByLabel("Lesi inflamasi").count()) === 1 && (await d.getByLabel(/^Intensitas/).count()) === 1 && (await d.getByLabel("Fitzpatrick").count()) === 1);
  await d.locator("main:visible [data-slot=sheet-foot]").getByRole("button", { name: "Simpan", exact: true }).click();
  await d.waitForTimeout(1500);
  await layouts(d, sheet, "templat");
  check("both filled templates and the value stand after a reload; the empty one is not kept", (await group.getByLabel("Jerawat").isChecked()) && (await group.getByLabel("Pigmentasi").isChecked()) && !(await group.getByLabel("Penuaan").isChecked()) && (await d.getByLabel("Lesi inflamasi").first().inputValue()) === "7");
} catch (e) {
  report.error = String((e as Error).stack ?? e).slice(0, 1500);
  await (current as Page | null)?.screenshot({ path: `${OUT}/error.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
}
}
