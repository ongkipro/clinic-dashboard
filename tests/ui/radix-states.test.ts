// Radix writes data-state="checked", never a bare data-checked attribute. Tailwind compiles `data-checked:` to [data-checked], so
// such a class never matches and a switch or checkbox looks the same on and off. Browser proof: tests/ui/gallery.spec.ts.
import { readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Checkbox } from "../../src/components/ui/checkbox";
import { Switch } from "../../src/components/ui/switch";

const DIR = new URL("../../src/components/ui/", import.meta.url);

describe("Radix state styles", () => {
  it.each([["switch", Switch], ["checkbox", Checkbox]] as const)("%s styles the attribute that it renders", (_, C) => {
    const on = renderToStaticMarkup(createElement(C, { checked: true }));
    expect(on).toContain('data-state="checked"');
    expect(on).toContain("data-[state=checked]:bg-primary");
    expect(renderToStaticMarkup(createElement(C, { checked: false }))).toContain('data-state="unchecked"');
  });
  it("no Radix primitive styles a bare data-checked, data-unchecked or data-open attribute", () => {
    const bare = readdirSync(DIR).filter((f) => /(^|[\s":])(has-|not-)?data-(checked|unchecked|open|closed):/m.test(readFileSync(new URL(f, DIR), "utf8")));
    expect(bare).toEqual([]);
  });
});
