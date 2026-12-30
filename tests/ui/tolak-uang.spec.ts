// The refusals of 0634, 0641 and 0642 as the person at the desk reads them, at 1440: a refund on the wrong line (asked and approved), a second refund of one item, a stopped treatment
// at two prices, a treatment that is on a bill or free elsewhere marked Tanpa Tagihan, a medicine prescribed twice billed by hand; and finance settles a prescribed medicine that left without a bill.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/tolak-uang.spec.ts out-dir
// Seed: tests/ui/seeds/tolak-uang.seed.ts — run: pnpm ui:run tests/ui/tolak-uang.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pickOption } from "./_select.ts";
import { targets } from "./support/layout.ts";
import { hydrated, loaded } from "./support/loaded.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
const BASE = process.env.BASE_URL!, OUT = process.argv[2];
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as Record<string, string> & { people: Record<string, { email: string }> };
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const check = (name: string, pass: boolean) => (report.flow as [string, boolean][]).push([name, pass]);
/* eslint-disable @typescript-eslint/no-explicit-any -- playwright-core comes from PLAYWRIGHT_CORE, without types */
const browser = await chromium.launch();
let current: any = null, ip = 190;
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
  p.setDefaultTimeout(15_000);
  p.on("console", (m: any) => { if (m.type() === "error" && !m.text().includes("caret-color")) (report.console as string[]).push(`${who}: ${m.text().slice(0, 200)}`); });
  await p.goto(`${BASE}/masuk`);
  await p.getByLabel("Email").fill(seed.people[who].email);
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Masuk" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
  if (who === "fo") return p;
  await p.waitForURL(`${BASE}/aktifkan-2fa`); // these roles sign in with a second factor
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
const go = async (p: any, path: string) => { current = p; await p.goto(`${BASE}${path}`); await p.getByRole("heading", { level: 1 }).first().waitFor(); await loaded(p); };
const shot = async (p: any, name: string) => {
  (report.layout as Record<string, unknown>)[name] = { overflowX: await p.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth)), ...(await targets(p)) };
  await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
};
const steps: [string, () => Promise<void>][] = [];
const step = (name: string, f: () => Promise<void>) => { steps.push([name, f]); };
const pages: Record<string, any> = {};
const as = async (who: string) => (pages[who] ??= await open(who));
/** Presses a button that asks once more, or not. */
const press = async (p: any, box: any, name: string | RegExp) => {
  await box.getByRole("button", { name }).first().click();
  await p.getByRole("button", { name: /^Ya/ }).first().click({ timeout: 2500 }).catch(() => undefined);
};
const reads = async (p: any, name: string, text: string | RegExp, picture: string) => {
  check(name, await p.getByText(text).filter({ visible: true }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false));
  await p.screenshot({ path: `${OUT}/${picture}-layar.png` }); // the screen as it is: a sheet is drawn again when the whole page is taken
  await shot(p, picture);
};
const refund = async (p: any, invoice: string, amount: string) => {
  await go(p, `/piutang/refund/baru?tagihan=${invoice}`);
  const form = p.getByRole("form", { name: "Ajukan refund" });
  await form.getByRole("radio", { name: /^Klinik/ }).check();
  await form.getByRole("radio", { name: /^Uang/ }).check();
  await form.getByLabel("Jumlah").fill(amount);
  await form.getByLabel("Alasan").fill("Alat rusak, pasien tidak menunggu");
  return () => press(p, form, "Ajukan Refund Uang");
};

