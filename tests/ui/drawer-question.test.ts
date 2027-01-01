// The question about the drawer in the four forms that take cash, the field of Buka Kasir and the names on both (KAS-01, KAS-02). No database; the answers of the
// actions stand in. What the actions decide: tests/cashier/drawer-choice.test.ts. Synthetic data (MIG-2).
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ answer: null as unknown, kept: null as unknown[] | null, calls: 0, method: null as string | null, office: null as string | null, selects: {} as Record<string, { value?: string; onChange?: (e: { target: { value: string } }) => void }> }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath() {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect() {}, notFound() {} }));
vi.mock("react", async (real) => { const r = await real<typeof import("react")>(); return { ...r, useActionState: (_a: unknown, first: unknown) => [io.answer ?? first, () => {}, false],
  // io.kept: the first two states of a form (OpenForm: branch, drawer) live on between two renders, as they do in the browser
  useState: (first: unknown) => { if (first === "cash" && io.method) return [io.method, () => {}]; if (first === "transfer" && io.office) return [io.office, () => {}]; const i = io.calls++; if (!io.kept || i > 1) return r.useState(first); if (!(i in io.kept)) io.kept[i] = typeof first === "function" ? (first as () => unknown)() : first; return [io.kept[i], (v: unknown) => { io.kept![i] = typeof v === "function" ? (v as (x: unknown) => unknown)(io.kept![i]) : v; }]; } }; });
vi.mock("../../src/components/ui/form-select", async (real) => { const r = await real<typeof import("../../src/components/ui/form-select")>(); return { ...r, FormSelect: (p: { name?: string }) => { io.selects[p.name ?? ""] = p as never; return h(r.FormSelect as never, p); } }; });
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => ({}), requestContext: async () => ({ kind: "blocked" }) }));

import { DepositReceiveForm, TenderSheet } from "../../src/app/(app)/kasir/forms";
import { after, DrawerQuestion, useDrawer } from "../../src/app/(app)/kasir/drawer-question";
import { TopUpForm } from "../../src/app/(app)/kasir/paket-saldo/forms";
import { CollectForm } from "../../src/app/(app)/piutang/forms";
import { floatText } from "../../src/app/(app)/kasir/tutup/cash-cards";
import { OpenForm } from "../../src/app/(app)/kasir/tutup/forms";
import { drawerTime, floatName, undividedText, undividedWay } from "../../src/app/(app)/kasir/tutup/labels";

const ID = "0197f0a0-0000-7000-8000-000000000001";
const DEWI = `shift:${ID}`;
const ctx = { t: ID, r: "fo_cashier", b: ID } as never;
const html = (e: ReactElement) => renderToStaticMarkup(e);
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const drawers = [{ value: DEWI, label: "Laci Dewi (saya membantu)", help: "Dibuka 08.55" }, { value: "own", label: "Laci saya sendiri", help: "Shift Anda dibuka tanpa modal awal" }];
const bill = (method = "cash") => html(h(TenderSheet, { ctx, invoice: ID, outstanding: 850_000, payable: 850_000, tenders: [{ method, available: true }] as never, patient: ID }));
const forms: [string, () => string][] = [
  ["bill", () => bill()],
  ["DP", () => html(h(DepositReceiveForm, { ctx, appointment: ID, amount: 200_000 }))],
  ["Isi Saldo", () => html(h(TopUpForm, { ctx, patient: ID, branch: ID, prominent: true }))],
  ["Piutang", () => html(h(CollectForm, { ctx, receivable: ID, open: 150_000 }))],
];
beforeEach(() => { io.answer = null; io.kept = null; io.method = null; });
const PAST = "Uang tunai dari pembayaran tadi ada di laci Dewi.";

