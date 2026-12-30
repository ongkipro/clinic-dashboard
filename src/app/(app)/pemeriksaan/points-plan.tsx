"use client";
// Isi Titik Tindakan: all points of the treatment of the open draft in one sheet, from a pattern if wished; and the patterns of the clinic, of which a
// doctor takes away the own ones.
import { useActionState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { Mark } from "../../../modules/clinical/exam/exam";
import type { OffReason } from "../../../modules/clinical/exam/plan-state";
import type { Pattern } from "../../../modules/clinical/exam/patterns";
import type { RenderedContext } from "../../../modules/org/context/context";
import { PaperSheet } from "../pelimpahan/forms";
import type { PaperState } from "../pelimpahan/run";
import { patternRemoveAction, planPointsAction } from "./points-actions";
import { PointsEditor } from "./points-editor";

export function PlanPoints({ ctx, exam, marks, catalog, patterns }: { ctx: RenderedContext; exam: string; marks: Mark[]; catalog: { versionId: string; name: string; kind: string; off?: OffReason }[]; patterns: Pattern[] | null }) {
  const mine = marks.filter((m) => m.layer === "tindakan");
  // A product that is off or left the catalog since stays on its point under its real name (or fallback).
  const products = catalog.filter((c) => c.kind !== "package" && !c.off).map((c) => ({ id: c.versionId, name: c.name }));
  for (const m of mine) if (m.catalog_version_id && !products.some((p) => p.id === m.catalog_version_id)) {
    const kept = catalog.find((c) => c.versionId === m.catalog_version_id);
    products.push({ id: m.catalog_version_id, name: kept?.name ?? "Produk yang tidak lagi di katalog" });
  }
  const seen = mine.map((m) => m.id).join(",");
  return (
    <div className="grid min-w-0 gap-2 border-t border-border pt-4">
      <div className="justify-self-start">
        <PaperSheet ctx={ctx} action={planPointsAction} label={mine.length ? "Ubah Titik Tindakan" : "Isi Titik Tindakan"} name={mine.length ? "Ubah titik tindakan" : "Isi titik tindakan"} save="Simpan Titik"
          note="Semua titik rencana tindakan dalam satu kali simpan. Titik keluhan dan pemeriksaan tidak berubah." hidden={{ exam, seen }}>
          {(typed) => (
            <>
              <PointsEditor products={products} patterns={patterns ?? []}
                first={mine.map((m) => ({ template: m.template, x: m.x, y: m.y, label: m.label, dose_micro: m.dose_micro ?? 0, dose_unit: m.dose_unit ?? "unit", ...(m.catalog_version_id ? { item_id: m.catalog_version_id } : {}) }))} />
              {patterns === null && <p className="m-0 text-sm text-muted-foreground">Pola titik belum dapat ditampilkan. Titik tetap bisa diisi.</p>}
              <Field label="Simpan sebagai pola (opsional)" help="Isi nama bila susunan titik ini ingin dipakai lagi. Yang disimpan hanya nama dan letak titik, tanpa dosis dan produk. Dokter lain di klinik ini bisa memakainya.">
                {(c) => <input {...c} name="pattern_name" minLength={3} maxLength={80} defaultValue={typed("pattern_name")} placeholder="Contoh: Dahi 20 titik" className={FIELD_INPUT} />}
              </Field>
            </>
          )}
        </PaperSheet>
      </div>
      {patterns && patterns.length > 0 && (
        <Disclosure summary={`Pola titik klinik (${patterns.length})`}>
          <ul aria-label="Pola titik klinik" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {patterns.map((p) => (
              <li key={p.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-medium">{p.name}</span><span className="block text-muted-foreground">{`${p.points.length} titik, dibuat ${p.own ? "Anda" : p.by}`}</span></span>
                {p.own && <RemovePattern ctx={ctx} id={p.id} name={p.name} />}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </div>
  );
}
function RemovePattern({ ctx, id, name }: { ctx: RenderedContext; id: string; name: string }) {
  const [s, act] = useActionState<PaperState, FormData>(patternRemoveAction, {});
  return (
    <form action={act} aria-label={`Hapus pola ${name}`} className="grid min-w-0 justify-items-end gap-1">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="pattern" value={id} />
      <SubmitButton variant="ghost">Hapus Pola</SubmitButton>
      <FormNotice answer={s} />
    </form>
  );
}
