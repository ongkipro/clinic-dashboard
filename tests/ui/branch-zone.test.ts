// The counter pages tell the clock of their branch (MW-10): kasir and piutang pass the zone to every time they print. The office pages stay on Jakarta time and say WIB.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath() {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/app/(app)/kasir/tutup/actions", () => ({ countAction: async () => ({}), handOverAction: async () => ({}) }));
import { InvoiceTable } from "../../src/app/(app)/kasir/invoice-table";
import { Moment } from "../../src/app/(app)/kasir/frame";
import { when } from "../../src/app/(app)/kasir/labels";
import { correctionLines } from "../../src/app/(app)/kasir/struk/correction";
import { UnbilledVisits } from "../../src/app/(app)/kasir/tutup/unbilled";
import { UndividedShifts } from "../../src/app/(app)/kasir/tutup/cash-cards";
import { instant } from "../../src/app/(app)/keuangan/kewajiban/labels";
import { reversible } from "../../src/app/(app)/piutang/refund-model";

const AT = "2026-12-22T16:30:00Z"; // 23.30 WIB, 00.30 WITA of the next day
const text = (x: string) => x.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

it("a WITA branch reads its own time on the bill list, the shift, the corrected receipt and the visits without a bill", () => {
  const bill = { id: "a", number: "INV-1", state: "issued" as const, counter: false, visit_id: null, issued_at: AT, patient: null, total: 1, outstanding: 0, received: 1, void_pending: false };
  const in_ = (tz: string) => [
    html(h(InvoiceTable, { tz, caption: "Uji", rows: [bill] })), html(h(Moment, { tz, iso: AT })),
    correctionLines({ payments: [{ method: "qris_manual", first_method: "cash", amount: 1, corrected_at: AT }] } as never, tz).join(" "),
    html(h(UnbilledVisits, { tz, branch: null, visits: [{ visit_id: "v", patient: null, why: "consultation", draft_id: null, checked_in_at: AT }] as never })),
  ].map(text);
  for (const x of in_("Asia/Makassar")) { expect(x).toMatch(/23 Des 2026, 00\.30 WITA/); expect(x).not.toContain("WIB"); }
  for (const x of in_("Asia/Jakarta")) expect(x).toMatch(/22 Des 2026, 23\.30 WIB/);
  const undivided = text(html(h(UndividedShifts, { tz: "Asia/Jakarta", rows: [{ id: "s1", cashier: "Rina", branch: "Makassar", counted: 100_000, closed_at: AT, tz: "Asia/Makassar" }] as never })));
  expect(undivided).toMatch(/23 Des 2026, 00\.30 WITA/);
  expect(undivided).not.toContain("WIB");
});

it("the machine undoes a card payment of its own day: the day of the branch", () => {
  const edc = (tz: string) => reversible({ methods: { edc: 1 }, last_paid_at: AT } as never, "2026-12-23T01:00:00Z", tz);
  expect(edc("Asia/Makassar")).toMatch(/EDC hari ini/);
  expect(edc("Asia/Jakarta")).toBeNull();
});

it("an office page says WIB", () => expect([when(AT), instant(AT)]).toEqual(["22 Des 2026, 23.30 WIB", "22 Des 2026, 23.30 WIB"]));

it("no counter page prints a time without the zone, or with Jakarta's", () => {
  const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));
  const bad: string[] = [];
  for (const d of ["kasir", "piutang"]) for (const f of files(join("src/app/(app)", d))) {
    if (f.endsWith("kasir/labels.ts") || f.endsWith("pengaturan-bayar/page.tsx")) continue; // the formatters; the payment settings are an office page
    const s = readFileSync(f, "utf8");
    if (/timeZone: "Asia\/Jakarta"/.test(s)) bad.push(`${f}: Jakarta`);
    for (const m of s.matchAll(/(?<![\w.])(?:when|time|arrived)\(([^()]*)\)/g)) if (!/, tz$/.test(m[1])) bad.push(`${f}: ${m[0]}`);
  }
  expect(bad).toEqual([]);
});
