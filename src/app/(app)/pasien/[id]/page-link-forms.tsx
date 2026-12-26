"use client";
// Buat Tautan and Akhiri Tautan of the Halaman Pasien (VF-3). The code stands here until the page is left; the clinic keeps no readable copy.
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { CopyText } from "../../../../components/ui/copy-text";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { PaperSheet } from "../../pelimpahan/forms";
import { endLinkAction, type LinkState, makeLinkAction } from "./page-link-actions";

const until = (iso: string, tz: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(new Date(iso));

export function MakeLink({ ctx, patient, clinic, tz, again }: { ctx: RenderedContext; patient: string; clinic: string; tz: string; again: boolean }) {
  const [s, act] = useActionState<LinkState, FormData>(makeLinkAction, {});
  const x = s.link;
  return (
    <form action={act} aria-label="Buat tautan Halaman Pasien" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="patient" value={patient} />
      <FormNotice answer={s} />
      {x && (
        <div className="grid min-w-0 gap-3 rounded-lg border border-border bg-muted/40 p-3">
          <p className="m-0 min-w-0 text-sm [overflow-wrap:anywhere]"><span className="block text-xs text-muted-foreground">Tautan</span><span className="select-all">{x.url}</span></p>
          <p className="m-0 text-sm"><span className="block text-xs text-muted-foreground">{`Kode, sekali pakai sampai ${until(x.codeUntil, tz)}`}</span><strong className="tabular text-xl tracking-[0.2em] select-all">{x.code}</strong></p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <CopyText label="Salin Tautan" name="tautan" text={`Halo, ini halaman Anda di ${clinic}: jadwal, sisa sesi, dan petunjuk perawatan.\n${x.url}\nKodenya diberikan terpisah. Jangan teruskan tautan ini ke orang lain.`} />
            <CopyText label="Salin Kode" name="kode" text={x.code} />
          </div>
          <p className="m-0 text-xs text-muted-foreground">Sebutkan kode langsung ke pasien, atau kirim terpisah dari tautan.</p>
        </div>
      )}
      <SubmitButton variant="outline" className="justify-self-start" pendingLabel="Membuat…">{again || x ? "Buat Tautan Baru" : "Buat Tautan"}</SubmitButton>
      {(again || x) && <p className="m-0 text-xs text-muted-foreground">Tautan baru mengakhiri tautan sebelumnya.</p>}
    </form>
  );
}

export function EndLink({ ctx, patient }: { ctx: RenderedContext; patient: string }) {
  return (
    <PaperSheet ctx={ctx} action={endLinkAction} label="Akhiri Tautan" save="Akhiri Tautan" note="Semua tautan pasien ini langsung tidak bisa dibuka, termasuk yang dikirim setelah tindakan." hidden={{ patient }}>{() => null}</PaperSheet>
  );
}
