// Review A15: saving one form of a console page leaves the others as they were, and a recovery link shown once is not lost. The components are walked
// as in console-forms.test.ts, without a browser: only fetch is replaced, and the hooks keep their values here between two drawings.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, refresh: vi.fn(), reload: vi.fn(), listen: [] as string[] }));
vi.mock("react", async (orig) => {
  const actual = await orig<typeof import("react")>();
  return {
    ...actual,
    useState: (first: unknown) => {
      const i = h.at++;
      if (!(i in h.slots)) h.slots[i] = typeof first === "function" ? (first as () => unknown)() : first;
      return [h.slots[i], (next: unknown) => { h.slots[i] = next; }];
    },
    useRef: () => ({ current: null }),
    useId: () => "id",
    useEffect: (run: () => unknown) => void run(),
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh }) }));
vi.mock("next/link", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("../../src/components/ui/form-date", () => ({ FormDatePicker: () => null }));
// The shared button reads the status of its form, which only a renderer has: here it is the plain element it draws.
vi.mock("../../src/components/ui/button-element", () => ({ ButtonElement: "button", Working: "span" }));

import { NewPassword } from "../../src/app/(auth)/new-password";
import { RecoveryCard } from "../../src/app/vendor/pemulihan/row-actions";
import { FollowForm } from "../../src/app/vendor/pengajuan-demo/[id]/follow-form";
import { StateForm } from "../../src/app/vendor/pengajuan-demo/[id]/state-form";
import { MoneyDecision } from "../../src/app/vendor/tagihan/billing-actions";
import { DecisionActions } from "../../src/app/vendor/tagihan/pengaturan/settings-forms";

type El = ReactElement<Record<string, unknown>>;
/** The plain elements a component draws, its own components followed. */
function draw(node: ReactNode): El[] {
  if (Array.isArray(node)) return node.flatMap(draw);
  if (!isValidElement(node)) return [];
  const el = node as El;
  if (typeof el.type === "function") return draw((el.type as (p: unknown) => ReactNode)(el.props));
  return [el, ...draw(el.props.children as ReactNode)];
}
const page = <P,>(C: (p: P) => ReactNode, props: P) => { h.at = 0; return draw(C(props)); };
const words = (els: El[]) => els.map((e) => [e.props.children].flat().filter((x) => typeof x === "string").join("")).join(" | ");
const settle = () => new Promise((r) => setTimeout(r, 0));
const sent: Record<string, unknown>[] = [];
let answer: object;

beforeEach(() => {
  h.slots = []; h.listen = []; sent.length = 0; answer = { ok: true };
  h.refresh.mockReset(); h.reload.mockReset();
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return Response.json(answer); });
  vi.stubGlobal("window", { location: { reload: h.reload } });
  vi.stubGlobal("addEventListener", (what: string) => h.listen.push(what));
  vi.stubGlobal("FormData", class { constructor(private f: { values: Record<string, string> }) {} get(k: string) { return this.f.values[k] ?? null; } });
});
afterEach(() => vi.unstubAllGlobals());

const submit = async (els: El[], values: Record<string, string>) => {
  const note = { value: values.note ?? "" };
  (els.find((e) => e.type === "form")!.props.onSubmit as (e: object) => void)({ preventDefault() {}, currentTarget: { values, elements: { namedItem: () => note } } });
  await settle();
  return note;
};

it("Ubah status saves without a reload, empties only its note, and names the state it showed, not one a refresh brought", async () => {
  const P = { id: "a" };
  const note = await submit(page(StateForm, { ...P, state: "baru" }), { state: "dihubungi", note: "Sudah ditelepon" });
  expect(sent[0]).toEqual({ id: "a", state: "dihubungi", expected: "baru", note: "Sudah ditelepon" });
  expect([h.refresh.mock.calls.length, h.reload.mock.calls.length, note.value]).toEqual([1, 0, ""]);
  // A colleague moved it on; the refresh drew "penawaran" while this form still shows "dihubungi".
  const again = page(StateForm, { ...P, state: "penawaran" });
  expect(words(again)).toContain("Status dan catatan disimpan.");
  await submit(again, { state: "demo", note: "" });
  expect(sent[1]).toMatchObject({ state: "demo", expected: "dihubungi" });
});

