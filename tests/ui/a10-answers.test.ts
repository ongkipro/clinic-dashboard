// A10 (save and refuse), the faults of single pages: a refusal names the field and says what it takes, and the one-time link of an invitation is the main thing
// after it. Forms are rendered on the server with the answer of their action given (no DOM library here); the actions run with the request and database replaced.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommandError } from "../../src/lib/command";
import { renderedContext } from "../../src/modules/org/context/context";

const io = vi.hoisted(() => ({ ctx: null as unknown, tenant: vi.fn(), answers: {} as Record<string, object>, kept: {} as object, slots: null as null | unknown[], at: 0, ask: null as null | ((f: FormData) => string | null) }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`to ${to}`); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  // `slots`: the states of one component survive from one render to the next, as in the browser
  const useState = (init: unknown) => {
    const real = r.useState(init);
    if (!io.slots) return real;
    const i = io.at++, all = io.slots;
    if (!(i in all)) all[i] = real[0];
    return [all[i], (v: unknown) => { all[i] = typeof v === "function" ? (v as (x: unknown) => unknown)(all[i]) : v; }];
  };
  // an inline wrapper has no name: useKept of the invitation sheets, whose state is { answer, typed }
  return { ...r, useState, useActionState: (run: { name: string }) => [run.name ? io.answers[run.name] ?? {} : { answer: {}, ...io.kept }, () => undefined, false] };
});
vi.mock("../../src/app/(app)/kasir/confirm", async () => {
  const { createElement: h } = await import("react");
  return { ConfirmSubmit: (p: { label: string; ask: typeof io.ask }) => { io.ask = p.ask; return h("button", { type: "submit" }, p.label); } };
});
vi.mock("../../src/components/ui/drawer", async () => {
  const { createElement: h, Fragment } = await import("react");
  const show = ({ children }: { children?: React.ReactNode }) => h(Fragment, null, children);
  return Object.fromEntries(["Drawer", "DrawerClose", "DrawerContent", "DrawerDescription", "DrawerFooter", "DrawerHeader", "DrawerTitle", "DrawerTrigger"].map((k) => [k, show]));
});
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: io.ctx, clinic: { name: "Klinik Uji" } } }), appPool: async () => ({}) }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<typeof import("../../src/db/rls/context")>()), withTenantContext: io.tenant }));

const U = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const active = { tenantId: U(1), actingRole: "manager", activeBranchId: U(2), staffId: U(3) } as never;
io.ctx = active;
const ctx = renderedContext(active);
const post = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: ctx.t, ctx_r: ctx.r, ctx_b: ctx.b, key: U(9), ...o })) for (const x of [v].flat()) f.append(k, x);
  return f;
};
type Answer = { error?: string; fields?: Record<string, string>; link?: string };
const send = async (action: unknown, o: Record<string, string | string[]>) => (action as (p: object, f: FormData) => Promise<Answer>)({}, post(o));
const html = (c: unknown, p: object) => renderToStaticMarkup(createElement(c as never, { ctx, ...p } as never));
/** The sentence under the control of this name, read by its own description. */
const under = (page: string, name: string) => {
  const tag = page.match(new RegExp(`<[a-z]+ [^>]*name="${name}"[^>]*>`))?.[0] ?? "";
  const id = /aria-invalid="true"/.test(tag) && tag.match(/aria-describedby="([^" ]+)/)?.[1];
  return id ? page.split(`id="${id}"`)[1]?.split("</p>")[0].replace(/^[^>]*>/, "").replace(/<[^>]*>/g, "") : undefined;
};

const staff = await import("../../src/modules/org/staff/actions");
const { InviteSheet } = await import("../../src/app/(app)/staf/forms");
const buying = await import("../../src/app/(app)/pembelian/actions");
const { PayForm } = await import("../../src/app/(app)/pembelian/forms");
const { rescheduleAction } = await import("../../src/app/(app)/jadwal/actions");
const { askAction } = await import("../../src/app/(app)/stok/permintaan/actions");
const { AskForm } = await import("../../src/app/(app)/stok/permintaan/forms");
const { recordAction } = await import("../../src/app/(app)/keuangan/biaya/actions");
const { refundAction } = await import("../../src/app/(app)/piutang/actions");
const { issueAction } = await import("../../src/app/(app)/kasir/actions");
const { DiscountWhyFields, NO_WHY } = await import("../../src/app/(app)/kasir/discount-why");
const pharmacy = await import("../../src/app/(app)/apotek/actions");
const { ReceiverFields } = await import("../../src/app/(app)/apotek/receiver");

