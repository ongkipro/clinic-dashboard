// The drawing rules of src/components/art (DESIGN.md Icons, Illustration, Motion), checked on the markup React renders: element,
// attribute and colour allow-lists (vendor console CSP), byte budgets, one moving part with a motion rule, no loops.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as figures from "../../src/components/art/figures";
import * as icons from "../../src/components/art/icons";
import * as portraits from "../../src/components/art/portraits";
import * as scenes from "../../src/components/art/scenes";
import type { ArtProps } from "../../src/components/art/svg";
import { NAV } from "../../src/components/shell/nav";
import { personTone, Tile } from "../../src/components/ui/tile";

const ROOT = join(import.meta.dirname, "../..");
const css = readFileSync(join(ROOT, "src/styles/art.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

const { AREA_ICON, ...iconComponents } = icons;
type Art = FunctionComponent<ArtProps>;
const SET = [
  { kind: "icon", parts: { ...iconComponents, ...figures } as Record<string, Art>, viewBox: "0 0 24 24", budget: 1536 },
  { kind: "portrait", parts: portraits as Record<string, Art>, viewBox: "0 0 64 64", budget: 4096 },
  { kind: "scene", parts: scenes as Record<string, Art>, viewBox: "0 0 160 120", budget: 6144 },
];
const ALL = SET.flatMap(({ kind, parts, viewBox, budget }) =>
  Object.entries(parts).map(([name, C]) => ({ name, kind, viewBox, budget, svg: renderToStaticMarkup(createElement(C)) })),
);

const ELEMENTS = new Set(["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline"]);
const ATTRIBUTES = new Set(
  ("fill stroke stroke-width stroke-linecap stroke-linejoin opacity d x y width height rx ry cx cy r x1 y1 x2 y2 points " +
    "data-move data-tone").split(" "),
);
const ROOT_ATTRIBUTES = new Set([..."viewBox aria-hidden focusable data-art class".split(" "), ...ATTRIBUTES]);
const COLOUR = /^(?:currentColor|none|var\(--(?:art-(?:main|mid|soft|tone|ink|warm|skin-[123])|surface)\))$/;
const tags = (svg: string) =>
  [...svg.matchAll(/<([a-zA-Z]+)((?:\s+[\w:-]+="[^"]*")*)\s*\/?>/g)].map((m) => ({
    el: m[1],
    attrs: [...m[2].matchAll(/([\w:-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]] as const),
  }));
const moves = (svg: string) => [...svg.matchAll(/data-move="([^"]+)"/g)].map((m) => m[1]);

describe("own art: technical rules", () => {
  it("has the whole set", () => {
    expect(ALL.filter((a) => a.kind === "icon")).toHaveLength(24);
    expect(ALL.filter((a) => a.kind === "portrait")).toHaveLength(5);
    expect(ALL.filter((a) => a.kind === "scene")).toHaveLength(12);
  });

  it.each(ALL)("$name is plain, sized by its viewBox and decorative", ({ svg, kind, viewBox, budget }) => {
    const [root, ...rest] = tags(svg);
    // Every "<x" must have been parsed as a tag, or the checks below would skip it.
    expect(1 + rest.length).toBe((svg.match(/<[^/]/g) ?? []).length);
    expect(svg.replace(/<[^>]*>/g, "")).toBe(""); // no text
    const at = Object.fromEntries(root.attrs);
    expect(at).toMatchObject({ viewBox, "aria-hidden": "true", focusable: "false", "data-art": kind });
    expect(at.width ?? at.height).toBeUndefined();
    for (const { el, attrs } of [root, ...rest]) {
      expect(ELEMENTS, el).toContain(el);
      for (const [name, value] of attrs) {
        expect(el === "svg" ? ROOT_ATTRIBUTES : ATTRIBUTES, `${el} ${name}`).toContain(name);
        if (name === "fill" || name === "stroke") expect(value).toMatch(COLOUR);
        if (name === "width" || name === "height") expect(el).toBe("rect");
      }
    }
    expect(Buffer.byteLength(svg)).toBeLessThanOrEqual(budget);
  });

  it("the parser above rejects what a CSP or the tokens would refuse", () => {
    const bad = tags('<svg viewBox="0 0 1 1"><path style="fill:red" fill="#fff"/><script></script></svg>');
    expect(bad.map((t) => t.el)).toEqual(["svg", "path", "script"]);
    expect(ELEMENTS).not.toContain("script");
    expect(ATTRIBUTES).not.toContain("style");
    expect("#fff").not.toMatch(COLOUR);
  });
});

describe("own icons: one per menu area", () => {
  it("every menu group and Saya has one, so no area is left on another icon set", () => {
    // The others (Jadwal, Pasien, Ruang, Paket, Persetujuan, Integrasi, Pengaturan) draw items inside the regrouped menu.
    expect(Object.keys(AREA_ICON)).toEqual(expect.arrayContaining([...NAV.map((g) => g.id), "saya"]));
  });

  it("each area icon is its own drawing with a tone shape and a moving part", () => {
    const drawn = Object.values(AREA_ICON).map((C) => renderToStaticMarkup(createElement(C)));
    expect(new Set(drawn).size).toBe(drawn.length);
    for (const svg of drawn) {
      expect(svg).toContain("data-tone");
      expect(moves(svg)).toHaveLength(1); // one moving part per icon (APPLE-LAYER 3), never two
    }
  });

  it("replaces a Lucide icon in place: class name and stroke width pass through", () => {
    const svg = renderToStaticMarkup(createElement(AREA_ICON.kasir, { className: "size-4", strokeWidth: 2.4 }));
    expect(svg).toMatch(/^<svg[^>]*stroke-width="2\.4"/);
    expect(svg).toMatch(/class="[^"]*\bsize-4\b/);
    expect(svg).not.toMatch(/\bsize-6\b/);
  });

  it("the icon module stays small and free of scenes: it ships in the client shell", () => {
    const source = readFileSync(join(ROOT, "src/components/art/icons.tsx"), "utf8");
    expect([...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1])).toEqual(["./svg"]);
    expect(Buffer.byteLength(source)).toBeLessThan(11 * 1024);
  });
});

describe("own art: motion", () => {
  it("every moving part has exactly one distance, and every distance has a part", () => {
    const used = [...new Set(ALL.flatMap((a) => moves(a.svg)))].sort();
    const ruled = [...css.matchAll(/\[data-move="([^"]+)"\] \{ --art-move:/g)].map((m) => m[1]).sort();
    expect(ruled).toEqual(used);
  });

  it("runs once, only without reduced motion, and moves only transform", () => {
    const gate = css.indexOf("@media (prefers-reduced-motion: no-preference)");
    expect(gate).toBeGreaterThan(0);
    expect(css.slice(0, gate)).not.toMatch(/animation-name|animation:|transition/);
    expect(css).not.toMatch(/infinite|iteration-count|transition|will-change/);
    const frames = [...css.matchAll(/@keyframes [\w-]+ \{([\s\S]*?)\n\}/g)].map((m) => m[1]);
    expect(frames).toHaveLength(2);
    for (const f of frames) expect([...f.matchAll(/([\w-]+):/g)].map((m) => m[1])).toEqual(["transform"]);
    // Over within 600 ms, a delay included (DESIGN.md Motion): the longest duration plus the longest delay. An icon takes --t-react.
    expect(css).not.toMatch(/animation(?:-duration|-delay)?:(?! (?:\d+ms|var\(--t-react\));)/);
    const react = Number(/--t-react: ([\d.]+)s;/.exec(readFileSync(join(ROOT, "src/styles/tokens.css"), "utf8"))![1]) * 1000;
    expect(css).toContain("animation-duration: var(--t-react);");
    const longest = (property: string) => Math.max(react, ...[...css.matchAll(new RegExp(`animation-${property}: (\\d+)ms;`, "g"))].map((m) => Number(m[1])));
    const delay = Math.max(...[...css.matchAll(/animation-delay: (\d+)ms;/g)].map((m) => Number(m[1])));
    expect(longest("duration") + delay).toBeLessThanOrEqual(600);
  });
});

describe("tile", () => {
  const html = (props: Partial<Parameters<typeof Tile>[0]> = {}) => renderToStaticMarkup(createElement(Tile, { icon: AREA_ICON.kasir, ...props }));
  const layer = readFileSync(join(ROOT, "src/styles/layer.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  it("is decoration in the colours of its subject, neutral without one", () => {
    expect(html({ subject: "care", size: "sm" })).toMatch(/^<span aria-hidden="true" data-slot="tile" data-size="sm" class="tile f3"><svg[^>]*data-art="icon"/);
    expect(html()).toContain('class="tile f0"');
    expect(html({ solid: true })).toContain('data-solid="true"');
    expect(html()).not.toMatch(/data-solid|style=/); // vendor console CSP
    expect(html()).not.toMatch(/\bsize-6\b/);
  });

  it("the plate never moves: only colour and opacity change", () => {
    const rules = [...layer.matchAll(/[^{}]*\.tile\b[^{}]*\{([^{}]*)/g)].map((m) => m[1]).join("\n");
    expect(rules).toContain("transition: opacity");
    expect(rules).not.toMatch(/\b(transform|scale|translate|rotate|animation)\b/);
  });

  it("a person keeps one of three cool fills", () => {
    expect(personTone("Rina Oktaviani")).toBe(personTone(" rina oktaviani "));
    expect(new Set(["Rina", "Dewi", "Budi", "Sari", "Andi", "Maya", "Larasati", "Rania"].map(personTone))).toEqual(new Set(["p1", "p2", "p3"]));
  });
});
