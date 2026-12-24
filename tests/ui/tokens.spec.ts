// T-012 Done-when: contrast over all token pairs (UI-1); accent validation rejects a
// failing hex (UI-2). Also: tokens.css equals tokens.ts for the default accent and uses its formulas for every other, and
// DESIGN.md's table values are the ones used. That a browser paints what derive() computes: tests/ui/layer.spec.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkAccent, COLORS, colorOf, companionHues, contrast, derive, distance, groundHue, PAIRS, PEOPLE, pressedOf, SUBJECT_CLASS, toLch } from "../../src/styles/tokens";

const ROOT = join(import.meta.dirname, "../..");
const css = readFileSync(join(ROOT, "src/styles/tokens.css"), "utf8");
const design = readFileSync(join(ROOT, "DESIGN.md"), "utf8");
const kebab = (k: string) => k.replace(/([a-z])([A-Z0-9])/g, "$1-$2").toLowerCase();

// Every accent of the RGB grid (step 5) that the accent rule accepts, worked out once.
const ACCENTS: string[] = [];
for (let r = 0; r < 256; r += 5) for (let g = 0; g < 256; g += 5) for (let b = 0; b < 256; b += 5) {
  const a = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
  if (checkAccent(a).ok) ACCENTS.push(a);
}

describe("UI-1 contrast over all token pairs", () => {
  it.each(PAIRS.map(([f, b, min]) => [f, b, min] as const))("%s on %s ≥ %s:1", (fg, bg, min) => {
    expect(contrast(colorOf(fg), colorOf(bg))).toBeGreaterThanOrEqual(min);
  });

  // Every ratio stated in the DESIGN.md colour table, rounded down to 2 decimals.
  const STATED: [string, string, number][] = [
    [COLORS.label, COLORS.bg, 18.49],
    [COLORS.label, COLORS.bgGrouped, 17.44],
    [COLORS.label, COLORS.surface2, 16.59],
    [COLORS.label, COLORS.sidebarHover, 17.03],
    [COLORS.label, COLORS.pressed, 15.2],
    [COLORS.label2, COLORS.bg, 6.53],
    [COLORS.label2, COLORS.bgGrouped, 6.16],
    [COLORS.label2, COLORS.surface2, 5.86],
    [COLORS.label2, COLORS.pressed, 5.37],
    [COLORS.label3, COLORS.bg, 3.76],
    [COLORS.separator, COLORS.bg, 1.28],
    [COLORS.controlBorder, COLORS.bgGrouped, 3.54],
    [COLORS.controlBorder, COLORS.surface2, 3.37],
    [COLORS.controlBorderHover, COLORS.bg, 8.5],
    [COLORS.tint, COLORS.bg, 5.85],
    [COLORS.tint, COLORS.tintSoft, 5.03],
    [COLORS.tintInk, COLORS.tintSoft, 7.74],
    [COLORS.tintInk, COLORS.tintSelectHover, 7.22],
    [COLORS.tintInk, COLORS.tintSelectActive, 6.59],
    [COLORS.sOffice, COLORS.surface, 5.7],
    [COLORS.sCare, COLORS.surface, 6.03],
    [COLORS.sGoods, COLORS.surface, 6.09],
    [COLORS.danger, COLORS.bg, 6.49],
    [COLORS.danger, COLORS.dangerSoft, 5.63],
    [COLORS.danger, COLORS.dangerPressed, 5.02],
    [COLORS.danger, COLORS.dangerActive, 4.63],
    [COLORS.warning, COLORS.bg, 6.38],
    [COLORS.warning, COLORS.warningSoft, 5.49],
    [COLORS.success, COLORS.bg, 6.45],
    [COLORS.success, COLORS.successSoft, 5.66],
    [COLORS.neutral, COLORS.bg, 8.23],
    [COLORS.neutral, COLORS.neutralSoft, 7.53],
    [COLORS.onTint, COLORS.badge, 6.11],
  ];
  it.each(STATED)("DESIGN.md: %s on %s is %s:1", (fg, bg, ratio) => {
    expect(Math.abs(contrast(fg, bg) - ratio)).toBeLessThan(0.011);
  });

  it("the hover/pressed tint keeps white text ≥ 4.5 for the default and for accepted accents", () => {
    for (const a of [COLORS.tint, "#0F766E", "#2E718F"]) {
      expect(checkAccent(a).ok, a).toBe(true);
      expect(contrast(COLORS.onTint, pressedOf(a)), a).toBeGreaterThanOrEqual(contrast(COLORS.onTint, a));
    }
  });

  it("every pair holds, and two companions stay apart, for every accent the system accepts", { timeout: 180_000 }, () => {
    expect(ACCENTS.length).toBeGreaterThan(39_000);
    const bad = new Set<string>();
    let apart = Infinity;
    for (const a of ACCENTS) {
      const d = derive(a);
      for (const [fg, bg, min] of PAIRS) if (contrast(colorOf(fg, a, d), colorOf(bg, a, d)) < min) bad.add(`${fg} on ${bg} for ${a}`);
      apart = Math.min(apart, distance(d.sOffice, d.sCare), distance(d.sOffice, d.sGoods), distance(d.sCare, d.sGoods));
    }
    expect([...bad].slice(0, 20)).toEqual([]);
    expect(apart).toBeGreaterThanOrEqual(10);
  });

  it("a browser without relative colour keeps the default grounds, and they carry every accent too", { timeout: 60_000 }, () => {
    const pale = ["bg", "bgGrouped", "frame2", "sidebarHover", "surface2", "tintSoft", "glow1", "glow2"] as const;
    const bad = ACCENTS.filter((a) => {
      const d = derive(a);
      return pale.some((g) => contrast(a, COLORS[g]) < 4.4) || contrast(d.tintInk, COLORS.tintSelectActive) < 4.5 || contrast(a, COLORS.tintDone) < 3;
    });
    expect(bad).toEqual([]);
  });

  it("the ground is the accent's own hue from teal to violet, and cool for a warm, green or grey accent", () => {
    for (const a of ["#B42525", "#A8325A", "#8A4A12", "#7D691E", "#3F5E3A", "#000000", "#4A4F58"]) expect(groundHue(a), a).toBe(268);
    for (const a of ["#0A6E86", "#1B5FAF", "#5B4BB7"]) expect(groundHue(a), a).toBe(toLch(a).h);
    for (const a of ACCENTS.filter((_, i) => i % 7 === 0)) {
      const h = groundHue(a);
      expect(h > 174 && h < 341, `${a}: ground at ${h}`).toBe(true); // never beige, green or red
    }
  });

  it("one companion moves when the accent stands beside it, and only for a real colour", () => {
    expect(companionHues("#0A6E86")).toEqual({ office: 256, care: 298, goods: 340 });
    expect(companionHues("#1B5FAF")).toEqual({ office: 205, care: 298, goods: 340 });
    expect(companionHues("#5B4BB7")).toEqual({ office: 256, care: 205, goods: 340 });
    expect(companionHues("#A8325A")).toEqual({ office: 256, care: 298, goods: 205 });
    expect(companionHues("#4A4F58")).toEqual({ office: 256, care: 298, goods: 340 });
  });

  it("round initials are readable on their cool fills", () => {
    PEOPLE.forEach(([ink, fill], i) => {
      expect(contrast(ink, fill), ink).toBeGreaterThanOrEqual(4.5);
      expect(css).toContain(`.p${i + 1} { --p: ${ink}; --ps: ${fill}; }`);
    });
  });

  it("hover, pressed and selected never share a colour", () => {
    for (const set of [
      [COLORS.tint, COLORS.tintPressed, COLORS.tintActive],
      [COLORS.tintSoft, COLORS.tintSelectHover, COLORS.tintSelectActive],
      [COLORS.surface, COLORS.sidebarHover, COLORS.surface2, COLORS.pressed, COLORS.tintSoft],
      [COLORS.dangerSoft, COLORS.dangerPressed, COLORS.dangerActive],
    ]) expect(new Set(set).size).toBe(set.length);
  });

  it("label-3 is below 4.5 and therefore reserved for disabled text only", () => {
    expect(contrast(COLORS.label3, COLORS.bg)).toBeLessThan(4.5);
  });
});

