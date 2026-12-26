"use server";
// Racik Persediaan (GF-10, 0548): the switch of the owner, the formula of the pharmacist and one making. The database decides; the words are in labels.ts.
import { redirect } from "next/navigation";
import { str, UUID } from "../../../../lib/form";
import { QTY_HINT, qtyField } from "../../../../modules/import/sheet";
import { decideFormula, type FormulaInput, makeStock, saveFormula, switchMaking } from "../../../../modules/inventory/making";
import { goodsRun, type GoodsState, stay } from "../run";
import { FORMS, MAX_LINES, REASON } from "./labels";

const QTY = /^\d{1,7}(\.\d{1,4})?$/;
const good = (q: string) => QTY.test(q) && Number(q) > 0;
const where = "stok/racik";

export async function switchAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const on = str(f, "on") === "ya", note = str(f, "note");
  if (note && (note.length < 3 || note.length > 300)) return stay(p, "Tulis catatan 3 sampai 300 huruf, atau kosongkan.", "note");
  if (on && str(f, "ready") !== "on") return stay(p, "Centang dulu bahwa klinik boleh meracik persediaan.", "ready");
  return goodsRun(p, f, { ok: on ? "Racik Persediaan aktif." : "Racik Persediaan dimatikan. Racikan yang sudah ada tetap bisa dipakai.", where, reason: REASON }, (db, key) => switchMaking(db, key, on, note || null));
}

/** Lines arrive as q:<item id> from stock and as name:<n>, unit:<n>, more:<n> for what is not in stock. */
export async function formulaAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const id = str(f, "formula"), item = str(f, "item"), form = str(f, "form"), made = qtyField(str(f, "yield")), days = str(f, "days"), reason = str(f, "reason"), storage = str(f, "storage"), steps = str(f, "steps");
  // One answer at a time, in the order the fields stand on the page.
  if (id && !UUID.test(id)) return stay(p, REASON.formula_state);
  if (!UUID.test(item)) return stay(p, "Pilih racikan yang dibuat.", "item");
  if (!good(made)) return stay(p, "Tulis jumlah jadi untuk formula ini.", "yield");
  const lines: FormulaInput["ingredients"] = [];
  for (const [k, v] of f.entries()) {
    if (!k.startsWith("q:") || typeof v !== "string") continue;
    const q = qtyField(v);
    if (!UUID.test(k.slice(2)) || !good(q)) return stay(p, `Tulis jumlah setiap bahan. ${QTY_HINT}`);
    lines.push({ itemId: k.slice(2), quantity: q });
  }
  for (let i = 0; i < MAX_LINES; i++) {
    const [name, unit, raw] = [`name:${i}`, `unit:${i}`, `more:${i}`].map((k) => str(f, k));
    if (!name && !unit && !raw) continue;
    const q = qtyField(raw);
    if (name.length < 2 || !unit || !good(q)) return stay(p, `Lengkapi nama, satuan, dan jumlah bahan lain ke-${i + 1}.`);
    lines.push({ name, unit, quantity: q });
  }
  if (lines.length === 0 || lines.length > MAX_LINES) return stay(p, `Isi 1 sampai ${MAX_LINES} bahan.`);
  if (!(FORMS as readonly string[]).includes(form)) return stay(p, REASON.compounding_form, "form");
  if (!/^\d{1,3}$/.test(days) || Number(days) < 1) return stay(p, "Tulis batas pakainya dalam hari.", "days");
  if (reason && (reason.length < 3 || reason.length > 200)) return stay(p, REASON.use_by_reason, "reason");
  if (storage !== "ruang" && storage !== "sejuk" && storage !== "dingin") return stay(p, "Pilih cara simpan.", "storage");
  if (steps.length < 3 || steps.length > 4000) return stay(p, "Tulis langkah pembuatannya, 3 sampai 4.000 huruf.", "steps");
  const s = await goodsRun(p, f, { ok: "Draf formula disimpan.", where, reason: REASON, id: (r: { formulaId: string }) => r.formulaId },
    (db, key) => saveFormula(db, key, id || null, { itemId: item, form: form as FormulaInput["form"], yield: made, steps, useByDays: Number(days), reason: reason || null, storage, ingredients: lines }));
  if (s.ok) redirect(`/stok/racik/formula/${s.id}?ok=draf`, "replace");
  return s;
}
export async function releaseAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const id = str(f, "formula");
  if (!UUID.test(id)) return stay(p, REASON.formula_state);
  return goodsRun(p, f, { ok: "Formula dirilis dan bisa dipakai di semua cabang.", where, reason: REASON }, (db, key) => decideFormula(db, key, id, "release"));
}
export async function withdrawAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const id = str(f, "formula"), reason = str(f, "reason");
  if (!UUID.test(id)) return stay(p, REASON.formula_state);
  if (reason.length < 3 || reason.length > 300) return stay(p, REASON.reason, "reason");
  return goodsRun(p, f, { ok: "Formula ditarik. Racikan yang sudah jadi tetap di stok.", where, reason: REASON }, (db, key) => decideFormula(db, key, id, "withdraw", reason));
}
export async function makeAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const id = str(f, "formula"), depot = str(f, "depot"), quantity = qtyField(str(f, "quantity")), made = qtyField(str(f, "made"));
  if (!UUID.test(id)) return stay(p, REASON.formula_state);
  if (!good(quantity)) return stay(p, "Hitung dulu bahannya untuk jumlah yang akan dibuat.");
  if (!UUID.test(depot)) return stay(p, "Pilih depot tempat bahannya diambil.", "depot");
  if (!good(made)) return stay(p, "Tulis jumlah yang benar-benar jadi.", "made");
  if (Number(made) > Number(quantity)) return stay(p, REASON.made_over_plan, "made");
  const s = await goodsRun(p, f, { ok: "Racikan tercatat.", where, reason: REASON, id: (r: { makingId: string }) => r.makingId }, (db, key) => makeStock(db, key, id, { quantity, made, depotId: depot, overWeek: str(f, "over_week") === "on" }));
  if (s.ok) redirect(`/stok/racik/${s.id}?ok=jadi`, "replace");
  return s;
}