beforeEach(() => {
  io.tenant.mockReset();
  Object.assign(io, { answers: {}, kept: {}, slots: null, at: 0, ask: null });
});

describe("Undang Staf (A10-08, A10-13)", () => {
  const sheet = { roles: [{ value: "nurse", label: "Perawat", branch: true }], branches: [{ id: U(5), name: "Kemang" }, { id: U(6), name: "Menteng" }] };
  it("names every wrong field at once, each with its own sentence", async () => {
    const r = await send(staff.inviteAction, { name: "A", email: "salah", phone: "12" });
    expect(Object.keys(r.fields!)).toEqual(["name", "email", "phone", "roles"]);
    expect(new Set(Object.values(r.fields!)).size).toBe(4);
    expect(r.fields!.name).toMatch(/2 huruf/);
    expect((await send(staff.inviteAction, { name: "Sari", email: "sari@klinik.test", roles: "nurse" })).fields).toEqual({ branches: "Pilih minimal satu cabang untuk peran ini." });
    expect(io.tenant).not.toHaveBeenCalled();
  });
  it("shows the refusal above the fields and each sentence at its own field", () => {
    const fields = { name: "Kalimat nama.", email: "Kalimat email.", roles: "Kalimat peran.", branches: "Kalimat cabang." };
    io.kept = { answer: { error: "Undangan belum dibuat.", fields } };
    const page = html(InviteSheet, sheet);
    expect([under(page, "name"), under(page, "email")]).toEqual(["Kalimat nama.", "Kalimat email."]);
    expect(page.indexOf('data-slot="form-error"')).toBeLessThan(page.indexOf('name="name"'));
    for (const [group, said] of [["Peran", "Kalimat peran."], ["Cabang (untuk peran cabang)", "Kalimat cabang."]]) {
      const box = page.split("<fieldset").find((x) => x.includes(`>${group}</legend>`))!;
      expect(box).toContain(`>${said}</p>`);
      expect(box.slice(0, box.indexOf(">"))).toContain(`aria-describedby="${box.match(/<p id="([^"]+)"/)![1]}"`);
    }
  });
  it("shows only the link after an invitation, and the way to the next one", () => {
    io.kept = { answer: { ok: "Undangan dibuat.", link: "https://contoh.test/undangan", message: "Halo" } };
    const page = html(InviteSheet, sheet);
    expect(page).toContain("Salin Pesan");
    expect(page).toContain("Undang Orang Lain");
    expect(page).not.toMatch(/name="(name|email|phone|roles|branches)"/);
    expect(page).not.toContain("Buat Undangan");
  });
});

describe("Bayar Faktur (A10-11)", () => {
  it("the old refusal goes once a new question is open", () => {
    io.answers.payAction = { error: "Jumlah bayar belum benar.", n: 0 };
    io.slots = [];
    const draw = () => { io.at = 0; return html(PayForm, { branch: null, invoice: U(4), supplier: U(5), outstanding: 100_000, today: "2026-12-26" }); };
    expect(draw()).toContain("Jumlah bayar belum benar.");
    expect(io.ask!(post({ amount: "100.000" }))).toBeNull();
    expect(draw()).toContain("Jumlah bayar belum benar.");
    expect(io.ask!(post({ amount: "250.000" }))).toMatch(/lebih besar dari sisa/);
    expect(draw()).not.toContain("Jumlah bayar belum benar.");
  });
});

