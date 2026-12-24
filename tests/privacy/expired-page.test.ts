// Lewat Masa Simpan as the officer sees it (0264, 0267): off, nobody can be picked; on, the picked person comes with the number to call, the owner with
// a way into the chat, and an Admin Pusat hears who can open it. The reader is replaced; its own rules are in contact-clearing.test.ts.
import { renderToReadableStream } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ due: vi.fn(), phone: vi.fn(), role: "owner" }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/privasi", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: vi.fn(), appPool: vi.fn() }));
vi.mock("../../src/modules/privacy/contacts/contacts", () => ({ dueContacts: m.due, duePhone: m.phone, clearExpired: vi.fn() }));
vi.mock("../../src/app/(app)/privasi/calon-pasien/data", () => ({
  officerFrame: async (fn: (db: unknown) => Promise<unknown>) => ({ kind: "ok", ctx: { t: "t", r: m.role, b: "" }, role: m.role, v: await fn({}) }),
}));
const { default: Page } = await import("../../src/app/(app)/privasi/lewat-masa-simpan/page");

const CHAT = "11111111-1111-4111-8111-111111111111", LEAD = "22222222-2222-4222-8222-222222222222", HELD = "33333333-3333-4333-8333-333333333333";
const row = (o: object) => ({ lead_id: null, conversation_id: null, last_contact_at: "2024-06-30T17:30:00Z", branch_name: "Kemang", leads: 1, conversations: 0, messages: 0, files: 0, blocked: null, ...o });
const rows = [row({ conversation_id: CHAT, conversations: 1, messages: 4, files: 2 }), row({ lead_id: LEAD }), row({ conversation_id: HELD, conversations: 1, blocked: "complaint" })];
async function show(q: Record<string, string> = {}) {
  const s = await renderToReadableStream(Page({ searchParams: Promise.resolve(q) }), { onError: (e) => { throw e; } });
  await s.allReady;
  return (await new Response(s).text()).replace(/<!--.*?-->/g, "");
}
beforeEach(() => {
  m.role = "owner"; m.phone.mockReset().mockResolvedValue("+6281300000071"); m.due.mockReset().mockResolvedValue({ active: true, months: 24, rows });
});

it("off: the list is shown, nobody can be picked and no number is asked for", async () => {
  m.due.mockResolvedValue({ active: false, months: 24, rows });
  const html = await show({ pilih: CHAT });
  expect(html).toContain("Penghapusan berkala belum aktif");
  expect(html).not.toContain("?pilih=");
  expect(html).not.toContain("Hapus Data");
  expect(m.phone).not.toHaveBeenCalled();
});

it("on: the owner gets the number and the chat or the lead of the one person picked; the day is the one in Jakarta", async () => {
  const chat = await show({ pilih: CHAT });
  for (const x of ["tel:+6281300000071", `href="/pesan/${CHAT}"`, "Buka Chat", "Hapus Data", "1 Jul 2024", "2 foto atau file"]) expect(chat).toContain(x);
  expect(chat).not.toContain("minta Owner");
  expect(m.phone).toHaveBeenCalledTimes(1);
  expect(await show({ pilih: LEAD })).toContain(`href="/lead/${LEAD}"`);
  m.phone.mockResolvedValue(null);
  expect(await show({ pilih: LEAD })).toContain("Nomor: Tidak tercatat");
});

it("an Admin Pusat calls the number and hears that the owner opens the chat; no link that would refuse", async () => {
  m.role = "admin_pusat";
  const html = await show({ pilih: CHAT });
  expect(html).toContain("tel:+6281300000071");
  expect(html).toContain("minta Owner memeriksanya");
  expect(html).not.toContain("/pesan/");
});

it("somebody who is held back or no longer in the list is said in words", async () => {
  for (const pilih of [HELD, "44444444-4444-4444-8444-444444444444"]) {
    const html = await show({ pilih });
    expect(html).toContain("Data yang dipilih tidak bisa dihapus sekarang");
    expect(html).not.toContain("Hapus Data");
  }
  expect(m.phone).not.toHaveBeenCalled();
});
