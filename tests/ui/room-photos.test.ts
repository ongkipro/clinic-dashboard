// Room photos (DEC-278): the therapist does facials alone and gets the Foto & Bandingkan panel whenever the visit has a planned treatment.
import { createElement as h, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { describe, expect, it, vi } from "vitest";
import type { DetailData } from "../../src/app/(app)/ruang/data";

const io = vi.hoisted(() => ({ detail: null as unknown as DetailData }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {}, notFound: () => { throw new Error("not-found"); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => null, requestContext: async () => ({ kind: "blocked" }) }));
vi.mock("../../src/app/(app)/active-zone", () => ({ activeZone: async () => "Asia/Jakarta" }));
vi.mock("../../src/app/(app)/pemeriksaan/_media/panel", () => ({ MediaPanel: () => h("p", null, "FOTO-LAMA") }));
vi.mock("../../src/app/(app)/ruang/data", () => ({ loadDetail: async () => io.detail }));

const { default: CeklisPage } = await import("../../src/app/(app)/ruang/[visitId]/page");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const draw = async (node: ReactNode) => {
  const s = await renderToReadableStream(node, { progressiveChunkSize: 1e9 });
  await s.allReady;
  return (await new Response(s).text()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
};

const detail = (items: Extract<DetailData, { kind: "ok" }>["view"]["items"]): DetailData => ({
  kind: "ok",
  ctx: { t: U(1), r: "therapist", b: U(2) },
  role: "therapist",
  staffId: U(3),
  cautions: [],
  packages: [],
  vials: [],
  roomGoods: {},
  view: {
    now: "2026-12-28T03:00:00Z",
    visit: {
      id: U(10),
      closed: false,
      blocker: null,
      steps: { intake: "done", doctor: "done", selection: "done", consent: "done", payment: "done", preparation: "done", treatment: "waiting", dispensing: "not_needed" },
    },
    patient: { id: U(11), name: "Sari Terapis", mrn: "RM-000123", birth_date: "1995-05-01" },
    items,
    assigned: null,
    supervisors: [],
    assistants: [],
    rooms: [{ id: U(20), name: "Ruang Facial 1" }],
    material_requests: [],
    room_depots: [],
    stock_items: [],
    open_vials: [],
  },
});

describe("Ceklis Tindakan photo panel for therapist", () => {
  it("shows Foto & Bandingkan and the photo panel when the visit has a planned treatment", async () => {
    io.detail = detail([
      {
        plan_item_id: U(30),
        name: "Facial Brightening",
        kind: "service",
        stage: 1,
        qty: 1,
        blockers: [],
        performers: [{ staff_id: U(3), name: "Tia Terapis", mode: "performs", credential_ok: true }],
        execution: null,
      },
    ]);
    const page = await draw(h(CeklisPage, { params: Promise.resolve({ visitId: U(10) }) }));
    expect(page).toContain("Foto &amp; Bandingkan");
    expect(page).toContain("FOTO-LAMA");
  });

  it("additions that could not be read are said, and an unpaid treatment is not called left out", async () => {
    const item = { kind: "service" as const, stage: 1, qty: 1, performers: [], execution: null };
    const page = async (additions: Set<string> | null) => {
      const d = detail([{ ...item, plan_item_id: U(30), name: "Facial", blockers: [] }, { ...item, plan_item_id: U(31), name: "Peeling", blockers: ["payment_unpaid"] }]);
      io.detail = { ...d, additions } as DetailData;
      return draw(h(CeklisPage, { params: Promise.resolve({ visitId: U(10) }) }));
    };
    const unread = await page(null);
    expect(unread).toContain("Tindakan tambahan belum bisa dibaca");
    expect(unread).toContain("Pembayaran belum selesai");
    expect(unread).not.toContain("Tidak dipilih");
    const read = await page(new Set());
    expect(read).toContain("Tidak dipilih");
    expect(read).not.toContain("belum bisa dibaca");
  });

  it("hides Foto & Bandingkan when the visit has no planned treatment", async () => {
    io.detail = detail([]);
    const page = await draw(h(CeklisPage, { params: Promise.resolve({ visitId: U(10) }) }));
    expect(page).not.toContain("Foto &amp; Bandingkan");
    expect(page).not.toContain("FOTO-LAMA");
  });
});