step("refund_other_line-ask", async () => {
  const p = await as("fo");
  await (await refund(p, seed.other, "300000"))();
  await reads(p, "a refund on a line whose sessions are given names the other line", "Baris ini tidak punya cukup sesi yang belum diberikan", "1-refund-baris-lain");
  check("what was typed stays", (await p.getByRole("form", { name: "Ajukan refund" }).getByLabel("Jumlah").inputValue()).replace(/\D/g, "") === "300000");
});
step("refund_other_line-approve", async () => {
  const p = await as("own");
  await go(p, "/persetujuan");
  await p.getByRole("row").filter({ hasText: "Rp100.000" }).getByRole("link", { name: /Tinjau/ }).or(p.getByRole("row").filter({ hasText: "Rp100.000" }).getByRole("button", { name: /Tinjau/ })).first().click();
  await p.getByRole("button", { name: /^Setujui/ }).first().waitFor();
  await press(p, p, /^Setujui/);
  await reads(p, "the approval says that the session was given since", "Sesi di baris ini sudah diberikan sejak refund ini diajukan", "2-setujui-baris-lain");
});
step("move_by_refund", async () => {
  const p = await as("fo");
  await go(p, `/kasir/paket-saldo/${seed.stopped}`);
  await press(p, p.getByRole("form", { name: /^Pindahkan .* ke saldo/ }), "Pindahkan ke Saldo");
  await reads(p, "a stopped treatment at two prices is sent to a refund", "Nilai tindakan ini tidak bisa dipindah langsung", "3-pindah-saldo");
});
step("refund_pending-room", async () => {
  const p = await as("doc");
  await go(p, `/ruang/${seed.pending}`);
  await reads(p, "the room says that a refund waits", /Refund tindakan ini belum selesai/, "4-ruang-refund");
  check("and offers no start", (await p.getByRole("button", { name: "Mulai", exact: true }).count()) === 0);
});
step("refund-twice", async () => {
  const p = await as("fo");
  const old = await p.context().newPage();
  old.setDefaultTimeout(15_000);
  const second = await refund(old, seed.twice, "600000");
  await (await refund(p, seed.twice, "600000"))();
  await p.getByRole("button", { name: "Ajukan Refund Uang" }).waitFor({ state: "detached" });
  current = old;
  await second();
  await reads(old, "a page from before the first request: the second is refused", /Jumlah refund melebihi yang masih dapat direfund/, "5-refund-kedua");
  await old.close();
});
for (const [reason, visit, text, picture] of [["already_billed", "billed", "Tindakan ini sudah ditagih", "6-gratis-ditagih"], ["nothing_left", "free", "Semua jumlah tindakan ini sudah diberikan", "7-gratis-habis"]] as const) step(reason, async () => {
  const p = await as("doc");
  await go(p, `/ruang/${seed[visit]}`);
  await p.getByRole("button", { name: /tanpa tagihan$/i }).first().click();
  await p.getByRole("button", { name: "Tandai Tanpa Tagihan" }).last().click();
  await reads(p, `${reason}: the mark is refused with the way on`, text, picture);
});
step("medicine_unclear", async () => {
  const p = await as("fo");
  await go(p, `/kasir/kunjungan/${seed.unclear}`);
  // as a page that was opened before the doctor prescribed: the same product added by hand, without the name of its prescription
  await hydrated(p, 'input[name^="rx:"]'); // before that React draws the form anew and puts the names back
  await p.locator('input[name^="rx:"]').evaluateAll((all: Element[]) => all.forEach((x) => x.remove()));
  await press(p, p, "Terbitkan Tagihan");
  await reads(p, "a medicine prescribed twice, billed by hand: not guessed", "Obat ini ada lebih dari satu di kunjungan ini", "8-obat-ganda");
});
step("penyerahan", async () => {
  const p = await as("fin");
  await go(p, "/keuangan/buku-besar/penyerahan");
  await shot(p, "9-belum-ditagih");
  await p.locator("summary, button").filter({ hasText: "Selesaikan" }).first().click();
  const form = p.getByRole("form", { name: "Selesaikan Krim Resep Uji" });
  await pickOption(form.getByLabel("Yang terjadi"), { label: "Diberikan gratis atau hilang" });
  await form.getByLabel("Catatan").fill("Dilepas untuk keselamatan, tidak ditagih");
  await shot(p, "9-selesaikan");
  await form.getByRole("button", { name: "Minta Persetujuan" }).click();
  await reads(p, "a prescribed medicine that left without a bill is settled: the owner decides", /Menunggu Owner|menunggu persetujuan/i, "9-menunggu-owner");
});
try {
  for (const [name, f] of steps) await f().catch(async (e) => {
    check(`${name}: ${String((e as Error).message).split("\n")[0].slice(0, 160)}`, false);
    await current?.screenshot({ path: `${OUT}/error-${name}.png`, fullPage: true }).catch(() => undefined);
  });
} catch (e) {
  report.error = String((e as Error).stack ?? e).slice(0, 1500);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
}
}
