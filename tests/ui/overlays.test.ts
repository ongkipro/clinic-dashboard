// What opens over a page uses the shared layer, and a double press stays with the control it began on (DESIGN.md Motion). In a browser:
// tests/ui/overlays.spec.ts.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { samePlace } from "../../src/components/ui/layer-press";

const read = (f: string) => readFileSync(new URL(`../../src/components/${f}.tsx`, import.meta.url), "utf8");

describe("overlay parts", () => {
  it.each([
    ["ui/dropdown-menu", ["overlay-menu"]],
    ["ui/popover", ["overlay-menu"]],
    ["ui/select", ["overlay-menu"]],
    ["ui/tooltip", ["overlay-fade"]],
    ["ui/dialog", ["overlay-scrim", "overlay-fade"]],
    ["ui/alert-dialog", ["overlay-scrim", "overlay-fade"]],
    ["ui/drawer", ["overlay-scrim", "overlay-sheet"]],
    ["ui/sheet", ["overlay-scrim", "overlay-sheet", "overlay-drawer", "overlay-bottom"]],
    ["ui/picker-sheet", ["overlay-scrim", "overlay-bottom"]],
    ["templates/list-toolbar", ["overlay-panel"]],
  ])("%s opens and closes by its class only", (file, classes) => {
    const src = read(file);
    for (const c of classes) expect(src).toContain(c);
    expect(src).not.toMatch(/\bduration-\d|\banimate-(?:in|out)\b|\b(?:fade|zoom|slide)-(?:in|out)/);
    if (file !== "ui/tooltip" && file !== "templates/list-toolbar") expect(src).toContain("layer-press");
  });
});

describe("the filter panel of a list", () => {
  it("moves to the left by what would not fit in the window, by one shared rule: no page places it itself", () => {
    expect(read("templates/list-toolbar")).toContain("min-[700px]:left-[var(--shift,0px)]");
    expect(read("templates/filter-panel")).toContain('setProperty("--shift"');
    const app = new URL("../../src/app/", import.meta.url);
    const pages = readdirSync(app, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
    expect(pages.filter((f) => readFileSync(new URL(f.split("/").map(encodeURIComponent).join("/"), app), "utf8").includes("[&_details>div]"))).toEqual([]);
  });
});

describe("samePlace", () => {
  const box = { left: 100, right: 300, top: 100, bottom: 132 } as DOMRect;
  const p = { x: 120, y: 116, box };
  it("is the pressed point, and the pressed control near it", () => {
    expect(samePlace(p, 122, 118)).toBe(true);
    expect(samePlace(p, 155, 120)).toBe(true);
  });
  it("is not the next control, nor the far end of a wide one", () => {
    expect(samePlace(p, 120, 140)).toBe(false);
    expect(samePlace(p, 290, 116)).toBe(false);
  });
});
