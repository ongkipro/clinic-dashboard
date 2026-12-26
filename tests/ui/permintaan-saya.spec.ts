// Rank 13 browser evidence (PR-44, PR-54) at 390/820/1440 and 200% text: a proposer finds the approval and the refusal in Notifikasi, each
// opens its own request in Permintaan Saya, the list filters by status, and a person without requests sees the empty state. Keluhan with
// ?lewat=1 (opened by the overdue count of the homes) shows only the overdue reports.
// Seed: tests/ui/seeds/permintaan-saya.seed.ts — run: pnpm ui:run tests/ui/permintaan-saya.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  type Locator = { first(): Locator; filter(o: object): Locator; getByText(t: string): Locator; waitFor(): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; textContent(): Promise<string | null>; innerText(): Promise<string>; count(): Promise<number>; getByRole(r: string, o?: object): Locator };
  type Page = {
    goto(u: string): Promise<unknown>; url(): string; waitForURL(u: string | RegExp): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
    getByLabel(t: string): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator; locator(s: string): Locator;
    addStyleTag(o: { content: string }): Promise<unknown>; evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>;
    on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  };
  const BASE = process.env.BASE_URL ?? "http://localhost:3911";
  const OUT = process.argv[2] ?? "/tmp/permintaan-saya";
  mkdirSync(OUT, { recursive: true });
  const seed = JSON.parse(readFileSync(process.env.SEED ?? `${OUT}/seed.json`, "utf8")) as { email: string; emptyEmail: string; approved: string; declined: string; waiting: string };
  const PASSPHRASE = "kuda-laut berenang 2026"; // synthetic
  const report = { layout: {} as Record<string, object>, flow: [] as [string, boolean][], console: [] as string[], error: undefined as string | undefined };
  const check = (name: string, ok: boolean) => { report.flow.push([name, ok]); if (!ok) process.exitCode = 1; };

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
  async function signIn(page: Page, email: string) {
    await page.goto(`${BASE}/masuk`);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Kata sandi").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Masuk" }).click();
    await page.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
    if (!page.url().includes("aktifkan-2fa")) return;
    await page.getByLabel("Kata sandi").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Lanjut" }).click();
    const secret = (await page.getByLabel("Kunci autentikator").textContent())!.trim();
    await page.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
    await page.getByRole("button", { name: "Aktifkan" }).click();
    await page.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
    await page.getByRole("button", { name: "Selesai" }).click();
    await page.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`));
  }
  async function layouts(page: Page, paths: [string, string, string][]) {
    for (const [path, waits, name] of paths) for (const w of [390, 820, 1440]) for (const zoom of [1, 2]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`${BASE}${path}`);
      await page.locator("main:visible").getByRole("heading", { level: 1 }).first().waitFor();
      for (const wait of waits.split("|")) await page.locator(`text=${wait} >> visible=true`).first().waitFor(); // a list is in the page twice, as a table and as rows; one is shown
      if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      const key = `${name}-${w}${zoom === 2 ? "-200" : ""}`;
      const overflowX = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth));
      report.layout[key] = { overflowX, ...(await targets(page as never)) };
      if (overflowX > 0) check(`no sideways scroll ${key}`, false);
      if (zoom === 1 || w === 390) await page.screenshot({ path: `${OUT}/${key}.png`, fullPage: true });
    }
    await page.setViewportSize({ width: 390, height: 844 });
  }

  const browser = await chromium.launch();
  try {
    const page = (await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage()) as Page;
    let expect404 = false; // only the colleague's visit to a request that is not theirs answers 404
    const watch = (p: Page) => p.on("console", (m) => { if (m.type() === "error" && !(expect404 && m.text().includes("status of 404"))) report.console.push(m.text().slice(0, 200)); });
    watch(page);
    await signIn(page, seed.email);
    await layouts(page, [
      ["/saya/permintaan", "Refund|Rp750.000", "list"],
      ["/saya/notifikasi?tampilan=kabar", "Permintaan Anda ditolak", "notifikasi"],
      [`/saya/permintaan/${seed.declined}`, "Bukti pembatalan belum ada", "declined"],
      [`/saya/permintaan/${seed.approved}`, "Disetujui", "approved"],
      [`/saya/permintaan/${seed.waiting}`, "Menunggu", "waiting"],
      ["/keluhan?lewat=1", "Hanya keluhan yang lewat target|Pasien Terlambat", "keluhan-lewat"],
    ]);
    check("the overdue filter shows only the overdue report", (await page.getByText("Pasien Tepat Waktu").count()) === 0);
    await page.locator("main:visible").getByRole("link", { name: "Tampilkan semua" }).first().click();
    await page.locator("text=Pasien Tepat Waktu >> visible=true").first().waitFor();
    check("and its link shows them all", true);
    for (const [title, id, answer] of [["Permintaan Anda disetujui", seed.approved, "Disetujui"], ["Permintaan Anda ditolak", seed.declined, "Bukti pembatalan belum ada"]] as const) {
      await page.goto(`${BASE}/saya/notifikasi?tampilan=kabar`); // a decision only tells something: it stands under Kabar
      const notice = page.locator("main:visible").getByRole("link", { name: new RegExp(title) });
      await notice.first().waitFor();
      check(`one notification "${title}", and none for the waiting request`, (await notice.count()) === 1 && (await page.getByText("Rp750.000").count()) === 0);
      await notice.first().click();
      await page.waitForURL(`${BASE}/saya/permintaan/${id}`);
      await page.locator("main:visible").getByText(answer).filter({ visible: true }).first().waitFor();
      check(`notification "${title}" opens the request`, true);
    }
    const rows = async (q: string) => { await page.goto(`${BASE}/saya/permintaan${q}`); const l = page.getByRole("list", { name: "Permintaan saya" }); await l.waitFor(); return l.getByRole("listitem").count(); };
    check("all 3, opens on the waiting 1, waiting 1, decided 2", (await rows("?status=semua")) === 3 && (await rows("")) === 1 && (await rows("?status=menunggu")) === 1 && (await rows("?status=diputuskan")) === 2);
    await page.goto(`${BASE}/saya`);
    await page.locator("main:visible").getByRole("link", { name: "Permintaan Saya" }).first().click();
    await page.waitForURL(`${BASE}/saya/permintaan`);
    await page.locator("main:visible").getByRole("link", { name: "Menunggu", exact: true }).first().click();
    await page.waitForURL(`${BASE}/saya/permintaan?status=menunggu`);
    await page.locator("main:visible").getByRole("link", { name: /Refund · |^Refund/ }).first().click();
    await page.waitForURL(`${BASE}/saya/permintaan/${seed.waiting}?status=menunggu`);
    check("Saya opens Permintaan Saya, its filter Menunggu lists the waiting request", true);
    const other = (await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage()) as Page;
    watch(other);
    await signIn(other, seed.emptyEmail);
    await layouts(other, [["/saya/permintaan", "Anda belum mengajukan permintaan", "empty"], ["/saya/permintaan?status=menunggu", "Tidak ada permintaan Anda yang menunggu keputusan", "filtered-empty"]]);
    expect404 = true;
    await other.goto(`${BASE}/saya/permintaan/${seed.declined}`);
    await other.getByRole("heading", { name: "Halaman tidak ditemukan" }).first().waitFor();
    check("a colleague gets the not-found page and nothing of the request", (await other.getByText(/3\.400\.000|Pasien membatalkan|Bukti pembatalan|Ditolak/).count()) === 0
      && !/Refund/.test(await other.locator("main:visible").first().innerText()));
    check("no console errors", report.console.length === 0);
  } catch (e) {
    report.error = String(e).split("\n").slice(0, 3).join(" ");
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
