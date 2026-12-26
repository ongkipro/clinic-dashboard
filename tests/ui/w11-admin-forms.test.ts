// HYG-AUDIT-49 (w11-admin): the one-click destructive or irreversible admin controls ask first, naming what they act on (Terbitkan
// Versi Baru: purpose and the version it becomes; Tutup Kebocoran; Cabut Sesi / Cabut Semua Sesi; undangan Batalkan; Akhiri {tugas}
// says the holder is signed out; harga cabang Batalkan names branch, price and date; libur Hapus names the date and warns about bookings),
// and Simpan Target shows its success after the form closes. Rendered on the server with useActionState stubbed (no DOM library in this
// repo) and ConfirmSubmit replaced by a recorder, as tests/klinis/w8-forms.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const answer = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  return { ...r, useActionState: () => [answer.current, () => undefined, false] };
});
const asked = vi.hoisted(() => ({ calls: [] as { label: string; ask: unknown }[] }));
vi.mock("../../src/app/(app)/kasir/confirm", async () => {
  const { createElement: h } = await import("react");
  return { ConfirmSubmit: (p: { label: string; ask: unknown }) => { asked.calls.push(p); return h("button", { type: "submit" }, p.label); } };
});
vi.mock("../../src/modules/org/staff/actions", () => ({
  assignRoleAction: vi.fn(), cancelInviteAction: vi.fn(), decideRoleRequestAction: vi.fn(), dutyAction: vi.fn(), endMembershipAction: vi.fn(),
  inviteAction: vi.fn(), removeRoleAction: vi.fn(), revokeSessionAction: vi.fn(),
}));
vi.mock("../../src/app/(app)/privasi/actions", () => ({
  assessAction: vi.fn(), closeAction: vi.fn(), concludeAction: vi.fn(), noticeAction: vi.fn(), processorAction: vi.fn(), processorActiveAction: vi.fn(),
  publishTextAction: vi.fn(), recordBreachAction: vi.fn(),
}));
vi.mock("../../src/app/(app)/katalog/harga-cabang/actions", () => ({ cancelPriceAction: vi.fn(), setPriceAction: vi.fn() }));
vi.mock("../../src/app/(app)/pengaturan/cabang/actions", () => ({
  activeAction: vi.fn(), addClosureAction: vi.fn(), createBranchAction: vi.fn(), deviceAction: vi.fn(), hoursAction: vi.fn(), profileAction: vi.fn(),
  removeClosureAction: vi.fn(), roomAction: vi.fn(), servicesAction: vi.fn(),
}));
vi.mock("../../src/app/(app)/staf/target/actions", () => ({ setTargetAction: vi.fn() }));

const staf = await import("../../src/app/(app)/staf/forms");
const { Drawer } = await import("../../src/components/ui/drawer");
const privasi = await import("../../src/app/(app)/privasi/forms");
const { CancelScheduled } = await import("../../src/app/(app)/katalog/harga-cabang/forms");
const { RemoveClosure } = await import("../../src/app/(app)/pengaturan/cabang/forms");
const { SetTargetForm } = await import("../../src/app/(app)/staf/target/forms");

const ctx = { tenantId: "00000000-0000-7000-8000-0000000000aa", actingRole: "owner", branchId: "00000000-0000-7000-8000-0000000000bb" } as never;
const ID = "00000000-0000-7000-8000-0000000000c1";
const render = (c: unknown, p: Record<string, unknown>) => {
  asked.calls = [];
  return renderToStaticMarkup(createElement(c as never, p as never));
};
const only = () => {
  expect(asked.calls).toHaveLength(1);
  return asked.calls[0];
};
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

describe("staf and pengguna-akses ask first", () => {
  it("undangan Batalkan names the invitee", () => {
    answer.current = {};
    render(staf.CancelInvite, { id: ID, name: "Dewi FO", ctx });
    expect(only()).toMatchObject({ label: "Batalkan", ask: expect.stringMatching(/^Batalkan undangan untuk Dewi FO\?/) });
  });
  it("Cabut Sesi / Cabut Semua Sesi ask the question the page gives", () => {
    answer.current = {};
    render(staf.RevokeSession, { staffId: ID, label: "Cabut Semua Sesi", ask: "Cabut semua sesi Dewi?", ctx });
    expect(only()).toEqual(expect.objectContaining({ label: "Cabut Semua Sesi", ask: "Cabut semua sesi Dewi?" }));
  });
  it("Akhiri {tugas} says the holder is signed out; Tugaskan posts at once", () => {
    answer.current = {};
    render(staf.DutyToggle, { staffId: ID, name: "Rina AP", duty: "data_protection", assigned: true, label: "Pelindungan data", ctx });
    const c = only();
    expect(c.label).toBe("Akhiri Pelindungan data");
    expect(c.ask).toMatch(/Rina AP/);
    expect(c.ask).toMatch(/sesi .* dicabut/);
    const html = render(staf.DutyToggle, { staffId: ID, name: "Rina AP", duty: "data_protection", assigned: false, label: "Pelindungan data", ctx });
    expect(asked.calls).toHaveLength(0);
    expect(html).toContain("Tugaskan Pelindungan data");
  });
});