it.each([
  ["baru", "Menunggu telepon", "Catatan disimpan."],
  ["dihubungi", "", "Status disimpan."],
])("the demo form acknowledges only what changed (%s), until another edit", async (state, note, message) => {
  const view = () => page(StateForm, { id: "a", state: "baru" });
  await submit(view(), { state, note });
  expect(words(view())).toContain(message);
  (view().find((e) => e.type === "form")!.props.onChange as () => void)();
  expect(words(view())).not.toContain("disimpan.");
});

it("Tindak lanjut saves without a reload and sends what this form saw or saved last", async () => {
  const P = { id: "a", staff: [{ id: "s1", name: "Rani" }], today: "2026-12-28", latest: "2027-12-28" };
  await submit(page(FollowForm, { ...P, on: null, assigned: null }), { on: "2026-12-30", who: "s1" });
  expect(sent[0]).toEqual({ id: "a", followUpOn: "2026-12-30", assignedTo: "s1", seenOn: null, seenBy: null });
  expect([h.refresh.mock.calls.length, h.reload.mock.calls.length]).toEqual([1, 0]);
  await submit(page(FollowForm, { ...P, on: "2027-01-05", assigned: null }), { on: "2026-12-31", who: "s1" });
  expect(sent[1]).toMatchObject({ followUpOn: "2026-12-31", seenOn: "2026-12-30", seenBy: "s1" });
});

it("an approval turns the card to Tautan aktif and keeps the link: nothing refreshes, and leaving the page asks first", async () => {
  answer = { ok: true, link: "https://contoh.test/masuk/pulihkan#x" };
  const P = { id: "r", state: "checked" as const, person: "Sinta", where: "Owner PT Uji", vendor: false, mine: false, self: false, owner: true, approvers: 2, children: null };
  const press = (els: El[], label: string) => (els.filter((e) => e.type === "button" && e.props.children === label).at(-1)!.props.onClick as () => void)();
  expect(words(page(RecoveryCard, P))).toContain("Menunggu persetujuan");
  press(page(RecoveryCard, P), "Setujui dan Buat Tautan");
  press(page(RecoveryCard, P), "Setujui dan Buat Tautan");
  await settle();
  page(RecoveryCard, P); // the card learns it from its actions, so it is drawn once more
  const shown = page(RecoveryCard, P);
  expect(words(shown)).toContain("https://contoh.test/masuk/pulihkan#x");
  expect(words(shown)).toContain("Tautan aktif");
  expect(words(shown)).not.toContain("Menunggu persetujuan");
  expect([h.refresh.mock.calls.length, h.reload.mock.calls.length]).toEqual([0, 0]);
  expect(h.listen).toContain("beforeunload");
});

it("a password that was refused is marked and not called long enough; a better one takes the mark away", () => {
  const error = "Kata sandi ini terlalu umum. Pilih yang lain.";
  const field = (typed: string) => { h.slots = [typed, typed]; h.at = 0; return renderToStaticMarkup(NewPassword({ email: "rani@contoh.test", error })); };
  expect(field("passwordklinik123")).toMatch(/<input(?=[^>]*id="password")(?=[^>]*aria-invalid="true")/);
  expect(field("passwordklinik123")).not.toContain("Panjangnya cukup");
  expect(field("melati hujan sore 7")).not.toContain("aria-invalid");
  expect(field("melati hujan sore 7")).toContain("Panjangnya cukup");
});

// Outside review, 29 December 2026: "Isi alasan penolakan." of an earlier press hid what the server said about the next one.
it.each([
  ["a recorded transfer", () => page(MoneyDecision, { action: "billing-transfer-decide" as const, id: "t", yes: "Konfirmasi", no: "Tolak", question: "Konfirmasi?", done: ["a", "b"] as [string, string] }), "Konfirmasi"],
  ["a billing setting", () => page(DecisionActions, { id: "d", summary: "tarif", canDecide: true, canCancel: false }), "Setujui"],
])("%s: a refused approval is said, also after a refusal without a reason", async (_, view, yes) => {
  answer = { ok: false };
  const press = (label: string) => (view().filter((e) => e.type === "button" && e.props.children === label).at(-1)!.props.onClick as () => void)();
  press("Tolak");
  expect(words(view())).toContain("Isi alasan penolakan.");
  expect(sent).toHaveLength(0);
  press(yes); press(yes);
  await settle();
  expect(sent[0]).toMatchObject({ approve: true });
  expect(words(view())).toContain("Permintaan tidak dapat diproses.");
});
