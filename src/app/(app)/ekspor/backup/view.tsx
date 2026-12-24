// Status Backup view (UX-32 ▸ Backup; DR-1; T-122 D7).
import { Download } from "lucide-react";
import { FormRow, FormSection } from "../../../../components/templates/form-page";
import { ListPage } from "../../../../components/templates/templates";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { ROUTE as EKSPOR } from "../model";
import { instant, TARGETS, type BackupModel, type Signal } from "./model";

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

function SignalCard({ id, title, s, staleText }: { id: string; title: string; s: Signal; staleText: string }) {
  return (
    <li className="grid min-w-0 content-start gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 @t4/page:p-6" data-signal={id} data-state={s.kind}>
      <p className={muted}>{title}</p>
      {s.kind === "not_measured" ? (
        <>
          {/* Unknown is not "fine": warning tone, and the honest reason (DEC-127 not_measured). */}
          <StatusBadge tone="warning" className="justify-self-start">Belum terpantau</StatusBadge>
          <p className={muted}>{`${s.why}.`}</p>
        </>
      ) : (
        <>
          <p className="m-0 text-base font-medium [overflow-wrap:anywhere]">{`${instant(s.at)} WIB`}</p>
          {s.stale ? (
            <StatusBadge tone="warning" className="justify-self-start">{staleText}</StatusBadge>
          ) : (
            <StatusBadge tone="success" className="justify-self-start">Tercatat</StatusBadge>
          )}
          <p className={muted}>{`Bukti vendor: ${s.evidence}`}</p>
        </>
      )}
    </li>
  );
}

// F2-06 (a): the page container lives on <main> (page.tsx) like every other page; this view fills it.
export function BackupView({ model }: { model: BackupModel }) {
  return (
    // F2-07: the catalogue's "tombol minta ekspor" is a button, not a lone text link.
    <ListPage pair
      as="section"
      title="Status Backup"
      subtitle="Kapan data klinik terakhir dicadangkan vendor."
      secondary={model.kind === "ok" ? [{ label: "Ekspor data klinik", href: EKSPOR, icon: <Download /> }] : undefined}
      state={model.kind === "blocked" ? { kind: "blocked", reason: model.reason, unblock: model.unblock } : { kind: "rows" }}
    >
      {model.kind === "ok" && (
        <>
          {model.backup.kind === "not_measured" && model.drill.kind === "not_measured" ? (
            // nothing measured: one notice, not a card per signal with the same words
            <section aria-label="Status backup dari vendor" data-state="not_measured" className="grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 @t4/page:p-6">
              <StatusBadge tone="warning" className="justify-self-start">Belum terpantau</StatusBadge>
              <p className="m-0 max-w-[70ch] text-sm text-foreground">{`${model.backup.why}, begitu juga hasil uji pemulihan. Tanyakan laporan backup terakhir kepada vendor.`}</p>
            </section>
          ) : (
            <ul aria-label="Status backup dari vendor" className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-4 p-0">
              <SignalCard id="backup" title="Backup terakhir" s={model.backup} staleText="Lebih dari 26 jam" />
              <SignalCard id="drill" title="Uji pemulihan terakhir" s={model.drill} staleText="Lebih dari satu kuartal" />
            </ul>
          )}
          <FormSection title="Target pemulihan" description="Angka ini target dari vendor, belum hasil uji. Pemulihan dilakukan oleh vendor, tidak dari halaman ini.">
            <FormRow label="Data yang bisa hilang"><p className="m-0 text-sm">{`Paling banyak ${TARGETS.rpoMinutes} menit terakhir`}</p></FormRow>
            <FormRow label="Layanan pulih"><p className="m-0 text-sm">{`Dalam ${TARGETS.rtoHours} jam`}</p></FormRow>
          </FormSection>
        </>
      )}
    </ListPage>
  );
}
