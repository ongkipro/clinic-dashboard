// The forms of 0228 by behaviour: a refusal keeps what was typed; the key stays before and after an unknown outcome and moves after an answer of
// the database (HYG-AUDIT-95/96); Tambah Lead asks before it writes down somebody who asked to be removed. Context, pool and modules stubbed.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommandError } from "../../src/lib/command";

const m = vi.hoisted(() => ({ ask: vi.fn(), decide: vi.fn(), removed: vi.fn(), expire: vi.fn(), lead: vi.fn(), approve: vi.fn(), open: vi.fn(), stale: vi.fn(() => false) }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn((to: string) => { throw new Error(`redirect ${to}`); }) }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: vi.fn(async () => ({ kind: "ok", active: { context: { actingRole: "owner" } } })), appPool: vi.fn(async () => ({})) }));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: m.stale }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/privacy/contacts/contacts", () => ({ requestContactClearing: m.ask, decideContact: m.decide, askedToBeRemoved: m.removed, clearExpired: m.expire }));
vi.mock("../../src/modules/privacy/copy-tasks", () => ({ approveCopyTask: m.approve, openTaskCopy: m.open }));
vi.mock("../../src/modules/crm/leads/leads", () => ({ createLead: m.lead, saveCampaign: vi.fn(), setLeadStage: vi.fn(), updateLead: vi.fn() }));

const { askContactAction, decideContactAction } = await import("../../src/app/(app)/privasi/calon-pasien/actions");
const { expireAction } = await import("../../src/app/(app)/privasi/lewat-masa-simpan/actions");
const { createLeadAction } = await import("../../src/app/(app)/lead/actions");
const { approveCopyAction } = await import("../../src/app/(app)/salinan-rekam-medis/actions");
const { GET, POST } = await import("../../src/app/(app)/salinan-rekam-medis/[id]/berkas/route");
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const refused = (reason: string) => Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason });
const ID = randomUUID();
beforeEach(() => { for (const f of Object.values(m)) f.mockReset(); m.stale.mockReturnValue(false); });

describe("the forms of Permintaan Calon Pasien", () => {
  it("passes a request on: the time is Jakarta time, a future time and a double click are answered", async () => {
    const key = randomUUID();
    const typed = { key, kind: "erase", lead: ID, asked_at: "2026-12-20T09:30" };
    const late = await askContactAction({ n: 1 }, form({ ...typed, asked_at: "2099-01-01T09:30" }));
    expect([late.n, late.values?.kind]).toEqual([1, "erase"]);
    expect(m.ask).not.toHaveBeenCalled();
    m.ask.mockRejectedValueOnce(new Error("connection lost"));
    const unknown = await askContactAction({ n: 1 }, form(typed));
    expect(unknown.n).toBe(1); // the same key again
    m.ask.mockRejectedValueOnce(refused("contact_is_patient"));
    const patient = await askContactAction(unknown, form(typed));
    expect(patient.error).toContain("Permintaan Data Pasien");
    expect(patient.n).toBe(2);
    m.ask.mockResolvedValueOnce(ID);
    expect((await askContactAction(patient, form(typed))).ok).toContain("3×24 jam");
    expect(m.ask.mock.calls.at(-1)!.slice(1)).toEqual([key, { kind: "erase", leadId: ID, askedAt: new Date("2026-12-20T02:30:00Z") }]);
  });

  it("clears only with a checked number, a told person and nothing open, and keeps the answers on a refusal", async () => {
    const typed = { key: randomUUID(), id: ID, state: "cleared", method: "call_back", told: "phone" };
    const s = await decideContactAction({}, form(typed));
    expect(s.error).toContain("sengketa");
    expect(s.values).toMatchObject({ method: "call_back", told: "phone" });
    expect((await decideContactAction({}, form({ ...typed, state: "held", reason_held: "withdrawn" }))).error).toBe("Pilih alasannya.");
    expect(m.decide).not.toHaveBeenCalled();
    m.stale.mockReturnValueOnce(true);
    expect((await decideContactAction({}, form({ ...typed, nothing_open: "on" }))).error).toBe("stale");
    m.decide.mockResolvedValueOnce("cleared");
    await expect(decideContactAction({}, form({ ...typed, nothing_open: "on" }))).rejects.toThrow(`redirect /privasi/calon-pasien/${ID}?ok=cleared`);
  });
});

