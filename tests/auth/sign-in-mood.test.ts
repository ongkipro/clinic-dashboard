// Sign-in reception mood state machine, SVG markup rules, privacy boundary (never reads field values)
// and isolation from vendor console and lock cover.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EntryFrame } from "../../src/app/(auth)/entry-frame";
import { MoodProvider, Stage, useFormMood } from "../../src/app/(auth)/masuk/mood";
import { dayHour, type FocusTarget, type FormPhase, moodWord } from "../../src/app/(auth)/masuk/mood-word";
import { Reception } from "../../src/app/(auth)/masuk/reception";
import { ResepsiPagiScene } from "../../src/components/art/scenes";

const ROOT = join(import.meta.dirname, "../..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

const ELEMENTS = new Set(["svg", "g", "path", "rect", "circle", "ellipse", "line"]);
const ATTRIBUTES = new Set(
  (
    "class fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray opacity " +
    "d x y width height rx ry cx cy r x1 y1 x2 y2 data-play data-part"
  ).split(" "),
);
const ROOT_ATTRIBUTES = new Set(["viewBox", "preserveAspectRatio", "aria-hidden", "focusable", ...ATTRIBUTES]);
const COLOUR = /^(?:none|var\(--(?:art-(?:main|mid|soft|tone|ink|warm|skin-[123]|glow)|surface)\))$/;

const tags = (svg: string) =>
  [...svg.matchAll(/<([a-zA-Z]+)((?:\s+[\w:-]+="[^"]*")*)\s*\/?>/g)].map((m) => ({
    el: m[1],
    attrs: [...m[2].matchAll(/([\w:-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]] as const),
  }));

describe("moodWord pure transitions", () => {
  it("maps focus target and password visibility while ready", () => {
    expect(moodWord({ focus: "none", shown: false, phase: "ready" })).toBe("idle");
    expect(moodWord({ focus: "none", shown: true, phase: "ready" })).toBe("idle");
    expect(moodWord({ focus: "email", shown: false, phase: "ready" })).toBe("email");
    expect(moodWord({ focus: "email", shown: true, phase: "ready" })).toBe("email");
    expect(moodWord({ focus: "password", shown: false, phase: "ready" })).toBe("password");
    expect(moodWord({ focus: "password", shown: true, phase: "ready" })).toBe("shown");
  });

  it("sending, refused and accepted override focus and visibility (refused holds even when focus jumps to password)", () => {
    const focuses: FocusTarget[] = ["none", "email", "password"];
    const phases: Exclude<FormPhase, "ready">[] = ["sending", "refused", "accepted"];
    for (const phase of phases) {
      for (const focus of focuses) {
        for (const shown of [false, true]) {
          expect(moodWord({ focus, shown, phase }), `${phase}/${focus}/${shown}`).toBe(phase);
        }
      }
    }
  });

  it("maps Asia/Jakarta hours to the four sky and greeting buckets", () => {
    const atWib = (hhmm: string) => new Date(`2027-01-02T${hhmm}:00+07:00`);
    expect(dayHour(atWib("00:00"))).toBe("malam");
    expect(dayHour(atWib("03:59"))).toBe("malam");
    expect(dayHour(atWib("04:00"))).toBe("pagi");
    expect(dayHour(atWib("10:59"))).toBe("pagi");
    expect(dayHour(atWib("11:00"))).toBe("siang");
    expect(dayHour(atWib("14:59"))).toBe("siang");
    expect(dayHour(atWib("15:00"))).toBe("sore");
    expect(dayHour(atWib("17:59"))).toBe("sore");
    expect(dayHour(atWib("18:00"))).toBe("malam");
    expect(dayHour(atWib("23:59"))).toBe("malam");
  });

  it("Stage wraps children with aria-hidden, data-pose and data-hour; without a provider nothing listens", () => {
    // Without a provider (lock cover, vendor console) telling goes nowhere.
    const Probe = () => {
      useFormMood({ current: null }).tell({ focus: "email" });
      return createElement("span", null, "ok");
    };
    expect(renderToStaticMarkup(createElement(Probe))).toBe("<span>ok</span>");

    const html = renderToStaticMarkup(
      createElement(MoodProvider, null, createElement(Stage, { hour: "sore" }, createElement(Reception))),
    );
    expect(html).toMatch(/^<div aria-hidden="true" data-pose="idle" data-hour="sore"><svg\b/);
    expect(html).not.toMatch(/\sstyle=/);
  });
});

describe("Reception drawing markup and CSS rules", () => {
  const svg = renderToStaticMarkup(createElement(Reception));

  it("uses only allowed SVG elements, no style/id/text/defs, token-only colours and stays under 14 kB", () => {
    const [root, ...rest] = tags(svg);
    expect(1 + rest.length).toBe((svg.match(/<[^/]/g) ?? []).length);
    expect(svg.replace(/<[^>]*>/g, "")).toBe("");
    const rootAttrs = Object.fromEntries(root.attrs);
    expect(rootAttrs).toMatchObject({
      viewBox: "0 0 600 560",
      preserveAspectRatio: "xMidYMax meet",
      "aria-hidden": "true",
      focusable: "false",
    });
    expect(rootAttrs["data-art"]).toBeUndefined();
    expect(rootAttrs.width ?? rootAttrs.height).toBeUndefined();

    for (const { el, attrs } of [root, ...rest]) {
      expect(ELEMENTS, el).toContain(el);
      for (const [name, value] of attrs) {
        expect(el === "svg" ? ROOT_ATTRIBUTES : ATTRIBUTES, `${el} ${name}`).toContain(name);
        expect(name).not.toBe("style");
        expect(name).not.toBe("id");
        if (name === "fill" || name === "stroke") expect(value, `${el} ${name}=${value}`).toMatch(COLOUR);
        if (name === "width" || name === "height") expect(el).toBe("rect");
      }
    }

    expect(Buffer.byteLength(svg)).toBeLessThanOrEqual(14 * 1024);
    expect(svg).toContain('data-play="lamp"');
    expect(svg).toContain('data-play="bell"');
    expect(svg).toContain('data-play="plant"');
    expect(svg).toContain('data-part="head"');
    expect(svg).toContain('data-part="eyes"');
    expect(svg).toContain('data-part="armL"');
    expect(svg).toContain('data-part="armR"');
    expect(svg).toContain('class="work"');
  });

  it("is a server component with no hooks and keeps its motion behind the reduced-motion gate", () => {
    const src = read("src/app/(auth)/masuk/reception.tsx");
    expect(src).not.toMatch(/["']use client["']/);
    expect(src).not.toMatch(/\buse[A-Z]\w*\s*\(/);

    const css = stripComments(read("src/app/(auth)/masuk/reception.module.css"));
    expect(css).not.toMatch(/\binfinite\b/);
    const motionGate = css.indexOf("@media (prefers-reduced-motion: no-preference)");
    expect(motionGate).toBeGreaterThan(0);
    expect(css.slice(0, motionGate)).not.toMatch(/\b(transition|animation)\s*:/);
    expect(css).not.toMatch(/cubic-bezier\(/);
  });
});

describe("privacy and surface boundaries", () => {
  it("neither the drawing nor Stage reads a field value, error code or message, or logs anything", () => {
    for (const rel of ["src/app/(auth)/masuk/reception.tsx", "src/app/(auth)/masuk/mood.tsx", "src/app/(auth)/masuk/mood-word.ts"]) {
      const src = stripComments(read(rel));
      expect(src, rel).not.toMatch(/\.value\b|FormData|inputValue|console\.|\.(?:code|message)\b|get\(["'](?:email|password)["']\)/);
    }
  });

  it("vendor pages and lock cover import neither Stage nor MoodProvider, and EntryFrame stays unchanged without room", () => {
    const vendorFiles = readdirSync(join(ROOT, "src/app/vendor"), { recursive: true, encoding: "utf8" })
      .filter((f) => /\.(tsx|ts)$/.test(f))
      .map((f) => `src/app/vendor/${f}`);
    for (const rel of [...vendorFiles, "src/components/shell/lock-cover.tsx"]) {
      const src = read(rel);
      expect(src, rel).not.toMatch(/\b(?:MoodProvider|Stage|Reception)\b|masuk\/mood/);
    }

    const plain = renderToStaticMarkup(EntryFrame({ surface: "vendor", scene: null, title: "Masuk", children: null }));
    const withRoom = renderToStaticMarkup(EntryFrame({ surface: "app", room: true, scene: null, title: "Masuk", children: null }));
    expect(plain).toContain("rise");
    expect(withRoom).not.toContain("rise");
    expect(ResepsiPagiScene).toBeTypeOf("function");
    expect(read("src/app/(auth)/layout.tsx")).toContain('interactiveWidget: "resizes-content"');
  });
});
