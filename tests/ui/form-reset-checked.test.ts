// HYG-AUDIT-96 (its R3 review): React 19 resets a form after every action: it requests the reset before the action runs and calls
// form.reset() when the answer commits. A native checkbox or radio controlled with `checked` keeps its state, but on screen it goes
// back to its mount-time checkedness, because React writes defaultChecked only at mount when `checked` is given. A form that
// survives the action (n kept after a refusal before the database or an unknown outcome, or a form never keyed on n) then shows one
// choice and sends another: a refund meant as cash went to the patient balance (the piutang flow, run red without the fix), and
// by the same code path Serahkan would record unchecked handover checks.
// The rule: defaultChecked (React keeps it in step with the state when `checked` is absent, so the reset restores the choice), or a
// form that stops the reset with onReset preventDefault where no picker listens for the reset (sheet-view, pasien/impor).
// The scan reads the TypeScript AST of src/**/*.tsx and lists every <input checked={…}>: KNOWN gives each one the reason it is
// safe or the task that fixes it, so a new one fails until someone classifies it (a form's inputs may sit in a component of the
// same or another file, which nesting alone cannot see). An entry called safe must also not sit directly in a same-file
// <form action> without onReset. Not claimed: a controlled native <select value> (the T-035 class; the selects use defaultValue),
// formAction on a button of a form without action, what an onReset handler does (each one today calls preventDefault), and a
// control given `checked` through a wrapper component or spread props (the Radix Switch in saya/tampilan, outside any form).
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../..");

function attr(el: ts.JsxOpeningLikeElement, name: string): ts.JsxAttribute | undefined {
  return el.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name);
}

// Every <input checked={…}> in one source text, as `<file> checked={<expression>}`, and whether it sits directly in a
// same-file <form action={…}> without onReset (a form React resets after its action).
function controlledInputs(text: string, file = "scan.tsx"): { key: string; inResettingForm: boolean }[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: { key: string; inResettingForm: boolean }[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText() === "input") {
      const checked = attr(node, "checked");
      if (checked) {
        let inResettingForm = false;
        for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
          if (ts.isJsxElement(p) && p.openingElement.tagName.getText() === "form") {
            inResettingForm = !!attr(p.openingElement, "action") && !attr(p.openingElement, "onReset");
            break;
          }
        }
        found.push({ key: `${file} checked=${checked.initializer?.getText() ?? "true"}`, inResettingForm });
      }
    }
    node.forEachChild(visit);
  };
  visit(sf);
  return found;
}

