// The doctor's allergy answers on the examination sheet: clearing a real allergy asks first, with a reason (the red box, _alergi/forms.tsx), an answer that already says "no"
// posts at once, and an allergy this draft cleared can be put back (0190; the command: allergy-cautions.test.ts). Rendered on the server
// with useActionState stubbed (no DOM library in this repo). Also the read-only map, and the answer under the consent signature.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SheetFact } from "../../src/modules/clinical/exam/exam";
import { NO_ALLERGY } from "../../src/modules/clinical/intake/intake";

const answer = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  return { ...r, useActionState: () => [answer.current, () => undefined, false] };
});
vi.mock("../../src/app/(app)/pemeriksaan/actions", () => Object.fromEntries(["addendumAction", "closePlanAction", "correctAction", "itemAction", "markAction",
  "openAction", "planAction", "removeItemAction", "removeMarkAction", "saveAction", "sendToKasirAction", "signAction", "verifyAction", "verifyAllAction"].map((k) => [k, vi.fn()])));
vi.mock("../../src/app/(app)/persetujuan-tindakan/actions", () => ({ captureAction: vi.fn(), reviewAction: vi.fn(), withdrawAction: vi.fn() }));
vi.mock("../../src/app/(app)/pemeriksaan/_alergi/actions", () => ({ addAllergyAction: vi.fn(), decideAllergyAction: vi.fn() }));
const asked = vi.hoisted(() => ({ calls: [] as { ask: unknown; name?: string; value?: string }[] }));
vi.mock("../../src/app/(app)/kasir/confirm", async () => {
  const { createElement: h } = await import("react");
  return { ConfirmSubmit: (p: { label: string; ask: unknown }) => { asked.calls.push(p); return h("button", { type: "submit" }, p.label); } };
});
const { ClearedAllergies, FaceMap, VerifyFact } = await import("../../src/app/(app)/pemeriksaan/forms");
const { AllergyDecisions } = await import("../../src/app/(app)/pemeriksaan/_alergi/forms");
const { CaptureForm } = await import("../../src/app/(app)/persetujuan-tindakan/forms");

const ids = { ctx: { tenantId: "t", actingRole: "doctor", branchId: "b" } as never, visit: "v", exam: "e" };
const SHOWN = "2026-12-23T03:00:00.123456+00:00";
const verify = (value: string, corrected?: string) => renderToStaticMarkup(createElement(VerifyFact, {
  ids, label: "Alergi", fact: { id: "f", kind: "allergy", value, shown: SHOWN, verification: corrected === undefined ? null : { decision: "corrected", corrected_value: corrected } } as unknown as SheetFact,
}));
const decisions = (items: { fact_id: string; value: string; shown: string; verified: boolean; source: string }[]) =>
  renderToStaticMarkup(createElement(AllergyDecisions, { ctx: ids.ctx, visit: "v", back: "/pemeriksaan/v", patient: "Pak Dedi", items }));
beforeEach(() => { asked.calls = []; answer.current = {}; });

