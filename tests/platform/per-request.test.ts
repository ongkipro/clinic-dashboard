// Every page served under a nonce CSP renders per request (HYG-AUDIT-70): a prerendered ◐ shell carries inline scripts
// without the per-response nonce, which the browser then blocks. The page itself or a layout above it must opt out of the
// static shell (`export const instant = false`) and await `connection()` before rendering.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const APP = join(process.cwd(), "src/app");
const pages = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? pages(join(dir, e.name)) : e.name === "page.tsx" ? [join(dir, e.name)] : [],
  );
const perRequest = (file: string) => {
  const src = readFileSync(file, "utf8");
  return /export const instant = false/.test(src) && /await connection\(\)/.test(src);
};

describe("nonce CSP pages render per request", () => {
  it("every page outside (dev) has a per-request page or ancestor layout", () => {
    const missing = pages(APP)
      .filter((p) => !relative(APP, p).startsWith("(dev)"))
      .filter((p) => {
        if (perRequest(p)) return false;
        for (let d = dirname(p); d.startsWith(APP); d = dirname(d)) {
          const l = join(d, "layout.tsx");
          if (existsSync(l) && perRequest(l)) return false;
          if (d === APP) break;
        }
        return true;
      })
      .map((p) => relative(APP, p));
    expect(missing).toEqual([]);
  });
});
