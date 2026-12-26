"use client";
// P18: the patient buys the medicine at an apotek; the rest of the prescription closes at the clinic. It cannot be opened again, so it is confirmed in a sheet.
import { useActionState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import type { RenderedContext } from "../../../modules/org/context/context";
import { rxElsewhereAction, type RxState } from "./actions";

export function ElsewhereForm({ ctx, visit, dispensing }: { ctx: RenderedContext; visit: string; dispensing: string }) {
  const [s, act] = useActionState<RxState, FormData>(rxElsewhereAction, {});
  return (
    <div className="grid min-w-0 gap-2">
      <p className="m-0 max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]">Pasien membeli obatnya di apotek lain? Catat di sini supaya obat ini tidak terus menunggu di apotek klinik.</p>
      <FormSheet label="Dibeli di Apotek Lain" note="Semua obat di resep ini yang belum dibayar dan belum diserahkan ditutup di klinik, termasuk ulangannya. Tidak bisa dibuka lagi." answer={s}>{(key, fresh) => (
        <form action={act} key={`e${s.n ?? 0}`} aria-label="Dibeli di apotek lain" className="grid min-w-0 gap-3">
          <ContextFields ctx={ctx} />{key}<input type="hidden" name="visit" value={visit} /><input type="hidden" name="dispensing" value={dispensing} />
          {fresh && <FormNotice answer={s} />}
          <SheetButtons save="Tutup Resep di Klinik" />
        </form>
      )}</FormSheet>
    </div>
  );
}
