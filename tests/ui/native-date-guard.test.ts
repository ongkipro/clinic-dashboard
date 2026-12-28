// Every date, month and time of the app is chosen in the same calendar and lists (DESIGN.md, form primitives): FormDatePicker, FormDateRangePicker,
// FormMonthPicker, FormTimePicker, FormDateTimePicker. The browser's own fields look different in every browser and open on their icon only.
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const SRC = new URL("../../src/", import.meta.url);
/** File, and why it may keep a field of the browser. */
const ALLOWED: Record<string, string> = {
  "app/(public)/[slug]/booking/visit-date.tsx": "the public booking works without JavaScript; our calendar opens over the field once the page runs",
};
const KIND = "(?:date|time|month|week|datetime-local)";
const NATIVE = new RegExp(`\\btype\\s*[=:]\\s*\\{?\\s*["'\`]${KIND}["'\`]|\\btype\\s*=\\s*\\{[^}]*\\?[^}]*["'\`]${KIND}["'\`]`);
const files = () => readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
const read = (f: string) => readFileSync(new URL(f.split("/").map(encodeURIComponent).join("/"), SRC), "utf8");

it("knows a field of the browser when it sees one", () => {
  for (const x of ['<input type="date" />', "<input type={'time'} />", '<Input type={long ? "datetime-local" : "text"} />', 'const f = { type: "month" }']) expect(x, x).toMatch(NATIVE);
  for (const x of ['<input type="text" name="date" />', '<time dateTime="x">', "type={type}"]) expect(x, x).not.toMatch(NATIVE);
});

it("no date, month or time field of the browser outside the list", () => {
  const found = files().filter((f) => NATIVE.test(read(f)));
  expect(files().length).toBeGreaterThan(500);
  expect(found.sort()).toEqual(Object.keys(ALLOWED).sort()); // a file that no longer needs its place leaves the list
});

it("the booking page loads our calendar only when it is pressed", () => {
  const page = read("app/(public)/[slug]/booking/visit-date.tsx");
  expect(page).toContain('import("./day-calendar")');
  expect(page).not.toMatch(/import (?!type)[^;]*from "[^"]*(?:day-calendar|ui\/form-date|ui\/popover|ui\/picker-sheet)"/);
  expect(read("app/(public)/[slug]/booking/view.tsx")).not.toMatch(/day-calendar|ui\/form-/);
});
