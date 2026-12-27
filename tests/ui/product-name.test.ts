// Owner question 13 (DEC-138 (8)): one product name, in one constant. A clinic page names itself only; the layout adds the product.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { PRODUCT } from "../../src/lib/product";

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
const code = files("src").filter((f) => f !== join("src", "lib", "product.ts"));

it("no page, message or label carries the old name", () => {
  expect(code.length).toBeGreaterThan(500);
  expect(code.filter((f) => readFileSync(f, "utf8").includes("Clinic Dashboard"))).toEqual([]);
});
it("the layouts of the clinic app and of the sign-in add the name; no clinic page or inner layout does it again", () => {
  expect(PRODUCT).toBe("KlinikMu");
  expect(readFileSync(join("src", "app", "layout.tsx"), "utf8")).toContain("title: PRODUCT");
  expect(readFileSync(join("src", "app", "(app)", "layout.tsx"), "utf8")).toContain("template: `%s · ${PRODUCT}`");
  // the sign-in names the clinic this browser belongs to (DEC-368), else the product
  const auth = readFileSync(join("src", "app", "(auth)", "layout.tsx"), "utf8");
  expect(auth).toContain("(await deviceLook())?.name ?? PRODUCT");
  expect(auth).toContain("template: `%s · ${name}`");
  const inner = code.filter((f) => f.startsWith(join("src", "app", "(app)")));
  expect(inner.filter((f) => new RegExp(`title: ["\`].* [—·] ${PRODUCT}["\`]`).test(readFileSync(f, "utf8")))).toEqual([]);
  // a title in an inner layout would drop the template for the pages below it
  expect(inner.filter((f) => f.endsWith("layout.tsx") && f !== join("src", "app", "(app)", "layout.tsx") && /metadata[^;]*title/.test(readFileSync(f, "utf8")))).toEqual([]);
});
it("the authenticator entry and the account library use the same name", () => {
  const s = readFileSync(join("src", "auth", "server.ts"), "utf8");
  expect(s).toContain("appName: PRODUCT");
  expect(s).toContain("issuer: PRODUCT");
});