describe("tokens.css mirrors tokens.ts and DESIGN.md", () => {
  // DESIGN.md table rows: "| `--token` | `#HEX` ..." or "`--a` / `--b` | `#A` / `#B`".
  const designValue = (token: string): string | undefined => {
    for (const row of design.split("\n").filter((l) => l.startsWith("| `--"))) {
      const names = [...row.split("|")[1].matchAll(/--([a-z0-9-]+)/g)].map((m) => m[1]);
      const values = [...row.split("|")[2].matchAll(/#[0-9A-Fa-f]{6}/g)].map((m) => m[0].toUpperCase());
      const i = names.indexOf(token);
      if (i >= 0) return values[i] ?? values[0];
    }
    return undefined;
  };
  // Written as a formula in tokens.css; the tests below and the painted check in layer.spec.ts cover them.
  const FORMULA = /^(tint(Ink|Pressed|Active)|sMain|glow\d|(main|office|care|goods)(Soft|Foot|Lit))$/;
  it.each(Object.entries(COLORS).filter(([name]) => !FORMULA.test(name)))("--%s equals DESIGN.md and tokens.css", (name, value) => {
    const token = kebab(name);
    const v = new RegExp(`--${token}:\\s*(#[0-9A-Fa-f]{6});`).exec(css)?.[1];
    expect(v?.toUpperCase(), token).toBe(value);
    expect(designValue(token), token).toBe(value);
  });

  it("the derived shares and lightnesses in tokens.css are the ones tokens.ts measures", () => {
    for (const line of [
      "--tint-pressed: color-mix(in srgb, var(--tint) 88%, #000000);",
      "--tint-active: color-mix(in srgb, var(--tint) 74%, #000000);",
      "--tint-ink: color-mix(in oklab, var(--tint) 80%, #000000);",
      "--s-main: var(--tint);",
      `--glow: linear-gradient(100deg, ${COLORS.glow1}, ${COLORS.glow2});`,
    ]) expect(css).toContain(line);
    // Lightness and chroma of a pale surface as the browser reads them, against the ones derive() paints for the default accent.
    const grounds = { "bg-grouped": COLORS.bgGrouped, "frame-2": COLORS.frame2, "sidebar-hover": COLORS.sidebarHover, pressed: COLORS.pressed, "surface-2": COLORS.surface2, separator: COLORS.separator,
      "tint-soft": COLORS.tintSoft, "tint-select-hover": COLORS.tintSelectHover, "tint-select-active": COLORS.tintSelectActive, "tint-done": COLORS.tintDone };
    for (const [name, value] of Object.entries(grounds)) {
      const [, l] = new RegExp(`--${name}: oklch\\(from var\\(--tint\\) ([\\d.]+) [\\d.]+ `).exec(css)!;
      expect(Math.abs(toLch(value).l - Number(l)), name).toBeLessThan(0.006);
    }
  });

  it("everything that follows the accent is declared again where an inline --tint is set", () => {
    // Three blocks (plain, relative colour, and the contrast and print overrides) name both hosts; a pale colour on :root alone would keep the default accent.
    expect(css.match(/:root,\s*\[style\*="--tint:"\] \{/g)).toHaveLength(4);
    const fixed = css.slice(css.indexOf(":root {"), css.indexOf("/* The spring model"));
    expect(fixed).not.toMatch(/var\(--(tint|surface-2|pressed|separator|bg-grouped|s-\w+)\b/);
    const shared = readFileSync(join(ROOT, "src/app/(public)/[slug]/_shared.tsx"), "utf8");
    expect(shared).not.toMatch(/"--(?!tint")[\w-]+":/); // an inline pale colour would win over the ground
  });

  it("the subject classes read the four subjects, the accent's own pale fills last", () => {
    for (const [subject, cls] of Object.entries(SUBJECT_CLASS)) expect(css).toContain(`.${cls} { --c: var(--s-${subject}); }`);
    expect(css.indexOf(".f1 { --c-soft: var(--tint-soft); --c-foot: var(--sidebar-hover); }")).toBeGreaterThan(css.indexOf("--c-soft: oklch(from var(--c)"));
  });

  it("chart series match DESIGN.md in order", () => {
    const row = design.split("\n").find((l) => l.startsWith("| `--chart-1…4`"))!;
    expect(row.split("|")[2].trim()).toBe("`--s-main` `--s-care` `--s-office` `--s-goods`"); // series 1 is the clinic's accent
    ["main", "care", "office", "goods"].forEach((s, i) => expect(css).toContain(`--chart-${i + 1}: var(--s-${s});`));
  });

  it("increased contrast overrides label-2 and separators", () => {
    expect(css).toMatch(/@media \(prefers-contrast: more\)[\s\S]*--label-2: #3A4048;[\s\S]*--separator: #7F848C;/);
  });

  it("no blur outside the bar glass, no looping animation in components", async () => {
    const { readdirSync } = await import("node:fs");
    const dir = join(ROOT, "src/components/ui");
    for (const f of readdirSync(dir)) {
      const src = readFileSync(join(dir, f), "utf8");
      expect(src, f).not.toMatch(/backdrop-blur|animate-pulse|animate-spin|animate-in/);
      // Colours come from tokens: no hex literals in component classes.
      expect(src, f).not.toMatch(/#[0-9A-Fa-f]{3,8}\b/);
    }
  });

  it("tokens.css has balanced braces (a stray brace breaks every page)", () => {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect((stripped.match(/{/g) ?? []).length).toBe((stripped.match(/}/g) ?? []).length);
  });

  it("the names the app used before stay, on the new values, declared once each", () => {
    for (const line of ["--rail: var(--bg-grouped);", "--border: var(--separator);", "--muted: var(--surface-2);", "--support-soft: var(--surface-2);", "--support-fill: var(--tint-soft);",
      "--support-hover: var(--tint-select-hover);", "--support-active: var(--tint-select-active);", "--tint-select: var(--tint-soft);", "--accent: var(--sidebar-hover);", "--accent-foreground: var(--label);",
      "--sidebar-accent: var(--pressed);", "--sidebar-primary: var(--tint);", "--locked: var(--neutral);", "--locked-soft: var(--neutral-soft);", "--dur-press: var(--t-hover);"])
      expect(css.split(`  ${line}`), line).toHaveLength(2);
  });

  it("motion: the springs have a fallback, and --tint is a registered colour", () => {
    expect(css).toMatch(/--spring: cubic-bezier\(0\.22, 1, 0\.36, 1\);[\s\S]*@supports \(transition-timing-function: linear\(0, 1\)\)[\s\S]*--spring: linear\(0,/);
    expect(css).toMatch(/--spring-snap: cubic-bezier\(0\.3, 1\.2, 0\.5, 1\);[\s\S]*--spring-snap: linear\(0,/);
    expect(css).toMatch(/@property --tint \{\s*syntax: "<color>";\s*inherits: true;\s*initial-value: #0A6E86;/);
  });

  it("light only: no dark variant or prefers-color-scheme: dark rules", () => {
    expect(css).toMatch(/color-scheme:\s*only light/);
    expect(css).not.toMatch(/prefers-color-scheme:\s*dark|\.dark\b/);
  });

  it("no bundled fonts (system font stack only)", () => {
    expect(css).not.toMatch(/@font-face|SF Pro|San Francisco/i);
  });
});

describe("UI-2 tenant accent validation", () => {
  it("accepts the default accent and derives its soft", () => {
    expect(checkAccent("#0A6E86")).toEqual({ ok: true, accent: "#0A6E86", soft: "#E2EEF0" });
  });

  it("rejects a failing hex, names the failing pairs with ratios, and suggests a darker shade that passes", () => {
    const r = checkAccent("#4FC3F7"); // light blue
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.failures.map((f) => f.against)).toEqual(["putih", "latar grup", "warna lembut", "bar kaca"]);
    expect(r.failures.every((f) => f.ratio < 4.5)).toBe(true);
    expect(r.suggestion).toMatch(/^#[0-9A-F]{6}$/);
    expect(checkAccent(r.suggestion!).ok).toBe(true);
  });

  it("compares the exact ratio: #0172A0 (4.4985:1 on bar glass) is rejected, not rounded up", () => {
    const r = checkAccent("#0172A0");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failures).toEqual([{ against: "bar kaca", ratio: 4.49 }]);
  });

  it("rejects a near-miss that fails only on bar glass (4.49:1)", () => {
    expect(checkAccent("#0E7490")).toEqual({
      ok: false,
      failures: [{ against: "bar kaca", ratio: 4.49 }],
      suggestion: expect.stringMatching(/^#[0-9A-F]{6}$/),
    });
    expect(checkAccent("#0F766E").ok).toBe(true);
  });

  it("refuses malformed input", () => {
    for (const bad of ["0A6E86", "#0A6E8", "#GGGGGG", "red", "#0a6e86; background:url(x)"]) {
      expect(() => checkAccent(bad), bad).toThrow("not a #RRGGBB colour");
    }
  });
});
