// DOM-1 to DOM-7, DOM-10 browser evidence: Alamat Situs (/situs/alamat) and Domain Klinik (/vendor/domain) at 390 / 820 / 1180 / 1440 and 200 % text.
// A clinic before its first publication picks its name with the live check; another adds a domain, reads the records, asks for a check and takes the
// domain off again; one with an active domain goes back to the subdomain; one with a broken domain reads why. In the console a by-hand step is
// recorded, the same person cannot confirm it and a colleague can. Marketing only reads. A domain another clinic holds, a change of domain, a double press. No console error.
// Seed: tests/ui/seeds/situs-alamat.seed.ts — run: pnpm ui:run tests/ui/situs-alamat.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac("sha1", Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000).padStart(6, "0");
}

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const APP = process.env.APP_BASE!, VENDOR = process.env.VENDOR_URL!, OUT = process.argv[2];
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as Record<"password" | "baru" | "pasang" | "aktif" | "rusak" | "rebut" | "pindah" | "marketing" | "po" | "op2", string>;
  mkdirSync(OUT, { recursive: true });
  const errors: string[] = [];
  const flow: [string, unknown][] = [];
  const layout: Record<string, object> = {};
  const browser = await chromium.launch({ headless: true });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- playwright-core is resolved at run time (no types in the repository)
  type P = any;

  async function shoot(p: P, name: string, big = true) {
    for (const [w, scale] of [[390, 1], [820, 1], [1180, 1], [1440, 1], ...(big ? [[390, 2]] : [])]) {
      await p.setViewportSize({ width: w, height: 900 });
      await p.evaluate((s: number) => { document.documentElement.style.fontSize = s > 1 ? "32px" : ""; }, scale);
      const overflowX = await p.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth));
      await p.screenshot({ path: `${OUT}/${name}-${w}${scale > 1 ? "-200" : ""}.png`, fullPage: true });
      layout[`${name}@${w}${scale > 1 ? "x200%" : ""}`] = { overflowX, ...(scale > 1 ? {} : await targets(p)) };
    }
    await p.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await p.setViewportSize({ width: 1440, height: 900 });
  }
  let ip = 20;
  async function signIn(email: string, vendor = false): Promise<P> {
    const base = vendor ? VENDOR : APP, at = vendor ? "/vendor" : "";
    const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": `203.0.113.${ip++}` } })).newPage();
    p.on("pageerror", (e: Error) => errors.push(`pageerror:${e.message}`));
    p.on("console", (m: { type(): string; text(): string }) => { if (m.type() === "error" && !/status of (401|403|404|409)/.test(m.text())) errors.push(`console:${m.text().slice(0, 200)}`); });
    await p.goto(`${base}${at}/masuk`, { waitUntil: "networkidle" });
    await p.getByLabel("Email").fill(email);
    await p.getByLabel("Kata sandi").fill(seed.password);
    await p.getByRole("button", { name: "Masuk" }).click();
    await p.waitForURL((u: URL) => u.pathname !== "/" && !u.pathname.endsWith("/masuk"), { timeout: 20_000 });
    await p.goto(vendor ? `${VENDOR}/vendor/domain` : `${APP}/saya/keamanan`, { waitUntil: "networkidle" });
    if (p.url().includes("aktifkan-2fa")) {
      await p.getByLabel("Kata sandi").fill(seed.password);
      await p.getByRole("button", { name: "Lanjut" }).click();
      const secret = ((await p.getByLabel("Kunci autentikator").textContent()) ?? "").trim();
      await p.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
      await p.getByRole("button", { name: "Aktifkan" }).click();
      await p.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click();
      await p.getByRole("button", { name: "Selesai" }).click();
      await p.waitForURL((u: URL) => u.pathname !== "/" && !/masuk|verifikasi|aktifkan-2fa/.test(u.pathname), { timeout: 20_000 });
    }
    return p;
  }
  const open = async (p: P) => { await p.goto(`${APP}/situs/alamat`, { waitUntil: "networkidle" }); await p.locator("[data-address]").waitFor(); };
  const text = (p: P): Promise<string> => p.locator("main:visible").first().innerText();
  const press = async (p: P, name: string) => { await p.getByRole("button", { name }).first().click(); await p.getByRole("group", { name: "Konfirmasi" }).getByRole("button", { name: `Ya, ${name}` }).click(); };

  let fatal: string | null = null;
  try {
    // Before the first publication: the name, checked while typing.
    let p = await signIn(seed.baru);
    await open(p);
    const name = p.getByLabel("Nama alamat", { exact: true });
    await name.fill("klinik-melati");
    await p.getByText("Sudah dipakai klinik lain.").waitFor();
    flow.push(["a name of another clinic is told while typing", true]);
    await name.fill("klinik-baru-sekali");
    await p.getByText("Nama ini bisa dipakai.").waitFor();
    await shoot(p, "nama");
    await p.getByRole("button", { name: "Simpan Nama" }).click();
    await p.getByText("Alamat situs tersimpan.").waitFor();
    flow.push(["the new name is the address", (await p.locator("[data-address]").innerText()).includes("klinik-baru-sekali.")]);
    flow.push(["no own domain before the first publication", (await text(p)).includes("setelah situs klinik pertama kali terbit")]);

    // Own domain: add, read the records, ask, take off.
    p = await signIn(seed.pasang);
    await open(p);
    await shoot(p, "tambah");
    for (const wrong of ["klinikmelati", "booking.klinik.localhost", "co.id"]) {
      await p.getByLabel("Nama domain").fill(wrong);
      await p.getByRole("button", { name: "Lanjut ke Data DNS" }).click();
      await p.getByText("Nama domain belum benar. Contoh: klinikanda.co.id").waitFor();
      await p.waitForTimeout(300);
      flow.push([`refused in words, what was typed stays: ${wrong}`, (await p.getByLabel("Nama domain").inputValue()) === wrong && (await p.locator("[data-dns]").count()) === 0]);
    }
    await p.getByLabel("Nama domain").fill("https://www.klinikmelati.co.id/");
    flow.push(["the choices show the domain typed", await p.getByText("booking.klinikmelati.co.id").isVisible()]);
    await p.getByRole("button", { name: "Lanjut ke Data DNS" }).dblclick();
    await p.locator("[data-dns=TXT]").waitFor();
    await p.waitForTimeout(500);
    flow.push(["a double press adds it once, without a complaint", (await p.locator("[data-dns=TXT]").count()) === 1 && !(await text(p)).includes("sudah ada di daftar")]);
    flow.push(["says what to do with an old record of that name", (await text(p)).includes("Nama www sudah punya data A, AAAA, atau CNAME?")]);
    flow.push(["says that it becomes the main address by itself", (await text(p)).includes("Setelah siap, alamat ini langsung menjadi alamat utama.")]);
    flow.push(["TXT first, then CNAME", await p.locator("[data-dns]").evaluateAll((x: Element[]) => x.map((e) => e.getAttribute("data-dns")).join()) === "TXT,CNAME"]);
    await p.reload({ waitUntil: "networkidle" });
    await p.locator("[data-dns=TXT]").waitFor();
    await shoot(p, "menunggu");
    await p.getByRole("button", { name: "Periksa Sekarang" }).click();
    await p.locator('[data-slot="form-ok"], [data-slot="form-error"]').first().waitFor();
    flow.push(["a check asked for is answered in words", /Pemeriksaan diminta|Baru saja diminta/.test(await text(p))]);
    await press(p, "Lepas Domain");
    await p.getByText("Pernah dipakai").waitFor();
    flow.push(["taken off: no records left", (await p.locator("[data-dns]").count()) === 0]);
    flow.push(["taken off: the DNS data must go too", (await text(p)).includes("hapus juga data TXT _klinikmu dan data CNAME yang menuju cname.")]);

    // Active and main: back to the subdomain.
    p = await signIn(seed.aktif);
    await open(p);
    flow.push(["the own domain is the address", (await p.locator("[data-address]").innerText()).startsWith("www.klinikanggrek.co.id")]);
    await shoot(p, "aktif");
    await press(p, "Kembali ke Alamat KlinikMu");
    await p.getByRole("button", { name: "Jadikan Alamat Utama" }).waitFor();
    flow.push(["back to the subdomain, the domain stays", (await p.locator("[data-address]").innerText()).startsWith("klinik-anggrek.")]);

    // Broken: the site stands on the subdomain and the page says why.
    p = await signIn(seed.rusak);
    await open(p);
    flow.push(["a broken domain says that the site went back", /Situs kembali ke klinik-kenanga\./.test(await text(p))]);
    await shoot(p, "rusak");

    // Marketing of that clinic reads the same and can press nothing.
    p = await signIn(seed.marketing);
    await open(p);
    flow.push(["Marketing reads the reason", /Situs kembali ke klinik-kenanga\./.test(await text(p))]);
    flow.push(["Marketing has nothing to press", (await p.getByRole("button", { name: /Periksa Sekarang|Lepas Domain|Jadikan Alamat Utama|Lanjut ke Data DNS|Kembali ke Alamat/ }).count()) === 0]);
    await shoot(p, "marketing", false);

    // Another clinic holds the domain, and it is not said which.
    p = await signIn(seed.rebut);
    await open(p);
    flow.push(["a domain of another clinic is told, not whose", (await text(p)).includes("Domain ini sudah dipakai klinik lain") && !/Anggrek/i.test((await text(p)).replaceAll("klinikanggrek.co.id", ""))]);
    await shoot(p, "rebut", false);

    // A change of domain: the old one is still the address, the new one has two names and one TXT.
    p = await signIn(seed.pindah);
    await open(p);
    flow.push(["the old domain serves until the new one is ready", (await p.locator("[data-address]").innerText()).startsWith("www.kliniklama.co.id")]);
    flow.push(["bare domain and www: one TXT, two CNAME", (await p.locator("[data-dns]:visible").evaluateAll((x: Element[]) => x.map((e) => e.getAttribute("data-dns")).join())) === "TXT,CNAME,CNAME"]);
    flow.push(["what is seen is marked, what is missing is asked for", (await p.locator("[data-dns]:visible").evaluateAll((x: Element[]) => x.map((e) => String((e.textContent ?? "").includes("Sudah terpasang"))).join())) === "true,false,true"]);
    await p.getByRole("button", { name: "Jadikan Alamat Utama" }).click();
    await p.getByText("Jadikan klinikbaru.id alamat utama begitu siap?").waitFor();
    await p.getByRole("group", { name: "Konfirmasi" }).getByRole("button", { name: "Batal" }).click();
    flow.push(["no third domain is offered", !(await text(p)).includes("Tambah domain kedua")]);
    await shoot(p, "pindah");

    // The console of KlinikMu.
    p = await signIn(seed.po, true);
    await p.goto(`${VENDOR}/vendor/domain`, { waitUntil: "networkidle" });
    await p.getByRole("heading", { name: "Situs Klinik" }).first().waitFor();
    await shoot(p, "konsol");
    const row = p.locator("tr:is([data-domain='booking.klinikdahlia.id'], :has([data-domain='booking.klinikdahlia.id']))");
    await row.getByRole("button", { name: "Catat Sudah Dipasang" }).click();
    await p.waitForTimeout(600); // a second press at the same place within 450 ms is no press (components/ui/layer-press.ts)
    await row.getByRole("dialog", { name: "Catat Sudah Dipasang" }).getByRole("button", { name: "Catat Sudah Dipasang" }).click();
    await row.getByText("Menunggu orang lain di tim memastikannya.").waitFor();
    flow.push(["who recorded cannot confirm", (await row.getByRole("button", { name: "Pastikan" }).count()) === 0]);
    await shoot(p, "konsol-dicatat", false);
    p = await signIn(seed.op2, true);
    await p.goto(`${VENDOR}/vendor/domain`, { waitUntil: "networkidle" });
    const theirs = p.locator("tr:is([data-domain='booking.klinikdahlia.id'], :has([data-domain='booking.klinikdahlia.id']))");
    await theirs.getByRole("button", { name: "Pastikan" }).click();
    await shoot(p, "konsol-pastikan", false);
    await p.waitForTimeout(600); // a second press at the same place within 450 ms is no press (components/ui/layer-press.ts)
    await theirs.getByRole("dialog", { name: "Pastikan" }).getByRole("button", { name: "Pastikan" }).click();
    await theirs.waitFor({ state: "detached" });
    await p.goto(`${VENDOR}/vendor/domain?bagian=berjalan`, { waitUntil: "networkidle" });
    flow.push(["a colleague confirms, both names stay on record", (await theirs.innerText()).includes("dipastikan Sari Dukungan")]);
    await theirs.getByRole("button", { name: "Aksi lain untuk booking.klinikdahlia.id" }).click();
    await theirs.getByRole("button", { name: "Hentikan", exact: true }).click();
    await p.getByRole("dialog", { name: "Hentikan booking.klinikdahlia.id" }).waitFor();
    await p.getByLabel("Alasan menghentikan booking.klinikdahlia.id").waitFor();
    await shoot(p, "konsol-henti", false);
    await p.getByLabel("Alasan menghentikan booking.klinikdahlia.id").fill("Klinik meminta lewat telepon");
    await p.getByRole("button", { name: "Hentikan Domain" }).click();
    await theirs.waitFor({ state: "detached" });
    await p.goto(`${VENDOR}/vendor/domain`, { waitUntil: "networkidle" });
    flow.push(["stopped: what is left at Cloudflare is asked for", /Hapus booking\.klinikdahlia\.id/.test(await theirs.innerText())]);
    await shoot(p, "konsol-bersih", false);
  } catch (e) {
    fatal = String(e).slice(0, 600);
    for (const [i, x] of browser.contexts().entries()) await x.pages()[0]?.screenshot({ path: `${OUT}/stop-${i}.png` }).catch(() => {});
  } finally {
    writeFileSync(`${OUT}/report.json`, JSON.stringify({ flow, layout, console: errors, error: fatal }, null, 2));
    await browser.close();
  }
}
