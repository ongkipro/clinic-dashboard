"use client";
// Clear one person whose keeping period is over (ACCESS-12, -13). Shown only while a keeping rule is in force; what the officer must check is asked.
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { formatPhone } from "../../../../lib/phone";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import { TOLD } from "../calon-pasien/labels";
import { type ExpireState, expireAction } from "./actions";
import { EXPIRED } from "./labels";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

export function ExpireForm({ ctx, lead, conversation, what, last, files, phone, owner }: {
  ctx: RenderedContext; lead?: string; conversation?: string; what: string; last: string; files: number; phone: string | null; owner: boolean;
}) {
  const [s, act, pending] = useActionState<ExpireState, FormData>(expireAction, {});
  return (
    <form action={act} aria-label="Hapus data yang lewat masa simpan" className="min-w-0">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      <input type="hidden" name={lead ? "lead" : "conversation"} value={lead ?? conversation} />
      <FormSection title="Hapus data orang ini" stacked
        description={`Nama, nomor, catatan, dan isi chat dari ${what}. Kontak terakhir ${last}.${files > 0 ? ` Ada ${files} foto atau file di chatnya: periksa dulu, siapa tahu bukti pembayaran.${owner ? "" : " Chat hanya bisa dibuka Owner, jadi minta Owner memeriksanya."}` : ""}`}
        foot={(
          <FormFoot>
            <Button variant="ghost" asChild><Link href={EXPIRED.href}>Batal</Link></Button>
            <ConfirmSubmit label="Hapus Data" pending={pending} ask={(f) => (f.get("told") && f.get("nothing_open") ? `Hapus nama, nomor, catatan, dan isi chat orang ini (${what})? Ini tidak dapat dibatalkan.` : null)} />
          </FormFoot>
        )}>
        {/* whom to tell, and where to look: the chat and the lead open for the owner only (pesan, lead READERS) */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <span>Nomor: {phone ? <a href={`tel:${phone}`} className="-my-3 inline-block py-3 font-medium text-primary tabular-nums underline-offset-2 hover:underline">{formatPhone(phone)}</a> : "Tidak tercatat"}</span>
          {owner && <Button variant="outline" size="sm" asChild><Link href={lead ? `/lead/${lead}` : `/pesan/${conversation}`} className="no-underline">{lead ? "Buka Lead" : "Buka Chat"}</Link></Button>}
        </div>
        <Field label="Orangnya sudah dikabari lewat" help="Kabari dulu data apa yang dihapus, alasannya, dan tanggalnya.">{(c) => (
          <FormSelect {...c} name="told" defaultValue={s.values?.told ?? ""} required requiredMessage="Pilih lewat apa.">
            <option value="" disabled>Pilih</option>
            {Object.entries(TOLD).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        )}</Field>
        <label className="flex min-h-[var(--target)] items-start gap-2 py-1.5 text-sm">
          <input type="checkbox" name="nothing_open" required defaultChecked={s.values?.nothing_open === "on"} className="mt-0.5 size-4 shrink-0 accent-primary" />
          <span>Sudah saya periksa: tidak ada pembayaran, keluhan, atau sengketa yang belum selesai.</span>
        </label>
        <FormNotice answer={s} />
      </FormSection>
    </form>
  );
}