describe.each(forms)("%s", (_name, form) => {
  it("shows no question and sends no drawer before it is asked", () => {
    const out = form();
    expect(out).not.toContain("masuk ke laci mana");
    expect(out).not.toContain('name="drawer"');
  });
  it("asks above its button, with nothing chosen, as a question and not as an error", () => {
    io.answer = { n: 0, drawers };
    const out = form();
    expect(text(out)).toMatch(/Uang tunai ini masuk ke laci mana\?.*Laci Dewi \(saya membantu\) Dibuka 08\.55.*Laci saya sendiri Shift Anda dibuka tanpa modal awal.*(Terima|Isi Saldo)/);
    expect(out).toMatch(/<input type="hidden" name="drawer" value=""\/>/);
    expect(out).not.toMatch(/type="radio"[^>]*checked/);
    expect(out).not.toContain('role="alert"');
    expect(out).toMatch(/<span tabindex="-1"[^>]*>Uang tunai ini masuk ke laci mana\?/);
  });
  it("a refused drawer says what to do beside the drawers that are left", () => {
    io.answer = { n: 1, error: "Laci itu baru saja ditutup. Pilih laci lain.", drawers: drawers.slice(1) };
    const out = form();
    expect(text(out)).toContain("Laci itu baru saja ditutup. Pilih laci lain.");
    expect(out).toContain("Laci saya sendiri");
    expect(out).not.toContain("Laci Dewi");
  });
  // Eleventh outside review: the page brings no drawer any more (Ganti Laci in another form, or Dewi closed hers), and this form posts none.
  it("after the payment, with no drawer shown for the next one: the receipt is told as past, and nothing says where the next cash goes", () => {
    io.answer = { n: 1, ok: "Diterima.", receipt: ID, drawer: "Dewi" };
    const out = form();
    expect(text(out)).toContain(PAST);
    expect(out).not.toContain("Uang tunai masuk ke laci"); expect(out).not.toContain("Ganti Laci"); expect(out).not.toContain('name="drawer"');
    io.answer = { n: 1, ok: "Diterima.", receipt: ID };
    expect(form()).not.toContain("laci");
  });
});
describe("the colleague's drawer a page shows before anybody asks", () => {
  const helping = { value: DEWI, name: "Dewi" };
  const shows: [string, (method?: string) => string][] = [
    ["bill", (method = "cash") => html(h(TenderSheet, { ctx, invoice: ID, outstanding: 850_000, payable: 850_000, tenders: [{ method, available: true }] as never, patient: ID, helping }))],
    ["DP", () => html(h(DepositReceiveForm, { ctx, appointment: ID, amount: 200_000, helping }))],
    ["Isi Saldo", () => html(h(TopUpForm, { ctx, patient: ID, branch: ID, prominent: true, helping }))],
    ["Piutang", () => html(h(CollectForm, { ctx, receivable: ID, open: 150_000, helping }))],
  ];
  const posts = (out: string) => [...out.matchAll(/name="drawer" value="([^"]*)"/g)].map((x) => x[1]);
  it.each(shows)("%s: what is shown is what is posted, with the way out beside it", (_name, form) => {
    const out = form();
    expect(text(out)).toContain("Uang tunai masuk ke laci Dewi. Ganti Laci");
    expect(posts(out)).toEqual([DEWI]);
  });
  it.each(shows)("%s: any answer about drawers takes it off, it is not posted again", (_name, form) => {
    io.answer = { n: 1, error: "Laci itu baru saja ditutup. Terima lagi, uangnya masuk ke laci Anda.", drawers: [] };
    expect([posts(form()), form().includes("Uang tunai masuk ke laci")]).toEqual([[], false]);
    io.answer = { n: 0, drawers };
    expect([posts(form()), form().includes("Uang tunai masuk ke laci")]).toEqual([[""], false]);
  });
  it("from answer to answer: off after a refused drawer and after a question, also when the page is not read again; back only after a payment", () => {
    const first = { drawers: [], choice: "", asked: 0 };
    const refused = after(first, { drawers: [] }, DEWI);
    expect(refused).toMatchObject({ off: DEWI, drawers: [] });
    expect(after(refused, {}, DEWI).off).toBe(DEWI); // another refusal in between
    expect(after(refused, { drawers }, undefined)).toMatchObject({ off: DEWI, choice: "" });
    expect(after({ ...refused, changed: true }, { ok: "Diterima." }, DEWI)).toMatchObject({ off: undefined, changed: false });
    expect(after(first, {}, DEWI).off).toBeUndefined();
  });
  it("without cash nothing is said and nothing is posted; another refusal leaves it where it is", () => {
    expect([posts(shows[0][1]("transfer")), shows[0][1]("transfer").includes("masuk ke laci")]).toEqual([[], false]);
    io.answer = { n: 1, error: "Uang diterima kurang dari jumlah tunai." };
    expect(posts(shows[0][1]())).toEqual([DEWI]);
  });
  describe("Ganti Laci (tenth outside review)", () => {
    const CITRA = { value: "shift:0197f0a0-0000-7000-8000-000000000002", name: "Citra" };
    let d: ReturnType<typeof useDrawer>;
    /** One form through several renders: what it keeps lives on, the page may bring another drawer. */
    const Form = (p: { s: object; helping: typeof helping | null; cash?: boolean }) => { d = useDrawer(p.s, p.helping); return h(DrawerQuestion, { d, cash: p.cash ?? true }); };
    const S = {}; const show = (helping: typeof CITRA | null, cash = true, s: object = S) => { io.calls = 0; const out = html(h(Form, { s, helping, cash })); return { says: text(out).trim(), posts: posts(out) }; };
    const AGAIN = { says: "Pembayaran tunai berikutnya akan ditanya lagi.", posts: [] };
    it("the page brings another colleague afterwards: the form still says that it asks, and posts nobody", () => {
      io.kept = []; expect(show(helping)).toEqual({ says: "Uang tunai masuk ke laci Dewi. Ganti Laci", posts: [DEWI] });
      d.change();
      for (const next of [helping, CITRA, null]) expect(show(next)).toEqual(AGAIN);
      const paid = { ok: "Diterima.", drawer: "Citra" }; show(CITRA, true, paid); // the state is set while it renders
      expect(show(CITRA, true, paid)).toEqual({ says: "Uang tunai masuk ke laci Citra. Ganti Laci", posts: [CITRA.value] });
    });
    it("cash, no cash, cash again: the same words, never a drawer without a name", () => {
      io.kept = []; show(helping); d.change();
      expect(show(null)).toEqual(AGAIN); expect(show(null, false)).toEqual({ says: "", posts: [] }); expect(show(null)).toEqual(AGAIN);
    });
    it("a refused drawer is off; another colleague's that the page brings then is shown and posted, both", () => {
      io.kept = []; show(helping); const refused = { error: "x", drawers: [] }; show(helping, true, refused);
      expect(show(helping, true, refused)).toEqual({ says: "", posts: [] });
      expect(show(CITRA, true, refused)).toEqual({ says: "Uang tunai masuk ke laci Citra. Ganti Laci", posts: [CITRA.value] });
    });
  });
  it("Isi Saldo: the receipt names its own drawer also when the page shows another one for the next payment, and the two cannot be confused", () => {
    io.answer = { n: 1, ok: "Diterima.", receipt: ID, drawer: "Citra" };
    const out = shows[2][1](); expect(posts(out)).toEqual([DEWI]);
    expect(text(out)).toContain("Uang tunai masuk ke laci Dewi. Ganti Laci"); expect(text(out)).toContain("Uang tunai dari pembayaran tadi ada di laci Citra.");
    expect(out.split("Ganti Laci")).toHaveLength(2);
  });
  it.each(["bill", "DP"])("%s: the receipt stands without the form, so it says only what was, also while the page shows a drawer", (name) => {
    io.answer = { n: 1, ok: "Diterima.", receipt: ID, drawer: "Dewi" };
    const out = shows.find(([x]) => x === name)![1](); expect(text(out)).toContain(PAST); expect([posts(out), out.includes("Uang tunai masuk ke laci"), out.includes("Ganti Laci")]).toEqual([[], false, false]);
  });
  it.each(["Citra", "Dewi"])("Isi Saldo without cash after a receipt of %s's drawer: only what was; the drawer of the page is neither said nor posted", (was) => {
    io.answer = { n: 1, ok: "Diterima.", receipt: ID, drawer: was }; io.method = "transfer";
    const out = shows[2][1](); expect(text(out)).toContain(`Uang tunai dari pembayaran tadi ada di laci ${was}.`);
    expect([posts(out), out.includes("Uang tunai masuk ke laci"), out.includes("Ganti Laci")]).toEqual([[], false, false]);
  });
  it("Piutang: a receipt and the next payment are told apart; finance reads of a drawer in the own name only while no other one is asked about or shown", () => {
    io.answer = { n: 1, ok: "Diterima.", receipt: ID, drawer: "Citra" };
    expect(text(shows[3][1]())).toMatch(/Uang tunai masuk ke laci Dewi\. Ganti Laci.*Uang tunai dari pembayaran tadi ada di laci Citra\./);
    io.answer = { n: 1, ok: "Diterima.", receipt: ID, drawer: "Dewi" };
    expect(text(shows[3][1]())).not.toContain("pembayaran tadi");
    const office = (p: object = {}) => { io.answer = p; io.method = null; return text(html(h(CollectForm, { ctx, receivable: ID, open: 150_000, office: true, ...p }))); };
    expect(office()).not.toContain("laci"); // it begins with a transfer
    io.office = "cash";
    try {
      expect(office()).toContain("laci atas nama Anda");
      expect(office({ helping })).not.toContain("atas nama Anda"); expect(office({ drawers })).not.toContain("atas nama Anda");
    } finally { io.office = null; }
  });
  it("Isi Saldo after a payment: the drawer is named once, where the next one is typed", () => {
    io.answer = { n: 1, ok: "Diterima.", receipt: ID, drawer: "Dewi" };
    expect(shows[2][1]().split("Uang tunai masuk ke laci Dewi.")).toHaveLength(2);
    expect(text(shows[2][1]())).not.toContain("Uang tunai dari pembayaran tadi"); // the same drawer: said once
  });
});
it("another refusal keeps the choice; an answer without drawers to choose from ends the question", () => {
  const chosen = { drawers, choice: DEWI, asked: 1 };
  expect(after(chosen, {})).toEqual(chosen);
  expect(after(chosen, { drawers: [] })).toMatchObject({ drawers: [], choice: "" });
});
it("a payment without cash asks which drawer the shift goes on with, and says nothing of cash", () => {
  io.answer = { n: 0, drawers, shift: true };
  expect(text(bill("transfer"))).toContain("Shift Anda memakai laci mana?");
  expect(bill("transfer")).not.toContain("Uang tunai ini");
  expect(bill("transfer")).toMatch(/<input type="hidden" name="drawer" value=""\/>/);
});
it("asked without cash, then switched to cash: the short list is gone, and the form says that nothing is chosen for the cash", () => {
  io.answer = { n: 0, drawers, shift: true };
  const out = bill("cash");
  expect(text(out)).not.toContain("Laci Dewi"); expect(text(out)).not.toContain("laci mana?");
  expect(out).toMatch(/<input type="hidden" name="drawer" value=""\/>/);
  const chosen = { drawers, choice: DEWI, asked: 1, shift: true };
  expect(after(chosen, { drawers, shift: false })).toMatchObject({ choice: "" }); // the answer of one question is not the answer of the other
  expect(after(chosen, { drawers, shift: true })).toMatchObject({ choice: DEWI });
});
it("an undivided drawer that comes into the open shift is told on the receipt, without a word of opening", () => {
  io.answer = { n: 1, ok: "Diterima.", receipt: ID, opened: { shift: ID, amount: 0, joined: true, undivided: { shift: ID, counted: 200_000, blocked: null } } };
  expect(text(bill())).toContain("Shift Anda melanjutkan laci Anda yang belum dibagi, hitungan terakhir Rp200.000. Bagi uangnya dulu, baru hitung laci yang sekarang. Bagi Uang Lihat Shift");
  expect(text(bill())).not.toContain("membuka shift");
});
it("a bill paid by card carries no question, also when one was asked for cash before", () => {
  io.answer = { n: 0, drawers };
  expect(bill("edc")).not.toContain('name="drawer"');
});

