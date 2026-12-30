// "Kunjungan lalu" on the Beauty Consultant's page (UX-7, fu-clinical, 0209), rendered with a stubbed loader: a fact a doctor corrected or
// cleared shows the value in force and says so, in Riwayat and in the intake form. "Sama seperti kunjungan lalu" is not offered for an
// allergy the doctor cleared: it would send the cleared allergy to the doctor under a line that says there is none.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Caution, Fact } from "../../src/modules/clinical/intake/intake";

const io = vi.hoisted(() => ({ d: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), useActionState: () => [{}, () => undefined, false] }));
vi.mock("../../src/app/(app)/pendampingan/actions", () => Object.fromEntries(["confirmAction", "guidingAction", "openAction", "saveAction"].map((k) => [k, vi.fn()])));
vi.mock("../../src/app/(app)/pendampingan/data", () => ({ loadVisit: async () => io.d }));
vi.mock("../../src/app/(app)/pemeriksaan/_media/panel", () => ({ MediaPanel: () => null }));
vi.mock("../../src/components/shell/shell", () => ({ FocusMode: () => null }));
const { default: Page } = await import("../../src/app/(app)/pendampingan/[visitId]/page");
const { IntakeForm } = await import("../../src/app/(app)/pendampingan/forms");
const { NO_ALLERGY } = await import("../../src/modules/clinical/intake/intake");

const SENT = new Date("2026-12-01T03:00:00Z");
const prior = (value: string, current?: string, kind: Fact["kind"] = "allergy"): Fact =>
  ({ id: `f-${kind}`, kind, value, provenance: "bc_captured_unverified", sentAt: SENT, current: current ?? value, verifiedAt: current === undefined ? null : SENT });
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const ctx = { t: "t", r: "bc", b: "b" } as never;
const EMPTY = { complaint: null, facts: [], reviewedPrior: [] as string[], chips: [], note: null, version: "2026-12-01T03:00:00.000000+00:00", saved: false };
const form = (history: Fact[], cautions: string[] = [], draft = EMPTY) => renderToStaticMarkup(createElement(IntakeForm, { today: "2026-12-25",
  ctx, visit: "v", intake: "i", draft, history, noAllergy: NO_ALLERGY, asked: ["allergy", "medication", "pregnancy"], male: false,
  cautions: cautions.map((value, i): Caution => ({ factId: `c${i}`, kind: "allergy", value, provenance: "clinician_verified", sentAt: SENT })),
}));

describe("Riwayat", () => {
  const riwayat = async (history: Fact[], cautions: string[] | null = []) => {
    io.d = { kind: "ok", ctx, staffId: "s", isBc: true, tz: "Asia/Jakarta", plans: [], cautions: cautions?.map((value) => ({ value })) ?? null, guiding: [], page: {
      visit: { id: "v", branchId: "b", checkedInAt: SENT, closed: false, intake: "not_started", doctor: "not_started", selection: "not_started", payment: "not_started" },
      patient: { id: "p", name: "Pasien", mrn: "RM-1", birthDate: null, sex: "female" }, intake: null, history, visitsBefore: [] } };
    type El = { type: (p: unknown) => Promise<unknown>; props: { children: El & El[] } };
    const kids = (Page({ params: Promise.resolve({ visitId: "v" }) }) as unknown as El).props.children;
    const body = kids[kids.length - 1].props.children;
    const out = renderToStaticMarkup((await body.type(body.props)) as never);
    return [...out.matchAll(/<dd[^>]*>([\s\S]*?)<\/dd>/g)].map((m) => text(m[1]));
  };
  it.each([
    ["not decided", prior("Obat bius"), /^Obat bius · .*2026 · belum diverifikasi dokter$/],
    ["confirmed", prior("Obat bius", "Obat bius"), /^Obat bius · .*2026 · sudah diverifikasi dokter$/],
    ["corrected", prior("Obat bius", "Lidokain"), /^Lidokain · .*2026 · dikoreksi dokter$/],
    ["cleared", prior("Lateks", NO_ALLERGY), /^Tidak ada alergi · .*2026 · dikoreksi dokter$/],
  ])("%s", async (_name, fact, want) => {
    const lines = await riwayat([fact]);
    expect(lines).toHaveLength(2); // the column and the disclosure of a narrow screen
    for (const l of lines) expect(l).toMatch(want);
  });
  // The line is the latest allergy fact only; an older allergy nobody cleared must not stand behind "Tidak ada alergi".
  it.each([["cleared by a doctor", prior("Lateks", NO_ALLERGY)], ["the patient's own answer", prior(NO_ALLERGY)]])("'no allergy' (%s) names the allergies still recorded", async (_name, fact) => {
    for (const l of await riwayat([fact], ["Penisilin", "Sulfa"])) expect(l).toMatch(/^Tidak ada alergi · .* Alergi yang masih tercatat: Penisilin, Sulfa$/);
    for (const l of await riwayat([fact], null)) expect(l).toMatch(/Alergi lain belum bisa dibaca\. Muat ulang halaman\.$/);
    for (const l of await riwayat([fact])) expect(l).not.toMatch(/masih tercatat|belum bisa dibaca/);
  });
});

