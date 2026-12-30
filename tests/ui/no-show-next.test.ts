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
const janji = (write: boolean, over: Record<string, unknown> = {}, aOver: Record<string, unknown> = {}) => ({
  kind: "ok", ctx: { tenantId: U(1), role: "fo_cashier", branchId: U(3) }, role: write ? "fo_cashier" : "doctor", write, clinic: false, day: "2026-12-24", today: "2026-12-24", contact: { conversation: null, phone: null, masked: true }, performers: [], replacements: [], mates: [], whole: null, ...over,
  a: { id: U(5), state: "no_show", patientId: U(6), patientName: "Pasien Uji", patientMrn: "RM-1", serviceName: "Facial", performerName: "Terapis Uji", channel: "phone", rooms: [], devices: [], note: null, reason: null,
    branch: { id: U(3), name: "Cabang Uji", timezone: "Asia/Jakarta" }, startsAt: at("02:15"), endsAt: at("03:15"), now: at("02:20"), noShowFrom: at("02:15"), holdUntil: null, deposit: null, movedFrom: null, movedTo: null, ...aOver },
});
type El = { type: string | ((p: unknown) => Promise<ReactElement>); props: { children: unknown } };
const isEl = (x: unknown): x is El => typeof x === "object" && x !== null && "props" in x;
// the async part of the page, wherever its Suspense stands
const body = (x: unknown): El | null => {
  if (Array.isArray(x)) return x.map(body).find(Boolean) ?? null;
  if (!isEl(x)) return null;
  return typeof x.type === "function" && x.type.constructor.name === "AsyncFunction" ? x : body(x.props.children);
};
const draw = async (hasil: string | undefined, write = true, opts: { aksi?: string; over?: Record<string, unknown>; aOver?: Record<string, unknown> } = {}) => {
  io.page = janji(write, opts.over, opts.aOver);
  const el = body((JanjiPage as (p: unknown) => unknown)({ params: Promise.resolve({ id: U(5) }), searchParams: Promise.resolve({ hasil, aksi: opts.aksi }) }));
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

// Row 3: ready answer in Hubungi pasien card
it("booked upcoming appointment shows bookedText with Buka WhatsApp when phone known and no conversation", async () => {
  const out = await draw(undefined, true, {
    over: { contact: { conversation: null, phone: "+6281234567890", masked: false } },
    aOver: { state: "booked", startsAt: at("04:00"), endsAt: at("05:00"), now: at("02:00") },
  });
  const card = out.slice(out.indexOf("Hubungi pasien"));
  expect(card).toContain("Janji Anda sudah kami catat:");
  expect(card).toContain("pukul 11.00 WIB di Cabang Uji.");
  expect(card).toContain("Salin Teks");
  expect(card).toContain('href="https://wa.me/6281234567890"');
  expect(card).not.toContain("Facial");
});

it("held upcoming appointment without deposit shows heldText; lapsed held shows none", async () => {
  const held = await draw(undefined, true, {
    over: { contact: { conversation: null, phone: "+6281234567890", masked: false } },
    aOver: { state: "held", startsAt: at("04:00"), endsAt: at("05:00"), now: at("02:00"), holdUntil: at("03:00"), deposit: null },
  });
  expect(held).toContain("pukul 11.00 WIB di Cabang Uji kami tahan sampai");
  expect(held).toContain("pukul 10.00 WIB. Cara membayar DP kami kirim di chat ini.");

  const lapsed = await draw(undefined, true, {
    over: { contact: { conversation: null, phone: "+6281234567890", masked: false } },
    aOver: { state: "held", startsAt: at("04:00"), endsAt: at("05:00"), now: at("03:30"), holdUntil: at("03:00"), deposit: null },
  });
  expect(lapsed).not.toContain("kami tahan sampai");
  expect(lapsed).not.toContain("Salin Teks");
});

it("hidden for past, reader, ?aksi=ubah, and multi-session course", async () => {
  const base = { over: { contact: { conversation: null, phone: "+6281234567890", masked: false } } };
  const past = await draw(undefined, true, { ...base, aOver: { state: "booked", startsAt: at("02:00"), endsAt: at("03:00"), now: at("02:30") } });
  expect(past).not.toContain("Janji Anda sudah kami catat:");

  const reader = await draw(undefined, false, { ...base, aOver: { state: "booked", startsAt: at("04:00"), endsAt: at("05:00"), now: at("02:00") } });
  expect(reader).not.toContain("Janji Anda sudah kami catat:");

  const editing = await draw(undefined, true, { ...base, aksi: "ubah", aOver: { state: "booked", startsAt: at("04:00"), endsAt: at("05:00"), now: at("02:00"), movable: true } });
  expect(editing).not.toContain("Janji Anda sudah kami catat:");

  const series = await draw(undefined, true, {
    over: {
      contact: { conversation: null, phone: "+6281234567890", masked: false },
      mates: [{ kind: "course", id: U(9), state: "booked", startsAt: at("06:00"), endsAt: at("07:00"), serviceName: "Laser", performerId: U(2), performerName: "Dokter", patientId: U(6), patientName: "Pasien Uji" }],
    },
    aOver: { state: "booked", startsAt: at("04:00"), endsAt: at("05:00"), now: at("02:00") },
  });
  expect(series).not.toContain("Janji Anda sudah kami catat:");
});

it("conversation or masked phone hides Buka WhatsApp in ReadyText while keeping Salin Teks", async () => {
  const withChat = await draw(undefined, true, {
    over: { contact: { conversation: U(8), phone: "+6281234567890", masked: false } },
    aOver: { state: "confirmed", startsAt: at("04:00"), endsAt: at("05:00"), now: at("02:00") },
  });
  expect(withChat).toContain("Janji Anda sudah kami catat:");
  expect(withChat).toContain("Salin Teks");
  expect(withChat).not.toContain("Buka WhatsApp");

  const masked = await draw(undefined, true, {
    over: { contact: { conversation: null, phone: null, masked: true } },
    aOver: { state: "booked", startsAt: at("04:00"), endsAt: at("05:00"), now: at("02:00") },
  });
  expect(masked).toContain("Janji Anda sudah kami catat:");
  expect(masked).toContain("Salin Teks");
  expect(masked).not.toContain("Buka WhatsApp");
});

it("uses earliest startsAt of visitMates in the same state", async () => {
  const out = await draw(undefined, true, {
    over: {
      contact: { conversation: null, phone: "+6281234567890", masked: false },
      mates: [
        { kind: "visit", id: U(10), state: "booked", startsAt: at("03:00"), endsAt: at("04:00"), serviceName: "Konsultasi", performerId: U(2), performerName: "Dokter", patientId: U(6), patientName: "Pasien Uji" },
        { kind: "visit", id: U(11), state: "cancelled", startsAt: at("02:30"), endsAt: at("03:00"), serviceName: "Lama", performerId: U(2), performerName: "Dokter", patientId: U(6), patientName: "Pasien Uji" },
      ],
    },
    aOver: { state: "booked", startsAt: at("04:00"), endsAt: at("05:00"), now: at("02:00") },
  });
  expect(out).toContain("pukul 10.00 WIB di Cabang Uji.");
  expect(out).not.toContain("pukul 09.30 WIB");
  expect(out).not.toContain("pukul 11.00 WIB");
});
