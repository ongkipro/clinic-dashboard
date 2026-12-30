// Riwayat of the examination without a connection (row 22): a request that fails is said in its place and can be sent again. Left unanswered it would
// put the error screen over the whole sheet, with the text the doctor has typed. The parts are drawn with small hooks, no browser and no database.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, sent: undefined as Promise<void> | undefined }));
vi.mock("react", async (orig) => ({
  ...await orig<typeof import("react")>(),
  useState: (first: unknown) => {
    const i = h.at++;
    if (!(i in h.slots)) h.slots[i] = typeof first === "function" ? (first as () => unknown)() : first;
    return [h.slots[i], (v: unknown) => { h.slots[i] = typeof v === "function" ? (v as (o: unknown) => unknown)(h.slots[i]) : v; }];
  },
  useId: () => "id",
  useTransition: () => [false, (run: () => Promise<void>) => { h.sent = run(); }],
}));
const io = vi.hoisted(() => ({ older: vi.fn(), visit: vi.fn() }));
vi.mock("../../src/app/(app)/pemeriksaan/earlier-actions", () => ({ olderVisitsAction: io.older, earlierVisitAction: io.visit }));
const { Timeline } = await import("../../src/app/(app)/pemeriksaan/earlier");

type El = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
const all = (n: unknown): El[] => Array.isArray(n) ? n.flatMap(all) : isValidElement(n) ? [n as El, ...all((n as El).props.children)] : [];
const row = (n: number) => ({ visit_id: `v${n}`, checked_in_at: `2026-12-${20 - n}T03:00:00Z`, branch_name: "Kemang", here: true, complaint: null, assessment: null, icd10_codes: null, author_name: null, exam_state: null, treatments: [] });
const draw = (component: (p: never) => ReactNode, props: unknown) => { h.at = 0; return all(component(props as never)); };
const timeline = () => draw(Timeline as never, { visitId: "v0", tz: "Asia/Jakarta", initial: { visits: [row(1)], more: true } });
const says = (els: El[], text: string) => els.some((e) => e.props.children === text);
beforeEach(() => { h.slots = []; h.sent = undefined; });

describe("Riwayat without a connection", () => {
  it("older visits: says so, keeps the list, and the next press loads them", async () => {
    const button = () => timeline().find((e) => says([e], "Tampilkan Kunjungan Lebih Lama"))!;
    io.older.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    (button().props.onClick as () => void)();
    await h.sent;
    expect(says(timeline(), "Kunjungan yang lebih lama belum dapat dimuat. Coba lagi.")).toBe(true);
    io.older.mockResolvedValueOnce({ visits: [row(2)], more: false });
    (button().props.onClick as () => void)();
    await h.sent;
    expect(io.older).toHaveBeenLastCalledWith("v0", "v1");
    expect(timeline().filter((e) => e.type === "li").map((e) => e.key)).toEqual(["v1", "v2"]);
    expect(says(timeline(), "Kunjungan yang lebih lama belum dapat dimuat. Coba lagi.")).toBe(false);
    expect(button()).toBeUndefined();
  });
  it("one visit: says so in the side sheet, with Coba Lagi", async () => {
    const part = timeline().find((e) => typeof e.type === "function" && "visit" in e.props)!;
    h.slots = [];
    const sheet = () => draw(part.type as never, part.props);
    io.visit.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    (sheet()[0].props.onOpenChange as (o: boolean) => void)(true);
    await h.sent;
    expect(says(sheet(), "Kunjungan ini belum dapat dibuka. Periksa koneksi, lalu coba lagi.")).toBe(true);
    expect(says(sheet(), "Coba Lagi")).toBe(true);
  });
});
