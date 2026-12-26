// S-vendor-6: the form that asks for another billing value opens with the value in force. Opened with "bukan PKP" while PKP was in force, whoever
// only added evidence asked for every later bill without PPN.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));
const { DecisionForm } = await import("../../src/app/vendor/tagihan/pengaturan/settings-forms");
type Props = Parameters<typeof DecisionForm>[0];

const none: Props["current"] = { tax_status: null, tax_treatment: null, income_tax_bp: null, bank_account: null, fee_bearer: null, settlement_rules: [] };
const html = (kind: Props["kind"], current: Partial<Props["current"]> = {}) =>
  renderToStaticMarkup(createElement(DecisionForm, { kind, today: "2026-12-25", person: "Uji", current: { ...none, ...current } }));

it("tax status: PKP in force opens as PKP with its date; nothing or bukan PKP in force opens as bukan PKP", () => {
  const pkp = html("tax_status", { tax_status: { is_pkp: true, from: "2026-01-01" } });
  expect(pkp).toMatch(/<option value="ya" selected="">/);
  expect(pkp).toMatch(/name="from"[^>]*value="2026-01-01"|value="2026-01-01"[^>]*name="from"/);
  for (const h of [html("tax_status"), html("tax_status", { tax_status: { is_pkp: false, from: null } })]) {
    expect(h).toMatch(/<option value="tidak" selected="">/);
    expect(h).not.toContain('name="from"');
  }
});
it("the rate, the account and the paid status in force stand in their forms", () => {
  expect(html("income_tax", { income_tax_bp: 50 })).toMatch(/<option value="50" selected="">/);
  expect(html("income_tax")).toMatch(/<option value="200" selected="">/);
  expect(html("bank_account", { bank_account: { bank: "Bank Uji", number: "1234567890", holder: "PT Uji" } })).toMatch(/value="1234567890"/);
  expect(html("settlement_rule", { settlement_rules: [{ meaning: "failed", status: "GAGAL" }, { meaning: "settled", status: "SUCCESS" }] })).toMatch(/value="SUCCESS"/);
});
