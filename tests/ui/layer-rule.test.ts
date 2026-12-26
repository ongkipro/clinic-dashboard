// The colour, motion and depth layer stands in src/styles only (DESIGN.md Motion, States): a page declares no colour, curve or animation
// of its own, nothing loops, hover stays behind (hover: hover), movement behind reduced motion, and what closes a Radix part is a
// @keyframes, because Radix removes a part that closes by a transition at once.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIGURE_SUBJECT, KPI_ICON } from "../../src/components/dashboard/kpi-icons";

const SRC = join(import.meta.dirname, "../../src");
const read = (f: string) => readFileSync(join(SRC, f), "utf8");
const plain = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
const files = (dir: string, ext: RegExp) => readdirSync(join(SRC, dir), { recursive: true, encoding: "utf8" }).filter((f) => ext.test(f)).map((f) => join(dir, f));

// The text of `css` without the blocks opened by `head` (braces balanced), and the blocks alone.
function split(css: string, head: string): { outside: string; inside: string } {
  let outside = css;
  let inside = "";
  for (let at = outside.indexOf(head); at >= 0; at = outside.indexOf(head)) {
    let depth = 0;
    let end = outside.indexOf("{", at);
    do depth += outside[end] === "{" ? 1 : outside[end] === "}" ? -1 : 0;
    while (depth > 0 && ++end < outside.length);
    inside += outside.slice(at, end + 1);
    outside = outside.slice(0, at) + outside.slice(end + 1);
  }
  return { outside, inside };
}
const layer = plain(read("styles/layer.css"));
const art = plain(read("styles/art.css"));
const figures = plain(read("styles/figures.css"));

const pagesWith = (what: RegExp) => files("app/(app)", /\.tsx$/).filter((f) => what.test(plain(read(f))));

