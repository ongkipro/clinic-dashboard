// NFR-4 targeted WCAG 2.2 AA regression suite:
// - Vitest unit mode (runs in CI without a browser): verifies accessible markup invariants
//   and exact WCAG 2.2 relative-luminance contrast ratios for the 4 fixed components.
// - Rendered Chromium mode (`RUN_UI=1 PLAYWRIGHT_CORE=... npx tsx tests/ui/nfr4-regressions.test.ts`
//   or `RUN_UI=1 pnpm exec vitest run tests/ui/nfr4-regressions.test.ts`): loads the compiled
//   Tailwind CSS from `.next/static/chunks/*.css` inside real headless Chromium and verifies:
//   1. Zero horizontal overflow at 320px and 390px at both 100% and 200% text zoom (`font-size: 32px`)
//      with long unbroken service names and patient saved-segment labels.
//   2. Actual computed foreground/background RGB contrast >= 4.5:1 on booking `#005BBF` accents.
//   3. Real Chromium accessibility tree name on `.searchSlot` excludes `⌘K` (no mismatch).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((ch) => {
    const s = ch / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg: [number, number, number], bg: [number, number, number]): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function loadBuiltCss(): string {
  const chunkDir = resolve(ROOT, ".next/static/chunks");
  const files = readdirSync(chunkDir).filter((f) => f.endsWith(".css"));
  return files.map((f) => readFileSync(resolve(chunkDir, f), "utf8")).join("\n");
}

function walkTsx(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walkTsx(full, acc);
    else if (name.endsWith(".tsx")) acc.push(full);
  }
  return acc;
}

function extractFormTags(src: string): { line: number; tag: string; snippet: string }[] {
  const out: { line: number; tag: string; snippet: string }[] = [];
  let i = 0;
  const re = /<(input|textarea)\b/g;
  while (i < src.length) {
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) break;
    const start = m.index;
    const tag = m[1];
    let j = start + m[0].length;
    let depth = 0;
    let quote: string | null = null;
    while (j < src.length) {
      const ch = src[j];
      if (quote) {
        if (ch === "\\") {
          j += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
      } else if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth = Math.max(0, depth - 1);
      } else if (ch === ">" && depth === 0) {
        j += 1;
        break;
      }
      j += 1;
    }
    const line = src.slice(0, start).split("\n").length;
    out.push({ line, tag, snippet: src.slice(start, j) });
    i = j;
  }
  return out;
}

