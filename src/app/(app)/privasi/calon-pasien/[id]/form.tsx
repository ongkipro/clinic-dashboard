"use client";
// The answer of the privacy officer to one request (ACCESS-13): clear, hold or decline; a question is only answered. What cannot be done now is
// not offered. The person is told first: after the clearing the number and the chat are gone.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot } from "../../../../../components/templates/form-page";
import { Field } from "../../../../../components/ui/field";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FormSelect } from "../../../../../components/ui/form-select";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../../kasir/confirm";
import { type ContactFormState, decideContactAction } from "../actions";
import { DECLINED, HELD, METHOD, TOLD } from "../labels";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
const options = (o: Record<string, string>) => [<option key="" value="" disabled>Pilih</option>, ...Object.entries(o).map(([k, l]) => <option key={k} value={k}>{l}</option>)];
type Answer = "cleared" | "held" | "declined" | "answered";

export function DecideForm({ ctx, id, question, clearable, held, what, seen }: {
  ctx: RenderedContext; id: string; question: boolean; clearable: boolean; held: boolean; what: string; seen: string;
}) {
  const [s, act, pending] = useActionState<ContactFormState, FormData>(decideContactAction, {});
  const v = s.values ?? {};
  const [picked, setPicked] = useState<Answer | "">(question ? "answered" : "");
  const answer = picked === "cleared" && !clearable ? "" : picked;
  return (
    <form action={act} aria-label="Jawab permintaan" className="@container grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      <input type="hidden" name="id" value={id} /><input type="hidden" name="seen" value={seen} />
      {question ? <input type="hidden" name="state" value="answered" /> : (
        <Field label="Jawaban">{(c) => (
          <FormSelect {...c} name="state" value={answer} required requiredMessage="Pilih jawabannya dulu." onChange={(e) => setPicked(e.target.value as Answer)}>
            <option value="" disabled>Pilih jawaban</option>
            {clearable && <option value="cleared">Hapus datanya</option>}
            <option value="held">{held ? "Tunda lagi" : "Tunda"}</option>
            <option value="declined">Jangan hapus</option>
          </FormSelect>
        )}</Field>
      )}
      {answer === "cleared" && (
        <>
          <Field label="Cara memastikan nomor ini milik pemohon">{(c) => <FormSelect {...c} name="method" defaultValue={v.method ?? ""} required requiredMessage="Pilih caranya.">{options(METHOD)}</FormSelect>}</Field>
          <label className="flex min-h-[var(--target)] items-start gap-2 py-1.5 text-sm">
            <input type="checkbox" name="nothing_open" required defaultChecked={v.nothing_open === "on"} className="mt-0.5 size-4 shrink-0 accent-primary" />
            <span>Sudah saya periksa: tidak ada pembayaran, keluhan, atau sengketa yang belum selesai.</span>
          </label>
        </>
      )}
      {answer === "held" && <Field label="Alasan ditunda">{(c) => <FormSelect {...c} name="reason_held" defaultValue={v.reason_held ?? ""} required requiredMessage="Pilih alasannya.">{options(HELD)}</FormSelect>}</Field>}
      {answer === "declined" && <Field label="Alasan tidak dihapus">{(c) => <FormSelect {...c} name="reason_declined" defaultValue={v.reason_declined ?? ""} required requiredMessage="Pilih alasannya.">{options(DECLINED)}</FormSelect>}</Field>}
      {answer && (
        <Field label={question ? "Sudah dijawab lewat" : "Orangnya sudah dikabari lewat"} help={answer === "cleared" ? "Kabari dulu: data apa yang dihapus, alasannya, tanggalnya, dan kontak klinik. Setelah dihapus, nomor dan isi chatnya tidak bisa dibuka lagi." : undefined}>
          {(c) => <FormSelect {...c} name="told" defaultValue={v.told ?? ""} required requiredMessage="Pilih lewat apa.">{options(TOLD)}</FormSelect>}
        </Field>
      )}
      <FormNotice answer={s} />
      <FormFoot>
        {answer === "cleared"
          ? <ConfirmSubmit label="Hapus Data" pending={pending} ask={(f) => (f.get("method") && f.get("told") && f.get("nothing_open") ? `Hapus nama, nomor, catatan, dan isi chat orang ini (${what})? Ini tidak dapat dibatalkan.` : null)} />
          : <SubmitButton>{question ? "Tandai Sudah Dijawab" : "Simpan Jawaban"}</SubmitButton>}
      </FormFoot>
    </form>
  );
}
