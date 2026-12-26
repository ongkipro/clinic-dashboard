// PR-66 / DEC-130 browser evidence — Persetujuan Dokter (/situs/dokter) at 390 / 820 / 1180 / 1440 and 200 % text, end to end: the doctor
// signs in and reaches their own consent from Profil & Keamanan; promotional copy is refused and the typed text stays; the consent with a
// photo saves; the Owner sees it, turns the Dokter section on, publishes, and the doctor shows on the BOOKING_HOST page; the Owner's
// withdrawal asks first and the doctor is gone from the public page on the next read. Also the screens whose sender is not wired
// (src/lib/sending.ts): each says so. No console error.
// Seed: tests/ui/seeds/situs.seed.ts — run: pnpm ui:run tests/ui/situs-dokter.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";
import { loaded } from "./support/loaded.ts";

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
  const APP = process.env.APP_BASE!, OUT = process.argv[2];
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as Record<"password" | "ownerEmail" | "doctorEmail" | "doctorName" | "doctorId" | "slug", string>;
  const CLINIC = `http://${seed.slug}.${process.env.CLINIC_BASE}`; // the clinic's own address (scripts/ui-run.sh)
  mkdirSync(OUT, { recursive: true });
  const errors: string[] = [];
  const flow: [string, unknown][] = [];
  const layout: Record<string, object> = {};
  const browser = await chromium.launch({ headless: true });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- playwright-core is resolved at run time (no types in the repository)
  type P = any;

  async function shoot(p: P, name: string, widths = [390, 820, 1180, 1440], big = true) {
    for (const [w, scale] of [...widths.map((w) => [w, 1]), ...(big ? [[390, 2]] : [])]) {
      await p.setViewportSize({ width: w, height: 900 });
      await p.evaluate((s: number) => { document.documentElement.style.fontSize = s > 1 ? "32px" : ""; }, scale);
      const overflowX = await p.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth));
      await p.screenshot({ path: `${OUT}/${name}-${w}${scale > 1 ? "-200" : ""}.png`, fullPage: true });
      layout[`${name}@${w}${scale > 1 ? "x200%" : ""}`] = { overflowX, ...(scale > 1 ? {} : await targets(p)) };
    }
    await p.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await p.setViewportSize({ width: 1440, height: 900 });
  }
  async function signIn(email: string, ip: string): Promise<P> {
    const ctx = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": ip } });
    const p = await ctx.newPage();
    p.on("pageerror", (e: Error) => errors.push(`pageerror:${e.message}`));
    p.on("console", (m: { type(): string; text(): string }) => { if (m.type() === "error") errors.push(`console:${m.text()}`); });
    await p.goto(`${APP}/masuk`, { waitUntil: "networkidle" });
    await p.getByLabel("Email").fill(email);
    await p.getByLabel("Kata sandi").fill(seed.password);
    await p.getByRole("button", { name: "Masuk" }).click();
    await p.waitForURL(new RegExp(`^${APP}/(?!masuk|verifikasi)[^?#]`), { timeout: 20_000 });
    await p.goto(`${APP}/saya/keamanan`, { waitUntil: "networkidle" });
    if (p.url().includes("aktifkan-2fa")) {
      await p.getByLabel("Kata sandi").fill(seed.password);
      await p.getByRole("button", { name: "Lanjut" }).click();
      const secret = ((await p.getByLabel("Kunci autentikator").textContent()) ?? "").trim();
      await p.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
      await p.getByRole("button", { name: "Aktifkan" }).click();
      await p.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
      await p.getByRole("button", { name: "Selesai" }).click();
      await p.waitForURL(new RegExp(`^${APP}/(?!masuk|verifikasi|aktifkan-2fa)[^?#]`), { timeout: 20_000 });
    }
    return p;
  }
  const main = (p: P): Promise<string> => p.locator("main:visible").first().innerText();
  const publicDoctors = async (p: P): Promise<string> => { await p.goto(`${CLINIC}/dokter`, { waitUntil: "networkidle" }); return p.locator("body").innerText(); };

  let fatal: string | null = null;
  try {
    const pub = await (await browser.newContext()).newPage();
    flow.push(["before: the public site does not show the doctor", !(await publicDoctors(pub)).includes(seed.doctorName)]);

    // The doctor, for themselves.
    const doc = await signIn(seed.doctorEmail, "10.0.151.1");
    await doc.goto(`${APP}/saya/keamanan`, { waitUntil: "networkidle" });
    await doc.getByRole("link", { name: "Atur profil saya di situs klinik" }).click();
    await doc.waitForURL(`${APP}/situs/dokter/${seed.doctorId}`);
    await doc.getByRole("heading", { name: "Catat persetujuan" }).waitFor();
    flow.push(["the doctor lands on their own consent; no evidence field for themselves", (await doc.getByLabel(/Bukti persetujuan dokter/).count()) === 0]);
    await shoot(doc, "dokter-sendiri-kosong");
    await doc.getByLabel(/Jadwal praktik/).fill("Senin–Jumat, 09.00–17.00");
    await doc.getByLabel(/Fokus layanan/).fill("Dokter terbaik se-Jakarta");
    await doc.getByRole("checkbox", { name: /Saya setuju/ }).check();
    await doc.getByRole("button", { name: "Simpan Persetujuan" }).click();
    await doc.locator("main:visible form [role=alert]").first().waitFor();
    flow.push(["promotional copy is refused and what was typed stays", /promosi/.test(await doc.locator("main:visible form [role=alert]").first().innerText())
      && (await doc.getByLabel(/Jadwal praktik/).inputValue()) === "Senin–Jumat, 09.00–17.00" && await doc.getByRole("checkbox", { name: /Saya setuju/ }).isChecked()]);
    await shoot(doc, "dokter-ditolak", [390, 1440], false);
    await doc.getByLabel(/Fokus layanan/).fill("Perawatan jerawat\nPerawatan kulit kering");
    await doc.getByRole("checkbox", { name: "Tampilkan foto" }).check();
    const portrait = Buffer.from((await doc.evaluate(() => {
      const c = document.createElement("canvas"); c.width = 900; c.height = 900;
      const g = c.getContext("2d")!; g.fillStyle = "#7aa2c8"; g.fillRect(0, 0, 900, 900); g.fillStyle = "#f2d6c2"; g.beginPath(); g.arc(450, 420, 220, 0, 7); g.fill();
      return c.toDataURL("image/png").split(",")[1];
    })) as string, "base64");
    await doc.getByLabel("Foto dokter", { exact: true }).setInputFiles({ name: "separuh.png", mimeType: "image/png", buffer: portrait.subarray(0, Math.floor(portrait.length / 2)) });
    await doc.getByText("Gambar ini tidak utuh atau tidak bisa dibaca. Pilih gambar lain.").waitFor();
    flow.push(["a photo that stops half way is refused, without a preview", (await doc.getByAltText("Pratinjau foto dokter").count()) === 0]);
    await shoot(doc, "dokter-foto-tidak-utuh", [390, 1440], false);
    await doc.getByLabel("Foto dokter", { exact: true }).setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: portrait });
    await doc.getByAltText("Pratinjau foto dokter").waitFor();
    await shoot(doc, "dokter-isi", [390, 1440], false);
    await doc.getByRole("button", { name: "Simpan Persetujuan" }).click();
    await doc.waitForURL(/\?ok=disetujui$/);
    await doc.getByText("Persetujuan tersimpan.").first().waitFor();
    flow.push(["saved: the consent shows with its photo", /Setuju/.test(await main(doc)) && /Foto\s+Ada/.test(await main(doc)) && /Senin–Jumat/.test(await main(doc))]);
    await shoot(doc, "dokter-sendiri-setuju");
    flow.push(["the Dokter section is still off: the public site does not show the doctor yet", !(await publicDoctors(pub)).includes(seed.doctorName)]);

    // The Owner: list, section on, publish.
    const own = await signIn(seed.ownerEmail, "10.0.151.2");
    await own.goto(`${APP}/situs`, { waitUntil: "networkidle" });
    await own.getByRole("link", { name: "Persetujuan Dokter" }).click();
    await own.waitForURL(`${APP}/situs/dokter`);
    await own.getByRole("link", { name: new RegExp(seed.doctorName) }).waitFor();
    flow.push(["the Owner's list names the doctor as Setuju and says the section is off", /Setuju/.test(await main(own)) && /Bagian Dokter di Situs Klinik masih mati/.test(await main(own))]);
    await shoot(own, "daftar-owner");
    await own.goto(`${APP}/situs`, { waitUntil: "networkidle" });
    await own.getByRole("checkbox", { name: /Tampilkan halaman Dokter/ }).check();
    await own.getByRole("button", { name: "Simpan Pengaturan Situs" }).click();
    await own.locator("main:visible form:has(input[name=showDoctors]) [role=status]").first().waitFor();
    await own.goto(`${APP}/situs?bagian=penerbitan`, { waitUntil: "networkidle" });
    await own.getByRole("button", { name: "Terbitkan Versi Baru" }).first().click();
    await own.getByText(/^Situs klinik diterbitkan \(versi \d+\)/).first().waitFor();
    flow.push(["published: the public Dokter page shows the consented doctor", (await publicDoctors(pub)).includes(seed.doctorName)]);
    await shoot(pub, "publik-dokter", [390, 1440], false);

    // The Owner: the delegated form asks for the evidence; the withdrawal asks first and works at once.
    await own.goto(`${APP}/staf/${seed.doctorId}`, { waitUntil: "networkidle" });
    await shoot(own, "staf-detail", [390, 1440], false);
    await own.getByRole("link", { name: "Persetujuan tampil di situs" }).click();
    await own.waitForURL(`${APP}/situs/dokter/${seed.doctorId}`);
    await own.getByLabel(/Bukti persetujuan dokter/).waitFor();
    flow.push(["the Owner's form asks for the doctor's evidence", (await own.getByLabel(/Bukti persetujuan dokter/).getAttribute("required")) !== null]);
    await shoot(own, "dokter-owner");
    await own.getByLabel(/Bukti persetujuan dokter/).fill("Isian yang tidak jadi disimpan");
    await own.getByRole("button", { name: "Tarik Persetujuan" }).click();
    await own.getByText(/^Tarik persetujuan dr\. Nadia Sintetis\?/).waitFor();
    await shoot(own, "tarik-tanya", [390, 1440], false);
    await own.getByRole("button", { name: "Tarik Persetujuan" }).last().click();
    await own.waitForURL(/\?ok=ditarik$/);
    await own.getByText("Persetujuan ditarik. Dokter tidak lagi tampil di situs.").first().waitFor();
    flow.push(["withdrawn: the public page no longer shows the doctor, without a new publish", !(await publicDoctors(pub)).includes(seed.doctorName)]);
    flow.push(["after the withdrawal the form starts empty, without the withdrawn consent's values", (await own.getByLabel(/Jadwal praktik/).inputValue()) === "" && (await own.getByLabel(/Fokus layanan/).inputValue()) === "" && (await own.getByLabel(/Bukti persetujuan dokter/).inputValue()) === ""]);
    flow.push(["the history keeps the withdrawn consent", /Riwayat/.test(await main(own)) && /Ditarik/.test(await main(own))]);

    const seen = errors.length;
    await own.goto(`${APP}/situs/dokter/00000000-0000-4000-8000-000000000000`, { waitUntil: "networkidle" });
    errors.length = seen; // the 404 answer logs itself
    flow.push(["an unknown doctor id shows no consent form", (await own.getByRole("button", { name: "Simpan Persetujuan" }).count()) === 0]);

    // Screens whose sender is not wired say so; a late slot is released by staff, never by itself (SET-15, 0277), and the setting says who.
    for (const [name, path, text] of [
      ["pesan", "/pesan", /Kirim pesan WhatsApp belum aktif/],
      ["otomasi", "/otomasi", /Kirim pesan WhatsApp belum aktif/],
      ["kampanye", "/kampanye", /Kirim pesan WhatsApp (juga )?belum aktif/],
      ["satusehat", "/satusehat", /Kirim data ke SATUSEHAT belum aktif/],
      ["laporan-terjadwal", "/laporan/terjadwal", /Belum berlaku[\s\S]*Belum ada ringkasan yang dikirim/],
      ["pengaturan-jadwal", "/pengaturan/jadwal", /Lepas slot bila terlambat[\s\S]*staf boleh melepas ruang dan jam tenaga/],
      ["pengaturan-laporan", "/pengaturan/laporan", /Belum berlaku[\s\S]*Belum ada ringkasan yang dikirim/],
      ["bantuan", "/saya/bantuan", /Ketik nama halaman atau aksi/],
    ] as const) {
      await own.goto(`${APP}${path}`, { waitUntil: "networkidle" });
      await loaded(own);
      flow.push([`${path} says what is not active`, text.test(await main(own))]);
      if (name !== "bantuan") await shoot(own, name, [390, 1440], false); // Bantuan: only its search sentence is checked here
    }
  } catch (e) {
    fatal = String((e as Error).message ?? e).split("\n").slice(0, 3).join(" ").slice(0, 400);
  } finally {
    await browser.close();
    writeFileSync(`${OUT}/report.json`, JSON.stringify({ flow, layout, console: errors, error: fatal }, null, 2));
  }
  if (fatal || errors.length || flow.some(([, v]) => v !== true)) process.exitCode = 1;
}