describe("pages use the shared layer", () => {
  const pages = files("app/(app)", /\.(tsx|ts|css)$/);

  it("declares no animation or curve in a page", () => {
    expect(pages.length).toBeGreaterThan(300);
    const bad = pages.filter((f) => /@keyframes|\blinear\(\s*0|cubic-bezier\(|\banimate-(?!none)|\bease-\[/.test(plain(read(f))));
    expect(bad).toEqual([]);
  });

  it("writes no colour by hand, save the listed drawings", () => {
    const ALLOWED: Record<string, string> = {
      "app/(app)/pemeriksaan/forms.tsx": "the face map's two layer marks, fixed in DESIGN.md",
      "app/(app)/saya/tagihan-server/qris.tsx": "a QR code is black on white",
      "app/(app)/kasir/struk/survey-code.tsx": "a QR code is black on white",
      "app/(app)/situs/alamat/page.tsx": "a QR code is black on white",
      "app/(app)/situs/alamat/forms.tsx": "the QR code as a file, black on white",
      "app/(app)/situs/tautan/snippets.ts": "a button for another website, which has no tokens of ours",
      "app/(app)/apotek/forms.tsx": "a printed label",
      "app/(app)/apotek/label.css": "a printed label",
      "app/(app)/pasien/[id]/hasil/maker.tsx": "a picture kept as a file: white paper, dark words, the bar over the eyes",
      "app/(app)/kasir/tutup/print.tsx": "a printed summary",
      "app/(app)/persetujuan-tindakan/forms.tsx": "the ink of a signature when the token cannot be read",
      // A clinic colour as a value or an example in words, not a colour of the page.
      "app/(app)/pengaturan/wording.ts": "words",
      "app/(app)/pengaturan/editor.tsx": "words",
      "app/(app)/situs/forms.tsx": "value of the colour field",
      "app/(app)/situs/actions.ts": "words",
      "app/(app)/situs/tampilan/actions.ts": "words",
    };
    const bad = pages.filter((f) => /(?<![\w&/])#(?:[0-9A-Fa-f]{6}|[0-9A-Fa-f]{3})\b(?!-)/.test(plain(read(f))) && !(f in ALLOWED));
    expect(bad).toEqual([]);
  });
});

describe("the colour of a figure", () => {
  it("four figures have one, by what they are; no page can show more than four coloured figures", () => {
    expect(FIGURE_SUBJECT).toEqual({ k1: "main", uang: "main", k2: "care", k4: "office", k5: "goods" });
    for (const id of Object.keys(FIGURE_SUBJECT)) expect(KPI_ICON[id], id).toBeDefined();
    const users = pagesWith(/<KpiCard/);
    expect(users.length).toBeGreaterThan(5);
    for (const f of users) {
      const coloured = [...new Set([...plain(read(f)).matchAll(/<KpiCard[^>]*?\bid="([\w-]+)"/g)].map((m) => m[1]))].filter((id) => id in FIGURE_SUBJECT);
      expect(coloured.length, f).toBeLessThanOrEqual(4);
    }
  });
});

describe("the layer itself", () => {
  it("nothing loops, save the mark of a running save", () => {
    expect(layer.match(/[^{}]*\{[^{}]*\binfinite\b[^{}]*\}/g)?.map((r) => r.trim())).toEqual([".work { animation: layer-turn 0.8s linear infinite; }"]);
    const bad = [...files("styles", /\.css$/), ...files("components", /\.(css|tsx)$/), ...files("app", /\.(css|tsx)$/)].filter((f) => /\binfinite\b|\banimate-(?:spin|pulse|ping|bounce)\b/.test(plain(read(f)).replace("layer-turn 0.8s linear infinite", "")));
    expect(bad).toEqual([]);
  });

  it("hover stands inside (hover: hover)", () => {
    for (const [name, css] of [["layer", layer], ["art", art], ["figures", figures]]) {
      const { outside, inside } = split(css, "@media (hover: hover)");
      expect(outside, name).not.toContain(":hover");
      expect(inside, name).toContain(":hover");
    }
  });

  it("a figure card never lifts, grows or moves a number; only its chevron steps, with motion", () => {
    const { outside, inside } = split(figures, "@media (prefers-reduced-motion: no-preference)");
    expect(outside).not.toMatch(/\b(scale|translate|rotate|transform|animation)\s*:|@keyframes/);
    for (const m of inside.matchAll(/([^{};]+)\{[^{}]*translate:/g)) expect(m[1]).toContain(".figure-go");
  });

  it("without motion only colour and opacity change", () => {
    const { outside, inside } = split(layer, "@media (prefers-reduced-motion: no-preference)");
    const rules = split(outside, "@keyframes").outside;
    const used = [...rules.matchAll(/animation:\s*([^;]+);/g)].flatMap((m) => m[1].match(/\b(?:layer|track)-[\w-]+/g) ?? []);
    expect([...new Set(used)].sort()).toEqual(["layer-arrive", "layer-in", "layer-out", "layer-receipt", "track-fade"]);
    for (const name of used) {
      const frames = split(layer, `@keyframes ${name} `).inside;
      const changed = [...frames.matchAll(/([\w-]+):/g)].map((m) => m[1]);
      expect(changed.filter((p) => !["opacity", "background-color", "--fade-start", "--fade-end"].includes(p)), name).toEqual([]);
    }
    expect(rules).not.toMatch(/\bscale: 0|\btranslate:|clip-path|transition-property: top/);
    expect(inside).toMatch(/\.chip-track::before \{\s*transition: var\(--t-glide\) var\(--spring\);\s*transition-property: top, left, width, height;/);
  });

  it("every closing of an overlay is a @keyframes that ends hidden, and the closing layer lets presses through", () => {
    const closing = [...layer.matchAll(/([^{};]*\[data-state="closed"\][^{]*)\{([^}]*)\}/g)];
    expect(closing.length).toBeGreaterThanOrEqual(5);
    for (const [, selector, body] of closing) {
      expect(body, selector).not.toContain("transition");
      for (const name of body.match(/\blayer-[\w-]+/g) ?? []) expect(layer, selector).toContain(`@keyframes ${name} {`);
      if (/animation:/.test(body)) expect(body, selector).toMatch(/ease-in forwards/);
    }
    expect(layer).toMatch(/\[data-state="closed"\] \{\s*animation: layer-out[^}]*pointer-events: none !important;/);
  });

  it("curves are written once, in tokens.css", () => {
    for (const css of [layer, art, figures, plain(read("app/globals.css"))]) expect(css).not.toMatch(/cubic-bezier\(|\blinear\(\s*0/);
  });

  it("anchor names stay in the global file: a CSS module may rename them", () => {
    const bad = files("", /\.module\.css$/).filter((f) => /anchor-(name|scope)|position-anchor/.test(plain(read(f))));
    expect(bad).toEqual([]);
    expect(layer).toContain("anchor-name: --chip;");
  });
});

// Every surface, not only the staff pages: the vendor console, sign-in, public pages, booking and the waiting-room screen read the same tokens.
describe("every surface keeps the meanings of the colours", () => {
  const all = [...files("app", /\.(tsx|ts)$/), ...files("components", /\.(tsx|ts)$/)];
  const found = (what: RegExp) => all.flatMap((f) => [...plain(read(f)).matchAll(what)].map((m) => `${f}: ${m[0]}`));

  it("no colour of Tailwind's own palette, no gradient and no colour written in a class", () => {
    const hue = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
    expect(found(new RegExp(`\\b(?:bg|text|border|ring|fill|stroke|from|via|to|outline|shadow|decoration|divide)-(?:${hue})-\\d{2,3}\\b`, "g"))).toEqual([]);
    // The head of a drawer has the one gradient in a class: the area's token into the panel.
    expect(found(/\bbg-(?:gradient|linear|radial|conic)-[\w[][^\s"]*(?: from-\S+ to-[\w-]+)?/g)).toEqual(["components/ui/drawer.tsx: bg-linear-to-b from-[var(--c-foot)] to-popover"]);
    expect(found(/-\[(?:#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?|oklch|oklab|linear-gradient)\()/g)).toEqual([]);
  });

  it("hover is the faint tint, never the fill of a track", () => {
    expect(found(/(?<![\w-])(?:group-|peer-)?hover:bg-(?:muted|pressed)\b[^\s"'`]*/g)).toEqual([]);
  });

  it("chosen or current is the selection tint or a white chip, never the colour of hover, of a track or of a press", () => {
    const chosen = String.raw`(?:aria-\[(?:current|selected|pressed)[^\]]*\]|aria-(?:selected|pressed|checked)|data-\[state=(?:on|selected|checked|active)\]|has-(?:\[:checked\]|checked)|checked|peer-checked)`;
    expect(found(new RegExp(`${chosen}:bg-(?:accent|muted|pressed)(?![\\w-])[^\\s"'\`]*`, "g"))).toEqual([]);
  });

  it("nothing unavailable is faded: its words stay readable", () => {
    expect(found(/[^\s"'`]*disabled[^\s"'`]*:opacity-\d+/g)).toEqual([]);
    for (const f of files("", /\.css$/)) expect(plain(read(f)), f).not.toMatch(/disabled[^{}]*\{[^{}]*\bopacity:\s*0?\.\d/);
  });

  it("no style sheet has a hover rule for a touch screen", () => {
    const sheets = files("", /\.css$/);
    expect(sheets.length).toBeGreaterThan(5);
    for (const f of sheets) {
      const { outside } = split(plain(read(f)), "@media (hover: hover)");
      expect(outside.replace(/:not\([^()]*:hover[^()]*\)/g, "").match(/[^{};]*:hover[^{};]*/g) ?? [], f).toEqual([]);
    }
  });

  it("a button of the vendor console or of sign-in gives way like every other button", () => {
    for (const [f, names] of [["app/vendor/_lib/console.module.css", ["primary", "plain", "danger"]], ["app/(auth)/auth.module.css", ["primary", "secondaryButton", "destructive"]]] as const)
      for (const n of names) expect(plain(read(f)), `${f} .${n}`).toMatch(new RegExp(`\\.${n} \\{\\s*composes: press from global;`));
  });
});
