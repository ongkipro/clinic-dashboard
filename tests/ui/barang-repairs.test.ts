// Wave 37 lane barang small repairs (rows 5, 6, 7): rupiah preview under Deposit and Harga di platform,
// controlled fields so a refusal keeps what was typed in Buang/Ganti Tester and RefuseForm, and
// redirecting a service opened at /katalog/<id>/ubah to /layanan/<id>/ubah.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { FormInput } from "../../src/components/ui/form-input";

const io = vi.hoisted(() => ({ detail: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); },
  notFound: () => { throw new Error("not-found"); },
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));
vi.mock("../../src/app/(app)/katalog/data", () => ({
  EDITORS: ["owner", "admin_pusat", "manager"],
  loadItem: async () => io.detail,
}));

const ROOT = join(import.meta.dirname, "../..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

function jsxElements(file: string, tag: string) {
  const sf = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Record<string, string>[] = [];
  const walk = (n: ts.Node) => {
    if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.tagName.getText() === tag) {
      const attrs: Record<string, string> = {};
      for (const p of n.attributes.properties) {
        if (ts.isJsxAttribute(p)) attrs[p.name.getText()] = p.initializer ? p.initializer.getText() : "true";
      }
      found.push(attrs);
    }
    n.forEachChild(walk);
  };
  walk(sf);
  return found;
}

describe("row 5: rupiah preview under Deposit and Harga di platform", () => {
  it("Deposit in katalog/member/forms.tsx and Harga di platform in katalog/voucher-platform/forms.tsx set preview='rupiah' and render Rp5.000.000", () => {
    const memberDeposit = jsxElements("src/app/(app)/katalog/member/forms.tsx", "FormInput").find((a) => a.name === '"deposit"');
    const platformPrice = jsxElements("src/app/(app)/katalog/voucher-platform/forms.tsx", "FormInput").find((a) => a.name === '"price"');
    expect(memberDeposit?.preview).toBe('"rupiah"');
    expect(platformPrice?.preview).toBe('"rupiah"');
    expect(renderToStaticMarkup(React.createElement(FormInput, { name: "deposit", lock: "rupiah", preview: "rupiah", defaultValue: "5000000" }))).toContain("Rp5.000.000");
    expect(renderToStaticMarkup(React.createElement(FormInput, { name: "price", lock: "rupiah", preview: "rupiah", defaultValue: "5000000" }))).toContain("Rp5.000.000");
  });
});

describe("row 6: a refusal keeps what was typed in Buang/Ganti Tester and RefuseForm", () => {
  it("Buang Tester reason and Ganti Tester fields in stok/sampel/forms.tsx are controlled with value and onChange/onValueChange", () => {
    const src = read("src/app/(app)/stok/sampel/forms.tsx");
    const testerPart = src.slice(src.indexOf("export function TesterActions"));
    const sf = ts.createSourceFile("tester.tsx", testerPart, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const byName = new Map<string, Record<string, string>>();
    const walk = (n: ts.Node) => {
      if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && /^(input|FormCombobox)$/.test(n.tagName.getText())) {
        const attrs: Record<string, string> = {};
        for (const p of n.attributes.properties) {
          if (ts.isJsxAttribute(p)) attrs[p.name.getText()] = p.initializer ? p.initializer.getText() : "true";
        }
        if (attrs.name) byName.set(attrs.name.replaceAll('"', ""), attrs);
      }
      n.forEachChild(walk);
    };
    walk(sf);
    expect(byName.get("reason")).toMatchObject({ value: expect.any(String), onChange: expect.any(String) });
    expect(byName.get("note")).toMatchObject({ value: expect.any(String), onChange: expect.any(String) });
    expect(byName.get("used_by")).toMatchObject({ value: expect.any(String), onValueChange: expect.any(String) });
    expect(byName.get("batch")).toMatchObject({ value: expect.any(String), onValueChange: expect.any(String) });
  });

  it("RefuseForm reason in stok/permintaan/forms.tsx is controlled with value and onChange", () => {
    const refuseInputs = jsxElements("src/app/(app)/stok/permintaan/forms.tsx", "FormInput").filter((a) => a.name === '"reason"');
    expect(refuseInputs).toHaveLength(1);
    expect(refuseInputs[0]).toMatchObject({ value: expect.any(String), onChange: expect.any(String) });
  });
});

describe("row 7: /katalog/[id]/ubah redirects a service to /layanan/[id]/ubah", () => {
  const ID = "00000000-0000-4000-8000-000000000077";
  const base = (kind: string) => ({
    kind: "ok",
    canEdit: true,
    seesClinical: true,
    role: "owner",
    staffId: "00000000-0000-4000-8000-000000000001",
    ctx: { t: "00000000-0000-4000-8000-000000000002", r: "owner", b: "" },
    item: { id: ID, kind, code: "K-1" },
    commercial: null,
    versions: [{
      id: "00000000-0000-4000-8000-000000000088", version: 1, state: "active", name: "Item Uji",
      taxCategory: "taxable_goods", taxBasis: "Barang", normalPrice: 100_000, controlCount: 0,
      controlValidityDays: null, bookingDpEnabled: false, bookingDpAmount: null, minDpPct: null,
      installmentsAllowed: false, validityDays: null, commissionScope: [],
      indications: null, contraindications: null, consentTemplate: null, delegation: null,
    }],
    stopped: null, photo: null, openReview: null, prices: null, contents: null,
    defaults: { validityDays: 365, minDpPct: 0, installmentsAllowed: true }, pkp: false,
  });

  async function renderBody() {
    const page = (await import("../../src/app/(app)/katalog/[id]/ubah/page")).default;
    const el = page({ params: Promise.resolve({ id: ID }) }) as { props: { children: { type: (p: unknown) => Promise<unknown>; props: unknown } } };
    const b = el.props.children;
    return renderToStaticMarkup((await b.type(b.props)) as never);
  }

  it("redirects a service to /layanan/<id>/ubah and renders the form for a product", async () => {
    io.detail = base("service");
    await expect(renderBody()).rejects.toThrow(`redirect /layanan/${ID}/ubah`);
    io.detail = base("product");
    const html = await renderBody();
    expect(html).toContain("Ubah Item Uji");
  });
});