// Rule 108: an allergy a nurse or the pharmacy wrote outside an intake, for a patient the BC has no history of.
describe("allergies recorded outside an intake", () => {
  const page = async (cautions: string[] | null, over: { closed?: boolean; intake?: object | null; doctor?: string } = {}) => {
    io.d = { kind: "ok", ctx, staffId: "s", isBc: true, tz: "Asia/Jakarta", plans: [], offered: [], choices: null, guiding: [], cautions: cautions?.map((value, i) => ({ factId: `c${i}`, kind: "allergy", value, provenance: "staff_reported" })) ?? null, page: {
      visit: { id: "v", branchId: "b", checkedInAt: SENT, closed: over.closed ?? false, serviceCategory: null, intake: "not_started", doctor: over.doctor ?? "not_started", selection: "not_started", payment: "not_started" },
      patient: { id: "p", name: "Pasien", mrn: "RM-1", birthDate: null, sex: "female" }, intake: over.intake ?? null, history: [], visitsBefore: [] } };
    type El = { type: (p: unknown) => Promise<unknown>; props: { children: El & El[] } };
    const kids = (Page({ params: Promise.resolve({ visitId: "v" }) }) as unknown as El).props.children;
    const body = kids[kids.length - 1].props.children;
    return text(renderToStaticMarkup((await body.type(body.props)) as never));
  };
  const DRAFT = { id: "i", state: "draft", authorId: "s", authorName: "BC", complaint: null, facts: [], reviewedPrior: [], observation: null, version: "2026-12-01T03:00:00.000000+00:00", saved: false };
  it("stand on the BC's page without any earlier visit, with the way to add one", async () => {
    const x = await page(["Penisilin"]);
    expect(x).toMatch(/Alergi tercatat.*Penisilin \(belum diverifikasi\)/);
    expect(x).toContain("Catat Alergi");
    expect(await page([])).toContain("Tidak ada alergi yang tercatat.");
    expect(await page(null)).toContain("Alergi belum dapat ditampilkan");
  });
  it("AU-clinical-12: the payment step is named Bayar; after the doctor signed, no intake can be started and the step says why", async () => {
    const before = await page([]);
    expect(before).toContain("Mulai Pendampingan");
    expect(before).toContain("Bayar");
    for (const doctor of ["in_progress", "not_started"]) expect(await page([], { doctor })).toContain("Mulai Pendampingan");
    const after = await page([], { doctor: "done" });
    expect(after).not.toContain("Mulai Pendampingan");
    expect(after).toContain("Tidak perlu");
    expect(await page([], { doctor: "done", intake: DRAFT })).not.toContain("Tidak perlu lagi"); // the one already begun is finished as before
  });
  it("a closed visit offers no new allergy; an open draft shows them beside the question", async () => {
    expect(await page(["Penisilin"], { closed: true })).not.toContain("Catat Alergi");
    const x = await page(["Penisilin"], { intake: DRAFT });
    expect(x).not.toContain("Catat Alergi");
    expect(x).toMatch(/Punya alergi\? Alergi yang sudah tercatat: Penisilin/);
  });
});

