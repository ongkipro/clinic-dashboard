// P17 on screen: the forms render with what the database gave, in plain Indonesian without shop words or an em dash; a refusal keeps what was typed.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
import { Compounded } from "../../src/app/(app)/apotek/compounded";
import { HandOverForm, mapStart } from "../../src/app/(app)/apotek/forms";
import { CompoundForm, CopyForm, DaysForm, IngredientAllergy, PickupForm, SplitForm } from "../../src/app/(app)/apotek/rx-forms";
import { PICKUP_BLOCKER } from "../../src/app/(app)/apotek/rx-model";
import { RX_REASON } from "../../src/app/(app)/apotek/rx-reasons";
import { WaitingPickups } from "../../src/app/(app)/kasir/pickups";
import { ProfileForm, RulesForm } from "../../src/app/(app)/stok/golongan/forms";
import type { Profile } from "../../src/modules/inventory/groups";

const ctx = { t: "t", r: "pharmacist", b: "b" } as never;
const html = (e: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(e);
const text = (s: string) => s.replace(/<(style|script)>[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const profile: Profile = { item_id: "i", code: "P-1", name: "Krim Uji", kind: "product", unit: "tube", registration_no: null, class: null, suggested: null, incomplete: "group", group: null, injectable: false, counts_injectable: false,
  no_pack_number: false, maker: null, form: null, strength: null, pack_content: null, registration_until: null, registration_checked_on: null, registration_days: null, at: null, by: null };
const row = (id: string, price: number | null, patient = "p1") => ({ id, patient_id: patient, patient: `Pasien ${patient}`, mrn: "RM-1", name: `Obat ${id}`, quantity: 2, kind: "repeat" as const, price, requested_at: "2026-12-01T01:00:00Z" });

it("four checks for a cosmetic without a prescription, seven otherwise; the form names the ones it showed", () => {
  const four = html(h(HandOverForm, { ctx, dispensing: "d", blocked: null, needed: ["identity", "allergy", "label", "counselling"] }));
  expect(text(four)).toContain("Empat cek apoteker");
  expect(four.match(/type="checkbox"/g)).toHaveLength(4);
  expect(four).toContain('name="asked" value="identity allergy label counselling"');
  expect(html(h(HandOverForm, { ctx, dispensing: "d", blocked: null })).match(/type="checkbox"/g)).toHaveLength(7);
  // nothing ticked and no reason written: Serahkan waits
  expect(html(h(HandOverForm, { ctx, dispensing: "d", blocked: null }))).toMatch(/<button[^>]*aria-disabled="true"[^>]*>Serahkan</);
  expect(text(four)).toContain("Diambil oleh"); // who collects it (P19)
});
it("the pick-up asks three questions, and a reason only when it is early", () => {
  const early = text(html(h(PickupForm, { ctx, item: "i", left: 30, unit: "tablet", early: "24 Des 2026" })));
  expect(early).toContain("Alasan diambil lebih awal");
  const normal = html(h(PickupForm, { ctx, item: "i", left: 30, unit: "tablet", early: null }));
  expect(text(normal)).not.toContain("Alasan diambil lebih awal");
  for (const k of ["allergy", "pregnancy", "side_effects"]) expect(normal).toContain(`name="${k}"`);
});
it("an ingredient the patient is allergic to is named while the medicine is being made; a \"no\" is no allergy", () => {
  const said = (name: string) => html(h(IngredientAllergy, { allergies: ["Tretinoin", "Tidak ada alergi serum"], name }));
  expect(said("Krim Tretinoin 0,05%")).toMatch(/role="alert".*Pasien alergi Tretinoin/);
  for (const name of ["Vaselin album", "Serum", ""]) expect(said(name)).toBe("");
});
it("the desk bills one patient at a time, and says it when a price is missing", () => {
  const s = html(h(WaitingPickups, { ctx, rows: [row("a", 10_000), row("b", 5_000), row("c", null, "p2")] }));
  expect(s.match(/Buat Tagihan/g)).toHaveLength(1);
  expect(text(s)).toMatch(/Rp30\.000.*Harga belum diisi/);
});
it("plain words: no shop words, no em dash, no internal codes", () => {
  const all = [
    ...Object.values(RX_REASON), ...Object.values(PICKUP_BLOCKER).flatMap((x) => [x.label, x.next]), text(html(h(DaysForm, { ctx, dispensing: "d", days: null, needed: true, prescribed: true }))), text(html(h(SplitForm, { ctx, dispensing: "d", name: "Krim", total: 3, unit: "tube", paid: true }))),
    text(html(h(CopyForm, { ctx, dispensing: "d" }))), text(html(h(CompoundForm, { ctx, dispensing: "d", batches: [], today: "2026-12-24", days: 14, forms: [{ form: "setengah_padat", proposal: 30, maximum: 35 }, { form: "cair", proposal: 7, maximum: 14 }] }))), text(html(h(ProfileForm, { ctx, p: profile }))),
    text(html(h(RulesForm, { ctx, today: "2026-12-24", suggested: "2027-01-23", current: null, canEnd: false }))),
    text(html(h(Compounded, { tz: "Asia/Jakarta", unit: "pot", c: { batch_no: "RC261224-ABCDEF", use_by: "2027-01-10", storage: "sejuk", at: "2026-12-24T03:00:00Z", by: "Apt. Uji", quantity: 1, hand_by: "2026-12-31", ingredients: [{ name: "Vaselin", quantity: 10, unit: "g" }] } }))),
  ].join("\n");
  expect(all.match(/.{0,40}(keranjang|checkout|pesanan|pembeli\b|pengiriman).{0,20}/gi) ?? []).toEqual([]);
  expect(all.match(/.{0,40}(—|ERR_|undefined|NaN).{0,20}/g) ?? []).toEqual([]);
});

describe("Petakan: what stands in the form before the pharmacist saves it", () => {
  const items = [{ stock_item_id: "s1", name: "Krim Anestesi", code: "K", unit: "gram" }, { stock_item_id: "s2", name: "Kasa Steril", code: "KS", unit: "box" }];
  it("the item the recipe names, with the recipe's quantity only where both count in one unit; an unknown name leaves both open", () => {
    expect(mapStart(" krim  anestesi", { qty: 2.5, unit: "Gram" }, items)).toEqual({ item: "s1", qty: "2,5" });
    expect(mapStart("Kasa steril", { qty: 2, unit: "lembar" }, items)).toEqual({ item: "s2", qty: "" });
    expect(mapStart("Bahan lain", { qty: 1, unit: "gram" }, items)).toEqual({ item: "", qty: "" });
  });
});
