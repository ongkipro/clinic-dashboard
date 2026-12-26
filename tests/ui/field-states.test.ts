// Field states (globals.css "One look for every field"): hover is never fainter than rest, focus draws one ring and no
// second outline, no state changes size or corners, and touch fields stay at 16 px (iOS Safari zooms in below that).
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrast } from "../../src/styles/tokens";

const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const css = read("src/app/globals.css");
const tokens = read("src/styles/tokens.css");
const hex = (name: string) => tokens.match(new RegExp(`--${name}: (#[0-9A-F]{6})`))![1];
const start = css.indexOf("/* One look for every field");
const block = css.slice(start, css.indexOf("/* Any staff page printed", start)).replace(/\/\*[\s\S]*?\*\//g, "");

describe("field states", () => {
  it("hover contrasts more with the field than rest does", () => {
    const on = (n: string) => contrast(hex(n), "#FFFFFF");
    expect(on("control-border")).toBeGreaterThanOrEqual(3);
    expect(on("control-border-hover")).toBeGreaterThan(on("control-border"));
  });
  it("focus removes the shell outline and keeps one for forced colours", () => {
    expect(start).toBeGreaterThan(0);
    expect(block).toContain("outline: none !important");
    expect(block).toMatch(/forced-colors: active\)[\s\S]*outline: 2px solid Highlight !important/);
  });
  it("no state changes size, corners or scale", () => {
    expect(block).not.toMatch(/(border-width|border-radius|padding|font-size|transform|scale|zoom|height|width)\s*:/);
  });
  it("touch fields use 16 px at every width, the sign-in pages included", () => {
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*:root \{[^}]*--control-text: 1rem/);
    expect(read("src/app/(auth)/auth.module.css")).toMatch(/\(pointer: fine\) \{\s*\.input \{\s*font-size: 0\.875rem/);
  });
  it("a date or time frame keeps its focus and danger border under the pointer, and its button draws no second ring", () => {
    const src = ["date", "month", "time"].map((f) => read(`src/components/ui/form-${f}.tsx`)).join("\n");
    const frame = (name: string) => src.match(new RegExp(`const ${name} =\\s*"([^"]+)"`))![1].split(" ");
    const hover = (name: string) => frame(name).filter((c) => /(^|:)hover:border-/.test(c));
    expect(hover("FRAME")).toEqual([]);
    expect(hover("FRAME_VALID")).toEqual(["not-has-[input:focus-visible]:hover:border-input-hover"]);
    expect(hover("FRAME_INVALID")).toEqual([]);
    expect(frame("FRAME_INVALID").filter((c) => /border-ring|ring-ring/.test(c))).toEqual([]);
    expect(frame("FRAME_BUTTON").filter((c) => /ring-|outline-none/.test(c))).toEqual([]);
    // Every typed picker (date, month, date and time, time) draws its frame in one of the two looks, so each can show what is wrong.
    expect(src.match(/^ +FRAME,$/gm)).toHaveLength(4);
    expect(src.match(/(?:isInvalid|typed\.invalid) \? FRAME_INVALID : FRAME_VALID,/g)).toHaveLength(4);
  });
  it("no clinic page writes a field by hand below 16 px on touch or on the hairline colour", () => {
    const bad: string[] = [];
    const files = readdirSync(new URL("../../src/app/(app)", import.meta.url), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
    for (const f of files)
      for (const m of read(`src/app/(app)/${f}`).matchAll(/\$\{(?:FIELD_INPUT|FIELD_TEXTAREA|input|area)\}([^`]*)`|<(?:input|textarea|select)\b[^>]*?className="([^"]*)"/g)) {
        if (/type="(checkbox|radio|hidden|file|range)"/.test(m[0])) continue;
        if (/(^|\s)text-(xs|\[0?\.\d+rem\])|border-\[var\(--separator\)\]/.test(m[1] ?? m[2])) bad.push(`${f}: ${m[0].slice(0, 120)}`);
      }
    expect(files.length).toBeGreaterThan(100);
    expect(bad).toEqual([]);
  });
  it("no primitive fades its border on hover", () => {
    for (const f of ["form-date", "form-date-range", "form-month", "form-time", "form-select", "native-select", "select"]) expect(read(`src/components/ui/${f}.tsx`)).not.toContain("hover:border-foreground/");
  });
});
