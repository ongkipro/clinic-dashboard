// What a signing form keeps and what it lets go after a press: the drawn signature, the tick of a note, the key, the typed note, the skin type. No DOM library in this
// repo: the component itself is run with small hooks, so a press is a call of the handler it hands out and the next render is read again.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, again: false, answer: {} as object, last: null as unknown }));
vi.mock("react", async (orig) => {
  const slot = (first: () => unknown) => { const i = h.at++; if (!(i in h.slots)) h.slots[i] = first(); return i; };
  return {
    ...(await orig<typeof import("react")>()),
    useState: (first: unknown) => {
      const i = slot(() => (typeof first === "function" ? first() : first));
      return [h.slots[i], (v: unknown) => { h.slots[i] = typeof v === "function" ? v(h.slots[i]) : v; h.again = true; }];
    },
    useRef: (first: unknown) => h.slots[slot(() => ({ current: first }))],
    useActionState: () => [h.answer, () => undefined, false],
    useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
    useCallback: (f: unknown) => f, useMemo: (f: () => unknown) => f(), useId: () => "id", useEffect: () => undefined, useLayoutEffect: () => undefined,
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({}), redirect: vi.fn(), unstable_rethrow: vi.fn() }));
vi.mock("../../src/app/(app)/persetujuan-tindakan/paper-actions", () => ({ withdrawalAction: vi.fn(), explainAction: vi.fn() }));
vi.mock("../../src/app/(app)/persetujuan-tindakan/actions", () => ({ captureAction: vi.fn(), withdrawAction: vi.fn(), endRefusalAction: vi.fn(), reviewAction: vi.fn(), refuseAction: vi.fn() }));
vi.mock("../../src/app/(app)/ruang/actions", () => ({ cancelMaterialAction: vi.fn(), extraMaterialAction: vi.fn(), finishAction: vi.fn(), startAction: vi.fn(), timerAction: vi.fn() }));
vi.mock("../../src/app/(app)/ruang/room-time-actions", () => ({ signManyAction: vi.fn() }));
vi.mock("../../src/app/(app)/pemeriksaan/actions", () => ({ signAction: vi.fn(), saveAction: vi.fn(), correctAction: vi.fn() }));

const consent = await import("../../src/app/(app)/persetujuan-tindakan/forms");
const { WithdrawalForm } = await import("../../src/app/(app)/persetujuan-tindakan/[visitId]/penarikan/form");
const { SignMany } = await import("../../src/app/(app)/ruang/catatan/sign-many");
const { FinishForm } = await import("../../src/app/(app)/ruang/forms");
const { SignExam, SoapForm } = await import("../../src/app/(app)/pemeriksaan/forms");

type El = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
const all = (n: unknown): El[] => Array.isArray(n) ? n.flatMap(all) : isValidElement(n) ? [n as El, ...Object.values((n as El).props).flatMap((v) => (typeof v === "object" ? all(v) : []))] : [];
function open<P>(component: (p: P) => ReactNode, props: P) {
  h.slots = [];
  return (now?: P) => {
    do { h.at = 0; h.again = false; props = now ?? props; now = undefined; h.last = component(props); } while (h.again);
    return all(h.last);
  };
}
const named = (els: El[], name: string) => els.find((e) => e.props.name === name)!;
const press = (els: El[], label: string) => (els.find((e) => e.props.onClick && [e.props.children].flat().includes(label))!.props.onClick as () => void)();
const typed = (e: El, value: string) => (e.props.onChange as (x: object) => void)({ target: { value, checked: true } });
const keyOf = (els: El[]) => els.find((e) => (e.type as { name?: string }).name === "Key")!.props.value;
const ctx = { r: "doctor" } as never;
beforeEach(() => { h.answer = {}; });

describe("the written withdrawal", () => {
  const text = (hash: string) => ({ text: "Teks", content_hash: hash, signer: "patient", signer_name: "Uji", visit_id: "v", recorded: false }) as never;
  const pad = (els: El[]) => els.find((e) => e.type === consent.SignaturePad)!;
  const sent = (els: El[]) => named(els, "signature").props.value;
  it("sends no signature that the pad no longer shows: after a refusal and under another text", () => {
    const now = open(WithdrawalForm, { ctx, consent: "c", text: text("h1"), back: "/" });
    (pad(now()).props.onChange as (v: string) => void)("png");
    expect(sent(now())).toBe("png");
    h.answer = { error: "Teks berubah.", n: 0 }; // kept: the pad stays as it is
    expect(sent(now())).toBe("png");
    const before = pad(now()).key;
    h.answer = { error: "Ditolak.", n: 1 };
    expect(sent(now())).toBe("");
    expect(pad(now()).key).not.toBe(before);
    (pad(now()).props.onChange as (v: string) => void)("png2");
    expect(sent(now())).toBe("png2");
    expect(sent(now({ ctx, consent: "c", text: text("h2"), back: "/" }))).toBe("");
  });
});