describe("Buka Kasir", () => {
  const f = (id: string, own: boolean, who: string) => ({ branch_id: ID, id, own, left: 500_000, who, label: `${own ? "Laci saya" : `Ditinggalkan ${who}`}, Jumat 21.15, Rp500.000` });
  const open = (list: ReturnType<typeof f>[]) => html(h(OpenForm, { ctx, branches: null, hint: "auto", drawers: list, waiting: list.length === 1 ? [{ branch_id: ID, left: 500_000, added: 0, from_cashier: "Nia", own: list[0].own }] : [] }));
  it("no float or the own one: the form of before, and no drawer is sent", () => {
    for (const list of [[], [f("a", true, "Sari")]]) expect(open(list)).not.toContain('name="drawer"');
    expect(text(open([f("a", true, "Sari")]))).toContain("Shift sebelumnya meninggalkan Rp500.000");
    const last = open([{ ...f("a", true, "Sari"), id: `last:${ID}` }]); // counted and not divided yet, and nothing else to choose
    expect(last).not.toContain('name="drawer"');
    expect(text(last)).toContain("Hitungan terakhir Anda Rp500.000. Hitung dulu, lalu isi jumlah yang benar ada di laci.");
  });
  it("one of a colleague, or several: the field, nothing chosen, the amount empty", () => {
    for (const list of [[f("b", false, "Nia")], [f("a", true, "Sari"), f("b", false, "Nia"), f("c", false, "Dewi")]]) {
      const out = open(list);
      expect(text(out)).toContain("Laci yang dipakai");
      expect(out).toMatch(/<input[^>]*name="drawer"[^>]*value=""/);
      expect(text(out)).toContain("Pilih laci dulu, lalu hitung uangnya.");
      expect(out).toMatch(/name="opening_float"[^>]*value=""/);
    }
  });
  it("another branch: what was chosen for the first one is no choice there", () => {
    const [A, B] = ["branch-a", "branch-b"];
    const at = (branch_id: string, id: string) => ({ ...f(id, false, "Nia"), branch_id });
    io.kept = [];
    const show = () => { io.calls = 0; html(h(OpenForm, { ctx, branches: [{ id: A, name: "A" }, { id: B, name: "B" }], hint: "own", drawers: [at(A, "a1"), at(B, "b1")], waiting: [] })); };
    const choose = (name: string, value: string) => { io.selects[name].onChange!({ target: { value } }); show(); };
    show(); choose("branch", A); choose("drawer", "own");
    expect(io.selects.drawer.value).toBe("own");
    choose("branch", B);
    expect([io.selects.branch.value, io.selects.drawer.value]).toEqual([B, ""]);
  });
  it("the help follows the choice, and a drawer somebody else took is no choice any more", () => {
    io.answer = { n: 1, values: { drawer: "b", opening_float: "480.000" } };
    expect(text(open([f("b", false, "Nia"), f("c", false, "Dewi")]))).toContain("Nia meninggalkan Rp500.000. Hitung dulu, lalu isi jumlah yang benar ada di laci.");
    const gone = open([f("c", false, "Dewi")]);
    expect(gone).toMatch(/<input[^>]*name="drawer"[^>]*value=""/);
    expect(gone).toContain('value="480.000"');
  });
});