const ANGKA_AWAL = "safe: its form stops the reset (onReset preventDefault)";
const NOTICE = "safe: an onSubmit form that posts to the console route; no form action, no reset";
const KNOWN: Record<string, string> = {
  "src/app/(app)/_impor/sheet-view.tsx checked={synthetic}": "safe: the apply form stops the reset (onReset preventDefault, HYG-AUDIT-96)",
  "src/app/(app)/pasien/impor/view.tsx checked={synthetic}": "safe: its form stops the reset (onReset preventDefault, HYG-AUDIT-62)",
  "src/app/(app)/situs/dokter/forms.tsx checked={showPhoto}": "safe: an onSubmit form that calls its action in a transition; no form action, no reset",
  "src/app/(app)/jadwal/baru/control.tsx checked={ticked.includes(x.id)}": "safe: part of Janji Baru (janji-forms.tsx): useSend's onSubmit prevents React's own submission, so no reset",
  "src/app/(app)/layanan/angka-awal/form.tsx checked={answer === k}": ANGKA_AWAL,
  "src/app/(app)/layanan/angka-awal/form.tsx checked={hold}": ANGKA_AWAL,
  "src/app/(app)/layanan/angka-awal/form.tsx checked={r.on}": ANGKA_AWAL,
  "src/app/(app)/layanan/angka-awal/form.tsx checked={useKit}": ANGKA_AWAL,
  "src/app/(app)/layanan/angka-awal/form.tsx checked={usePairs}": ANGKA_AWAL,
  "src/app/(app)/jadwal/janji-forms.tsx checked={x.value === value}": "safe: useSend's onSubmit prevents React's own submission and posts the state, so no reset",
  "src/app/(app)/pemeriksaan/_media/area.tsx checked={value.agreed}": "safe: used only in Ambil Foto (photos.tsx), an onSubmit form that posts the state; no form action, no reset",
  "src/app/(app)/pemeriksaan/_media/area.tsx checked={value.noFace}": "safe: used only in Ambil Foto (photos.tsx), an onSubmit form that posts the state; no form action, no reset",
  "src/app/vendor/sesi/session-actions.tsx checked={chosen.has(k.table)}": "safe: an onSubmit form that posts the state; no form action, no reset",
  "src/app/vendor/tenant/[id]/closure.tsx checked={without}": "safe: an onSubmit form that posts the state; no form action, no reset",
  "src/app/vendor/templat/actions.tsx checked={activate}": "safe: an onSubmit form that posts the state; no form action, no reset",
  "src/app/vendor/tim/team-view.tsx checked={picked.includes(r)}": "safe: not in a form; Ubah Peran posts the state",
  'src/app/(app)/katalog/harga-cabang/forms.tsx checked={mode === "normal"}': "HYG-AUDIT-103: latent: its action moves n on every answer, so the keyed form remounts instead of resetting",
  'src/app/(app)/katalog/harga-cabang/forms.tsx checked={mode === "price"}': "HYG-AUDIT-103: latent: its action moves n on every answer, so the keyed form remounts instead of resetting",
  "src/app/(app)/pendampingan/forms.tsx checked={isSame}": "HYG-AUDIT-103: the form is not keyed on n, so it survives every answer (no name: only the screen diverges)",
  "src/app/(app)/persetujuan-tindakan/forms.tsx checked={signer === v}": "HYG-AUDIT-103: latent: its action moves n on every answer, so the keyed form remounts instead of resetting",
  'src/app/(app)/satusehat/forms.tsx checked={mode === "resolve"}': "HYG-AUDIT-103: latent: its action moves n on every answer, so the keyed form remounts instead of resetting",
  'src/app/(app)/satusehat/forms.tsx checked={mode === "unresolvable"}': "HYG-AUDIT-103: latent: its action moves n on every answer, so the keyed form remounts instead of resetting",
  'src/app/vendor/gangguan/[id]/actions.tsx checked={personal === false}': NOTICE,
  'src/app/vendor/gangguan/[id]/actions.tsx checked={personal === true}': NOTICE,
  'src/app/vendor/gangguan/[id]/actions.tsx checked={told}': NOTICE,
  'src/app/vendor/gangguan/notice-form.tsx checked={audience === "all"}': NOTICE,
  'src/app/vendor/gangguan/notice-form.tsx checked={audience === "chosen"}': NOTICE,
  'src/app/vendor/gangguan/notice-form.tsx checked={kind === k}': NOTICE,
  'src/app/vendor/gangguan/notice-form.tsx checked={parts.includes(p)}': NOTICE,
  'src/app/vendor/gangguan/notice-form.tsx checked={picked.includes(c.id)}': NOTICE,
};

describe("HYG-AUDIT-96: no controlled checkbox or radio in a form React resets after its action", () => {
  const files = globSync(["src/**/*.tsx"], { cwd: ROOT }).sort();
  const found = files.flatMap((f) => controlledInputs(readFileSync(join(ROOT, f), "utf8"), f));

  it("every controlled checkbox or radio in src is listed with its reason (the HYG-AUDIT-103 entries only shrink)", () => {
    expect(files.length).toBeGreaterThan(100);
    // No dedup: a second input with the same expression in the same file must be classified too.
    expect(found.map((c) => c.key).sort()).toEqual(Object.keys(KNOWN).sort());
    expect(Object.values(KNOWN).filter((reason) => !/^(safe|HYG-AUDIT-103): /.test(reason))).toEqual([]);
  });

  it("an entry called safe does not sit directly in a same-file form action that resets", () => {
    const safe = new Set(Object.keys(KNOWN).filter((k) => KNOWN[k].startsWith("safe")));
    expect(found.filter((c) => safe.has(c.key) && c.inResettingForm).map((c) => c.key)).toEqual([]);
  });

  it("the scan finds a controlled input in a form action and ignores the safe forms (positive control)", () => {
    const planted = [
      ['<form action={act}><input type="checkbox" checked={on} onChange={f} /></form>', 1],
      ['<form action={act}><label><input type="radio" checked={k === "a"} onChange={f} /></label></form>', 1],
      ['<form action={act}><input type="checkbox" defaultChecked={on} onChange={f} /></form>', 0],
      ['<form action={act} onReset={(e) => e.preventDefault()}><input type="checkbox" checked={on} onChange={f} /></form>', 0],
      ['<form onSubmit={s}><input type="checkbox" checked={on} onChange={f} /></form>', 0],
      ['<div><input type="checkbox" checked={on} onChange={f} /></div>', 0],
    ] as const;
    expect(planted.map(([t]) => controlledInputs(`const x = ${t};`).filter((c) => c.inResettingForm).length)).toEqual(planted.map(([, n]) => n));
    // defaultChecked is never listed; checked is, in or out of a form.
    expect(controlledInputs('const x = <><input defaultChecked={a} /><input checked={b} onChange={f} /></>;').map((c) => c.key)).toEqual(["scan.tsx checked={b}"]);
  });
});
