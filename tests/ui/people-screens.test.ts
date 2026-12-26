// What a reader finds first on the people and message pages (S-people-7, 9, 10, 17, 18), rendered with fake rows.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ own: {} as Record<string, unknown[]>, asked: [] as (string | undefined)[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, usePathname: () => "/saya/permintaan", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/app/(app)/pesan/search-action", () => ({ searchInboxAction: vi.fn() }));
vi.mock("../../src/app/(app)/saya/permintaan/data", () => ({
  loadOwn: async (state?: string) => { io.asked.push(state); return { kind: "ok", rows: io.own[state ?? "all"] ?? [], more: false }; },
}));
const { inWords } = await import("../../src/app/(app)/otomasi/labels");
const { Conversations } = await import("../../src/app/(app)/pesan/conversations");
const { LeadRows } = await import("../../src/app/(app)/lead/rows");
const { ReadyText } = await import("../../src/components/ui/ready-text");
const { default: Own } = await import("../../src/app/(app)/saya/permintaan/@daftar/page");
const html = (c: unknown, p: object) => renderToStaticMarkup(createElement(c as never, p as never));
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

it("a template reads as a sentence, not as {{1}}", () => {
  expect(inWords("pengingat", "Halo {{1}}")).toMatch(/^Halo \[[^\]{}]+\]$/);
  expect(inWords("tidak_ada", "Halo {{9}}")).toBe("Halo {{9}}");
  // a promotion with one field gets the branch (outbound_params), so the text must not promise the patient's name
  expect(inWords("ulang_tahun", "Promo di {{1}}")).toBe("Promo di [cabang]");
  expect(inWords("ulang_tahun", "Halo {{1}}, promo di {{2}}")).toBe("Halo [nama pasien], promo di [cabang]");
  for (const k of ["rencana", "isi_ulang", "ulasan"]) expect(inWords(k, "{{1}} dan {{1}}")).toBe("[cabang] dan [cabang]");
  for (const k of ["pengingat", "aftercare", "kepuasan", "belum_jadwal"]) expect(inWords(k, "Halo {{1}}")).toBe("Halo [nama pasien]");
});

describe("percakapan", () => {
  const c = (id: string, name: string, wa: string) => ({ id, branch_id: "b", branch_name: "Kemang", contact_wa_id: wa, contact_name: name, patient_id: null, patient_name: null, assignee_staff_id: null, assignee_name: null,
    state: "open", labels: [], window_open: true, window_expires_at: null, awaiting_reply: false, waiting_since: null, first_response_at: null, last_activity_at: "2026-12-23T03:00:00Z" });
  it("two people of one name are told apart by the end of the number; one name alone shows none", () => {
    const out = text(html(Conversations, { label: "Percakapan", now: "2026-12-23T04:00:00Z", zoneOf: () => "Asia/Jakarta", rows: [c("1", "Ayu", "628110001111"), c("2", "Ayu", "628110002222"), c("3", "Bela", "628110003333")] }));
    expect(out).toContain("Nomor akhir 1111");
    expect(out).toContain("Nomor akhir 2222");
    expect(out).not.toContain("3333");
  });
});

it("beside an open lead a late one keeps one badge: the stage steps back", () => {
  const lead = { id: "l1", branch_id: "b", branch_name: "Kemang", source: "wa", campaign_name: null, wanted_name: null, patient_name: null, contact_name: "Ayu", contact_phone: "628", assignee_name: null, stage: "new",
    consent_masked: false, first_response_at: null, created_at: "2026-12-20T03:00:00Z", sla_overdue: true, response_minutes: null, contact_next_on: null, contact_due: null, last_contact: null };
  const badges = (x: object) => /<ul[\s\S]*<\/ul>/.exec(html(LeadRows, { label: "Lead", rows: [x], zoneOf: () => "Asia/Jakarta" }))![0];
  expect(badges(lead)).toContain('class="contents beside:hidden"');
  expect(badges({ ...lead, sla_overdue: false })).not.toContain('class="contents beside:hidden"');
});

it("the first answer to a lead is the filled button; elsewhere the message is not", () => {
  const p = { name: "Pesan", text: "Halo", phone: "628110001111" };
  const variant = (s: string) => /data-variant="([^"]+)"/.exec(/<a [^>]*>/.exec(s)![0])?.[1];
  expect(variant(html(ReadyText, { ...p, primary: true }))).toBe("default");
  expect(variant(html(ReadyText, p))).toBe("outline");
});

describe("Permintaan Saya", () => {
  const r = (id: string, state: string) => ({ id, source: "leave_request", kind: "leave", state, requestedAt: new Date("2026-12-20T03:00:00Z"), requestedAs: "bc", branchId: "b", branchName: "Kemang",
    decidedAt: state === "pending" ? null : new Date("2026-12-21T03:00:00Z"), decidedAs: state === "pending" ? null : "owner", deciderName: state === "pending" ? null : "Sari", reason: null, decisionReason: state === "declined" ? "Jadwal penuh" : null, amount: null, about: null });
  type El = { props: { children: { type: (p: unknown) => Promise<unknown>; props: unknown } } };
  const page = async (q: object) => { io.asked = []; const b = (Own({ searchParams: Promise.resolve(q) } as never) as unknown as El).props.children; return renderToStaticMarkup((await b.type(b.props)) as never); };
  beforeEach(() => { io.own = { pending: [r("a", "pending")], decided: [r("b", "declined")], all: [r("a", "pending"), r("b", "declined")] }; });
  it("opens on what waits; Semua is a choice; with nothing waiting it opens on everything", async () => {
    expect(await page({})).not.toContain("/saya/permintaan/b");
    const all = await page({ status: "semua" });
    expect(all).toContain('href="/saya/permintaan/b?status=semua"');
    expect(io.asked).toEqual([undefined]);
    io.own = { pending: [], all: [r("b", "declined")] };
    expect(await page({})).toContain('href="/saya/permintaan/b"');
  });
  it("a decided row says who and when once, and why it was refused", async () => {
    const out = text(await page({ status: "diputuskan" }));
    expect(out).toContain("Oleh Sari, 21 Des 2026");
    expect(out).toContain("Jadwal penuh");
    expect(out).not.toContain("Diajukan");
  });
  it("25 on a page", async () => {
    io.own = { all: Array.from({ length: 30 }, (_, i) => r(`n${i}`, "approved")) };
    const out = await page({ status: "semua" });
    expect(out.match(/href="\/saya\/permintaan\/n\d+/g)).toHaveLength(25);
    expect(out).toContain("status=semua&amp;hal=2");
  });
});