describe("the consent", () => {
  const fields = () => {
    const form = open(consent.CaptureForm, { ctx, visit: "v", plan: "p", hash: "h", guardianRequired: true, consented: false })()[0];
    return open(form.type as (p: object) => ReactNode, form.props as object);
  };
  it("another guardian of an adult starts with an empty pad", () => {
    const now = fields();
    const signer = () => now().find((e) => (e.type as { name?: string }).name === "SignAndSubmit")!.key;
    typed(named(now(), "guardian_name"), "Siti");
    const siti = signer();
    expect(signer()).toBe(siti);
    typed(named(now(), "guardian_name"), "Budi");
    expect(signer()).not.toBe(siti);
  });
  it("a refusal is told although somebody else signed or withdrew meanwhile", () => {
    h.answer = { error: "Sudah ditarik.", n: 1 };
    const said = (els: El[]) => els.some((e) => e.props.answer === h.answer);
    expect(said(open(consent.CaptureForm, { ctx, visit: "v", plan: "p", hash: "h", guardianRequired: false, consented: true })())).toBe(true);
    const outer = open(consent.WithdrawForm, { ctx, visit: "v", consent: null })()[0];
    expect(said(open(outer.type as (p: object) => ReactNode, outer.props as object)())).toBe(true);
  });
  it("the review keeps its note after a refusal, clears it after an answer that was stored, and Enter decides nothing", () => {
    const now = open(consent.ReviewForm, { ctx, visit: "v", exam: "e", item: "i", name: "Peeling" });
    typed(named(now(), "reason"), "Hamil 8 minggu");
    h.answer = { error: "Ditolak.", n: 1 };
    expect(named(now(), "reason").props.value).toBe("Hamil 8 minggu");
    h.answer = { ok: "Item ditahan.", n: 2 };
    expect(named(now(), "reason").props.value).toBe("");
    const stop = vi.fn();
    (named(now(), "reason").props.onKeyDown as (e: object) => void)({ key: "Enter", preventDefault: stop });
    expect(stop).toHaveBeenCalled();
  });
});

describe("the notes and the end of a treatment", () => {
  it("a note changed since it was ticked is a new, empty box", () => {
    const note = (seen: string) => [{ execution: "e1", visit: "v", name: "Laser", mrn: "1", seen, points: 0, missing: false, view: null }];
    const now = open(SignMany, { ctx, notes: note("t1"), factor: true });
    const old = named(now(), "note");
    typed(old, "");
    expect(named(now(), "note").props.defaultChecked).toBe(true);
    const fresh = named(now({ ctx, notes: note("t2"), factor: true }), "note");
    expect(fresh.key).not.toBe(old.key);
    expect(fresh.props.defaultChecked).toBe(false);
  });
  it("Batal after an unclear answer keeps the key; a known answer draws a new one", () => {
    const now = open(FinishForm, { ctx, execution: "x", lines: [], signer: false });
    press(now(), "Selesai Tindakan");
    const first = keyOf(now());
    expect(first).toEqual(expect.any(String));
    h.answer = { error: "Belum pasti tersimpan.", n: 0 };
    press(now(), "Batal");
    press(now(), "Selesai Tindakan");
    expect(keyOf(now())).toBe(first);
    h.answer = { error: "Ditolak.", n: 1 };
    expect(keyOf(now())).not.toBe(first);
  });
});

describe("the examination", () => {
  const ids = { ctx, visit: "v", exam: "e" } as never;
  it("a late signature over an empty plan says both", () => {
    const ask = (late: boolean, items: number, closed = false) => open(SignExam, { ids, parts: "p", items, late, closed })()[0].props.ask as string | undefined;
    expect(ask(true, 0)).toMatch(/Hari kunjungan sudah lewat.*Belum ada item rencana.*Tetap tanda tangani\?$/);
    expect(ask(true, 0, true)).not.toContain("Belum ada item");
    expect(ask(false, 2)).toBeUndefined();
  });
  it("a skin type chosen after Masih Sama stays after a refusal", () => {
    const exam = { template_key: "jerawat", template_values: {}, vitals: {}, icd10_codes: [], updated_at: "t" } as never;
    const now = open(SoapForm, { ids, exam, skin: { value: "III", text: "Tipe III" } });
    const skin = () => named(now(), "tv_fitzpatrick").props.defaultValue;
    press(now(), "Masih Sama");
    expect(skin()).toBe("III");
    h.answer = { error: "Ditolak.", n: 1, values: { tv_fitzpatrick: "IV" } };
    expect(skin()).toBe("IV");
    expect(now().some((e) => e.props.children === "Masih Sama")).toBe(false);
  });
  it("posts seen, advances it to answer.shown after ok, and keeps it after a refusal", () => {
    const base = { template_key: null, template_values: {}, vitals: {}, icd10_codes: [], updated_at: "2026-12-25T01:00:00.123456+00:00" };
    const now = open(SoapForm, { ids, exam: base as never });
    const els0 = now();
    expect(els0[0].props.autoComplete).toBe("off");
    expect(named(els0, "seen").props.value).toBe("2026-12-25T01:00:00.123456+00:00");
    h.answer = { ok: "Pemeriksaan tersimpan.", n: 1, shown: "2026-12-25T01:01:00.654321+00:00" };
    expect(named(now(), "seen").props.value).toBe("2026-12-25T01:01:00.654321+00:00");
    h.answer = { error: "Belum disimpan.", n: 2 };
    expect(named(now({ ids, exam: { ...base, updated_at: "2026-12-25T01:02:00.000000+00:00" } as never }), "seen").props.value).toBe("2026-12-25T01:01:00.654321+00:00");
  });
});
