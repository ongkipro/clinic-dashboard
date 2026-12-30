// Cold mobile navigations against the standalone build. Run through the nightly harness only.
// Seed: tests/ui/seeds/page-speed.seed.ts (pnpm ui:run tests/ui/page-speed.spec.ts)
import { readFileSync, writeFileSync } from "node:fs";

type Metrics = {
  lcpMs: number; lcpTag: string; cls: number; longTasks: number; longestMs: number; blockingMs: number;
};
type Shift = PerformanceEntry & { hadRecentInput: boolean; value: number };
type Sample = Window & { speed?: Metrics };

// Installed before navigation. Do not collect text, URLs, element IDs or patient data.
function observe() {
  const m: Metrics = { lcpMs: 0, lcpTag: "", cls: 0, longTasks: 0, longestMs: 0, blockingMs: 0 };
  (window as Sample).speed = m;
  let first = 0, previous = 0, score = 0;
  for (const type of ["largest-contentful-paint", "layout-shift", "longtask"]) {
    if (!PerformanceObserver.supportedEntryTypes.includes(type)) throw new Error("Unsupported metric: " + type);
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (type === "largest-contentful-paint") {
          m.lcpMs = entry.startTime;
          m.lcpTag = (entry as LargestContentfulPaint).element?.tagName ?? "";
        } else if (type === "layout-shift") {
          const shift = entry as Shift;
          if (shift.hadRecentInput) continue;
          // CLS is the largest session, not the sum over the entire navigation.
          if (!score || shift.startTime - previous >= 1000 || shift.startTime - first >= 5000) {
            first = shift.startTime;
            score = 0;
          }
          previous = shift.startTime;
          score += shift.value;
          m.cls = Math.max(m.cls, score);
        } else {
          m.longTasks++;
          m.longestMs = Math.max(m.longestMs, entry.duration);
          m.blockingMs += Math.max(0, entry.duration - 50);
        }
      }
    }).observe({ type, buffered: true });
  }
}

type Transfer = { requests: number; bytes: number };
type NetworkEvent = { requestId: string; type: string; encodedDataLength: number; request?: { url?: string }; redirectResponse?: { encodedDataLength: number } };
type CDP = { on(event: string, fn: (e: NetworkEvent) => void): void; send(method: string, params?: object): Promise<unknown> };

async function throttle(cdp: CDP) {
  const pending = new Map<string, string>();
  const byType: Record<string, Transfer> = {};
  const finish = (id: string, bytes: number) => {
    const kind = pending.get(id);
    if (!kind) return;
    pending.delete(id);
    const stat = byType[kind] ??= { requests: 0, bytes: 0 };
    stat.requests++;
    stat.bytes += bytes;
  };
  let failed = 0;
  cdp.on("Network.requestWillBeSent", (e) => {
    if (e.request?.url?.startsWith("data:")) return;
    if (e.redirectResponse) finish(e.requestId, e.redirectResponse.encodedDataLength);
    pending.set(e.requestId, e.type || "Other");
  });
  cdp.on("Network.responseReceived", (e) => { if (pending.has(e.requestId)) pending.set(e.requestId, e.type); });
  cdp.on("Network.loadingFinished", (e) => finish(e.requestId, e.encodedDataLength));
  cdp.on("Network.loadingFailed", (e) => { if (pending.has(e.requestId)) { failed++; finish(e.requestId, 0); } });
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false, latency: 150, downloadThroughput: 1_600_000 / 8, uploadThroughput: 750_000 / 8, connectionType: "cellular4g",
  });
  return () => {
    const total = Object.values(byType).reduce((sum, t) => ({ requests: sum.requests + t.requests, bytes: sum.bytes + t.bytes }), { requests: 0, bytes: 0 });
    return { ...total, byType, failed, pending: pending.size };
  };
}

