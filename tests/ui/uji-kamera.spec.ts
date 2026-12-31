// The camera test in a browser with a played camera (/saya/uji-kamera, DEC-436): a photo goes out as soon as it is taken and the page lets go of it only
// after the answer; without a connection, or with a lost answer, it stays and goes again without a second copy; a refused permission and an arrival from
// inside the app say what to do; nothing is written to the storage of the browser. What a phone itself keeps (gallery, backup) only a phone can show.
// Seed: tests/ui/seeds/nav-sweep.seed.ts — run: pnpm ui:run tests/ui/uji-kamera.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { targets } from "./support/layout.ts";
import { hydrated } from "./support/loaded.ts";

if (process.env.RUN_UI_SWEEP === "1" && !process.env.VITEST) await main();
else {
  const { it } = await import("vitest");
  it.skip("browser run: pnpm ui:run tests/ui/uji-kamera.spec.ts", () => undefined);
}

async function main() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  const BASE = process.env.BASE_URL!, STATES = process.env.SWEEP_STATES!, OUT = process.argv[2], TEST = "/saya/uji-kamera";
  mkdirSync(OUT, { recursive: true });
  const report = { layout: {} as Record<string, object>, flow: [] as [string, unknown][], console: [] as string[], error: undefined as string | undefined };
  const { flow } = report;
  // A browser without a window has nobody to ask, so its answer to "may this page use the camera?" is given at the start: yes, or no.
  const launch = (answer: "" | "=deny") => chromium.launch({ args: ["--use-fake-device-for-media-stream", `--use-fake-ui-for-media-stream${answer}`] });
  const browsers = [await launch(""), await launch("=deny")];
  // Expected: the photo without a connection, and the camera that the page before did not allow.
  const EXPECTED = /ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|Failed to fetch RSC payload|[Pp]ermissions policy|caret-color/;
  const shown = { page: undefined as { screenshot(o: { path: string }): Promise<unknown>; locator(s: string): { innerText(): Promise<string> } } | undefined };
  const person = async (role: string, browser: (typeof browsers)[number]) => {
    const ctx = await browser.newContext({ storageState: join(STATES, `${role}.json`), viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = shown.page = await ctx.newPage();
    page.on("console", (m: { type(): string; text(): string }) => m.type() === "error" && !EXPECTED.test(m.text()) && report.console.push(`${role} ${page.url()}: ${m.text().slice(0, 200)}`));
    page.on("pageerror", (e: Error) => report.console.push(`${role}: pageerror: ${e.message.slice(0, 200)}`));
    return { ctx, page };
  };
  try {
    const { ctx, page } = await person("nurse", browsers[0]);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const says = (words: string) => page.locator('main:visible [data-slot="notice"]').filter({ hasText: words }).waitFor({ timeout: 20_000 });
    const list = page.locator('main:visible ul[aria-label="Foto di server uji"] > li');
    const rows = async (n: number) => { await list.nth(n - 1).waitFor({ timeout: 20_000 }); return (await list.count()) === n; };
    const kept = () => page.evaluate(async () => JSON.stringify([Object.keys(localStorage).sort(), (await indexedDB.databases()).map((d) => d.name), await caches.keys()]));
    const layout = async (name: string) => {
      for (const width of [390, 820, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))).then(() => null)); // a pressed button is smaller for a moment
        report.layout[`${name}-${width}`] = { overflowX: await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth)), ...(await targets(page)) };
        await page.screenshot({ path: join(OUT, `${name}-${width}.png`) });
      }
      await page.setViewportSize({ width: 390, height: 844 });
    };

    const other = await page.goto(`${BASE}/saya`, { waitUntil: "load" });
    flow.push(["another page keeps the camera off", other.headers()["permissions-policy"].startsWith("camera=(),")]);
    const res = await page.goto(`${BASE}${TEST}`, { waitUntil: "load" });
    flow.push(["the test page may ask for it", res.headers()["permissions-policy"].startsWith("camera=(self),")]);
    await hydrated(page, "main button");
    const before = await kept();
    await layout("kosong");
    await button("Buka Kamera").click();
    await button("Ambil Foto").waitFor({ timeout: 20_000 });
    await page.waitForFunction(() => (document.querySelector("video")?.videoWidth ?? 0) > 0);
    await layout("kamera");

    await button("Ambil Foto").click();
    await says("Tersimpan di server uji");
    flow.push(["a photo goes out by itself and stands on the server", await rows(1)]);
    flow.push(["the page let go of it", (await page.locator("main:visible img[src^='blob:']").count()) === 0]);
    await layout("tersimpan");

    await ctx.setOffline(true);
    await button("Ambil Foto").click();
    await says("Belum ada jawaban dari server");
    flow.push(["without a connection: never called saved, still shown", (await page.getByText("Tersimpan di server uji").count()) === 0 && (await page.getByAltText("Foto yang belum tersimpan").count()) === 1]);
    await layout("terputus");
    await ctx.setOffline(false);
    await button("Kirim Ulang").click();
    await says("Tersimpan di server uji");
    flow.push(["sent again: one more photo", await rows(2)]);

    await page.getByRole("checkbox", { name: /Anggap jawaban server berikutnya hilang/ }).click();
    await button("Ambil Foto").click();
    await says("Belum ada jawaban dari server");
    await button("Kirim Ulang").click();
    await says("Foto ini sampai 2 kali dan disimpan satu kali");
    flow.push(["the answer was lost: no second copy", (await rows(3)) && (await list.first().innerText()).includes("diterima 2 kali, disimpan 1")]);
    flow.push(["counts what was saved and sent again", (await page.getByText("3 foto tersimpan, 2 kali kirim ulang").count()) === 1]);
    flow.push(["nothing new in the storage of the browser", (await kept()) === before]);
    const picture = await ctx.request.get(`${BASE}${await page.getByRole("link", { name: "Lihat Foto 3" }).getAttribute("href")}`);
    flow.push(["the photo can be looked at, and is never cached", picture.status() === 200 && /^image\//.test(picture.headers()["content-type"]) && /no-store/.test(picture.headers()["cache-control"]) && picture.headers()["content-security-policy"].includes("sandbox")]);

    // By a link of the app: the document, and with it the policy, is still that of the page before.
    await page.goto(`${BASE}/saya`, { waitUntil: "load" });
    await hydrated(page);
    await page.evaluate((to: string) => (window as unknown as { next: { router: { push(to: string): void } } }).next.router.push(to), TEST);
    await button("Buka Kamera").click();
    await says("Muat ulang halaman, lalu tekan Buka Kamera");
    await layout("muat-ulang");
    await button("Muat Ulang Halaman").click();
    await page.waitForLoadState("load");
    await button("Muat Ulang Halaman").waitFor({ state: "detached" });
    await hydrated(page, "main button");
    await button("Buka Kamera").click();
    await button("Ambil Foto").waitFor({ timeout: 20_000 });
    flow.push(["arrived by a link: opens after a reload", true]);
    await button("Tutup Kamera").click();
    flow.push(["closing gives the camera back", await page.evaluate(() => [...document.querySelectorAll("video")].every((v) => v.srcObject === null))]);
    await ctx.close();

    const refused = await person("doctor", browsers[1]);
    await refused.page.goto(`${BASE}${TEST}`, { waitUntil: "load" });
    await hydrated(refused.page, "main button");
    flow.push(["another member of staff sees none of the photos", (await refused.page.getByText("Belum ada foto yang tersimpan di server uji.").count()) === 1]);
    await refused.page.getByRole("button", { name: "Buka Kamera", exact: true }).click();
    await refused.page.getByText("Izin kamera ditolak").waitFor({ timeout: 20_000 });
    await refused.page.screenshot({ path: join(OUT, "ditolak-390.png") });
    flow.push(["a refused permission says what to do", true]);
    await refused.ctx.close();
  } catch (e) {
    await shown.page?.screenshot({ path: join(OUT, "stopped.png") }).catch(() => undefined);
    report.error = `${String((e as Error).message).slice(0, 400)} | the page said: ${(await shown.page?.locator("main:visible").innerText().catch(() => ""))?.replace(/\s+/g, " ").slice(0, 900)}`;
    process.exitCode = 1;
  } finally {
    for (const b of browsers) await b.close();
    writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
  }
  console.log(`uji-kamera: ${flow.filter(([, ok]) => ok === true).length}/${flow.length} ok, ${report.console.length} console errors${report.error ? `, stopped: ${report.error}` : ""}`);
}