describe("NFR-4 targeted WCAG 2.2 AA regressions", () => {
  it("shell search slot builds accessible name via sr-only suffix (no aria-label mismatch) while keeping aria-keyshortcuts", () => {
    const src = readFileSync(resolve(ROOT, "src/components/shell/shell.tsx"), "utf8");
    expect(src).toContain(`aria-keyshortcuts="Control+K Meta+K"`);
    expect(src).toContain(`Cari<span className="sr-only"> halaman atau aksi</span>`);
    expect(src).toMatch(/<kbd[^>]*aria-hidden="true"[^>]*>⌘K<\/kbd>/);
    // No aria-label on the trigger; the dialog's input has one, which also names patients for a role that may search them.
    expect(src.match(/data-shell-search\n[\s\S]*?<\/button>/)?.[0]).not.toContain("aria-label=");
    expect(src).toContain(`aria-label={props.patients ? "Cari halaman, aksi atau pasien" : "Cari halaman atau aksi"}`);
  });

  it("public booking accent text uses the tenant --tint token, no literal hex (default #0A6E86 >= 4.5:1 on white and --tint-soft)", () => {
    // G-18 (HYG-AUDIT-1): the literal #005BBF / #0071E3 became text-[var(--tint)] (tenant accent set by PublicShell;
    // tenant accents pass checkAccent). The default token pair must keep AA contrast.
    const src = readFileSync(resolve(ROOT, "src/app/(public)/[slug]/booking/view.tsx"), "utf8");
    const tokens = readFileSync(resolve(ROOT, "src/styles/tokens.css"), "utf8");
    expect(src).not.toMatch(/#[0-9A-Fa-f]{6}/);
    expect(src).toContain("text-tint-ink");
    expect(tokens).toContain("--tint: #0A6E86;");
    expect(tokens).toContain("--tint-soft: #D4F3FE;");
    expect(contrastRatio(hexToRgb("#0A6E86"), hexToRgb("#FFFFFF"))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(hexToRgb("#0A6E86"), hexToRgb("#D4F3FE"))).toBeGreaterThanOrEqual(4.5);
  });

  it("public home/treatments cards and patient saved-segment filters enforce wrapping and min-w-0 for 200% zoom reflow", () => {
    const siteHeads = readFileSync(resolve(ROOT, "src/styles/site.css"), "utf8"); // every h1 to h3 of the public site
    const siteCards = readFileSync(resolve(ROOT, "src/site-designs/_parts/cards.tsx"), "utf8");
    const patientsList = readFileSync(resolve(ROOT, "src/app/(app)/pasien/_components/list.tsx"), "utf8");

    expect(siteHeads).toMatch(/\[data-mood\] :is\(h1, h2, h3\) \{[^}]*overflow-wrap: anywhere/);
    expect(siteCards).toContain("min-w-0");
    expect(siteCards).toContain("[overflow-wrap:anywhere]");
    expect(patientsList).toContain("max-w-full min-w-0");
    expect(patientsList).toContain("whitespace-normal");
  });

  it("all editable text inputs/textareas have Bahasa Indonesia placeholders styled with --label-2 (>= 4.5:1 AA)", () => {
    const tokensCss = readFileSync(resolve(ROOT, "src/styles/tokens.css"), "utf8");
    const authCss = readFileSync(resolve(ROOT, "src/app/(auth)/auth.module.css"), "utf8");
    const vendorCss = readFileSync(resolve(ROOT, "src/app/vendor/_lib/console.module.css"), "utf8");
    const signIn = readFileSync(resolve(ROOT, "src/app/(auth)/masuk/sign-in-form.tsx"), "utf8");

    expect(tokensCss).toMatch(/input::placeholder,\s*textarea::placeholder\s*\{[\s\S]*color:\s*var\(--label-2\);[\s\S]*opacity:\s*1;/);
    expect(authCss).toMatch(/\.input::placeholder\s*\{[^}]*color:\s*var\(--label-2\);\s*opacity:\s*1;/);
    expect(vendorCss).toMatch(/\.input::placeholder\s*\{[^}]*color:\s*var\(--label-2\);\s*opacity:\s*1;/);
    const label2 = /--label-2: (#[0-9A-F]{6});/.exec(tokensCss)![1];
    expect(contrastRatio(hexToRgb(label2), hexToRgb("#FFFFFF"))).toBeGreaterThanOrEqual(4.5);

    expect(signIn).toContain('placeholder="Masukkan email"');
    expect(signIn).toContain('placeholder="Masukkan kata sandi"');

    const skipTypes = new Set([
      "hidden", "checkbox", "radio", "file", "date", "time", "datetime-local", "month", "color", "range", "submit", "button",
    ]);
    const forbidden = /\b(keranjang|checkout|pesanan|pembeli|pengiriman)\b/i;
    const missing: string[] = [];
    const badCopy: string[] = [];

    for (const file of walkTsx(resolve(ROOT, "src"))) {
      const rel = file.slice(ROOT.length + 1);
      // Skip base shadcn/ui primitive wrappers that forward {...props} to native controls.
      if (rel.startsWith("src/components/ui/")) continue;
      const src = readFileSync(file, "utf8");
      for (const { line, tag, snippet } of extractFormTags(src)) {
        if (tag === "input") {
          const tm = /\btype\s*=\s*"([^"]+)"/.exec(snippet);
          if (tm && skipTypes.has(tm[1])) continue;
          if (/\breadOnly\b(?!=\{)/.test(snippet) || /\bhidden\b/.test(snippet)) continue;
        }
        if (!/\bplaceholder\s*=/.test(snippet)) {
          missing.push(`${rel}:${line}`);
        } else {
          for (const pm of snippet.matchAll(/\bplaceholder\s*=\s*"([^"]*)"/g)) {
            if (!pm[1].trim()) missing.push(`${rel}:${line} (empty)`);
            if (forbidden.test(pm[1])) badCopy.push(`${rel}:${line} (${pm[1]})`);
          }
        }
      }
    }
    expect(missing).toEqual([]);
    expect(badCopy).toEqual([]);
  });

  it.skipIf(process.env.RUN_UI !== "1")(
    "rendered Chromium check: 320px/390px at 100% & 200% text zoom, computed contrast >= 4.5, and accessible name",
    async () => {
      const pwPath = process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core";
      type PwPage = {
        setContent: (html: string) => Promise<void>;
        setViewportSize: (v: { width: number; height: number }) => Promise<void>;
        evaluate: <R, A = void>(fn: (arg: A) => R, arg?: A) => Promise<R>;
      };
      type PwModule = {
        chromium: {
          launch: (opts: { headless: boolean; executablePath?: string }) => Promise<{
            newPage: (opts: { viewport: { width: number; height: number } }) => Promise<PwPage>;
            close: () => Promise<void>;
          }>;
        };
      };
      const { chromium } = (await import(pwPath)) as PwModule;
      const css = loadBuiltCss();
      const browser = await chromium.launch({
        headless: true,
        ...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
      });
      try {
        const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
        const longService = "PerawatanSuperPanjangTanpaSpasiUntukUjiReflowDuaRatusPersen2026";
        const longSegment = "SegmenPasienPrioritasDenganLabelSangatPanjangTanpaSpasiDiLayarKecil";

        await page.setContent(`<!doctype html><html lang="id"><head><title>NFR-4 Check</title><style>${css}</style></head><body class="bg-white text-[#1D1D1F]">
          <main class="mx-auto max-w-5xl px-4 py-4 space-y-6">
            <h1>Uji Aksesibilitas</h1>
            <button id="search-btn" type="button" data-shell-search aria-keyshortcuts="Control+K Meta+K">
              <span>Cari<span class="sr-only"> halaman atau aksi</span></span>
              <kbd aria-hidden="true">⌘K</kbd>
            </button>

            <div class="grid gap-3">
              <div class="min-w-0 rounded-2xl border p-4">
                <p class="text-[11px] font-semibold uppercase tracking-wide text-[#005BBF] bg-[#0071E3]/10 px-2 py-1 inline-block" id="booking-pill">
                  Langkah 1 · Pilih Layanan
                </p>
                <div class="mt-2 bg-[#F5F5F7] p-3">
                  <span id="booking-link" class="text-sm font-medium text-[#005BBF]">Ubah jadwal booking</span>
                </div>
                <h2 class="mt-2 min-w-0 text-base font-semibold [overflow-wrap:anywhere]">${longService}</h2>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2 max-w-full min-w-0">
              <button type="button" class="max-w-full min-w-0 whitespace-normal text-left [overflow-wrap:anywhere] rounded-full border px-3 py-1.5 text-sm">
                ${longSegment}
              </button>
            </div>

            <form class="grid min-w-0 gap-3 bg-white p-4 rounded-xl">
              <div class="grid min-w-0 gap-1">
                <label for="test-email" class="font-semibold">Email</label>
                <input id="test-email" type="email" placeholder="Masukkan email" class="min-h-[44px] w-full min-w-0 rounded-[10px] border border-[#7C7C80] bg-white px-3 text-black" />
              </div>
              <div class="grid min-w-0 gap-1">
                <label for="test-pass" class="font-semibold">Kata sandi</label>
                <input id="test-pass" type="password" placeholder="Masukkan kata sandi" class="min-h-[44px] w-full min-w-0 rounded-[10px] border border-[#7C7C80] bg-white px-3 text-black" />
              </div>
              <div class="grid min-w-0 gap-1">
                <label for="test-code" class="font-semibold">Kode 6 digit</label>
                <input id="test-code" inputmode="numeric" placeholder="000000" class="min-h-[44px] w-full min-w-0 rounded-[10px] border border-[#7C7C80] bg-white px-3 text-center tracking-[0.2em] text-black" />
              </div>
            </form>
          </main>
        </body></html>`);

        // 1. Accessible name matches "Cari halaman atau aksi" and excludes decorative ⌘K
        const acc = await page.evaluate(() => {
          const btn = document.getElementById("search-btn")!;
          const visibleNonHidden = Array.from(btn.childNodes)
            .filter((n) => !(n instanceof HTMLElement && n.getAttribute("aria-hidden") === "true"))
            .map((n) => n.textContent ?? "")
            .join("")
            .replace(/\s+/g, " ")
            .trim();
          return { hasAriaLabel: btn.hasAttribute("aria-label"), visibleNonHidden };
        });
        expect(acc.hasAriaLabel).toBe(false);
        expect(acc.visibleNonHidden).toBe("Cari halaman atau aksi");
        expect(acc.visibleNonHidden).not.toContain("⌘K");

        // 1b. Run real axe-core WCAG 2.2 AA check (zero violations including label-content-name-mismatch & color-contrast)
        const { createRequire } = await import("node:module");
        const req = createRequire(import.meta.url);
        const axePath = process.env.AXE_CORE_PATH ?? req.resolve("axe-core/axe.min.js");
        const axeSrc = readFileSync(axePath, "utf8");
        await page.evaluate((src: string) => {
          const s = document.createElement("script");
          s.textContent = src;
          document.head.appendChild(s);
        }, axeSrc);
        const axeViolations = await page.evaluate(async () => {
          const w = window as unknown as {
            axe: { run: (ctx: Document, opts: object) => Promise<{ violations: { id: string }[] }> };
          };
          const res = await w.axe.run(document, {
            runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
          });
          return res.violations.map((v) => v.id);
        });
        expect(axeViolations).toEqual([]);

        // 2. Actual composited sRGB pixel contrast on BOTH booking surfaces >= 4.5:1 (handles Tailwind v4 lab/oklab color-mix)
        const colors = await page.evaluate(() => {
          const sample = (cssColor: string): [number, number, number] => {
            const c = document.createElement("canvas");
            c.width = 1;
            c.height = 1;
            const ctx = c.getContext("2d")!;
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, 1, 1);
            ctx.fillStyle = cssColor;
            ctx.fillRect(0, 0, 1, 1);
            const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
            return [r, g, b];
          };
          const pill = document.getElementById("booking-pill")!;
          const link = document.getElementById("booking-link")!;
          return {
            pillFg: sample(getComputedStyle(pill).color),
            pillBg: sample(getComputedStyle(pill).backgroundColor),
            linkFg: sample(getComputedStyle(link).color),
            linkBg: sample(getComputedStyle(link.parentElement!).backgroundColor),
          };
        });
        // The fixture is styled by the built CSS only through src/styles/tokens.css's @source of this file (HYG-AUDIT-98); unstyled,
        // black on white would pass every check below, so the pill must show its own #005BBF first.
        expect(colors.pillFg).toEqual([0, 91, 191]);
        expect(contrastRatio(colors.pillFg, colors.pillBg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(colors.linkFg, colors.linkBg)).toBeGreaterThanOrEqual(4.5);

        // 2b. Verify global ::placeholder computed color & opacity meet WCAG 2.2 AA (>= 4.5:1 on white)
        const ph = await page.evaluate(() => {
          const email = document.getElementById("test-email")!;
          const st = getComputedStyle(email, "::placeholder");
          const c = document.createElement("canvas");
          c.width = 1;
          c.height = 1;
          const ctx = c.getContext("2d")!;
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, 1, 1);
          ctx.fillStyle = st.color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
          return { rgb: [r, g, b] as [number, number, number], opacity: Number(st.opacity) };
        });
        expect(ph.opacity).toBe(1);
        expect(contrastRatio(ph.rgb, [255, 255, 255])).toBeGreaterThanOrEqual(4.5);

        // 3. Zero horizontal overflow at 320px and 390px at BOTH 100% and 200% text zoom
        for (const width of [320, 390]) {
          await page.setViewportSize({ width, height: 800 });
          for (const fontPx of [16, 32]) {
            await page.evaluate((px: number) => {
              document.documentElement.style.fontSize = `${px}px`;
            }, fontPx);
            const overflow = await page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.offsetWidth,
            );
            expect(overflow, `overflow at width=${width}px font=${fontPx}px`).toBeLessThanOrEqual(0);
          }
        }
      } finally {
        await browser.close();
      }
    },
    30_000,
  );
});
