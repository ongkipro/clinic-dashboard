// What the money forms answer (walk of 24 December): a debt paid in full opens its receipt, a second approver hears that the request is decided, a rule for
// the same sales as another is refused before anybody waits for it, and long lists are read in pages. The request layer is replaced; no database.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ role: "finance", answer: (q: string): unknown => (q ? null : null), asked: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) })); // which drawer this browser shows
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: { actingRole: io.role } } }), appPool: async () => ({}) }));
vi.mock("../../src/modules/org/context/context", async (orig) => ({ ...(await orig<object>()), staleContext: () => false }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({ query: async (q: string) => { io.asked.push(q); return io.answer(q) ?? { rows: [], rowCount: 0 }; } }) }));
vi.mock("../../src/modules/cashier/receivables/receivables", async (orig) => ({ ...(await orig<object>()), collectReceivable: async () => io.answer("collect") }));
vi.mock("../../src/modules/commission/commission", async (orig) => ({ ...(await orig<object>()), createRule: async () => ({ ruleId: "new", versionId: "v", replayed: false }), listRules: async () => io.answer("rules") }));
vi.mock("@/components/ui/button", () => import("../../src/components/ui/button"));

import { HandOverCard } from "../../src/app/(app)/kasir/tutup/cash-cards";
import { pageOf } from "../../src/components/templates/data-table";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ key: U(1), ...o })) f.append(k, v); return f; };
const said = (x: Promise<unknown>) => x.then((r) => r as { error?: string; ok?: string }, (e: Error) => ({ to: e.message }));
beforeEach(() => { io.role = "finance"; io.answer = () => null; io.asked = []; });

describe("a payment on a receivable", () => {
  const pay = async (open: number) => {
    io.answer = (q) => (q === "collect" ? { number: "KW-1", change: 5_000, open, receipt_id: U(9) } : /cash_drawer_options/.test(q) ? { rows: [{ r: { ask: false, takes: false, floats: [], helpers: [] } }] } : null); // one drawer: nothing to ask
    const { collectAction } = await import("../../src/app/(app)/piutang/actions");
    return said(collectAction({}, form({ receivable: U(2), method: "cash", amount: "95000", tendered: "100000" })));
  };
  it("in full: the receipt opens, since the form with its answer leaves the page; in part: the answer stays", async () => {
    expect(await pay(0)).toEqual({ to: `redirect /kasir/struk/${U(9)}?dari=${U(2)}` });
    expect(await pay(10_000)).toMatchObject({ ok: "Pembayaran piutang diterima. Struk KW-1. Kembalian Rp5.000.", receipt: U(9) }); // its receipt is printed from the answer
  });
});

describe("two approvers at once", () => {
  it("the second one hears that it is decided; a request that is not there is not found", async () => {
    const { decideAction } = await import("../../src/app/(app)/persetujuan/actions");
    const missing = (type: string | null) => (q: string) => { if (/select type from approvals/.test(q)) return { rows: type ? [{ type }] : [] }; throw Object.assign(new Error("ERR_NOT_FOUND: draft not found"), { code: "P0002" }); };
    io.answer = missing("setting_change");
    const type = (await import("../../src/modules/approvals/inbox")).SETTING_DRAFT_TYPES.values().next().value as string;
    io.answer = missing(type);
    expect((await decideAction({}, form({ id: U(3), decision: "approve" }))).error).toMatch(/sudah diputuskan/);
    io.answer = missing(null);
    expect((await decideAction({}, form({ id: U(3), decision: "approve" }))).error).toBe("Permintaan tidak ditemukan.");
  });
  it("a money approval blocked by changed state or Owner-only authority explains why instead of claiming it is already decided", async () => {
    const { decideAction } = await import("../../src/app/(app)/persetujuan/actions");
    const refuse = (type: string, msg: string) => (q: string) => {
      if (/select type from approvals/.test(q)) return { rows: [{ type }] };
      throw new Error(msg);
    };
    const cases: [string, string, RegExp][] = [
      ["payment_cancel", "ERR_VERSION_CONFLICT: cancel_shift_not_open", /shift ini sudah dihitung.*Tolak permintaan ini/i],
      ["payment_cancel", "ERR_VERSION_CONFLICT: cancel_goods_handed", /sudah diserahkan.*Tolak permintaan ini/i],
      ["invoice_void", "ERR_VERSION_CONFLICT: invoice_paid", /sudah dibayar.*Tolak permintaan ini/i],
      ["manual_discount", "ERR_VERSION_CONFLICT: line_changed", /sudah dibayar atau berubah.*Tolak permintaan ini/i],
      ["cash_shift_variance", "ERR_VERSION_CONFLICT: shift_not_waiting", /Shift kasir ini sudah berubah/i],
      ["invoice_void", "ERR_FORBIDDEN: only the owner may decide this void", /hanya dapat diputuskan Owner/i],
      ["refund_exception", "ERR_FORBIDDEN: only the owner may decide this refund", /hanya dapat diputuskan Owner/i],
    ];
    for (const [type, msg, want] of cases) {
      io.answer = refuse(type, msg);
      const err = (await decideAction({}, form({ id: U(4), decision: "approve" }))).error ?? "";
      expect(err, msg).toMatch(want);
      expect(err, msg).not.toMatch(/sudah diputuskan/);
    }
  });
});

