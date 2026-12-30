// Money inputs repeat typed amounts in rupiah words (row 1): every FormInput with lock="rupiah" in money folders has preview="rupiah"
// (except the inline bill-row discount disc:i), never inside a <label>; TopUpForm names its amount on the button; BlindCountForm previews
// only what was typed and never leaks the system cash sum. No database.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath() {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect() {}, notFound() {} }));
vi.mock("react", async (real) => {
  const r = await real<typeof import("react")>();
  return { ...r, useActionState: (_a: unknown, first: unknown) => [state.answer ?? first, () => {}, false] };
});
vi.mock("../../src/app/(app)/kasir/tutup/actions", () => ({ countAction: async () => ({}) }));
vi.mock("../../src/app/(app)/kasir/paket-saldo/actions", () => ({
  addBeneficiaryAction: async () => ({}), cancelAction: async () => ({}), cancelScheduleAction: async () => ({}),
  contentsAction: async () => ({}), elsewhereAction: async () => ({}), interruptedAction: async () => ({}),
  memberAction: async () => ({}), releaseAction: async () => ({}), removeBeneficiaryAction: async () => ({}),
  reserveAction: async () => ({}), scheduleAction: async () => ({}), substitutionAction: async () => ({}),
  substitutionBillAction: async () => ({}), topUpAction: async () => ({}), useTodayAction: async () => ({}),
}));
vi.mock("../../src/app/(app)/kasir/actions", () => ({ findPatientAction: async () => ({}) }));

import { TopUpForm } from "../../src/app/(app)/kasir/paket-saldo/forms";
import { BlindCountForm } from "../../src/app/(app)/kasir/tutup/count-blind";

const APP = join(import.meta.dirname, "../../src/app/(app)");
const FOLDERS = ["kasir", "piutang", "komisi", "keuangan", "laporan"];
const ID = "0197f0a0-0000-7000-8000-000000000001";
const ctx = { t: ID, r: "fo_cashier", b: ID } as never;

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...tsxFiles(p));
    else if (e.isFile() && e.name.endsWith(".tsx")) out.push(p);
  }
  return out;
}

function propText(props: ts.NodeArray<ts.JsxAttributeLike>, name: string): string | null {
  const attr = props.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name);
  if (!attr?.initializer) return null;
  if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text;
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) return attr.initializer.expression.getText();
  return attr.initializer.getText();
}

beforeEach(() => { state.answer = null; });

describe("rupiah preview across money pages", () => {
  it("every FormInput with lock=\"rupiah\" has preview=\"rupiah\" (except disc:i) and never sits inside a <label>", () => {
    const missing: string[] = [];
    const exempt: string[] = [];
    const insideLabel: string[] = [];
    for (const folder of FOLDERS) {
      for (const file of tsxFiles(join(APP, folder))) {
        const rel = relative(APP, file);
        const sf = ts.createSourceFile(rel, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
        const visit = (n: ts.Node, inLabel: boolean) => {
          const isLabel = ts.isJsxElement(n) && n.openingElement.tagName.getText() === "label";
          if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.tagName.getText() === "FormInput") {
            const props = n.attributes.properties;
            const lock = propText(props, "lock");
            const preview = propText(props, "preview");
            const name = propText(props, "name") ?? "";
            const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
            if (lock === "rupiah") {
              if (preview !== "rupiah") {
                if (/^`disc:/.test(name) || name.startsWith("disc:")) exempt.push(`${rel}:${line} (${name})`);
                else missing.push(`${rel}:${line} (${name})`);
              }
            }
            if (preview === "rupiah" && inLabel) insideLabel.push(`${rel}:${line} (${name})`);
          }
          n.forEachChild((c) => visit(c, inLabel || isLabel));
        };
        visit(sf, false);
      }
    }
    expect(missing).toEqual([]);
    expect(exempt).toHaveLength(1);
    expect(insideLabel).toEqual([]);
  });
});

describe("TopUpForm button amount", () => {
  const due = { kind: "package" as const, id: ID, name: "Paket Laser", branch: "Cabang Selatan", branch_id: ID, owed: 1_500_000, least: 500_000, since: null, next: 750_000 };
  it("names the amount for member deposit, cross-branch payment, and bare Isi Saldo", () => {
    const member = renderToStaticMarkup(h(TopUpForm, { ctx, patient: ID, branch: null, prominent: true, level: { id: ID, name: "Gold", deposit: 5_000_000 } }));
    expect(member).toContain("Terima Deposit Rp5.000.000");

    const cross = renderToStaticMarkup(h(TopUpForm, { ctx, patient: ID, branch: null, prominent: true, due }));
    expect(cross).toContain("Terima Rp750.000 di Cabang Ini");

    const bare = renderToStaticMarkup(h(TopUpForm, { ctx, patient: ID, branch: null, prominent: true }));
    expect(bare).toContain(">Isi Saldo<");
    expect(bare).not.toContain("Isi Saldo Rp");
  });
});

describe("BlindCountForm preview without leaking expected cash", () => {
  it("shows Rp1.500.000 once for typed 1500000 and never mentions system cash", () => {
    state.answer = { n: 1, values: { counted_cash: "1500000" } };
    const out = renderToStaticMarkup(h(BlindCountForm, { ctx, shift: ID }));
    expect(out.match(/Rp1\.500\.000/g)).toHaveLength(1);
    expect(out).not.toContain("Tunai menurut sistem");
    expect(out).not.toMatch(/<label[^>]*>[\s\S]*data-slot="rupiah-preview"[\s\S]*<\/label>/);
  });
});
