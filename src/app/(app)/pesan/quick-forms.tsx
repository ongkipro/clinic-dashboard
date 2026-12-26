"use client";
// Tambah / Ubah Balasan (VF-1): one quick reply in a sheet. The blanks are filled when it is used (lib/quick-reply.ts).
import { Pencil, Plus } from "lucide-react";
import { useActionState, useRef } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import { BLANKS } from "../../../lib/quick-reply";
import type { QuickReply } from "../../../modules/messaging/inbox/replies";
import type { RenderedContext } from "../../../modules/org/context/context";
import { quickReplyAction } from "./answer-actions";

export function QuickReplyForm({ ctx, branches, everyBranch, reply }: { ctx: RenderedContext; branches: { id: string; name: string }[]; everyBranch: boolean; reply?: QuickReply }) {
  const [s, act, pending] = useActionState(quickReplyAction, {});
  const text = useRef<HTMLTextAreaElement>(null);
  const v = s.values;
  const put = (blank: string) => {
    const t = text.current;
    if (!t) return;
    t.setRangeText(blank, t.selectionStart, t.selectionEnd, "end");
    t.focus();
  };
  return (
    <FormSheet label={reply ? "Ubah Balasan" : "Tambah Balasan"} buttonLabel={reply ? `Ubah ${reply.title}` : undefined} button={reply ? "Ubah" : undefined} prominent={!reply}
      note="Kalimat umum klinik. Jangan menulis nama, keluhan, atau perawatan seorang pasien di sini." icon={reply ? <Pencil aria-hidden="true" /> : <Plus aria-hidden="true" />} answer={s}>
      {(key, fresh) => (
        <form action={act} key={s.n ?? 0} aria-label={reply ? `Ubah balasan ${reply.title}` : "Tambah balasan"} className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} />{key}
          {reply && <><input type="hidden" name="id" value={reply.id} /><input type="hidden" name="version" value={reply.version} /></>}
          <Field label="Judul">{(c) => <input {...c} name="title" required minLength={2} maxLength={40} defaultValue={v?.title ?? reply?.title ?? ""} placeholder="Contoh: Alamat dan jam buka" autoComplete="off" className={FIELD_INPUT} />}</Field>
          <Field label="Berlaku untuk">{(c) => (
            <FormSelect {...c} name="branch" defaultValue={v?.branch ?? reply?.branch_id ?? (everyBranch ? "" : branches[0]?.id ?? "")}>
              {everyBranch && <option value="">Semua cabang</option>}
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Isi balasan" help="Bagian dalam kurung diisi sendiri saat balasan dipakai.">{(c) => (
            <textarea {...c} ref={text} name="body" rows={5} required minLength={2} maxLength={1000} defaultValue={v?.body ?? reply?.body ?? ""} placeholder="Contoh: Halo {nama}, klinik kami di {cabang} buka setiap hari pukul 09.00 sampai 20.00." className={FIELD_TEXTAREA} />
          )}</Field>
          <div role="group" aria-label="Sisipkan ke isi" className="flex min-w-0 flex-wrap gap-2">
            {Object.entries(BLANKS).map(([k, l]) => <Button key={k} type="button" variant="outline" size="sm" onClick={() => put(k)}>{`Sisipkan ${l}`}</Button>)}
          </div>
          {fresh && <FormNotice answer={s.ok ? {} : s} />}
          {reply?.active && <SubmitButton name="do" value="archive" variant="ghost" size="sm" aria-disabled={pending} className="justify-self-start text-destructive">Arsipkan Balasan</SubmitButton>}
          <SheetButtons save={reply && !reply.active ? "Pakai Lagi" : "Simpan Balasan"} />
        </form>
      )}
    </FormSheet>
  );
}