describe("a commission rule for the same sales as another", () => {
  const rule = (id: string, over: object = {}) => ({ id, name: id, contribution_type: "closing_bc", role: null, category: null, priority: 0, staff: null, item: null, versions: [{ state: "active" }], ...over });
  const save = async (other: object) => {
    io.answer = (q) => (q === "rules" ? { rules: [rule("new", { versions: [{ state: "draft" }] }), rule("old", other)] } : null);
    const { createRuleAction } = await import("../../src/app/(app)/komisi/actions");
    return said(createRuleAction({}, form({ contribution_type: "closing_bc", name: "Aturan dua", kind: "percent", percent: "5", effective_from: "2027-01-01" })));
  };
  it("is refused with what to do; another priority or an ended rule is fine", async () => {
    expect(await save({})).toMatchObject({ error: expect.stringMatching(/Pakai Ubah Nilai/), values: { name: "Aturan dua" } });
    expect(await save({ priority: 5 })).toEqual({ to: "redirect /komisi/aturan?tersimpan=1" });
    expect(await save({ versions: [{ state: "superseded" }] })).toEqual({ to: "redirect /komisi/aturan?tersimpan=1" });
  });
});

describe("a long list in pages", () => {
  const rows = Array.from({ length: 101 }, (_, i) => i);
  it.each([[undefined, 1, 0, 50], ["2", 2, 50, 50], ["3", 3, 100, 1], ["99", 3, 100, 1], ["0", 1, 0, 50], ["x", 1, 0, 50], [["2", "3"], 1, 0, 50]] as const)("hal=%s", (hal, current, first, size) => {
    const p = pageOf(rows, hal as string);
    expect([p.current, p.rows[0], p.rows.length, p.count]).toEqual([current, first, size, 3]);
    expect(p.text).toBe(`Baris ${first + 1} sampai ${first + size} dari 101.`);
  });
  it("a short or empty list says nothing", () => {
    expect(pageOf([1, 2], undefined)).toMatchObject({ rows: [1, 2], count: 1, text: undefined });
    expect(pageOf([], "4")).toMatchObject({ rows: [], count: 1, text: undefined });
  });
});

describe("the reason of a setting", () => {
  it("is suggested only when the setting was never changed (the form opens in the browser only, so the rule is read where it is given)", () => {
    expect(readFileSync(join(__dirname, "../../src/app/(app)/pengaturan/group-view.tsx"), "utf8")).toContain("first={row.isDefault && row.history.length === 0}");
  });
});

describe("cash counted by somebody who may not divide it (finance)", () => {
  const card = (counted: number | null, closedAt: string | null) => renderToStaticMarkup(h(HandOverCard, { tz: "Asia/Jakarta", ctx: {} as never, shift: "s", closedAt, c: { handover: null, can_hand_over: false, counted } as never }));
  it("the shift says who divides it; an empty drawer, an open one and a shift from before the rule say nothing", () => {
    expect(card(600_000, "2026-12-24T09:28:00+07:00")).toMatch(/Rp600\.000 di laci belum dibagi.*manajer cabang, atau Owner/);
    expect(card(0, "2026-12-24T09:28:00+07:00")).toBe("");
    expect(card(null, null)).toBe("");
    expect(card(500_000, "2026-12-23T20:50:00+07:00")).toBe("");
  });
});
