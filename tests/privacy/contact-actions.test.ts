// The forms of 0228 by behaviour: a refusal keeps what was typed; the key stays before and after an unknown outcome and moves after an answer of
// the database (HYG-AUDIT-95/96); Tambah Lead asks before it writes down somebody who asked to be removed. Context, pool and modules stubbed.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommandError } from "../../src/lib/command";

const m = vi.hoisted(() => ({ ask: vi.fn(), decide: vi.fn(), removed: vi.fn(), expire: vi.fn(), notice: vi.fn(), rule: vi.fn(), lead: vi.fn(), approve: vi.fn(), open: vi.fn(), stale: vi.fn(() => false) }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: vi.fn((to: string) => { throw new Error(`redirect ${to}`); }) }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: vi.fn(async () => ({ kind: "ok", active: { context: { actingRole: "owner" } } })), appPool: vi.fn(async () => ({})) }));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: m.stale }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/privacy/contacts/contacts", () => ({ requestContactClearing: m.ask, decideContact: m.decide, askedToBeRemoved: m.removed, clearExpired: m.expire, noticeContact: m.notice, setClearingRule: m.rule }));
vi.mock("../../src/modules/privacy/copy-tasks", () => ({ approveCopyTask: m.approve, openTaskCopy: m.open }));
vi.mock("../../src/modules/crm/leads/leads", () => ({ createLead: m.lead, saveCampaign: vi.fn(), setLeadStage: vi.fn(), updateLead: vi.fn() }));

const { askContactAction, decideContactAction } = await import("../../src/app/(app)/privasi/calon-pasien/actions");
const { expireAction, noticeAction, ruleAction } = await import("../../src/app/(app)/privasi/lewat-masa-simpan/actions");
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
    for (const asked_at of ["2026-13-01T10:00", "2026-02-30T10:00", "2026-01-01T25:00", ""]) expect((await askContactAction({}, form({ ...typed, asked_at }))).error, asked_at).toContain("Isi kapan");
    expect(m.ask).not.toHaveBeenCalled();
    m.ask.mockRejectedValueOnce(new Error("connection lost"));
    const unknown = await askContactAction({ n: 1 }, form(typed));
    expect(unknown.n).toBe(1); // the same key again
    m.ask.mockRejectedValueOnce(refused("contact_is_patient"));
    const patient = await askContactAction(unknown, form(typed));
    expect(patient.error).toContain("Permintaan Data");
    expect(patient.n).toBe(2);
    m.ask.mockResolvedValueOnce(ID);
    expect((await askContactAction(patient, form(typed))).ok).toContain("3×24 jam");
    expect(m.ask.mock.calls.at(-1)!.slice(1)).toEqual([key, { kind: "erase", leadId: ID, askedAt: new Date("2026-12-20T02:30:00Z") }]);
    m.ask.mockResolvedValueOnce(ID);
    await askContactAction({}, form({ ...typed, lead: "null", conversation: ID }));
    expect(m.ask.mock.calls.at(-1)![2]).toMatchObject({ conversationId: ID });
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

it("clears by time only after the check, keeps the key where nobody knows the outcome, and hands the number over once", async () => {
  const typed = { key: randomUUID(), conversation: ID };
  expect(await expireAction({ n: 2 }, form(typed))).toMatchObject({ n: 2, error: expect.stringContaining("sengketa") });
  expect((await expireAction({}, form({ ...typed, lead: ID, nothing_open: "on" }))).error).toContain("tidak ditemukan");
  m.stale.mockReturnValueOnce(true);
  expect((await expireAction({}, form({ ...typed, nothing_open: "on" }))).error).toBe("stale");
  expect(m.expire).not.toHaveBeenCalled();
  m.expire.mockRejectedValueOnce(Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "contact_told_recently" }));
  expect(await expireAction({ n: 1 }, form({ ...typed, nothing_open: "on" }))).toMatchObject({ error: expect.stringContaining("3 x 24 jam"), values: { nothing_open: "on" }, n: 2 });
  m.expire.mockRejectedValueOnce(Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "contact_unrecorded" })); // the form of step 1 opens again under it
  expect(await expireAction({}, form({ ...typed, nothing_open: "on" }))).toMatchObject({ error: expect.stringContaining("dengan tanggal dan jam pesan itu"), unrecorded: true });
  m.expire.mockRejectedValueOnce(new Error("connection lost"));
  expect((await expireAction({ n: 1 }, form({ ...typed, nothing_open: "on" }))).n).toBe(1); // the same key again
  m.expire.mockResolvedValueOnce({ id: ID, phone: "+6281300000071" });
  expect((await expireAction({}, form({ ...typed, nothing_open: "on" }))).done).toMatchObject({ phone: "+6281300000071" });
  expect(m.expire.mock.calls.at(-1)!.slice(1)).toEqual([typed.key, { conversationId: ID, nothingOpen: true }]);
});

it("records the notice in Jakarta time and the clinic's own period; a wrong field is said before anything is written", async () => {
  const typed = { key: randomUUID(), lead: ID, outcome: "told", channel: "whatsapp", told_on: "2026-12-20", told_time: "09:30" };
  expect((await noticeAction({}, form({ ...typed, outcome: "x" }))).error).toBe("Pilih hasilnya dulu.");
  expect((await noticeAction({}, form({ ...typed, told_time: "" }))).error).toBe("Isi tanggal dan jamnya.");
  expect(m.notice).not.toHaveBeenCalled();
  m.notice.mockResolvedValue(ID);
  expect((await noticeAction({}, form(typed))).ok).toContain("3 x 24 jam");
  expect(m.notice.mock.calls[0].slice(1)).toEqual([typed.key, { leadId: ID, outcome: "told", channel: "whatsapp", toldAt: new Date("2026-12-20T02:30:00Z") }]);
  await expect(noticeAction({}, form({ ...typed, outcome: "keep" }))).rejects.toThrow("redirect /privasi/lewat-masa-simpan?ok=simpan");
  const rule = { key: randomUUID(), mode: "on", months: "24", from: "2026-12-24", responsible: "Rani", responsible_on: "2026-12-24" };
  for (const bad of [{ months: "0" }, { months: "2.5" }, { responsible: "R" }, { from: "" }, { mode: "" }]) expect((await ruleAction({}, form({ ...rule, ...bad }))).error, JSON.stringify(bad)).toBeTruthy();
  expect(m.rule).not.toHaveBeenCalled();
  m.rule.mockResolvedValue(ID);
  expect((await ruleAction({}, form(rule))).ok).toContain("24 bulan");
  await ruleAction({}, form({ ...rule, mode: "off", months: "" }));
  expect(m.rule.mock.calls.map((c) => c[2].months)).toEqual([24, null]);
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
  expect(await approveCopyAction({ n: 1 }, form({ ...typed, key: "" }))).toMatchObject({ n: 2, error: expect.not.stringContaining("tidak ditemukan") }); // a new key, or it could never be sent
  m.approve.mockRejectedValueOnce(new CommandError("ERR_TENANT_SUSPENDED"));
  expect((await approveCopyAction({}, form(typed))).error).toContain("ditangguhkan");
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
