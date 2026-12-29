// PLAN ranks 24 and 12 browser evidence at 390/820/1180/1440 and 200 % text (SET-43, FLOW-01, UX-26, UX-52): a PO above the limit offers
// no Kirim, purchasing asks the owner, an edit withdraws the request and it is asked again; the pharmacist sees neither money nor the
// request button; the owner's detail names what each request decides (old and new, item, batch, quantity), opens its record, and moves on
// to the next request after each decision; the last one stays open; then purchasing sends the approved PO. No internal code on any page.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/po-persetujuan.spec.ts out-dir
// Seed: tests/ui/seeds/po-persetujuan.seed.ts — run: pnpm ui:run tests/ui/po-persetujuan.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const BASE = process.env.BASE_URL!;
  const OUT = process.argv[2];
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { emails: Record<"own" | "pur" | "mgr" | "ph" | "solo", string>; soloPo: string; b1: string; small: string; big: string; again: string; waiting: { id: string; type: string }[] };
  mkdirSync(OUT, { recursive: true });
  const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
  const flow = report.flow as [string, unknown][];
  type Locator = { first(): Locator; filter(o: object): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator; getByLabel(t: string, o?: object): Locator; waitFor(o?: object): Promise<void>;
    click(): Promise<void>; fill(v: string): Promise<void>; allInnerTexts(): Promise<string[]>; innerText(): Promise<string>; inputValue(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>; getAttribute(n: string): Promise<string | null> };
  type Page = { goto(u: string): Promise<unknown>; url(): string; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
    getByLabel(t: string, o?: object): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator; locator(s: string): Locator; evaluate<T>(f: () => T): Promise<T>;
    screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>; on(e: "console", f: (m: { type(): string; text(): string }) => void): void };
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
  // No code, id or setting key among the words of a page.
  const INTERNAL = /\b[a-z]+_[a-z_]+\b|\bSET-\d+|\bERR_|[0-9a-f]{8}-[0-9a-f]{4}/;
  const clean = async (p: Page, name: string) => flow.push([`${name}: no internal code`, !INTERNAL.test(await main(p))]);
  const main = (p: Page) => p.locator("main:visible").innerText();
  const heading = (p: Page) => p.getByRole("heading", { level: 1 }).first().waitFor();
  async function layouts(p: Page, path: string, name: string) {
    for (const w of [390, 820, 1180, 1440]) for (const zoom of [1, 2]) {
      await p.setViewportSize({ width: w, height: 900 });
      await p.goto(`${BASE}${path}`);
      await heading(p);
      if (zoom === 2) await p.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await p.waitForTimeout(150);
      const key = `${name}-${w}${zoom === 2 ? "@200%" : ""}`;
      (report.layout as Record<string, unknown>)[key] = { ...(await p.evaluate(() => ({ overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth) }))), ...(await targets(p)) };
      if ((zoom === 1 && w !== 1180) || (zoom === 2 && w === 390)) await p.screenshot({ path: `${OUT}/${name}-${w}${zoom === 2 ? "-200" : ""}.png`, fullPage: true });
    }
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.goto(`${BASE}${path}`);
    await heading(p);
  }
  const onConsole = (m: { type(): string; text(): string }) =>
    m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));

  const browser = await chromium.launch();
  let current: Page | null = null;
  try {
    const open = async (who: keyof typeof seed.emails, ip: string, second: boolean) => {
      const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
      const p: Page = await c.newPage();
      current = p;
      p.on("console", onConsole);
      await p.goto(`${BASE}/masuk`);
      await p.getByLabel("Email").fill(seed.emails[who]);
      await p.getByLabel("Kata sandi").fill("kuda-laut berenang 2026"); // synthetic
      await p.getByRole("button", { name: "Masuk" }).click();
      await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (HYG-AUDIT-70)
      if (second) {
        await p.goto(`${BASE}/persetujuan`);
        await p.waitForURL(`${BASE}/aktifkan-2fa`);
        await p.getByLabel("Kata sandi").fill("kuda-laut berenang 2026");
        await p.getByRole("button", { name: "Lanjut" }).click();
        await p.getByLabel("Masukkan kode 6 digit").fill(totp((await p.getByLabel("Kunci autentikator").textContent())!.trim()));
        await p.getByRole("button", { name: "Aktifkan" }).click();
        await p.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
        await p.getByRole("button", { name: "Selesai" }).click();
        await p.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`)); // the landing page, past "/" (HYG-AUDIT-70)
      }
      return { c, p };
    };
    const send = (p: Page) => p.getByRole("button", { name: "Tandai Terkirim" }).count();
    const panel = (p: Page) => p.getByRole("region", { name: "Persetujuan Owner" });

    // Purchasing: below the limit as before; above it no Kirim, only the request.
    const pur = await open("pur", "203.0.113.191", false);
    await pur.p.goto(`${BASE}/pembelian/po/${seed.small}`);
    await heading(pur.p);
    flow.push(["below the limit: Tandai Terkirim is there, no owner approval is asked", (await send(pur.p)) === 1 && (await panel(pur.p).count()) === 0]);
    await layouts(pur.p, `/pembelian/po/${seed.big}`, "po-perlu");
    flow.push(["above the limit: no Kirim; the page says it needs the owner from Rp10.000.000", (await send(pur.p)) === 0 && /Perlu persetujuan Owner[\s\S]*mulai Rp10\.000\.000/.test(await main(pur.p))]);
    await pur.p.getByLabel("Catatan untuk Owner (opsional)").fill("Stok habis minggu depan");
    await pur.p.getByRole("button", { name: "Minta Persetujuan Owner" }).click();
    await panel(pur.p).getByText("Menunggu Owner").waitFor();
    flow.push(["asked: Menunggu Owner, still no Kirim", (await send(pur.p)) === 0]);
    await layouts(pur.p, `/pembelian/po/${seed.big}`, "po-menunggu");
    await pur.p.goto(`${BASE}/pembelian/po?cabang=${seed.b1}`);
    await heading(pur.p);
    await pur.p.getByRole("table", { name: "Daftar PO" }).getByRole("row").filter({ hasText: "Menunggu Owner" }).first().waitFor(); // the region stands before its rows have come
    flow.push(["the PO list says Menunggu Owner on the two waiting drafts, nothing on the small one", (await pur.p.getByRole("table", { name: "Daftar PO" }).getByRole("row").filter({ hasText: "Menunggu Owner" }).count()) === 2 && !(await main(pur.p)).includes("Perlu persetujuan Owner")]);
    // An edit withdraws it.
    await layouts(pur.p, `/pembelian/po/${seed.big}/ubah`, "po-ubah");
    flow.push(["Ubah PO says first that the request will be withdrawn", (await main(pur.p)).includes("permintaannya batal dan perlu diminta ulang")]);
    await clean(pur.p, "Ubah PO");
    flow.push(["Ubah PO is filled with the draft", (await pur.p.getByLabel("Jumlah").first().inputValue()) === "1.000" || (await pur.p.getByLabel("Jumlah").first().inputValue()) === "40"]);
    await pur.p.getByLabel("Jumlah").first().fill("0");
    await pur.p.getByRole("button", { name: "Simpan Perubahan" }).click();
    await pur.p.getByRole("alert").filter({ hasText: "Jumlah harus lebih dari 0." }).waitFor();
    flow.push(["a refused edit keeps what was typed", (await pur.p.getByLabel("Jumlah").first().inputValue()) === "0"]);
    flow.push(["the refusal stands at the wrong field only", (await pur.p.getByLabel("Jumlah").first().getAttribute("aria-invalid")) === "true" && (await pur.p.locator('main:visible [aria-invalid="true"]').count()) === 1]);
    await pur.p.getByLabel("Jumlah").first().fill("50");
    await pur.p.getByRole("button", { name: "Simpan Perubahan" }).click();
    await pur.p.waitForURL(`${BASE}/pembelian/po/${seed.big}?ok=ubah-po`);
    await panel(pur.p).getByText("permintaan sebelumnya batal").waitFor();
    flow.push(["after the edit: asked again from the start, no Kirim", (await send(pur.p)) === 0 && (await pur.p.getByRole("button", { name: "Minta Persetujuan Owner" }).count()) === 1]);
    await clean(pur.p, "PO page, purchasing");
    await pur.p.getByRole("button", { name: "Minta Persetujuan Owner" }).click();
    await panel(pur.p).getByText("Menunggu Owner").waitFor();

    // The pharmacist: no money, no request.
    const ph = await open("ph", "203.0.113.192", false);
    await ph.p.goto(`${BASE}/pembelian/po/${seed.big}`);
    await heading(ph.p);
    const pht = await main(ph.p);
    flow.push(["pharmacist: the state without money and without actions", pht.includes("Menunggu Owner") && !/Rp\s?\d/.test(pht) && (await ph.p.locator("main:visible").getByRole("button").allInnerTexts()).filter((b: string) => !["Lewati daftar", "Bagian: PO", "Kembali ke daftar"].includes(b.trim())).length === 0]);
    await ph.p.goto(`${BASE}/pembelian/po/${seed.big}/ubah`);
    await ph.p.getByText("Anda tidak memiliki akses ke halaman Ubah PO").waitFor();
    flow.push(["pharmacist: no Ubah PO", true]);
    await ph.c.close();

    // The manager witnessed the disposal: it is not in their queue, and its page says the Owner decides.
    const disposal = seed.waiting.find((w) => w.type === "disposal")!.id;
    const mgr = await open("mgr", "203.0.113.194", true);
    await mgr.p.goto(`${BASE}/persetujuan`);
    await heading(mgr.p);
    const mgrQueue = mgr.p.getByRole("table", { name: "Permintaan menunggu" }).getByRole("row"); // no request is open: the list has the page, as a table
    await mgrQueue.first().waitFor();
    flow.push(["manager: the queue leaves out the disposal they may not approve", (await mgrQueue.filter({ hasText: "Penyesuaian stok" }).count()) === 1 && (await mgrQueue.filter({ hasText: "Pemusnahan" }).count()) === 0]);
    await mgr.p.goto(`${BASE}/persetujuan/${disposal}`);
    await mgr.p.getByText(/Jenis ini diputuskan peran lain/).waitFor();
    flow.push(["manager: opened by link it says the Owner decides, with no buttons", /Owner dapat memutuskannya/.test(await main(mgr.p)) && !/Manajer dapat memutuskannya/.test(await main(mgr.p)) && (await mgr.p.getByRole("button", { name: "Setujui" }).count()) === 0]);
    await mgr.p.screenshot({ path: `${OUT}/manajer-pemusnahan-1440.png`, fullPage: true });
    await mgr.c.close();

    // One person who is Owner and Pembelian: told who can decide, not sent to a refusal.
    const solo = await open("solo", "203.0.113.195", true);
    await layouts(solo.p, `/pembelian/po/${seed.soloPo}`, "po-sendiri");
    flow.push(["own request: no link to a decision that would be refused; it says who can", (await solo.p.getByRole("link", { name: "Putuskan di Persetujuan" }).count()) === 0 && /Anda yang meminta persetujuan ini, jadi Owner lain/.test(await main(solo.p))]);
    await solo.c.close();

    // The owner: every request names what it decides and opens its record.
    const own = await open("own", "203.0.113.193", true);
    await own.p.goto(`${BASE}/pembelian/po/${seed.big}`);
    await panel(own.p).getByRole("link", { name: "Putuskan di Persetujuan" }).waitFor();
    flow.push(["owner on the PO: a link to the decision, no Kirim", (await send(own.p)) === 0]);
    await clean(own.p, "PO page, owner");
    const want: Record<string, { text: RegExp[]; link: string; opens: RegExp }> = {
      stock_adjustment: { text: [/Serum Hialuronat 30 ml/, /Batch SRM-24A/, /Jumlah di sistem\s+20 btl\s+Hasil hitung\s+17 btl/, /Selisih −3 btl, sekitar −Rp750\.000/, /Kasa Steril/, /Nilai\s+Perkiraan selisih −Rp730\.000/, /Akibat keputusan\s+Bila disetujui, stok di sistem mengikuti hasil hitung/], link: "Buka hitung stok", opens: /\/stok\/opname\// },
      disposal: { text: [/Batch\s+TNR-07/, /Jumlah dimusnahkan\s+4 btl/, /Sebelum\s+12 btl\s+Sesudah\s+8 btl/, /Rp360\.000/, /Akibat keputusan\s+Bila disetujui, 4 btl keluar dari stok/], link: "Buka Pemusnahan", opens: /\/stok\/pemusnahan\?cabang=/ },
      setting_change_owner: { text: [/Pembelian perlu disetujui Owner mulai/, /Sebelum\s+Rp10\.000\.000\s+Sesudah\s+Rp15\.000\.000/, /Akibat keputusan\s+Bila disetujui, nilai baru dipakai/], link: "Buka Pengaturan › Uang & Kasir", opens: /\/pengaturan\/uang/ },
      purchase_order: { text: [/PT Farma Nusantara/, /Total PO \(disetujui sebelumnya\)/, /Sebelum\s+Rp11\.800\.000\s+Sesudah\s+Rp16\.700\.000/, /40 btl × Rp250\.000/, /60 btl × Rp245\.000/, /Dihapus/, /Akibat keputusan\s+Bila disetujui, PO boleh dikirim ke PT Farma Nusantara/], link: "Buka PO", opens: /\/pembelian\/po\// },
    };
    for (const w of seed.waiting) {
      await layouts(own.p, `/persetujuan/${w.id}`, `setuju-${w.type}`);
      const t = await main(own.p);
      const e = want[w.type];
      flow.push([`${w.type}: amount, old and new value, impact`, Object.fromEntries(e.text.map((r) => [String(r), r.test(t)]))]);
      await clean(own.p, w.type);
      await own.p.getByRole("link", { name: e.link }).click();
      await own.p.waitForURL(e.opens);
      await heading(own.p);
      const r = await main(own.p);
      flow.push([`${w.type}: ${e.link} opens the record`, !/tidak memiliki akses|tidak ditemukan/i.test(r)]);
      await clean(own.p, `${w.type}: the record`);
    }
    await layouts(own.p, "/persetujuan", "antrean");
    await clean(own.p, "queue");
    // Decide them all, one after the other, without returning to the list.
    await own.p.getByRole("table", { name: "Permintaan menunggu" }).getByRole("link").first().click();
    await own.p.waitForURL(/\/persetujuan\/[0-9a-f-]{36}$/);
    const labels: string[] = [];
    for (let i = 0; i < seed.waiting.length; i++) {
      const before = own.p.url();
      await own.p.waitForTimeout(300); // the rest begins a frame after the answer: not looked for too early
      await own.p.locator("[data-rest]").first().waitFor({ state: "detached" }); // the button an answer puts under the press rests 1.6 s (components/ui/layer-press.ts)
      const title = (await own.p.getByRole("heading", { level: 1 }).first().innerText()).trim();
      labels.push(title);
      if (title === "Perubahan pengaturan") {
        await own.p.getByRole("button", { name: "Tolak" }).click();
        await own.p.getByLabel("Alasan penolakan").fill("Tetap sepuluh juta");
        await own.p.waitForTimeout(600); // one place pressed twice within 450 ms is one press (components/ui/layer-press.ts)
        await own.p.getByRole("button", { name: "Tolak" }).click();
      } else await own.p.getByRole("button", { name: "Setujui" }).click();
      await own.p.getByRole("status").filter({ hasText: `${title} ${title === "Perubahan pengaturan" ? "ditolak" : "disetujui"}. Ini permintaan berikutnya.` }).waitFor();
      flow.push([`after ${title}: the next request opens with its own decision`, own.p.url() !== before && (await own.p.getByRole("button", { name: "Setujui" }).count()) === 1]);
      if (i === 0) await own.p.screenshot({ path: `${OUT}/berikutnya-1440.png`, fullPage: true });
      if (i === 0) { await own.p.setViewportSize({ width: 390, height: 844 }); await own.p.screenshot({ path: `${OUT}/berikutnya-390.png`, fullPage: true }); await own.p.setViewportSize({ width: 1440, height: 900 }); }
    }
    flow.push(["the queue order: oldest first", labels.join(" › ") === "Penyesuaian stok › Pemusnahan › Perubahan pengaturan › Pembelian (PO)"]);
    flow.push(["the last one is the PO asked last", (await main(own.p)).includes("Stok habis minggu depan") === false && (await main(own.p)).includes("Pembelian (PO)")]);
    await own.p.waitForTimeout(600); // the same place as the press before: within 450 ms that is one press
    await own.p.locator("[data-rest]").first().waitFor({ state: "detached" }); // the button an answer puts under the press rests 1.6 s (components/ui/layer-press.ts)
    await own.p.getByRole("button", { name: "Setujui" }).click();
    await own.p.getByText(/Disetujui oleh Ibu Ratna sebagai Owner/).waitFor();
    flow.push(["nothing left: the decided request stays and says so", (await main(own.p)).includes("Tidak ada permintaan lain yang menunggu Anda.") && !(await main(own.p)).includes("Ini permintaan berikutnya")]);
    await own.p.screenshot({ path: `${OUT}/selesai-1440.png`, fullPage: true });
    await own.c.close();

    // Purchasing sends what the owner approved.
    current = pur.p;
    await layouts(pur.p, `/pembelian/po/${seed.big}`, "po-disetujui");
    await panel(pur.p).getByText("Disetujui Owner").waitFor();
    await pur.p.getByRole("button", { name: "Tandai Terkirim" }).click();
    await pur.p.waitForTimeout(600); // one place pressed twice within 450 ms is one press (components/ui/layer-press.ts)
    await pur.p.getByRole("button", { name: "Ya, Tandai Terkirim" }).click();
    await pur.p.locator("main:visible").getByText(/^Terkirim$/).filter({ visible: true }).first().waitFor();
    flow.push(["approved: purchasing sends it; the PO names the approval", /Terkirim[\s\S]*Disetujui oleh Ibu Ratna/.test(await main(pur.p))]);
    await pur.c.close();
  } catch (e) {
    report.error = String(e).slice(0, 2500);
    process.exitCode = 1;
    if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
  } finally {
    writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
    await browser.close();
  }
}