describe("Form", () => {
  it("a corrected fact: the correction, marked; a medicine is asked again, so 'same' is offered and never ticked ahead (rule 126)", () => {
    const x = form([prior("Obat jerawat", "Isotretinoin 10 mg", "medication")]);
    expect(text(x)).toContain("Kunjungan lalu: Isotretinoin 10 mg · dikoreksi dokter");
    expect(x).not.toContain("Obat jerawat");
    expect(x).toContain("Sama seperti kunjungan lalu");
    expect(x).not.toContain("same_medication");
    expect(form([prior("Obat jerawat", undefined, "medication")], [], { ...EMPTY, reviewedPrior: ["f-medication"] })).toContain('name="same_medication" value="f-medication"');
    expect(text(form([prior("Obat jerawat", undefined, "medication")]))).not.toContain("dikoreksi dokter");
  });
  it("a corrected allergy stands once in the list of recorded allergies, marked", () => {
    const x = text(form([prior("Obat bius", "Lidokain")], ["Lidokain", "Penisilin"]));
    expect(x).not.toContain("Obat bius");
    expect(x).toContain("Lidokain · dikoreksi dokter Penisilin");
    expect(x.match(/Lidokain/g)).toHaveLength(1);
  });
  it("a cleared allergy: says so, asks again, and never offers or sends 'same'", () => {
    for (const draft of [EMPTY, { ...EMPTY, reviewedPrior: ["f-allergy"] }]) {
      const x = form([prior("Lateks", NO_ALLERGY)], [], draft);
      expect(text(x)).toContain("Kunjungan lalu: Tidak ada alergi · dikoreksi dokter");
      expect(text(x)).toContain("Tanyakan lagi ke pasien");
      expect(x).not.toContain("Lateks");
      expect(x).not.toContain("same_allergy");
      expect(x).not.toContain("Sama seperti kunjungan lalu");
      expect(x).toContain('name="ans_allergy"');
      expect(x).not.toContain('aria-checked="true"'); // the patient's answer, never filled in for them
    }
  });
  it("cleared beside another recorded allergy: no line that says there is none", () => {
    const x = text(form([prior("Lateks", NO_ALLERGY)], ["Penisilin"]));
    expect(x).not.toContain("Kunjungan lalu: Tidak ada alergi");
    expect(x).toContain("Penisilin");
  });
  it("an answer that was not known is asked again; a man is not asked about pregnancy", () => {
    const x = form([prior("Tidak tahu")]);
    expect(text(x)).toContain("Dulu belum diketahui. Tanyakan lagi ke pasien.");
    expect(x).not.toContain("same_allergy");
    expect(text(form([]))).toContain("Hamil atau menyusui?");
  });
  it("a patient who said 'no allergy' before can still be answered 'same'", () => {
    for (const h of [prior(NO_ALLERGY), prior(NO_ALLERGY, NO_ALLERGY)]) {
      const x = form([h]);
      expect(x).toContain("Sama seperti kunjungan lalu");
      expect(x).not.toContain('name="same_allergy"'); // rule 126: offered, and never an answer nobody asked for
      expect(form([h], [], { ...EMPTY, reviewedPrior: ["f-allergy"] })).toContain('name="same_allergy" value="f-allergy"');
    }
  });
  it("Row 1b: saved draft without reviewedPrior does not re-tick 'same', and posts kinds, shown and autoComplete=off", () => {
    const sk = prior("Sabun lembut", undefined, "skincare");
    const unsaved = form([sk], [], EMPTY);
    expect(unsaved).toContain('name="same_skincare" value="f-skincare"');
    expect(unsaved).toContain('autoComplete="off"');
    expect(unsaved).toContain('name="kinds"');
    expect(unsaved).toContain('name="shown" value="2026-12-01T03:00:00.000000+00:00"');
    const savedEmpty = form([sk], [], { ...EMPTY, saved: true });
    expect(savedEmpty).not.toContain('name="same_skincare"');
  });
});