it("Lewat Masa Simpan: what is not checked or not told is refused before the database, a refusal keeps the answers, and the switch is said in words", async () => {
  const typed = { key: randomUUID(), conversation: ID, told: "phone" };
  expect((await expireAction({ n: 2 }, form(typed)))).toMatchObject({ n: 2, values: { told: "phone" }, error: expect.stringContaining("sengketa") });
  expect((await expireAction({}, form({ ...typed, told: "", nothing_open: "on" }))).error).toBe("Pilih lewat apa orangnya sudah dikabari.");
  expect((await expireAction({}, form({ ...typed, lead: ID, nothing_open: "on" }))).error).toContain("tidak ditemukan");
  m.stale.mockReturnValueOnce(true); // the clinic or role was switched in another tab
  expect((await expireAction({}, form({ ...typed, nothing_open: "on" }))).error).toBe("stale");
  expect(m.expire).not.toHaveBeenCalled();
  m.expire.mockRejectedValueOnce(Object.assign(new CommandError("ERR_GATE_CLOSED"), { reason: "clearing_off" }));
  expect(await expireAction({ n: 1 }, form({ ...typed, nothing_open: "on" }))).toMatchObject({ error: "Penghapusan berkala belum aktif, jadi tidak ada yang dihapus.", values: { told: "phone", nothing_open: "on" } });
  m.expire.mockRejectedValueOnce(new Error("connection lost"));
  expect((await expireAction({ n: 1 }, form({ ...typed, nothing_open: "on" }))).n).toBe(1); // the same key again
  m.expire.mockResolvedValueOnce(ID);
  await expect(expireAction({}, form({ ...typed, nothing_open: "on" }))).rejects.toThrow("redirect /privasi/lewat-masa-simpan?ok=1");
  expect(m.expire.mock.calls.at(-1)!.slice(1)).toEqual([typed.key, { conversationId: ID, told: "phone", nothingOpen: true }]);
});

it("Tambah Lead asks first when the owner of the number asked to be removed", async () => {
  const typed = { key: randomUUID(), source: "phone", contact_name: "Budi Sintetis", contact_phone: "+6281234567890" };
  m.removed.mockResolvedValue(true);
  const s = await createLeadAction({}, form(typed));
  expect(s.error).toContain("meminta datanya dihapus");
  expect(s.values).toMatchObject({ removed: "1", contact_name: "Budi Sintetis" });
  expect(m.lead).not.toHaveBeenCalled();
  m.lead.mockResolvedValue({ leadId: ID });
  await expect(createLeadAction(s, form({ ...typed, came_back: "on" }))).rejects.toThrow(`redirect /lead/${ID}?ok=created`);
});

it("a copy is approved once, and a newer copy is said in words", async () => {
  const typed = { key: randomUUID(), task: ID, copy: ID };
  m.approve.mockRejectedValueOnce(refused("copy_changed"));
  expect((await approveCopyAction({}, form(typed))).error).toContain("lebih baru");
  m.approve.mockResolvedValueOnce(ID);
  await expect(approveCopyAction({}, form(typed))).rejects.toThrow("redirect /salinan-rekam-medis?ok=1");
});

it("the file of a copy task: POST from the own page only, never cached, and a refusal is said in words", async () => {
  const ask = (origin: string | null, id: string = ID) => POST(new Request("http://klinik.test/x", { method: "POST", body: form({}), headers: { host: "klinik.test", ...(origin && { origin }) } }), { params: Promise.resolve({ id }) } as never);
  m.open.mockResolvedValue(Buffer.from("%PDF-1.4"));
  for (const o of [null, "null", "http://lain.test"]) expect((await ask(o)).status, String(o)).toBe(403);
  expect((await GET()).status).toBe(405);
  expect((await ask("http://klinik.test", "x")).status).toBe(404);
  m.stale.mockReturnValueOnce(true);
  expect((await ask("http://klinik.test")).status).toBe(409);
  expect(m.open).not.toHaveBeenCalled();
  const ok = await ask("http://klinik.test");
  expect([ok.status, ok.headers.get("content-type"), ok.headers.get("cache-control")]).toEqual([200, "application/pdf", "private, no-store"]);
  m.open.mockRejectedValueOnce(refused("copy_outdated"));
  expect((await (await ask("http://klinik.test")).json()).message).toContain("salinan baru");
});
