// The shared form controls in a real browser, on /dev/galeri (next dev, no database, no sign-in):
//   RUN_UI=1 BASE_URL=http://localhost:3912 PLAYWRIGHT_CORE=... node tests/ui/form-controls.spec.ts out-dir
// Opening a sheet moves the keyboard into it, Tab stays there and closing gives it back; a picker sheet does the same on a phone. Text a
// date, month or time field cannot read stays, says so and is never sent as the old value. A form that stops its reset keeps its date and
// choice; one that does not goes back to its defaults. A placeholder leaves nothing chosen. A link asks before typed values are left. The
// form foot covers nothing from 700 px and stands edge to edge above the tab bar on a phone.
import { mkdirSync, writeFileSync } from "node:fs";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  const BASE = process.env.BASE_URL ?? "http://localhost:3912";
  const OUT = process.argv[2] ?? "/tmp/form-controls";
  mkdirSync(OUT, { recursive: true });
  const flow: [string, boolean, unknown?][] = [];
  const browser = await chromium.launch();
  try {
    for (const width of [390, 1440]) {
      const check = (name: string, ok: boolean, seen?: unknown) => flow.push([`${width}: ${name}`, ok, ok ? undefined : seen]);
      const phone = width < 768;
      const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, hasTouch: phone, isMobile: phone });
      const page = await ctx.newPage();
      page.setDefaultTimeout(60_000);
      await page.goto(`${BASE}/dev/galeri`, { waitUntil: "networkidle" });
      const inside = () => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
      const active = () => page.evaluate(() => document.activeElement?.textContent ?? "");

      // Sheets.
      for (const [button, sheet] of [["Buka Lembar", "Ubah Jadwal"], ["Tambah Depot", "Tambah Depot"]] as const) {
        await page.getByRole("button", { name: button, exact: true }).focus();
        await page.keyboard.press("Enter");
        await page.getByRole("dialog", { name: sheet }).waitFor();
        await page.waitForTimeout(600);
        check(`${sheet}: the keyboard is in the open sheet`, await inside(), await active());
        const walk: boolean[] = [];
        for (let i = 0; i < 8; i++) { await page.keyboard.press("Tab"); walk.push(await inside()); }
        for (let i = 0; i < 8; i++) { await page.keyboard.press("Shift+Tab"); walk.push(await inside()); }
        check(`${sheet}: Tab never leaves it`, walk.every(Boolean), walk);
        await page.screenshot({ path: `${OUT}/${sheet.replace(" ", "-")}-${width}.png` });
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").waitFor({ state: "detached" });
        await page.waitForTimeout(200);
        check(`${sheet}: closing gives the keyboard back to its button`, (await active()) === button, await active());
      }

      const form = (name: string) => page.getByRole("form", { name });
      const kept = form("Isian tetap");
      const sent = (f: typeof kept) => f.getAttribute("data-sent");
      const type = async (f: typeof kept, label: string, text: string) => {
        await f.getByLabel(label, { exact: true }).fill(text);
        if (await page.getByRole("dialog").count()) await page.keyboard.press("Escape");
      };

      // Unreadable text.
      for (const [label, bad, says, good] of [
        ["Tanggal", "31/02/2026", "Tanggal tidak terbaca.", "23/12/2026"],
        ["Bulan", "13/2026", "Bulan tidak terbaca.", "11/2026"],
        ["Jam", "25:00", "Jam tidak terbaca.", "10.30"],
      ] as const) {
        const field = kept.getByLabel(label, { exact: true });
        const box = () => field.evaluate((e: Element) => { const r = e.parentElement!.getBoundingClientRect(); return `${r.width}x${r.height}`; });
        const before = await box();
        await type(kept, label, bad);
        await field.press("Enter");
        await page.waitForTimeout(400);
        check(`${label}: Enter sends nothing, the text stays with a message`, (await sent(kept)) === null && (await field.inputValue()) === bad
          && (await kept.getByText(says).count()) === 1 && (await field.getAttribute("aria-invalid")) === "true" && (await box()) === before, [await sent(kept), await field.inputValue(), before, await box()]);
        await type(kept, label, good);
        check(`${label}: corrected`, (await kept.getByText(says).count()) === 0 && (await field.getAttribute("aria-invalid")) === null);
      }

      // A placeholder, a refusal, and both kinds of reset.
      const room = kept.getByLabel("Ruang", { exact: true });
      check("a placeholder leaves nothing chosen", (await room.innerText()).trim() === "Pilih ruang" && (await kept.locator('input[name="room"]').inputValue()) === "");
      await room.click();
      await page.getByRole("option", { name: "Ruang Laser dan Perawatan Wajah Lantai Dua" }).click();
      const other = form("Isian kembali");
      await type(other, "Tanggal", "23/12/2026");
      for (const f of [kept, other]) {
        await f.getByRole("button", { name: "Kirim" }).click();
        await f.getByText("Belum disimpan.").waitFor();
      }
      await page.waitForTimeout(300);
      const values = async (f: typeof kept) => (await f.locator('input[type="hidden"][name]').evaluateAll((l: HTMLInputElement[]) => l.map((e) => e.value))).join("|");
      check("typed values are sent", (await sent(kept)) === "2026-12-23|2026-11|10:30|a", await sent(kept));
      check("a form that stops its reset keeps date, time and choice", (await values(kept)) === "2026-12-23|2026-11|10:30|a", await values(kept));
      check("another form goes back to its defaults", (await values(other)).startsWith("2026-12-01|"), await values(other));

      // Links.
      let asked = "";
      const url = page.url();
      page.once("dialog", (d: { message(): string; dismiss(): Promise<void> }) => { asked = d.message(); void d.dismiss(); });
      await kept.getByRole("link", { name: "Batal" }).click();
      await page.waitForTimeout(500);
      check("a link asks before typed values are left, and staying keeps them", asked === "Perubahan belum disimpan. Tetap pindah halaman?" && page.url() === url && (await values(kept)).startsWith("2026-12-23|"), [asked, page.url()]);

      // Picker sheet on a phone.
      if (phone) {
        const day = kept.getByLabel("Tanggal", { exact: true });
        await day.click();
        await page.getByRole("dialog").waitFor();
        await page.waitForTimeout(300);
        check("the calendar sheet takes the keyboard", await inside());
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").waitFor({ state: "detached" });
        await page.waitForTimeout(200);
        check("the calendar sheet gives it back to the field", await day.evaluate((e: Element) => e === document.activeElement));
      }

      // The form foot.
      const foot = await kept.locator('[data-slot="save-bar"]').evaluate((e: Element) => { const c = getComputedStyle(e), r = e.getBoundingClientRect(); return { position: c.position, left: r.left, right: innerWidth - r.right, bottom: c.bottom, room: r.bottom - e.lastElementChild!.getBoundingClientRect().bottom }; });
      check("the form foot is the end of the form, sticky only on a phone", phone ? foot.position === "sticky" && foot.left <= 0 && foot.right <= 0 && foot.bottom === "0px" && foot.room >= 60 : foot.position === "static", foot);

      // 200% text.
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      await page.waitForTimeout(400);
      const cut = await room.evaluate((e: Element) => { const t = e.querySelector("span")!; return { cut: t.scrollWidth > t.clientWidth, lines: Math.round(t.getBoundingClientRect().height / parseFloat(getComputedStyle(t).lineHeight)) }; });
      check("200% text: the chosen value wraps", !cut.cut && (!phone || cut.lines === 2), cut);
      check("200% text: no sideways scroll", (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0);
      await kept.screenshot({ path: `${OUT}/form-200-${width}.png` });
      await ctx.close();
    }
  } finally {
    await browser.close();
    writeFileSync(`${OUT}/report.json`, JSON.stringify(flow, null, 2));
    for (const [name, ok, seen] of flow) console.log(ok ? "ok  " : "FAIL", name, seen === undefined ? "" : JSON.stringify(seen));
  }
  if (flow.some(([, ok]) => !ok)) process.exitCode = 1;
}