describe("privasi asks first", () => {
  it("Terbitkan Versi Baru names the purpose and the version it becomes (latest + 1; 1 for a purpose with none)", () => {
    answer.current = {};
    const Sheet = (p: object) => createElement(Drawer, { open: true }, createElement(privasi.PublishTextForm, p as never));
    render(Sheet, { ctx, latest: { care_notice: 3 }, s: {}, act: () => undefined, pending: false, hidden: null }); // the content of PublishText's sheet
    const ask = only().ask as (f: FormData) => string;
    expect(ask(fd({ purpose: "care_notice", body: "x" }))).toMatch(/^Terbitkan Layanan & rekam medis versi 4\?/);
    expect(ask(fd({ purpose: "marketing_wa", body: "x" }))).toMatch(/^Terbitkan Pesan promo WhatsApp versi 1\?/);
  });
  it("Tutup Kebocoran asks, naming the breach", () => {
    answer.current = {};
    render(privasi.BreachStep, { ctx, id: ID, state: "notified", label: "kebocoran 1 Des 2026" });
    expect(only()).toMatchObject({ label: "Tutup Kebocoran", ask: expect.stringMatching(/^Tutup kebocoran 1 Des 2026\?/) });
  });
});

describe("a breach shows one next step (S-people-8)", () => {
  const buttons = (state: string, more: object) => {
    answer.current = {};
    const html = render(privasi.BreachStep, { ctx, id: ID, state, label: "kebocoran 1 Des 2026", ...more });
    return [...html.matchAll(/<(?:a|button)\b[^>]*?data-variant="([^"]+)"[^>]*>(.*?)<\/(?:a|button)>/g)].map((m) => [m[1], m[2].replace(/<[^>]+>/g, "")]).filter(([, t]) => t);
  };
  it("open: judge it; assessed: the letter first, Tandai Diberitahukan only once a notice is on record", () => {
    expect(buttons("open", { urgent: true })).toEqual([["default", "Tandai Sudah Dinilai"]]);
    expect(buttons("assessed", { urgent: true })).toEqual([["default", "Buat Surat"], ["outline", "Tambah Pemberitahuan"]]);
    expect(buttons("assessed", { urgent: true, notices: 1 })).toEqual([["default", "Tandai Diberitahukan"], ["outline", "Tambah Pemberitahuan"]]);
  });
  it("a breach that is not the most urgent one has no filled button", () => {
    for (const s of ["open", "assessed", "notified", "not_notifiable", "closed"]) expect(buttons(s, { notices: 1 }).filter(([v]) => v === "default"), s).toEqual([]);
  });
});

describe("katalog and pengaturan ask first", () => {
  it("harga cabang Batalkan names branch, price and date", () => {
    answer.current = { n: 0 };
    render(CancelScheduled, { ctx, itemId: ID, id: ID, label: "Cabang Makassar: Rp350.000 mulai 12 Des 2026" });
    expect(only().ask).toMatch(/^Batalkan jadwal harga Cabang Makassar: Rp350\.000 mulai 12 Des 2026\?/);
  });
  it("libur Hapus names the date and warns that bookings may land on it", () => {
    answer.current = {};
    render(RemoveClosure, { ctx, branch: ID, id: ID, label: "Sen, 15 Des 2026" });
    const c = only();
    expect(c.ask).toMatch(/^Hapus libur Sen, 15 Des 2026\?/);
    expect(c.ask).toMatch(/booking/);
  });
});

describe("Simpan Target feedback", () => {
  it("after a save the form is closed and shows the success", () => {
    answer.current = { ok: "Target disimpan.", n: 1 };
    const html = render(SetTargetForm, { ctx, staffId: ID, staffName: "Sari BC", period: "2026-12", current: { closing: 1, plans: null } });
    expect(html).toContain('role="status"');
    expect(html).toContain("Target disimpan.");
    expect(html).toContain("Ubah Target");
    expect(html).not.toContain("Simpan Target");
  });
});
