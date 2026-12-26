// DP awal browser evidence (HYG-AUDIT-114; UX-13 ▸ Paket & Saldo ▸ DP Booking): an imported deposit is attached to an appointment.
// The FO/cashier opens Dewi: "DP awal belum dipasangkan" shows her appointment; she types name, phone and amount of the old list, then by keyboard presses Pasangkan DP ke Janji and the
// section leaves the page (the deposit stays in the list as Ditahan). Ayu has a deposit and no appointment: the page says to make one first.
// 390, 390 at 200 % text and 1440: no sideways scroll. No console error.
// Seed: tests/ui/seeds/dp-awal.seed.ts — run: pnpm ui:run tests/ui/dp-awal.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";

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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; email: string; dewi: string; ayu: string };
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const flow = report.flow as [string, unknown][];
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": "203.0.113.94" } });
const p = await ctx.newPage();
try {
  p.on("console", (m: { type(): string; text(): string }) => m.type() === "error" && !m.text().includes("caret-color") && (report.console as string[]).push(m.text().slice(0, 200)));
  await p.goto(`${BASE}/masuk`);
  await p.getByLabel("Email").fill(seed.email);
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Masuk" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
  const block = p.locator("section[aria-label='DP awal belum dipasangkan']");
  for (const [who, name] of [[seed.dewi, "dewi"], [seed.ayu, "ayu"]] as const) {
    for (const [w, zoom] of [[390, 1], [390, 2], [1440, 1]] as const) {
      await p.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
      await p.goto(`${BASE}/kasir/paket-saldo/${who}`);
      await block.waitFor();
      if (zoom === 2) await p.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await p.waitForTimeout(150);
      const key = `${name}-${w}${zoom === 2 ? "-200" : ""}`;
      const overflowX = await p.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth));
      (report.layout as Record<string, object>)[key] = { overflowX, ...(await targets(p)) };
      flow.push([`${key}: no sideways scroll`, overflowX === 0]);
      await p.screenshot({ path: `${OUT}/${key}.png`, fullPage: true });
    }
  }
  flow.push(["Ayu: no appointment, so the page says to make one", (await block.innerText()).includes("Buat janji pasien di cabang ini dulu")]);
  await p.goto(`${BASE}/kasir/paket-saldo/${seed.dewi}`);
  await block.waitFor();
  const text = await block.innerText();
  flow.push(["Dewi: her appointment, and no amount for front office", !text.includes("Rp150.000") && text.includes("Facial Hidrasi")]);
  // Front office copies the old list (rulebook 14, 0262): another amount is refused and what was typed stays; the right one is attached.
  await block.getByLabel("Nama di daftar DP lama").fill("Dewi Lestari");
  await block.getByLabel("Nomor HP di daftar DP lama").fill("081234567890");
  await block.getByLabel("Jumlah DP di daftar DP lama").fill("140000");
  await block.getByRole("button", { name: "Pasangkan DP ke Janji" }).click();
  await block.getByText(/Minta manajer cabang yang memasangkan/).waitFor();
  flow.push(["a difference goes to the manager and the typed name stays", (await block.getByLabel("Nama di daftar DP lama").inputValue()) === "Dewi Lestari"]);
  await block.getByLabel("Jumlah DP di daftar DP lama").fill("150000");
  await block.getByRole("button", { name: "Pasangkan DP ke Janji" }).focus();
  await p.keyboard.press("Enter");
  await block.waitFor({ state: "detached" });
  flow.push(["attached: the section is gone and the deposit is held", (await p.locator("ul[aria-label='DP booking']").innerText()).includes("Ditahan")]);
  await p.reload();
  await p.locator("ul[aria-label='DP booking']").waitFor();
  flow.push(["after a reload it is still attached", (await block.count()) === 0]);
  await p.screenshot({ path: `${OUT}/dewi-attached.png`, fullPage: true });
} catch (e) {
  report.error = String(e).split("\n").slice(0, 3).join(" ");
  await p.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => {});
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
const bad = flow.filter(([, ok]) => ok === false);
console.log(JSON.stringify({ flows: flow.length, bad, error: report.error ?? null, console: report.console }, null, 2));
if (report.error || bad.length || (report.console as string[]).length) process.exit(1);
}
