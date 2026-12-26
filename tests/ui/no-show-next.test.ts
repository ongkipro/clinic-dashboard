// After Tidak Datang the appointment's page leads on to a new booking for the same patient, for a role that writes the calendar; it does so after no
// other answer but the DP that went to the balance, and never for a reader. The appointment is a fake; no database.
import { type ReactElement, createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ page: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/app/(app)/jadwal/janji", () => ({ loadJanji: async () => io.page }));
vi.mock("../../src/app/(app)/jadwal/kontrol/after-booking", () => ({ AfterControl: () => null }));
import JanjiPage from "../../src/app/(app)/jadwal/[id]/page";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = (t: string) => new Date(`2026-12-24T${t}:00Z`);
const janji = (write: boolean) => ({
  kind: "ok", ctx: { tenantId: U(1), role: "fo_cashier", branchId: U(3) }, role: write ? "fo_cashier" : "doctor", write, clinic: false, day: "2026-12-24", today: "2026-12-24", contact: { conversation: null, phone: null, masked: true }, performers: [], replacements: [], mates: [], whole: null,
  a: { id: U(5), state: "no_show", patientId: U(6), patientName: "Pasien Uji", patientMrn: "RM-1", serviceName: "Facial", performerName: "Terapis Uji", channel: "phone", rooms: [], devices: [], note: null, reason: null,
    branch: { id: U(3), name: "Cabang Uji", timezone: "Asia/Jakarta" }, startsAt: at("02:15"), endsAt: at("03:15"), now: at("02:20"), noShowFrom: at("02:15"), holdUntil: null, deposit: null, movedFrom: null, movedTo: null },
});
type El = { type: string | ((p: unknown) => Promise<ReactElement>); props: { children: unknown } };
const isEl = (x: unknown): x is El => typeof x === "object" && x !== null && "props" in x;
// the async part of the page, wherever its Suspense stands
const body = (x: unknown): El | null => {
  if (Array.isArray(x)) return x.map(body).find(Boolean) ?? null;
  if (!isEl(x)) return null;
  return typeof x.type === "function" && x.type.constructor.name === "AsyncFunction" ? x : body(x.props.children);
};
const draw = async (hasil: string | undefined, write = true) => {
  io.page = janji(write);
  const el = body((JanjiPage as (p: unknown) => unknown)({ params: Promise.resolve({ id: U(5) }), searchParams: Promise.resolve({ hasil }) }));
  if (!el) throw new Error("the page has no async body");
  return renderToStaticMarkup(h("div", null, await (el.type as (p: unknown) => Promise<ReactElement>)(el.props)));
};
const next = `/jadwal/baru?cabang=${U(3)}&amp;pasien=${U(6)}`;

it("Tidak Datang leads on to Buat Janji Baru for the same patient and branch", async () => {
  const out = await draw("tidak-datang");
  expect(out).toContain("Ditandai tidak datang.");
  expect(out).toContain(`href="${next}"`);
});
it("not without an answer, and not for a role that only reads", async () => {
  expect(await draw(undefined)).not.toContain(next);
  expect(await draw("tidak-datang", false)).not.toContain(next);
});
