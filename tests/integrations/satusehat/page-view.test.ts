// SATUSEHAT while nothing is sent (AU-clinical-11): one sentence, the preparation closed under it, for the doctor the sentence alone. Switched on, the lists stand
// as before. The rooms go in one save, with what the visit knows filled in. No database: the projection per role is page.test.ts.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ sending: false, d: null as unknown, sets: [] as unknown[], fail: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/satusehat", useSearchParams: () => new URLSearchParams() }));
vi.mock("../../../src/lib/sending", async (real) => ({ ...(await real<object>()), satusehatSending: () => io.sending }));
vi.mock("../../../src/app/(app)/satusehat/data", () => ({ loadSatusehat: async () => ({ kind: "ok", d: io.d }) }));
vi.mock("../../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: { actingRole: "records_officer", activeBranchId: "b1" } } }), appPool: async () => ({}) }));
vi.mock("../../../src/modules/org/context/context", async (real) => ({ ...(await real<object>()), staleContext: () => false }));
vi.mock("../../../src/db/rls/context", () => ({ withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({}) }));
vi.mock("../../../src/modules/integrations/satusehat/satusehat", async (real) => ({ ...(await real<object>()), setContextRooms: async (_db: unknown, rooms: unknown[]) => { if (io.fail) throw io.fail; io.sets.push(rooms); } }));

import SatusehatPage from "../../../src/app/(app)/satusehat/page";
import { roomsAction } from "../../../src/app/(app)/satusehat/actions";
import { CommandError } from "../../../src/lib/command";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = "2026-12-24T03:00:00Z";
const visit = (n: number, room_id: string | null) => ({ visit_id: U(n), signed_at: at, patient_id: null, patient_name: null, room_id });
const counts = { outbox: { "held:no_room": 2 }, links: {} };
const PAGES: Record<string, object> = {
  doctor: { role: "doctor", mine: [{ visit_id: U(1), patient_id: U(2), patient_name: "Siti Rahma", signed_at: at, state: "queued", links: [] }] },
  records_officer: { role: "records_officer", counts, exceptions: [], held_items: [], identity_queue: [], rooms: [{ id: U(7), name: "Ruang Facial" }, { id: U(8), name: "Ruang Laser" }], no_room: [visit(1, U(8)), visit(2, null)] },
  facility_head: { role: "facility_head", counts, exceptions: [], held_items: [], identity_queue: [], rooms: [{ id: U(7), name: "Ruang Facial" }], no_room: [visit(1, U(7))], practitioners: [{ staff_id: U(3), name: "Lina (Perawat)", ihs: null }], services: [] },
};
type El = { props: { children: El } } & { type: (p: unknown) => Promise<React.ReactElement>; props: unknown };
async function page(role: string, sending: boolean, sp: object = {}) {
  io.sending = sending;
  io.d = { page: { branch_id: U(9), environment: "production", credential_active: false, ...PAGES[role] }, ctx: { t: U(1), r: role, b: U(9) }, branches: [], branchId: U(9), credentials: null, lookups: null };
  const main = SatusehatPage({ searchParams: Promise.resolve(sp) } as never) as unknown as El;
  const body = main.props.children.props.children;
  return renderToStaticMarkup(await body.type(body.props));
}
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
/** What stands on the page before anybody opens a part of it. */
const shown = (h: string) => text(h.replace(/<details(?![^>]* open)[\s\S]*<\/details>/g, ""));
beforeEach(() => { io.sets.length = 0; io.fail = null; });

describe("while sending is off", () => {
  it("the doctor reads the one sentence and nothing else", async () => {
    const h = await page("doctor", false);
    expect(text(h)).toContain("Kirim data ke SATUSEHAT belum aktif");
    expect(h).not.toMatch(/Persiapan|Kunjungan Saya|Kredensial|Siti Rahma|<form/);
  });
  it.each(["records_officer", "facility_head"])("%s: the sentence, and the preparation closed", async (role) => {
    const h = await page(role, false);
    expect(shown(h)).toContain("Kirim data ke SATUSEHAT belum aktif");
    expect(shown(h)).not.toMatch(/Kredensial|Ringkasan|Ruang Periksa Belum Dipilih|Perlu Ditangani/);
    expect(text(h)).toMatch(/Persiapan[\s\S]*Kredensial cabang belum aktif[\s\S]*Ruang Periksa Belum Dipilih/);
    expect(shown(await page(role, false, { ok: "ruang" }))).toMatch(/Ruang periksa disimpan[\s\S]*Ruang Periksa Belum Dipilih/); // after a save it stays open
  });
});

describe("switched on", () => {
  it.each([["doctor", "Kunjungan Saya"], ["records_officer", "Ruang Periksa Belum Dipilih"], ["facility_head", "Nomor IHS Tenaga Kesehatan"]])("%s has the lists back", async (role, words) => {
    const h = await page(role, true);
    expect(shown(h)).toContain(words);
    expect(text(h)).not.toMatch(/Persiapan|SATUSEHAT belum aktif/);
  });
});

describe("the rooms", () => {
  it("one form for all visits, the room of the visit filled in, one button", async () => {
    const h = await page("records_officer", true);
    expect(h.match(/aria-label="Ruang periksa"/g)).toHaveLength(1);
    expect(h.match(/Simpan Semua Ruang/g)).toHaveLength(1);
    expect(h).toMatch(new RegExp(`name="room:${U(1)}"[^>]*value="${U(8)}"|value="${U(8)}"[^>]*name="room:${U(1)}"`));
    expect(h).toContain(`name="room:${U(2)}"`);
  });
  const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
  it("saves the chosen ones together and leaves the empty ones; nothing chosen, a strange value and a room that was set meanwhile say so", async () => {
    await expect(roomsAction({}, form({ [`room:${U(1)}`]: U(8), [`room:${U(2)}`]: "" }))).rejects.toThrow("redirect /satusehat?ok=ruang");
    expect(io.sets).toEqual([[{ visitId: U(1), roomId: U(8) }]]);
    expect((await roomsAction({}, form({ [`room:${U(1)}`]: "" }))).error).toBe("Belum ada ruang yang dipilih.");
    expect((await roomsAction({}, form({ "room:x": U(8) }))).error).toBeTruthy();
    expect(io.sets).toHaveLength(1);
    io.fail = new CommandError("ERR_VERSION_CONFLICT");
    const s = await roomsAction({}, form({ [`room:${U(1)}`]: U(8) }));
    expect(s.error).toContain("sudah dipilih");
    expect(s.values).toEqual({ [`room:${U(1)}`]: U(8) }); // what was chosen stays
  });
});
