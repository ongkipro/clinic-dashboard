// What picture review A16 left for the page files after the shared parts were repaired (NH-04, 06, 20, 41, 42, 45, 46; DT-06, 08, 11). What it looks like is for the browser specs.
import { readdirSync, readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath() {} }));
vi.mock("next/navigation", () => ({ redirect() {}, notFound() {}, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => null, requestContext: async () => ({ kind: "blocked" }) }));

const { CancelForm } = await import("../../src/app/(app)/jadwal/janji-forms");
const { WeekHours } = await import("../../src/site-designs/_parts/section");

const read = (f: string) => readFileSync(`src/${f}`, "utf8");
const forms = readdirSync("src/app/(app)", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")).map((f) => [f, read(`app/(app)/${f}`)] as const);

it("a time stands with its zone in the notice of a cancelled appointment, and the text itself keeps its plain spaces (DT-06)", () => {
  const depositText = "DP Rp100.000 masuk saldo pasien. Pembatalan ini masih sebelum batas Kam, 24 Des 2026, 10.00 WIB.";
  const out = html(h(CancelForm, { ctx: { t: "", r: "fo_cashier", b: "" }, id: "x", clinic: false, shown: "moved_to_balance", clinicShown: "none", visited: false, depositText, held: null, amountText: "DP", back: "/" } as never));
  expect(out).toMatch(/<span data-whole=""[^>]*>10\.00 WIB\.<\/span>/);
  expect(out.replace(/<[^>]*>/g, "")).toContain(depositText);
  expect(read("app/(app)/audit/page.tsx")).toContain("{whole(when(r.at))}");
});

it("a sheet leaves its height to the drawer (NH-04)", () => {
  expect(forms.filter(([, s]) => /<(form|div)[^\n]*\bmax-h-\[60vh\]/.test(s)).map(([f]) => f)).toEqual([]);
  expect(read("app/(app)/keuangan/kewajiban/forms.tsx")).not.toContain("min-[700px]:grid-cols-2"); // the sheet at the side is narrow on a wide window
});

it("an empty time says Pilih jam, and the example in a field of the till is short (DT-08, NH-20)", () => {
  expect(forms.filter(([, s]) => s.includes('placeholder="--.--"')).map(([f]) => f)).toEqual([]);
  const long = forms.filter(([f]) => f.startsWith("kasir/")).flatMap(([f, s]) => [...s.matchAll(/type="search"[^\n]*placeholder="([^"]*)"/g)].map((m) => [f, m[1]])).filter(([, x]) => x.length > 23);
  expect(long).toEqual([]);
  expect(read("app/(app)/kasir/paket-saldo/forms.tsx")).not.toContain("Contoh: 1.000.000");
});

it("the period of a report is said once on the screen, and stays on paper (DT-11)", () => {
  for (const f of ["atribusi", "audit", "gratis"]) expect(read(`app/(app)/laporan/${f}/page.tsx`), f).toMatch(/note=\{<span className="hidden print:inline">\{`Periode /);
});

it("Daftar Pasien gives its strong button up beside an open patient (NH-06)", () => {
  expect(read("app/(app)/pasien/@daftar/page.tsx")).toContain("head={<PageTitle givesWay ");
});

it("the clinic's own site: Hari ini is one piece, the menu follows the size of the text, the line of the clinic stands under its name (NH-45, 46, 42)", () => {
  const week = [{ day: "Senin", hours: "09.00 sampai 17.00", today: true }];
  expect(html(h(WeekHours, { branch: { name: "Kemang", zone: "WIB", week } } as never))).toMatch(/<span class="[^"]*whitespace-nowrap[^"]*">Hari ini/);
  const frame = read("site-designs/_parts/frame.tsx");
  expect(frame).toContain('<header className="@container/top ');
  expect(frame).toMatch(/@min-\[43\.75rem\]\/top:grid /);
  expect(read("site-designs/contoh-studio/home.tsx")).toMatch(/order-first min-\[900px\]:col-span-full/);
});

it("the patient's page: without an appointment the guide fills the first column, and it is drawn once (NH-41)", () => {
  const page = read("app/(public)/aftercare/[token]/page.tsx");
  expect(page.match(/id="panduan"/g)).toHaveLength(1);
  expect(page).toMatch(/\{beside && write\}\s*\{guideFirst && guide\}\s*<\/div>/);
  expect(page).toContain("{!guideFirst && guide}");
});