describe("the words", () => {
  const now = new Date("2026-12-28T02:45:00Z"); // Monday 09.45 in Jakarta
  it("the time of a drawer: today, this week, before that, in the zone of the branch", () => {
    expect(drawerTime("2026-12-28T01:55:00Z", "Asia/Jakarta", now)).toBe("08.55");
    expect(drawerTime("2026-12-25T14:15:00Z", "Asia/Jakarta", now)).toBe("Jumat 21.15");
    expect(drawerTime("2026-12-25T14:15:00Z", "Asia/Jayapura", now)).toBe("Jumat 23.15");
    expect(drawerTime("2026-12-20T14:15:00Z", "Asia/Jakarta", now)).toBe("20 Des 2026 21.15");
  });
  it("a colleague is called by the full name, the same one in the question, in Buka Kasir and on the receipt", () => {
    expect(floatName({ own: false, from_cashier: "Dewi Lestari (FO/Kasir Kemang)", handed_at: "2026-12-25T14:15:00Z", left: 500_000 }, "Asia/Jakarta", now)).toBe("Ditinggalkan Dewi Lestari, Jumat 21.15, Rp500.000");
    expect(floatName({ own: true, from_cashier: "Sari", handed_at: "2026-12-25T14:15:00Z", left: 500_000 }, "Asia/Jakarta", now)).toBe("Laci saya, Jumat 21.15, Rp500.000");
    io.answer = { n: 1, ok: "Diterima.", receipt: ID, taken: { shift: ID, amount: 500_000, from: "Dewi Lestari (FO/Kasir Kemang)", joined: true } };
    expect(text(bill())).toContain("Shift Anda melanjutkan laci Dewi Lestari dengan uang Rp500.000.");
  });
  it("a drawer that is not divided yet: what was counted, what comes first and who does it, on the receipt instead of an opening amount of nothing", () => {
    const u = (blocked: "recount" | "second" | "role" | null) => ({ shift: ID, counted: 200_000, blocked });
    io.answer = { n: 1, ok: "Diterima.", receipt: ID, opened: { shift: ID, amount: 0, undivided: u(null) } };
    const out = text(bill());
    expect(out).toContain("Pembayaran ini membuka shift atas nama Anda. Shift ini melanjutkan laci Anda yang belum dibagi, hitungan terakhir Rp200.000. Bagi uangnya dulu, baru hitung laci yang sekarang. Bagi Uang Lihat Shift");
    expect(out).not.toContain("modal awal Rp0");
    expect([null, "recount", "second", "role"].map((b) => undividedWay(u(b as never)))).toEqual(["Bagi Uang", "Hitung Ulang", null, null]);
    expect(undividedText(u("role"), "Ani Lestari (FO)")).toBe("melanjutkan laci Ani Lestari yang belum dibagi, hitungan terakhir Rp200.000. Kasir pemilik laci, manajer cabang, atau Owner membagi uangnya dulu.");
    io.answer = { n: 1, ok: "Diterima.", receipt: ID, opened: { shift: ID, amount: 0, undivided: null } };
    expect(text(bill())).toContain("membuka shift atas nama Anda dengan modal awal Rp0.");
  });
  it("a float chosen later and money divided late are told apart", () => {
    const c = { float: null, filled: 0, late_float: 500_000 };
    expect(floatText({ ...c, late_from: "Nia (FO)", late_after: true } as never)).toBe("Rp500.000 dari Nia, dilanjutkan setelah shift ini dibuka");
    expect(floatText({ ...c, late_from: "Nia", late_after: false } as never)).toBe("Rp500.000 tetap di laci dari shift sebelumnya, dibagi setelah shift ini dibuka");
  });
});
