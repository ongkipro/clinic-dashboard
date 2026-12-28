// The newest flows as people walk them (0648 to 0655), 390 and 1440 (synthetic data, mock ports only; nothing leaves the machine).
// Doctor: a point on the face with its dose, the dose into the plan, days between the times, the time line. Front office: plans without an appointment, the time that waits for its DP, a request for home
// products and its sale. Patient: Bayar DP (practice), Minta Produk Lagi. Owner: the clinic's WhatsApp number. No sideways scroll, no console error.
// Seed: tests/ui/seeds/alur-terbaru.seed.ts — run: pnpm ui:run tests/ui/alur-terbaru.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const BASE = process.env.BASE_URL!, BOOKING = process.env.BOOKING_BASE!, OUT = process.argv[2];
type Who = { email: string };
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: { own: Who; doc: Who; fo: Who }; visit: string; patients: Record<"sinta" | "dita" | "wulan", string>; pages: Record<"dita" | "wulan", { path: string; code: string }> };
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const flow = report.flow as [string, unknown][];
const browser = await chromium.launch();
let ip = 130;
async function page() {
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": `203.0.113.${ip++}` } })).newPage();
  p.setDefaultTimeout(15_000);
  p.on("console", (m: { type(): string; text(): string }) => m.type() === "error" && !m.text().includes("caret-color") && (report.console as string[]).push(m.text().slice(0, 200)));
  return p;
}
async function signIn(who: Who) {
  const p = await page();
  await p.goto(`${BASE}/masuk`);
  await p.getByLabel("Email").fill(who.email);
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Masuk" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
  return p;
}
async function secondFactor(p: Awaited<ReturnType<typeof page>>) {
  await p.goto(`${BASE}/hari-ini`);
  if (!p.url().includes("aktifkan-2fa")) await p.goto(`${BASE}/aktifkan-2fa`);
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Lanjut" }).click();
  const secret = (await p.getByLabel("Kunci autentikator").textContent())!.trim();
  await p.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
  await p.getByRole("button", { name: "Aktifkan" }).click();
  await p.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click();
  await p.getByRole("button", { name: "Selesai" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`));
}
let p = await page();
const text = async () => (await p.locator("main:visible").first().innerText()) as string;
async function look(name: string, full = true) {
  for (const w of [390, 1440]) {
    await p.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
    await p.waitForTimeout(400);
    const overflowX = await p.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth));
    (report.layout as Record<string, object>)[`${name}-${w}`] = { overflowX, ...(await targets(p)) };
    flow.push([`${name}-${w}: no sideways scroll`, overflowX === 0]);
    await p.screenshot({ path: `${OUT}/${name}-${w}.png`, fullPage: full });
  }
  writeFileSync(`${OUT}/${name}.txt`, await text());
}
const parts: [string, () => Promise<void>][] = [
  ["doctor", async () => {
    p = await signIn(seed.people.doc);
    await secondFactor(p).catch(() => undefined);
    await p.goto(`${BASE}/pemeriksaan/${seed.visit}?bagian=peta-foto`);
    await p.getByRole("button", { name: /(Isi|Ubah) Titik Tindakan/i }).first().click();
    const box = p.getByRole("dialog");
    await box.locator("svg.cursor-crosshair").click({ position: { x: 100, y: 60 } });
    await look("dokter-1-titik", false);
    await box.getByLabel("Produk").click();
    await p.getByRole("option", { name: "Botox Dahi" }).click();
    await box.getByLabel("Dosis", { exact: true }).fill("20");
    await box.getByRole("button", { name: /^Simpan/ }).click();
    const from = p.getByRole("region", { name: "Dari peta ke rencana" });
    await from.getByText("Masukkan ke rencana").click();
    await look("dokter-2-ke-rencana");
    await from.getByRole("button", { name: "Tambah ke Rencana" }).click();
    await from.getByText(/Sudah ada di/).waitFor();
    flow.push(["the dose of the map stands in the plan", /20 unit/i.test(await text())]);
    await look("dokter-3-rencana");
    const times = p.getByRole("form", { name: "Waktu perawatan" }).first();
    await times.locator("[name=week_1]").fill("0");
    await times.getByRole("button", { name: "Simpan Waktu" }).click();
    await p.locator("[data-slot=jadwal-sesi]").getByText(/^Sekitar /).first().waitFor();
    flow.push(["the plan with a time shows its day as an estimate", true]);
    await p.setViewportSize({ width: 390, height: 844 });
    const [front, left] = [await p.getByRole("radio", { name: "Wajah depan" }).first().boundingBox(), await p.getByRole("radio", { name: "Wajah kiri" }).first().boundingBox()];
    flow.push(["on a phone the drawings stand two beside each other", front !== null && left !== null && front.y === left.y]);
  }],
  ["front office", async () => {
    p = await signIn(seed.people.fo);
    await p.goto(`${BASE}/kasir/paket-saldo/belum-dijadwalkan?daftar=rencana`);
    await p.getByText("Sinta Rencana").first().waitFor();
    await look("fo-1-rencana-belum-dijadwalkan");
    await p.goto(`${BASE}/jadwal/online`);
    await p.getByText("Dita DP").first().waitFor();
    await look("fo-2-menunggu-dp");
  }],
  ["patient DP", async () => {
    p = await page();
    await p.goto(`${BOOKING}${seed.pages.dita.path}`);
    await p.getByLabel(/Kode/).first().fill(seed.pages.dita.code);
    await p.getByRole("button", { name: "Buka Halaman" }).click();
    await p.getByRole("button", { name: "Bayar DP" }).waitFor();
    await look("pasien-1-dp");
    await p.getByRole("button", { name: "Bayar DP" }).click();
    await p.getByRole("button", { name: "Anggap Sudah Dibayar" }).waitFor();
    await look("pasien-2-bayar");
    await p.getByRole("button", { name: "Anggap Sudah Dibayar" }).click();
    await p.getByRole("button", { name: "Anggap Sudah Dibayar" }).waitFor({ state: "detached" });
    await p.waitForTimeout(800);
    await look("pasien-3-dibayar");
  }],
  ["patient without a second column", async () => {
    await p.setViewportSize({ width: 1440, height: 900 });
    const [visit, write] = [await p.getByRole("heading", { name: "Jadwal Berikutnya" }).boundingBox(), await p.getByRole("heading", { name: "Tulis ke Klinik" }).boundingBox()];
    flow.push(["with nothing else to show, the card to write to the clinic stands beside the visit", visit !== null && write !== null && write.x > visit.x + visit.width]);
  }],
  ["patient products", async () => {
    p = await page();
    await p.goto(`${BOOKING}${seed.pages.wulan.path}`);
    await p.getByLabel(/Kode/).first().fill(seed.pages.wulan.code);
    await p.getByRole("button", { name: "Buka Halaman" }).click();
    await p.getByRole("button", { name: "Tambah Krim Pelembap Malam" }).click();
    await look("pasien-4-produk");
    await p.getByRole("button", { name: "Kirim Permintaan" }).click();
    await p.getByText("Permintaan produk Anda sudah terkirim.", { exact: false }).waitFor();
    await look("pasien-5-terkirim");
  }],
  ["front office sells", async () => {
    p = await signIn(seed.people.fo);
    await p.goto(`${BASE}/jadwal/permintaan-pasien`);
    await p.getByText("Wulan Produk").first().waitFor();
    await look("fo-3-permintaan");
    await p.getByRole("link", { name: /Jual di Kasir/ }).first().click();
    await p.waitForURL(/jual-cepat/);
    await p.waitForTimeout(1000);
    await look("fo-4-jual");
    await p.getByRole("button", { name: "Terbitkan Tagihan" }).click();
    await p.getByText("Stok tidak cukup").waitFor(); // nothing on the shelf: the desk is asked what to do, never sold in silence
    await p.getByRole("button", { name: "Bayar Sekarang, Ambil Nanti" }).click();
    await p.waitForURL((u: URL) => !u.pathname.endsWith("jual-cepat"));
    await p.waitForTimeout(800);
    await look("fo-4b-tagihan");
    // DEC-375: the sale does not finish the request, the answer to the patient does
    // DEC-377: the request says that its bill exists, and a second one is asked about first
    const bill = new URL(p.url()).pathname, number = /INV-[A-Z0-9-]+/.exec(await text())![0];
    await p.goto(`${BASE}/jadwal/permintaan-pasien`);
    const billed = p.getByRole("link", { name: number }).locator("visible=true").first();
    await billed.waitFor();
    flow.push(["the request shows its bill, the way to it and that the patient still waits", (await billed.getAttribute("href")) === bill && /Belum dibayar/.test(await text()) && /Pasien belum dijawab/.test(await text())]);
    await look("fo-4b2-permintaan-ditagih");
    await p.getByRole("link", { name: /^Jual Lagi/ }).locator("visible=true").first().click();
    await p.waitForURL(/jual-cepat/);
    await p.getByText("dari Halaman Pasien sudah punya tagihan", { exact: false }).waitFor();
    await p.getByRole("button", { name: "Terbitkan Tagihan" }).click();
    await p.getByRole("button", { name: "Bayar Sekarang, Ambil Nanti" }).click();
    const again = p.locator("button:not([data-rest])", { hasText: "Tetap Buat Tagihan Kedua" }); // it rests a moment where the last press was (layer-press.ts)
    await again.waitFor();
    await p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))); // the rest is set a frame after the button came
    await p.locator("button[data-rest]").waitFor({ state: "detached" });
    await look("fo-4b3-tagihan-kedua");
    flow.push(["no second bill came of it yet", /jual-cepat/.test(p.url())]);
    await again.click();
    await p.waitForURL((u: URL) => !u.pathname.endsWith("jual-cepat"));
    await p.goto(`${BASE}/jadwal/permintaan-pasien`);
    await billed.waitFor();
    flow.push(["both bills stand at the request", (await p.getByRole("link", { name: /INV-/ }).locator("visible=true").count()) === 2]);
    await p.getByRole("button", { name: /^Jawab/ }).first().click();
    await look("fo-4c-jawab", false);
    await p.getByRole("textbox").last().fill("Krim datang hari Rabu. Kami kabari begitu siap diambil.");
    await p.getByRole("button", { name: /^(Selesai|Simpan|Kirim)/ }).last().click();
    await p.getByText("Tidak ada permintaan pasien yang menunggu.").waitFor();
    await p.goto(`${BASE}/jadwal/permintaan-pasien?status=selesai`);
    await p.getByText("Krim datang hari Rabu.", { exact: false }).first().waitFor();
    flow.push(["the bill stands at the answered request too", (await text()).includes(number)]);
    await look("fo-4d-selesai");
    await p.goto(`${BASE}/jadwal/online`);
    await look("fo-5-setelah-dp");
    await p.goto(`${BASE}/pasien/${seed.patients.dita}`);
    await look("fo-6-profil-dita");
    await p.goto(`${BASE}/pasien/${seed.patients.sinta}?bagian=rencana`);
    await look("fo-7-profil-sinta");
  }],
  ["owner", async () => {
    p = await signIn(seed.people.own);
    await secondFactor(p);
    await p.goto(`${BASE}/pesan/nomor`);
    await p.getByText("Nomor yang terdaftar").waitFor();
    await look("owner-1-whatsapp");
    await p.goto(`${BASE}/kasir/pengaturan-bayar`);
    await p.getByRole("form", { name: "Data penyedia" }).waitFor();
    const asked = await text();
    flow.push(["what is still missing is not called optional", /Masih kurang: .*Merchant ID/.test(asked) && !/(Merchant ID|Bank|Nomor rekening|Atas nama) \(opsional\)/.test(asked)]);
    await look("owner-2-penyedia");
    await p.goto(`${BASE}/ringkasan/owner`);
    await p.waitForTimeout(1500);
    await look("owner-3-ringkasan");
  }],
];
// each part stands alone, so a failure names its part and the rest still runs
for (const [name, part] of parts) {
  try { await part(); } catch (e) {
    report.error = `${report.error ? `${report.error as string} | ` : ""}${name}: ${String(e).split("\n").slice(0, 3).join(" ")}`;
    await p.screenshot({ path: `${OUT}/failure-${name.replaceAll(" ", "-")}.png`, fullPage: true }).catch(() => {});
  }
}
await browser.close();
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
const bad = flow.filter(([, ok]) => ok !== true);
console.log(JSON.stringify({ flows: flow.length, bad, error: report.error ?? null, console: report.console }, null, 2));
if (report.error || bad.length || (report.console as string[]).length) process.exit(1);
}