describe("a refusal says what the field takes", () => {
  it("Ubah Jadwal without an hour asks for one, and does not call a chosen hour wrong (A10-12)", async () => {
    expect((await send(rescheduleAction, { id: U(4), start: "" })).fields).toEqual({ start: "Pilih jam yang tersedia." });
    expect((await send(rescheduleAction, { id: U(4), start: "besok" })).fields!.start).toMatch(/tidak bisa dipilih/);
  });
  it("Minta Barang marks each line whose amount is wrong (A10-15)", async () => {
    const r = await send(askAction, { [`q:${U(11)}`]: "2", [`q:${U(12)}`]: "0", [`q:${U(13)}`]: "", to: "pembelian" });
    expect(Object.keys(r.fields!)).toEqual([`q:${U(12)}`, `q:${U(13)}`]);
    expect(r.fields![`q:${U(12)}`]).toMatch(/lebih dari 0/);
    io.answers.askAction = r;
    const page = html(AskForm, { elsewhere: { items: [{ id: U(12), name: "Serum", unit: "pcs", here: 0 }], stock: [], branches: [] }, start: [{ itemId: U(12), quantity: 0 }] });
    expect(under(page, `q:${U(12)}`)).toMatch(/lebih dari 0/);
  });
  it("Terima Barang marks the line that is more than ordered (A10-16)", async () => {
    io.tenant.mockRejectedValueOnce(new CommandError("ERR_INVALID_INPUT", "more_than_ordered"))
      .mockResolvedValueOnce({ lines: [{ item_id: U(11), ordered: 10, received: 0, active: true }, { item_id: U(12), ordered: 10, received: 8, active: true }] });
    const line = (i: number, item: string, qty: string) => ({ [`item:${i}`]: item, [`qty:${i}`]: qty, [`batch:${i}`]: `B${i}`, [`expiry:${i}`]: "2028-01-01" });
    const r = await send(buying.receiveAction, { supplier: U(4), po: U(5), ...line(0, U(11), "10"), ...line(1, U(12), "5") });
    expect(r.fields).toEqual({ "qty:1": r.error });
  });
  it("Catat Biaya above the petty cash marks the amount (A10-16)", async () => {
    io.tenant.mockRejectedValueOnce(new CommandError("ERR_INVALID_INPUT", "above_petty"));
    const f = { category: U(4), date: "2026-12-26", amount: "900.000", funding: "bank", description: "Beli galon" };
    const r = await send(recordAction, f);
    expect(r.error).toMatch(/melebihi saldo kas kecil/);
    expect(r.fields).toEqual({ amount: r.error });
  });
  it("a refund that is no whole rupiah, and one above what is left, are said at the amount (A10-17)", async () => {
    const f = { line: U(4), cause: "patient", destination: "balance", reason: "Batal datang" };
    const [none, half] = [await send(refundAction, { ...f, amount: "" }), await send(refundAction, { ...f, amount: "50.5" })];
    expect(none.fields!.amount).toBe("Isi jumlah refund.");
    expect(half.fields!.amount).toMatch(/rupiah bulat/);
    io.tenant.mockRejectedValueOnce(new CommandError("ERR_INVALID_INPUT", "refund_above_paid"));
    const above = await send(refundAction, { ...f, amount: "900.000" });
    expect(above.fields).toEqual({ amount: above.error });
  });
  it("a discount without its reason is marked at the reason (A10-17)", async () => {
    const r = await send(issueAction, { "item:0": U(4), "qty:0": "1", "disc:0": "10.000", "why:0": "" });
    expect(r.fields).toEqual({ "why:0": r.error });
    const page = html(DiscountWhyFields, { tz: "Asia/Jakarta", i: 0, name: "Facial", why: NO_WHY, full: false, visit: true, originals: [], onChange: () => {}, wrong: r.fields });
    expect(page).toContain(r.error);
  });
  it("who takes the medicine: only the wrong one of the three is named (A10-18)", async () => {
    const f = { dispensing: U(4), asked: "identity", "c:identity": "on" };
    const nobody = await send(pharmacy.handOverAction, { ...f, relation: "kurir", receiver: "" });
    expect(Object.keys(nobody.fields!)).toEqual(["receiver"]);
    const number = await send(pharmacy.handOverAction, { ...f, relation: "kurir", receiver: "JNE, Budi", reference: "12" });
    expect(Object.keys(number.fields!)).toEqual(["reference"]);
    expect(number.error).toMatch(/karakter/);
    expect(Object.keys((await send(pharmacy.handOverAction, { ...f, relation: "", receiver: "Budi" })).fields!)).toEqual(["relation"]);
    expect(under(html(ReceiverFields, { value: { relation: "kurir", name: "JNE, Budi", reference: "12" }, change: () => {}, wrong: number.fields }), "reference")).toBe(number.error);
  });
  it("a note too short for the unticked check says how long it must be (A10-20)", async () => {
    const r = await send(pharmacy.handOverAction, { dispensing: U(4), asked: "identity", note: "ok" });
    expect(r.error).toMatch(/3 huruf/);
    expect(Object.keys(r.fields!)).toEqual(["note"]);
  });
  it("Buat PO: the price and the amount have their own sentence (A10-23)", async () => {
    const f = { supplier: U(4), "item:0": U(5) };
    const price = await send(buying.poSaveAction, { ...f, "qty:0": "2", "price:0": "" });
    expect([Object.keys(price.fields!), /harga satuan/i.test(price.error!), /jumlah/i.test(price.error!)]).toEqual([["price:0"], true, false]);
    const qty = await send(buying.poSaveAction, { ...f, "qty:0": "-2", "price:0": "1000" });
    expect([Object.keys(qty.fields!), /lebih dari 0/.test(qty.error!), /harga/i.test(qty.error!)]).toEqual([["qty:0"], true, false]);
  });
});
