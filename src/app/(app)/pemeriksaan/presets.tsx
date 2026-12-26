"use client";
// Paket Resep and "Pakai resep lalu" in the Resep panel (CW-9): choose, read the lines, fill the draft; the lines stay editable there and are signed as before.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { PresetLine, RxPresets } from "../../../modules/pharmacy/presets";
import { dayAt } from "../branch-time";
import { PaperSheet } from "../pelimpahan/forms";
import type { PaperState } from "../pelimpahan/run";
import { fillAction, presetChangeAction, presetSaveAction } from "./preset-actions";

const lineText = (l: PresetLine) => `${l.name}, ${l.quantity.replace(".", ",")}: ${l.signa}`;

export function FillDraft({ ctx, rx, tz, p }: { ctx: RenderedContext; rx: string; tz: string; p: RxPresets }) {
  const [s, act] = useActionState<PaperState, FormData>(fillAction, {});
  const [source, setSource] = useState("");
  if (!p.last && p.presets.length === 0) return null;
  const lines = source === `last:${p.last?.id}` ? p.last?.lines : p.presets.find((x) => `preset:${x.id}` === source)?.lines;
  return (
    <form action={act} aria-label="Pakai paket atau resep lalu" className="grid min-w-0 gap-2 border-t border-border pt-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="rx" value={rx} />
      <Field label="Isi dari paket atau resep lalu">{(c) => (
        <FormSelect {...c} name="source" value={source} onValueChange={setSource}>
          <option value="">Pilih</option>
          {p.last && <option value={`last:${p.last.id}`}>{`Resep lalu, ${dayAt(p.last.on, tz)}, ${p.last.by}`}</option>}
          {p.presets.map((x) => <option key={x.id} value={`preset:${x.id}`}>{x.own ? x.name : `${x.name} (${x.by})`}</option>)}
        </FormSelect>
      )}</Field>
      {lines && <ul aria-label="Isi yang dipilih" className="m-0 grid min-w-0 list-none gap-0.5 p-0 text-sm text-muted-foreground">{lines.map((l, i) => <li key={i} className="[overflow-wrap:anywhere]">{lineText(l)}</li>)}</ul>}
      <Button type="submit" variant="outline" disabled={!source} className="justify-self-start max-md:w-full">Isi ke Draf</Button>
      <FormNotice answer={s} />
    </form>
  );
}

export function SavePreset({ ctx, rx }: { ctx: RenderedContext; rx: string }) {
  return (
    <PaperSheet ctx={ctx} action={presetSaveAction} label="Simpan sebagai Paket" name="Simpan sebagai Paket" save="Simpan Paket" hidden={{ rx }}
      note="Yang disimpan nama obat, jumlah, aturan pakai dan lama pakai. Data pasien dan tebus ulang tidak ikut.">
      {(typed) => (
        <>
          <Field label="Nama paket">{(c) => <input {...c} name="name" required minLength={3} maxLength={80} defaultValue={typed("name")} placeholder="Contoh: Jerawat ringan" className={FIELD_INPUT} />}</Field>
          <label className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-3 text-sm">
            <input type="checkbox" name="shared" value="1" defaultChecked={typed("shared") === "1"} className="size-4 shrink-0 accent-primary" />
            <span className="min-w-0">Dokter lain di klinik ini boleh memakainya</span>
          </label>
        </>
      )}
    </PaperSheet>
  );
}

export function PresetList({ ctx, p }: { ctx: RenderedContext; p: RxPresets }) {
  const own = p.presets.filter((x) => x.own);
  if (own.length === 0) return null;
  return (
    <Disclosure summary={`Paket resep saya (${own.length})`}>
      <ul aria-label="Paket resep saya" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
        {own.map((x) => (
          <li key={x.id} className="grid min-w-0 gap-1 py-2 text-sm">
            <span className="font-medium [overflow-wrap:anywhere]">{`${x.name}${x.shared ? ", dibagikan" : ""}`}</span>
            <span className="text-muted-foreground [overflow-wrap:anywhere]">{x.lines.map(lineText).join("; ")}</span>
            <PresetButtons ctx={ctx} id={x.id} name={x.name} shared={x.shared} />
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}
function PresetButtons({ ctx, id, name, shared }: { ctx: RenderedContext; id: string; name: string; shared: boolean }) {
  const [s, act] = useActionState<PaperState, FormData>(presetChangeAction, {});
  return (
    <form action={act} aria-label={`Paket ${name}`} className="flex min-w-0 flex-wrap items-center gap-1">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="preset" value={id} />
      <SubmitButton variant="ghost" name="what" value={shared ? "unshare" : "share"}>{shared ? "Berhenti Membagikan" : "Bagikan ke Klinik"}</SubmitButton>
      <SubmitButton variant="ghost" name="what" value="remove">Hapus Paket</SubmitButton>
      <FormNotice answer={s} className="basis-full" />
    </form>
  );
}