// Tripwires, not field targets. What does not depend on the machine (bytes, requests, layout shift) stands at about twice what a run of 30 Dec 2026 on a
// build of 28 Dec measured: at most 308 kB, 223 kB of scripts, 17 requests, no shift. The times stay wide, because a hosted runner is slow and shared
// (there: LCP at most 1.6 s, longest task 104 ms).
const limits = { lcpMs: 8000, cls: 0.1, longTasks: 45, longestMs: 1500, blockingMs: 3000, bytes: 700_000, scriptBytes: 400_000, requests: 40 };

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as {
    slug: string; treatmentSlug: string; branchSlug: string; slotDate: string; patientPath: string; code: string;
  };
  const clinic = `http://${seed.slug}.${process.env.CLINIC_BASE}`;
  const patient = process.env.BOOKING_BASE! + seed.patientPath;
  const buyer = process.env.SITE_BASE!;
  const pages = [
    ["clinic", clinic + "/", 'img[srcset][fetchpriority="high"]'],
    ["branch", clinic + "/cabang/" + seed.branchSlug, "#jam-buka"],
    ["treatments", clinic + "/perawatan", `a[href="/perawatan/${seed.treatmentSlug}"]`],
    ["treatment", clinic + "/perawatan/" + seed.treatmentSlug, "#ringkasan-perawatan"],
    ["booking", clinic + "/booking", '[data-booking="open"][data-step="1"]'],
    ["slots", clinic + `/booking?langkah=2&layanan=${seed.treatmentSlug}&cabang=${seed.branchSlug}&tanggal=${seed.slotDate}`, '[data-step="2"] label:has(input[name="mulai"])'],
    ["patient-code", patient, 'input[name="code"]'],
    ["patient", patient, 'h1:has-text("Halo,")'],
    ["klinikmu", buyer + "/", "h1"],
    ["features", buyer + "/fitur", "h1"],
    ["pricing", buyer + "/biaya", "h1"],
  ];
  const flow: [string, boolean][] = [];
  const errors: string[] = [];
  const measurements: Record<string, unknown> = {};
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [name, url, ready] of pages) {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
        serviceWorkers: "block", extraHTTPHeaders: { "x-real-ip": "203.0.113.82" },
      });
      let phase = "setup";
      try {
        const origin = new URL(url);
        if (!origin.hostname.endsWith(".localhost") || origin.protocol !== "http:") throw new Error();
        await ctx.route("**/*", (route: { request(): { url(): string }; continue(): Promise<void>; abort(): Promise<void> }) => {
          const reqUrl = route.request().url();
          if (reqUrl.startsWith("data:") || new URL(reqUrl).origin === origin.origin) return route.continue();
          errors.push(name + ": cross-origin request");
          return route.abort();
        });
        if (name === "patient") {
          // Establish the real session before the cold navigation. A click would freeze LCP.
          phase = "open patient link";
          const setup = await ctx.newPage();
          await setup.goto(patient);
          await setup.locator('input[name="code"]').fill(seed.code);
          await setup.getByRole("button", { name: "Buka Halaman" }).click();
          await setup.locator(ready).waitFor();
          await setup.close();
        }
        phase = "CDP";
        const page = await ctx.newPage();
        page.on("console", (m: { type(): string }) => { if (m.type() === "error") errors.push(name + ": console error"); });
        page.on("pageerror", () => errors.push(name + ": script error"));
        const network = await throttle(await ctx.newCDPSession(page));
        await page.addInitScript(observe);
        phase = "navigation";
        const response = await page.goto(url, { waitUntil: "load", timeout: 45_000 });
        if (response?.status() !== 200 || page.url() !== url) throw new Error();
        phase = "content";
        await page.locator(ready).first().waitFor({ state: "visible" });
        phase = "paint";
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all([...document.images].filter((img) => {
            const rect = img.getBoundingClientRect();
            return rect.width && rect.height && rect.top < innerHeight && rect.bottom > 0;
          }).map((img) => img.decode()));
        });
        // Include late hydration and near-screen lazy images. Bound the tail even on a broken page.
        await page.waitForFunction(() => ((window as Sample).speed?.lcpMs ?? 0) > 0, undefined, { timeout: 10_000 });
        const start = Date.now();
        let quiet = start;
        while (Date.now() - start < 10_000 && Date.now() - quiet < 1500) {
          if (network().pending) quiet = Date.now();
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const metrics: Metrics = await page.evaluate(() => (window as Sample).speed!);
        const transfers = network();
        const result = { ...metrics, ...transfers, scriptBytes: transfers.byType.Script?.bytes ?? 0 };
        measurements[name] = result;
        console.log(name, JSON.stringify(result));
        flow.push([name + " complete", result.failed === 0 && result.pending === 0 && result.scriptBytes > 0 && result.lcpMs > 0]);
        for (const key of Object.keys(limits) as (keyof typeof limits)[]) flow.push([name + " " + key, result[key] <= limits[key]]);
      } catch {
        // Playwright errors may contain the patient link. Keep the phase, never the URL.
        flow.push([name + ": " + phase, false]);
      } finally {
        await ctx.close();
      }
    }
  } finally {
    writeFileSync(`${process.argv[2]}/report.json`, JSON.stringify({ flow, console: errors, limits, measurements }, null, 2));
    await browser.close();
  }
}

if (process.env.RUN_UI === "1") {
  await run();
} else {
  const { it } = await import("vitest");
  it.skip("mobile page speed (RUN_UI=1)", () => {});
}
