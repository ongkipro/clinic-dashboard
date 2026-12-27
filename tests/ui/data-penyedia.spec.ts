// Data Penyedia browser evidence (0655; Pengaturan ▸ Pembayaran Online): the owner types in what the payment provider gave.
// A wrong field is named and what was typed stays, also the key; the save asks the authenticator code; after it the key field is empty and only says that a key
// is stored; the page's HTML holds no key; another mode drops the old key and says so; the cashier does not get the form.
// 390, 820, 1180, 1440 and 390 at 200 % text: no sideways scroll. No console error.
// Seed: tests/ui/seeds/data-penyedia.seed.ts — run: pnpm ui:run tests/ui/data-penyedia.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

function totp(secret: string): string {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.toUpperCase()].map((c) => a.indexOf(c).toString(2).padStart(5, "0")).join("");
  const ctr = Buffer.alloc(8);
  ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const m = createHmac("sha1", Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))).update(ctr).digest(), o = m[m.length - 1] & 15;
  return String((((m[o] & 0x7f) << 24) | (m[o + 1] << 16) | (m[o + 2] << 8) | m[o + 3]) % 1e6).padStart(6, "0");
}

async function run() {
const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
const BASE = process.env.BASE_URL!, OUT = process.argv[2], KEY = "SB-synthetic-browser-key-1";
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; owner: string; cashier: string };
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const flow = report.flow as [string, unknown][];
const browser = await chromium.launch();
const PAGE = `${BASE}/kasir/pengaturan-bayar`;
async function open(ip: string, email: string) {
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } })).newPage();
  p.on("console", (m: { type(): string; text(): string }) => m.type() === "error" && !m.text().includes("caret-color") && (report.console as string[]).push(m.text().slice(0, 200)));
  await p.goto(`${BASE}/masuk`);
  await p.getByLabel("Email").fill(email);
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Masuk" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
  return p;
}
let p = await open("203.0.113.121", seed.owner);
try {
  let secret = "";
  await p.goto(`${BASE}/staf`);
  await p.waitForURL(`${BASE}/aktifkan-2fa`);
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Lanjut" }).click();
  secret = (await p.getByLabel("Kunci autentikator").textContent())!.trim();
  await p.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
  await p.getByRole("button", { name: "Aktifkan" }).click();
  await p.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click();
  await p.getByRole("button", { name: "Selesai" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`));

  await p.goto(PAGE);
  const form = p.getByRole("form", { name: "Data penyedia" }), save = form.getByRole("button", { name: "Simpan Data Penyedia" }), of = (l: string) => form.getByLabel(l, { exact: true });
  await save.waitFor();
  const layouts = async (name: string) => {
    for (const [w, zoom] of [[390, 1], [820, 1], [1180, 1], [1440, 1], [390, 2]] as const) {
      await p.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
      const tag = zoom === 2 ? await p.addStyleTag({ content: "html { font-size: 200% !important; }" }) : null;
      await p.waitForTimeout(150);
      const key = `${name}-${w}${zoom === 2 ? "-200" : ""}`;
      const overflowX = await p.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth));
      (report.layout as Record<string, object>)[key] = { overflowX, ...(await targets(p)) };
      flow.push([`${key}: no sideways scroll`, overflowX === 0]);
      await p.screenshot({ path: `${OUT}/${key}.png`, fullPage: true });
      await tag?.evaluate((e: Element) => e.remove());
    }
    await p.setViewportSize({ width: 1440, height: 900 });
  };
  flow.push(["empty: it says what is missing", (await form.innerText()).includes("Masih kurang: Nama penyedia, Merchant ID")]);
  await layouts("kosong");

  await of("Nama penyedia").fill("Penyedia Uji");
  await form.getByRole("checkbox", { name: "QRIS" }).check();
  await form.getByLabel("Biaya QRIS dalam persen").fill("11");
  await of("Secret key atau server key").fill(KEY);
  await save.click();
  await form.getByText("Isi persen seperti 0,7. Paling besar 10.").first().waitFor();
  flow.push(["a wrong fee is named; the channel, the name and the key stay", (await of("Nama penyedia").inputValue()) === "Penyedia Uji" && (await form.getByRole("checkbox", { name: "QRIS" }).isChecked())
    && (await of("Secret key atau server key").inputValue()) === KEY]);
  await form.getByLabel("Biaya QRIS dalam persen").fill("0,7");
  await form.getByLabel("Kode autentikator").fill(totp(secret));
  await save.focus();
  await p.keyboard.press("Enter");
  await form.getByText("Data disimpan. Pembayaran online belum menyala.").waitFor();
  await form.getByText(/^Tersimpan /).waitFor();
  flow.push(["saved: the key field is empty and says that a key is stored", (await of("Secret key atau server key").inputValue()) === "" && (await of("Secret key atau server key").getAttribute("placeholder")) === "Sudah tersimpan"]);
  await p.reload();
  await save.waitFor();
  flow.push(["after a reload the data stands and the page holds no key", (await of("Nama penyedia").inputValue()) === "Penyedia Uji" && (await form.getByLabel("Biaya QRIS dalam persen").inputValue()) === "0,7" && !(await p.content()).includes(KEY)
    && /Terakhir disimpan .* oleh Ibu Pemilik/.test(await form.innerText())]);
  flow.push(["online payment is still off", (await p.locator("main:visible").innerText()).includes("Belum ada pembayaran online yang aktif.")]);
  await layouts("tersimpan");
  await form.getByLabel("Mode").click();
  await p.getByRole("option", { name: "Pembayaran sungguhan (production)" }).click();
  await save.click();
  await form.getByText(/Kunci yang lama dihapus karena/).waitFor();
  await form.getByText(/^Tersimpan /).waitFor({ state: "detached" });
  flow.push(["another mode drops the old key and says so", true]);

  p = await open("203.0.113.122", seed.cashier);
  await p.goto(PAGE);
  await p.locator("main:visible").getByText(/pengaturan pembayaran/i).first().waitFor();
  flow.push(["the cashier gets no form", (await p.getByRole("form", { name: "Data penyedia" }).count()) === 0]);
} catch (e) {
  report.error = String(e).split("\n").slice(0, 4).join(" ");
  await p.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => {});
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
const bad = flow.filter(([, ok]) => ok !== true);
console.log(JSON.stringify({ flows: flow.length, bad, error: report.error ?? null, console: report.console }, null, 2));
if (report.error || bad.length || (report.console as string[]).length) process.exit(1);
}
