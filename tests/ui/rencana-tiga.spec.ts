// A plan line of "3 kali" from the doctor to the room at 1440 (0638, 0641). The doctor writes 3; the choice form starts with 1 and says why; with a paid package the cashier sets one session
// aside and the room starts one of three; 3 chosen on a package is told at Kasir; without a package 3 are paid at once and the room still gives one today.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/rencana-tiga.spec.ts out-dir
// Seed: tests/ui/seeds/rencana-tiga.seed.ts — run: pnpm ui:run tests/ui/rencana-tiga.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const BASE = process.env.BASE_URL!, OUT = process.argv[2];
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string }>; visits: Record<string, string> };
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const check = (name: string, pass: boolean) => (report.flow as [string, boolean][]).push([name, pass]);
/* eslint-disable @typescript-eslint/no-explicit-any -- playwright-core comes from PLAYWRIGHT_CORE, without types */
const browser = await chromium.launch();
let current: any = null, ip = 170;
function totp(secret: string): string {
  const bits = [...secret.toUpperCase()].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const at = Buffer.alloc(8);
  at.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const m = createHmac("sha1", Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))).update(at).digest();
  return String((m.readUInt32BE(m[m.length - 1] & 15) & 0x7fffffff) % 1e6).padStart(6, "0");
}
async function open(who: string): Promise<any> {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": `203.0.113.${ip++}` } });
  const p = current = await c.newPage();
  p.on("console", (m: any) => { if (m.type() === "error" && !m.text().includes("caret-color")) (report.console as string[]).push(`${who}: ${m.text().slice(0, 200)}`); });
  await p.goto(`${BASE}/masuk`);
  await p.getByLabel("Email").fill(seed.people[who].email);
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Masuk" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
  if (who !== "doc") return p;
  await p.waitForURL(`${BASE}/aktifkan-2fa`); // a doctor signs in with a second factor
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Lanjut" }).click();
  const secret = (await p.getByLabel("Kunci autentikator").textContent())!.trim();
  await p.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
  await p.getByRole("button", { name: "Aktifkan" }).click();
  await p.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click();
  await p.getByRole("button", { name: "Selesai" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`));
  return p;
}
const main = (p: any): Promise<string> => p.locator("main:visible").first().innerText();
const go = async (p: any, path: string) => { current = p; await p.goto(`${BASE}${path}`); await p.getByRole("heading", { level: 1 }).first().waitFor(); await loaded(p); };
const shot = async (p: any, name: string) => {
  (report.layout as Record<string, unknown>)[name] = { overflowX: await p.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth)), ...(await targets(p)) };
  await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
};
/** The choice form of a visit: what its quantity starts with and what stands under it. */
const choice = async (b: any, visit: string) => {
  await go(b, `/pendampingan/${visit}`);
  const form = b.getByRole("form", { name: "Konfirmasi pilihan pasien" });
  await form.waitFor();
  return { form, qty: form.getByLabel("Jumlah", { exact: true }), text: await form.innerText() };
};
const send = async (b: any, form: any) => {
  await form.getByRole("button", { name: "Konfirmasi & Kirim ke Kasir" }).click();
  await form.getByRole("button", { name: /^Ya/ }).click({ timeout: 4000 }).catch(() => undefined); // it asks once more when the sum is large
  await b.getByRole("form", { name: "Konfirmasi pilihan pasien" }).waitFor({ state: "detached" });
};
try {
  const d = await open("doc");
  await go(d, `/pemeriksaan/${seed.visits.rani}`);
  const plan = d.getByRole("region", { name: "Program Flek" });
  await plan.getByText("Tambah item").click();
  const add = plan.getByRole("form", { name: "Tambah item rencana" });
  await pickOption(add.getByLabel("Item katalog"), { label: "Laser Toning" });
  await add.getByLabel("Jumlah").fill("3");
  check("the doctor reads what the number means", /dikerjakan 1 kali per kunjungan/.test(await add.innerText()));
  await shot(d, "1-dokter");
  await add.getByRole("button", { name: "Tambah ke Rencana" }).click();
  await d.getByText("Item ditambahkan.").waitFor();

  const b = await open("bc");
  const tia = await choice(b, seed.visits.tia);
  check("with a package: 1, and the hint says to choose 1 to use a session", (await tia.qty.inputValue()) === "1" && tia.text.includes("Pilih 1 untuk memakai sesi paket."));
  await tia.form.getByRole("checkbox").first().check();
  const sum = tia.form.getByRole("status", { name: "Perkiraan total" });
  check("the session's part is not in the estimate", /Dari paket\s*−Rp\s?1\.200\.000\s*Perkiraan total\s*Rp\s?0/.test(await sum.innerText()));
  await shot(b, "2-pilihan-paket");
  await b.setViewportSize({ width: 820, height: 1180 });
  await shot(b, "2-pilihan-paket-820");
  await tia.qty.fill("3");
  const three = await sum.innerText();
  check("three on one visit: no session pays, all of it is estimated as Kasir bills it", !three.includes("Dari paket") && /Perkiraan total\s*Rp\s?3\.600\.000/.test(three));
  await shot(b, "2-pilihan-tiga-820");
  await tia.qty.fill("1");
  await b.setViewportSize({ width: 1440, height: 900 });
  await send(b, tia.form);
  const nana = await choice(b, seed.visits.nana);
  check("without a package: 1, and more is for the next visits", (await nana.qty.inputValue()) === "1" && nana.text.includes("Dikerjakan 1 kali per kunjungan."));
  await nana.qty.fill("3");
  await shot(b, "3-pilihan-bayar");
  await send(b, nana.form);

  await go(d, `/ruang/${seed.visits.tia}`);
  check("the room says what the package waits for", (await main(d)).includes("minta kasir memesan satu sesi"));
  await shot(d, "4-ruang-menunggu");

  const f = await open("fo");
  await go(f, `/kasir/kunjungan/${seed.visits.vina}`);
  check("3 chosen on a package: Kasir says that a session is for one time", (await main(f)).includes("Dipilih 3 kali untuk hari ini, padahal satu sesi"));
  await shot(f, "5-kasir-tiga");
  await go(f, `/kasir/kunjungan/${seed.visits.tia}`);
  await shot(f, "6-kasir-paket");
  await f.getByRole("button", { name: /Pesan Sesi/ }).first().click();
  await f.getByRole("button", { name: /Batal Pesan/ }).or(f.getByText(/Sesi (dipesan|sudah)/)).or(f.getByText(/memakai sesi paket/i)).first().waitFor();
  await go(f, `/kasir/kunjungan/${seed.visits.nana}`);
  await f.getByRole("button", { name: "Terbitkan Tagihan" }).click();
  await f.waitForURL(/\/kasir\/[0-9a-f-]{36}/);
  await f.getByRole("button", { name: "Terima Rp3.600.000" }).click();
  await f.getByText(/Pembayaran diterima/).first().waitFor();
  check("three are billed and paid without a package", true);

  for (const [key, name, shotName] of [["tia", "with the session", "7-ruang-paket"], ["nana", "with 3 paid", "8-ruang-bayar"]] as const) {
    await go(d, `/ruang/${seed.visits[key]}`);
    const card = d.getByRole("region", { name: "Laser Toning", exact: true });
    await card.getByText("Siap dimulai").waitFor();
    check(`${name}: the room gives one of three today`, (await card.innerText()).includes("Di kunjungan ini: 1 dari 3 kali tindakan."));
    await shot(d, shotName);
  }
} catch (e) {
  report.error = String((e as Error).stack ?? e).slice(0, 1500);
  await current?.screenshot({ path: `${OUT}/error.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
}
}
