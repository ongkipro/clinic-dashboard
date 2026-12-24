// The error page of an area whose forms save must not say that nothing changed: when only the answer of a save is lost, the change is stored
// (seen on Pasien, 24 Dec 2026: "Tidak ada yang berubah" over an answer that was saved).
import { readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect, test } from "vitest";

const ROOT = "src/app/(app)/";
const files = readdirSync(ROOT, { recursive: true, encoding: "utf8" });
const boundaries = files.filter((f) => f.endsWith("/error.tsx")).map((f) => dirname(f));

test("no error page above a write action claims that nothing changed", () => {
  const nearest = (f: string) => boundaries.filter((b) => f.startsWith(`${b}/`)).sort((a, b) => b.length - a.length)[0];
  const writes = new Set(files.filter((f) => /\.tsx?$/.test(f) && /^"use server"/m.test(readFileSync(ROOT + f, "utf8"))).map(nearest));
  expect(writes.has("pasien")).toBe(true);
  const wrong = [...writes].filter((b) => b && /Tidak ada [a-z ]*yang berubah/.test(readFileSync(`${ROOT}${b}/error.tsx`, "utf8")));
  expect(wrong).toEqual([]);
});
