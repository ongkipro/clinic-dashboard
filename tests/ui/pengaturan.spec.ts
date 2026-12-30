// T-017 browser evidence (19 §2.17, PR-38) at 390/820/1180/1440 and 200% text: the owner's
// Pengaturan index and the Uang & Kasir group; an out-of-bounds package validity (1500 days)
// is refused naming the bound and the old value stays; a valid change shows in the value
// and the history; the reminder time changed by Admin Pusat returns to H-1 10:00 through
// Kembalikan ke default; Admin Pusat's proposal for a money setting waits "Menunggu
// persetujuan Owner" and the owner approves it in Persetujuan; a manager sees only its
// branch rows; the error state recovers. Runs only on request (needs a server and a seed):
//   RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/pengaturan.spec.ts out-dir
// Seed: tests/ui/seeds/staf.seed.ts — run: pnpm ui:run tests/ui/pengaturan.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
// Breaks: table setting_versions (ERROR_HOOK, scripts/ui-break.mjs).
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
  // Minimal page surface used here (playwright-core is not a project dependency yet).
  type Locator = {
    first(): Locator; nth(i: number): Locator; filter(o: object): Locator; waitFor(): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; check(): Promise<void>;
    inputValue(): Promise<string>;
    textContent(): Promise<string | null>; innerText(): Promise<string>; getAttribute(n: string): Promise<string | null>; count(): Promise<number>; isVisible(): Promise<boolean>;
    getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: object): Locator; getByText(t: string | RegExp): Locator; locator(s: string): Locator;
  };
  type Page = {
    goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
    getByLabel(t: string | RegExp, o?: object): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator; locator(s: string): Locator;
    addStyleTag(o: { content: string }): Promise<unknown>; evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>;
    on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  };
  const BASE = process.env.BASE_URL ?? "http://localhost:3911";
  const OUT = process.argv[2] ?? "/tmp/t017ui";
  const seed = JSON.parse(readFileSync(process.env.SEED ?? `${OUT}/seed.json`, "utf8")) as { ownerEmail: string; admin_pusatEmail: string; managerEmail: string };
  const PASSPHRASE = "kuda-laut berenang 2026"; // synthetic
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

  async function signIn(page: Page, email: string) {
    await page.goto(`${BASE}/masuk`);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Kata sandi").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Masuk" }).click();
    await page.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
    await page.goto(`${BASE}/pengaturan`);
    await page.waitForURL(`${BASE}/aktifkan-2fa`);
    await page.getByLabel("Kata sandi").fill(PASSPHRASE);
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
      };
    });
    Object.assign((report.layout as Record<string, object>)[key], await targets(page));
    if (shot) await page.screenshot({ path: `${OUT}/${shot}.png`, fullPage: true });
  }

  async function layouts(page: Page, paths: [string, string, string, (() => Promise<void>)?][]) {
    for (const [path, wait, name, prepare] of paths) {
      for (const w of [390, 820, 1180, 1440]) {
        for (const zoom of [1, 2]) {
          await page.setViewportSize({ width: w, height: 900 });
          await page.goto(`${BASE}${path}`);
          await page.locator("main:visible").getByText(wait).first().waitFor();
          if (prepare) await prepare();
          if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
          const shoot = (zoom === 1 && (w === 390 || w === 1180)) || (zoom === 2 && w === 390);
          await measure(page, `${name}-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `${name}-${w}${zoom === 2 ? "-200" : ""}` : undefined);
        }
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
  }

  // Within the row of one setting (its heading names it).
  const card = (page: Page, label: string | RegExp) => page.locator("main:visible [data-setting]").filter({ has: page.getByRole("heading", { name: label }) }).first();

  let expectingRenderError = false;
  const onConsole = (m: { type(): string; text(): string }) =>
    m.type() === "error" && !m.text().includes("status of 404") && !(expectingRenderError && m.text().includes("React error #441")) &&
    (report.console as string[]).push(m.text().slice(0, 200));
  const browser = await chromium.launch();
  try {
    // Owner: index, Uang & Kasir, out of bounds, valid change.
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = (await ctx.newPage()) as Page;
    page.on("console", onConsole);
    await signIn(page, seed.ownerEmail);
    await layouts(page, [
      ["/pengaturan", "Nama tampil dan warna utama klinik", "index"], // the first section, beside the column of the others
      ["/pengaturan/uang", "Masa berlaku paket", "uang"],
      ["/pengaturan/uang", "Masa berlaku paket", "uang-edit", async () => {
        await card(page, "Masa berlaku paket").getByRole("button", { name: "Ubah" }).click();
        await card(page, "Masa berlaku paket").getByLabel("Alasan").waitFor();
      }],
      ["/pengaturan/komunikasi", "Batas kirim harian WhatsApp", "komunikasi-edit", async () => { // the longest unit beside a field
        await card(page, "Batas kirim harian WhatsApp").getByRole("button", { name: "Ubah" }).click();
        await card(page, "Batas kirim harian WhatsApp").getByLabel("Alasan").waitFor();
      }],
    ]);
    // The other sections: a column on a wide page, one button with the same list on a phone.
    await page.goto(`${BASE}/pengaturan`);
    await page.getByRole("button", { name: "Bagian pengaturan: Klinik & Cabang" }).click();
    await page.getByRole("menuitem", { name: "Uang & Kasir" }).click();
    await page.waitForURL(`${BASE}/pengaturan/uang`);
    await page.getByRole("button", { name: "Bagian pengaturan: Uang & Kasir" }).waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
    const column = page.getByRole("navigation", { name: "Bagian pengaturan" });
    await column.waitFor();
    flow.push(["the column marks the open section", (await column.locator('[aria-current="page"]').innerText()).trim() === "Uang & Kasir"]);
    await page.setViewportSize({ width: 390, height: 844 });
    // After a refusal a switch still sends what it shows (React resets the form): the corrected DP minimum was sent as "Tidak ditentukan".
    await page.goto(`${BASE}/pengaturan/uang`);
    const dp = card(page, "DP minimum dan cicilan paket");
    await dp.getByRole("button", { name: "Ubah" }).click();
    await dp.getByLabel(/^DP minimum/).check();
    await dp.getByLabel("Nilai DP minimum").fill("150");
    await dp.getByLabel("Alasan").fill("Coba di luar batas");
    await dp.getByRole("button", { name: "Simpan" }).click();
    await dp.getByText("DP minimum harus 0–100 %.").waitFor();
    await dp.getByLabel("Nilai DP minimum").fill("50");
    await dp.getByRole("button", { name: "Simpan" }).click();
    await dp.getByText("Riwayat (1)").waitFor();
    flow.push(["a value corrected after a refusal is the value saved", (await dp.innerText()).includes("DP minimum: 50 %")]);
    await page.goto(`${BASE}/pengaturan/uang`);
    const pkg = card(page, "Masa berlaku paket");
    await pkg.getByRole("button", { name: "Ubah" }).click();
    await pkg.getByRole("textbox", { name: "Masa berlaku paket" }).fill("1500");
    await pkg.getByLabel("Alasan").fill("Coba di luar batas");
    await pkg.getByRole("button", { name: "Simpan" }).click();
    await pkg.getByText("Masa berlaku paket harus 30–1095 hari.").waitFor();
    await page.screenshot({ path: `${OUT}/out-of-bounds-390.png`, fullPage: true });
    await pkg.getByRole("button", { name: "Batal" }).click();
    const kept = await pkg.innerText();
    flow.push(["out of bounds named, value kept", kept.includes("365 hari") && !kept.includes("1500")]);
    await pkg.getByRole("button", { name: "Ubah" }).click();
    await pkg.getByRole("textbox", { name: "Masa berlaku paket" }).fill("730");
    await pkg.getByLabel("Alasan").fill("Paket dua tahun");
    await pkg.getByRole("button", { name: "Simpan" }).click();
    // The card re-renders with the new value (the form closes).
    await pkg.getByText("Riwayat (1)").waitFor();
    flow.push(["a save closes the form and says so", (await pkg.getByText("Disimpan.").isVisible()) && (await pkg.getByRole("button", { name: "Simpan" }).count()) === 0]);
    await page.goto(`${BASE}/pengaturan/uang`);
    const after = await card(page, "Masa berlaku paket").innerText();
    flow.push(["valid change in value and history", after.includes("730 hari") && after.includes("Riwayat (1)")]);
    await card(page, "Masa berlaku paket").getByText("Riwayat (1)").click();
    flow.push(["history shows old → new, who and reason", (await card(page, "Masa berlaku paket").innerText()).includes("365 hari → 730 hari")]);

    // Admin Pusat: reminder time to 08:00, then Kembalikan ke default; propose a money setting.
    const ctxA = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const pa = (await ctxA.newPage()) as Page;
    pa.on("console", onConsole);
    await signIn(pa, seed.admin_pusatEmail);
    await pa.goto(`${BASE}/pengaturan/komunikasi`);
    const rem = card(pa, "Jam kirim pengingat janji");
    await rem.getByRole("button", { name: "Ubah" }).click();
    await rem.getByLabel("Sehari sebelum jadwal, pukul").fill("08:00");
    await rem.getByLabel("Alasan").fill("Pasien pagi");
    // HYG-AUDIT-87: a refused save (a past Berlaku mulai) keeps the typed time and date. The pickers follow the returned values,
    // not the defaults they captured before the answer (the stored 10:00 and an empty date).
    await rem.getByLabel("Berlaku mulai").fill("2026-01-05");
    await rem.getByRole("button", { name: "Simpan" }).click();
    await rem.getByText("Tanggal berlaku tidak boleh di masa lalu.").waitFor();
    const keptTyped = { h1: await rem.getByLabel("Sehari sebelum jadwal, pukul").inputValue(), effective: await rem.locator("input[type=hidden][name=effective]").inputValue() };
    flow.push(["HYG-AUDIT-87: a refused save keeps the typed time and the typed date", keptTyped.h1 === "08.00" && keptTyped.effective === "2026-01-05"]);
    if (!(keptTyped.h1 === "08.00" && keptTyped.effective === "2026-01-05")) flow.push(["HYG-AUDIT-87 pengaturan (detail)", keptTyped]);
    await rem.getByLabel("Berlaku mulai").fill("");
    await rem.getByRole("button", { name: "Simpan" }).click();
    await rem.getByText("Riwayat (1)").waitFor();
    await pa.goto(`${BASE}/pengaturan/komunikasi`);
    const remText = await card(pa, "Jam kirim pengingat janji").innerText();
    report.reminderCard = remText.slice(0, 600);
    flow.push(["reminder changed to 08:00", remText.includes("Sehari sebelum jadwal, pukul: 08:00")]);
    // The restore stands in the form Ubah opens, beside the default it goes back to.
    await card(pa, "Jam kirim pengingat janji").getByRole("button", { name: "Ubah" }).click();
    await card(pa, "Jam kirim pengingat janji").getByRole("button", { name: "Kembalikan ke default" }).click();
    await card(pa, "Jam kirim pengingat janji").getByLabel("Alasan").fill("Kembali ke jam riset");
    await pa.screenshot({ path: `${OUT}/restore-confirm-390.png`, fullPage: true });
    await card(pa, "Jam kirim pengingat janji").getByRole("button", { name: "Kembalikan ke default" }).click();
    await card(pa, "Jam kirim pengingat janji").getByText("Riwayat (2)").waitFor();
    await pa.goto(`${BASE}/pengaturan/komunikasi`);
    const restored = await card(pa, "Jam kirim pengingat janji").innerText();
    report.restoredCard = restored.slice(0, 600);
    flow.push(["restore default → H-1 10:00, audited version", restored.includes("Sehari sebelum jadwal, pukul: 10:00") && restored.includes("Riwayat (2)")]);
    await card(pa, "Jam kirim pengingat janji").getByText("Riwayat (2)").click();
    flow.push(["the history says the value went back to the default", (await card(pa, "Jam kirim pengingat janji").innerText()).includes("kembali ke bawaan")]);
    // Back at its default, the form offers no restore.
    await card(pa, "Jam kirim pengingat janji").getByRole("button", { name: "Ubah" }).click();
    flow.push(["no restore at the default", (await card(pa, "Jam kirim pengingat janji").getByRole("button", { name: "Kembalikan ke default" }).count()) === 0]);
    await pa.goto(`${BASE}/pengaturan/uang`);
    const fee = card(pa, "Kontrol gratis per item");
    await fee.getByRole("button", { name: "Usulkan perubahan" }).click();
    await fee.getByLabel("Kontrol gratis untuk layanan baru").fill("2");
    await fee.getByLabel("Alasan").fill("Dua kontrol gratis");
    await fee.getByRole("button", { name: "Kirim Usulan" }).click();
    // The card re-renders as waiting (revalidated); the editor gives way to the status.
    await fee.getByText("Menunggu persetujuan Owner").waitFor();
    await pa.goto(`${BASE}/pengaturan/uang`);
    report.draftCard = (await card(pa, "Kontrol gratis per item").innerText()).slice(0, 600);
    await card(pa, "Kontrol gratis per item").getByText("Menunggu persetujuan Owner").waitFor();
    await pa.screenshot({ path: `${OUT}/draft-390.png`, fullPage: true });
    flow.push(["draft waits for the owner", true]);
    await ctxA.close();

    // The owner (still signed in) approves the draft in Persetujuan; it takes effect.
    await page.goto(`${BASE}/persetujuan?jenis=setting_change_owner`);
    const href = await page.getByRole("list", { name: "Permintaan menunggu" }).getByRole("link", { name: /Perubahan pengaturan/ }).first().getAttribute("href");
    await page.goto(`${BASE}${href}`);
    await page.getByRole("heading", { name: "Keputusan" }).waitFor();
    report.detail = (await page.locator("main:visible").innerText()).slice(0, 800);
    await page.getByRole("button", { name: "Setujui" }).click();
    await page.getByText(/Disetujui oleh Ibu Ratna/).waitFor();
    await page.goto(`${BASE}/pengaturan/uang`);
    const applied = await card(page, "Kontrol gratis per item").innerText();
    flow.push(["owner approval applies the draft", applied.includes("Kontrol gratis untuk layanan baru: 2 kali") && !applied.includes("Menunggu persetujuan")]);
    await ctx.close();

    // Manager: only branch rows of its branch.
    const ctxM = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const pm = (await ctxM.newPage()) as Page;
    pm.on("console", onConsole);
    await signIn(pm, seed.managerEmail);
    await layouts(pm, [["/pengaturan/jadwal", "Peringatan pasien menunggu", "manager-jadwal"]]);
    const mj = await pm.locator("main:visible").innerText();
    flow.push(["manager sees its branch rows only", mj.includes("Untuk Cabang Kemang") && mj.includes("Peringatan pasien menunggu") && mj.includes("Lepas slot bila terlambat") // SET-15 is the manager's, per branch, and in use since 0277; the rows of Semua Cabang stay away
      && !mj.includes("Paling singkat slot ditahan") && !mj.includes("Booking online") && !mj.includes("Berlaku di semua cabang")]);
    await pm.goto(`${BASE}/pengaturan/uang`);
    await pm.getByText("Anda tidak memiliki akses ke pengaturan ini.").waitFor();
    flow.push(["manager has no money settings", true]);

    // Error state: setting_versions unreadable (ERROR_HOOK), then Coba Lagi recovers.
    if (process.env.ERROR_HOOK) {
      const { execSync } = await import("node:child_process");
      execSync(`${process.env.ERROR_HOOK} break`);
      expectingRenderError = true;
      try {
        for (const w of [390, 1440]) {
          await pm.setViewportSize({ width: w, height: 900 });
          await pm.goto(`${BASE}/pengaturan/jadwal`);
          await pm.getByText("Pengaturan belum bisa dimuat").waitFor();
          await measure(pm, `error-${w}`, `error-${w}`);
        }
      } finally {
        execSync(`${process.env.ERROR_HOOK} fix`);
      }
      await pm.getByRole("button", { name: "Coba Lagi" }).click();
      await pm.getByText("Peringatan pasien menunggu").first().waitFor();
      expectingRenderError = false;
      flow.push(["error state recovers with Coba Lagi", true]);
    }
    await ctxM.close();
  } catch (e) {
    await browser.contexts().flatMap((c: { pages(): Page[] }) => c.pages()).at(-1)?.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
    report.error = String(e).split("\n").slice(0, 3).join(" ");
    process.exitCode = 1; // HYG-010 C-01: a failed flow fails the runner (the report is kept)
  } finally {
    await browser.close();
  }
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