describe("Tidak ada alergi", () => {
  it("a standing allergy is cleared in the red box: the question names the allergy and the patient, and waits for a reason", () => {
    expect(verify("Lidokain", "Lidokain 2%")).not.toContain('name="clear"'); // not beside the fact: without a reason
    const x = decisions([{ fact_id: "f", value: "Lidokain", shown: SHOWN, verified: false, source: "dicatat perawat" }]);
    expect(x).toContain('aria-label="Keputusan alergi Lidokain"');
    expect(x).toContain(">Benar</button>");
    expect(x).toContain(`name="shown" value="${SHOWN}"`);
    expect(decisions([{ fact_id: "f", value: "Lidokain", shown: SHOWN, verified: true, source: "dicatat dokter" }])).not.toContain(">Benar</button>");
  });
  it("the answer of a decision stays when its allergy has left the list", () => {
    answer.current = { ok: "Alergi dihapus dari peringatan. Riwayatnya tetap tersimpan.", n: 1 };
    expect(decisions([])).toContain("Riwayatnya tetap tersimpan.");
  });
  it("'Tidak tahu' can become 'no allergy' at once: nothing was warned about", () => {
    expect(verify("Tidak tahu")).toContain('name="clear"');
    expect(asked.calls).toHaveLength(0);
  });
  it("an answer that already says no asks nothing", () => {
    expect(verify("Tidak ada riwayat alergi obat")).toContain('name="clear"');
    expect(asked.calls).toHaveLength(0);
  });
  it("a verified answer offers Koreksi only, and the plain no-allergy answer is not offered twice", () => {
    expect(verify("Tidak ada riwayat alergi obat")).toContain('value="confirmed"');
    expect(verify("Lidokain", "Lidokain 2%")).not.toContain('value="confirmed"');
    expect(verify(NO_ALLERGY)).not.toContain('name="clear"');
  });
  it("an allergy cleared by mistake offers the way back instead of a second clearing", () => {
    const x = verify("Lidokain", NO_ALLERGY);
    expect(x).toContain("Kembalikan Alergi");
    expect(x).toContain('name="undo"');
    expect(x).not.toContain(">Tidak ada alergi</button>");
  });
});

// Rule 108 (0206): each answer posts the version of the value it stands under.
describe("the version the sheet showed", () => {
  it("is in the form of Benar, Tidak ada alergi and Kembalikan Alergi, once", () => {
    for (const x of [verify("Lidokain"), verify("Tidak ada riwayat alergi obat"), verify("Lidokain", NO_ALLERGY)]) {
      expect(x.match(/name="shown"/g)).toHaveLength(1);
      expect(x).toContain(`<input type="hidden" name="shown" value="${SHOWN}"/>`);
    }
  });
});

describe("Alergi yang dihapus di pemeriksaan ini", () => {
  const list = (items: { fact_id: string; value: string; shown: string }[]) => renderToStaticMarkup(createElement(ClearedAllergies, { ids, items }));
  it("one named button per allergy, posting the undo of that fact", () => {
    const x = list([{ fact_id: "f1", value: "Lateks", shown: SHOWN }, { fact_id: "f2", value: "Penisilin", shown: SHOWN.replace("03:", "04:") }]);
    expect(x.match(/<form/g)).toHaveLength(2);
    expect(x).toContain('aria-label="Kembalikan alergi Lateks"');
    expect(x).toMatch(/name="fact" value="f2"[\s\S]*name="decision" value="confirmed"/);
    expect(x).toMatch(/name="fact" value="f1"\/><input type="hidden" name="shown" value="2026-12-23T03:/);
    expect(x).toMatch(/name="fact" value="f2"\/><input type="hidden" name="shown" value="2026-12-23T04:/);
  });
  it("nothing cleared shows nothing; the answer stays after the last row has left", () => {
    expect(list([])).toBe("");
    answer.current = { ok: "Alergi dikembalikan.", n: 1 };
    expect(list([])).toContain("Alergi dikembalikan.");
  });
});

it("a read-only map without points is one line, an editable one keeps the drawing", () => {
  const map = (editable: boolean) => renderToStaticMarkup(createElement(FaceMap, { ids, marks: [], catalog: [], editable }));
  expect(map(false)).toBe('<p class="m-0 text-sm text-muted-foreground">Belum ada titik pada peta wajah dan tubuh.</p>');
  expect(map(true)).toContain("Templat peta");
});

it("a consent withdrawn after it was signed here is not still reported as saved over the empty pad", () => {
  const form = (consented: boolean) => renderToStaticMarkup(createElement(CaptureForm, { ctx: ids.ctx, visit: "v", plan: "p", hash: "h", guardianRequired: false, consented }));
  answer.current = { ok: "Persetujuan tercatat.", n: 1 };
  expect(form(true)).toContain("Persetujuan tercatat.");
  expect(form(false)).not.toContain("Persetujuan tercatat.");
  answer.current = { error: "Rencana berubah.", n: 2 };
  expect(form(false)).toContain("Rencana berubah.");
});
